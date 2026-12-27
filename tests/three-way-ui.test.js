// The three-platform synchronisation screens (account.js + backend.js), driven
// through a fake DOM against the REAL Anime-Shenron backend over real HTTP.
// AniList and MyAnimeList are MOCKS (the backend's own fake providers). No real
// account of either service is involved, so these tests say nothing about how
// the real services behave.
//
//   SHENRON_SERVER_DIR=../anime-shenron-server-logic-and-sync/server node --test tests/*.test.js

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startBackend, newBrowser, until, serverAvailable, SERVER_DIR } = require("./helpers/harness");
const { installPage } = require("./helpers/fake-dom");

if (!serverAvailable()) {
    console.log(`SKIPPED: the backend was not found at ${SERVER_DIR}. Set SHENRON_SERVER_DIR.`);
    process.exit(0);
}

console.error = () => {};
console.warn = () => {};

let backend;
let browser;
let world;
let counter = 0;

const SCRIPTS = ["backend.js", "library.js", "account.js"];

before(async () => { backend = await startBackend({ threeWay: true }); world = backend.world; });
after(async () => { await backend.stop(); });

beforeEach(() => {
    browser = newBrowser(backend);
    world.reset();
    world.hooks.length = 0;

    // Which AniList anime is which MyAnimeList entry is shared by every account (it is a fact
    // about the anime, not about a person), so one test's links must not reach the next test.
    backend.db.prepare("DELETE FROM anime_mappings").run();
    backend.db.prepare("DELETE FROM sync_mapping_issues").run();

    for (let id = 1; id <= 5; id++) world.addAnime(id, 100 + id, `Anime ${id}`);
});

const svc = name => backend.services(name);

const wait = async (page, text, label, timeout = 6000) => {
    try {
        await until(() => page.text().includes(text), { timeout, label: label || `the menu to say "${text}"` });
    } catch (error) {
        throw new Error(`${error.message}. The menu says: "${page.text()}"`);
    }
};

function ui(options = {}) {
    let page;

    const tab = browser.openTab({
        scripts: SCRIPTS,
        sessionStorage: options.sessionStorage,
        setup: sandbox => { page = installPage(sandbox, options); }
    });

    return { tab, page };
}

async function registerViaMenu(name = `tw_user_${++counter}`) {
    const { tab, page } = ui();

    await tab.Backend.ready;
    page.open();
    page.press("Create account");
    page.fill([name, "correct-horse", "correct-horse"]);
    page.submit();

    await until(() => tab.Backend.getUser() && tab.Library.status().loaded && !page.text().includes("Repeat password"),
        { timeout: 6000, label: "the menu after registering" });

    return { tab, page, name, userId: tab.Backend.getUser().id };
}

const inThirty = () => new Date(Date.now() + 30 * 864e5).toISOString();

/* Connects the mock accounts the way the OAuth callbacks would leave them. */
function connect(userId, { anilist = true, mal = true, initialized = true } = {}) {
    if (anilist) {
        svc("provider.service").saveProviderAccount(userId, {
            provider: "anilist", providerUserId: world.anilist.viewerId, username: world.anilist.name,
            accessToken: world.anilist.token, takeOver: true
        });

        if (initialized) svc("sync-state.service").markProviderInitialized(userId, "anilist");
    }

    if (mal) {
        svc("provider.service").saveProviderAccount(userId, {
            provider: "mal", providerUserId: world.mal.userId, username: world.mal.name,
            accessToken: world.mal.accessToken, refreshToken: world.mal.refreshToken,
            tokenExpiresAt: inThirty(), refreshTokenExpiresAt: inThirty(), takeOver: true
        });

        if (initialized) svc("sync-state.service").markProviderInitialized(userId, "mal");
    }
}

const entry = (userId, id, status = "WATCHING", progress = 1) =>
    svc("library.service").saveEntry(userId, { anilistId: id, status, score: null, progress, title: `Anime ${id}` });

/* An account with both providers connected whose three lists agree (a real earlier run). */
async function converged(ids = [1, 2, 3], options = {}) {
    const made = await registerViaMenu();

    connect(made.userId);

    for (const id of ids) entry(made.userId, id);

    const run = await svc("sync-engine.service").runSync(made.userId);

    assert.equal(run.status, "completed", JSON.stringify(run.failures));

    world.requests.length = 0;

    await made.tab.Library.refresh();

    return made;
}

const runs = path => browser.net.log.filter(request => request.path.includes(path));

/* ==================================================
   1. PROVIDER MANAGEMENT
================================================== */

test("the account menu shows AniList and MyAnimeList side by side, both not connected yet", async () => {
    const { page } = await registerViaMenu();

    await wait(page, "MyAnimeList: not connected");
    assert.match(page.text(), /AniList: not connected/);
    assert.ok(page.control("AniList"));
    assert.ok(page.control("MyAnimeList"));
    assert.ok(page.control("Synchronisation"));
    assert.ok(page.control("Import from MyAnimeList"), "the older file/username import is still there");
});

test("'Connect MyAnimeList' sends the browser to MyAnimeList, via the SERVER", async () => {
    const { tab, page, userId } = await registerViaMenu();

    page.press("MyAnimeList");
    await wait(page, "Connect MyAnimeList");
    page.press("Connect MyAnimeList");

    await until(() => page.navigations.length > 0, { label: "the navigation" });

    assert.ok(page.navigations[0].startsWith("https://myanimelist.net/v1/oauth2/authorize?"), page.navigations[0]);
    assert.ok(new URL(page.navigations[0]).searchParams.get("state"));
    assert.ok(tab.sessionStorage.getItem("animeShenronAuthReturn"));
});

test("the server's MyAnimeList connect request answers with the address of MyAnimeList with PKCE and no secret in the address", async () => {
    const { userId } = await registerViaMenu();

    const headers = { Cookie: `shenron_session=${encodeURIComponent(browser.cookie("shenron_session").value)}`, Origin: "http://127.0.0.1:5500" };
    const { csrfToken } = await (await fetch(`${backend.base}/api/providers/${userId}/csrf-token`, { headers })).json();
    const response = await fetch(`${backend.base}/api/providers/mal/connect/${userId}`, {
        method: "POST",
        headers: { ...headers, "X-CSRF-Token": csrfToken }
    });

    assert.equal(response.status, 200);

    const target = new URL((await response.json()).authorizationUrl);

    assert.equal(target.origin + target.pathname, "https://myanimelist.net/v1/oauth2/authorize");
    assert.equal(target.searchParams.get("response_type"), "code");
    assert.ok(target.searchParams.get("code_challenge"), "PKCE challenge");
    assert.equal(target.searchParams.has("client_secret"), false);
    assert.equal(target.searchParams.has("code_verifier"), false, "the verifier stays on the server");
    assert.match(response.headers.getSetCookie().join(";"), /mal_oauth_state=.*HttpOnly/i);
});

test("coming back with ?mal=connected opens the MyAnimeList panel with a confirmation", async () => {
    const first = await registerViaMenu();

    connect(first.userId, { anilist: false });

    const { page, tab } = ui({ sessionStorage: first.tab.sessionStorage, search: "?mal=connected" });

    await tab.Backend.ready;
    await wait(page, "MyAnimeList is connected.");

    assert.ok(page.isOpen());
    assert.match(page.text(), /Connected as mal_user/);
    assert.equal(tab.window.location.search, "", "?mal= is removed from the address");
});

for (const [result, text] of [
    ["denied", /MyAnimeList login was cancelled/],
    ["invalid", /expired or was already used/],
    ["already-connected", /already connected to another Anime-Shenron account/],
    ["error", /Connecting MyAnimeList failed/]
]) {
    test(`?mal=${result} says so in plain words and connects nothing`, async () => {
        const first = await registerViaMenu();
        const { page, tab, } = ui({ sessionStorage: first.tab.sessionStorage, search: `?mal=${result}` });

        await tab.Backend.ready;
        await wait(page, "MyAnimeList");

        assert.match(page.text(), text);
        assert.ok(!svc("provider.service").getProviderAccount(first.userId, "mal"));
    });
}

test("the result of a MyAnimeList login is carried back to the page the user came from", async () => {
    const first = await registerViaMenu();

    connect(first.userId, { anilist: false });
    first.tab.sessionStorage.setItem("animeShenronAuthReturn", "http://127.0.0.1:5500/browse.html?view=library");

    const landing = ui({ sessionStorage: first.tab.sessionStorage, search: "?mal=connected" });

    await landing.tab.Backend.ready;
    await until(() => landing.page.navigations.length > 0, { label: "the redirect" });

    assert.equal(landing.page.navigations[0], "http://127.0.0.1:5500/browse.html?view=library");
    assert.equal(landing.tab.sessionStorage.getItem("animeShenronOAuthResult"), "mal:connected");

    const final = ui({ sessionStorage: first.tab.sessionStorage });

    await final.tab.Backend.ready;
    await wait(final.page, "MyAnimeList is connected.");
});

test("an expired MyAnimeList connection shows 'Reconnect MyAnimeList' and offers nothing that would fail", async () => {
    const { page, userId } = await registerViaMenu();

    connect(userId);
    svc("provider.service").markAccountStatus(userId, "mal", "needs_reauth", "The login ended.");

    page.press("MyAnimeList");
    await wait(page, "has expired");

    assert.ok(page.control("Reconnect MyAnimeList"));
    assert.equal(page.control("Review changes"), null);
    assert.equal(page.control("Sync now"), null);
    assert.equal(page.control("Review first synchronisation"), null);
});

test("each connection's own error is shown on its own page", async () => {
    const { page, userId } = await registerViaMenu();

    connect(userId);
    svc("sync-state.service").markProviderError(userId, "mal", Object.assign(new Error("MyAnimeList is unavailable (503)."), { code: "unavailable" }));

    page.press("MyAnimeList");
    await wait(page, "MyAnimeList: MyAnimeList is unavailable (503).");

    page.press("Back");
    page.press("AniList");
    await wait(page, "Connected as");

    assert.doesNotMatch(page.text(), /unavailable \(503\)/, "AniList's page does not show MyAnimeList's error");
});

test("disconnecting MyAnimeList forgets only MyAnimeList, and asks first", async () => {
    const { page, userId } = await registerViaMenu();

    connect(userId);
    entry(userId, 1);

    page.press("MyAnimeList");
    await wait(page, "Connected as mal_user");
    page.press("Disconnect MyAnimeList");
    await wait(page, "forgets the MyAnimeList connection");

    assert.ok(svc("provider.service").getProviderAccount(userId, "mal"), "nothing happened yet");

    page.press("Disconnect MyAnimeList");
    await wait(page, "MyAnimeList is disconnected");

    assert.ok(!svc("provider.service").getProviderAccount(userId, "mal"));
    assert.ok(svc("provider.service").getProviderAccount(userId, "anilist"), "AniList is untouched");
    assert.ok(page.control("Connect MyAnimeList"), "can connect again");
    assert.equal(svc("library.service").getLibrary(userId).length, 1, "the list was not touched");
});

test("no provider token ever reaches the page: not in storage, not in the menu, no outside request", async () => {
    const { tab, page, userId } = await converged([1]);

    page.press("MyAnimeList");
    await wait(page, "Connected as mal_user");
    page.press("Sync now");
    await wait(page, "Synchronisation completed.");

    const everything = JSON.stringify([browser.local.dump(), tab.sessionStorage.dump(), page.text(), browser.net.log]);

    for (const secret of [world.mal.accessToken, world.mal.refreshToken, world.anilist.token]) {
        assert.equal(everything.includes(secret), false, "a provider token leaked into the page");
    }

    assert.deepEqual(browser.net.external, []);
    assert.ok(userId);
});

/* ==================================================
   2. THE SYNCHRONISATION PAGE AND SYNC NOW
================================================== */

test("the Synchronisation page shows both connections, the last run and what waits for the user", async () => {
    const { page } = await converged([1]);

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");

    assert.match(page.text(), /AniList.*Connected as/);
    assert.match(page.text(), /MyAnimeList.*Connected as mal_user/);
    assert.match(page.text(), /completed/);
    assert.match(page.text(), /Last successful synchronisation/);
    assert.ok(page.control("Sync now"));
    assert.ok(page.control("Review changes"));
    assert.ok(page.control("Synchronisation history"));
    assert.ok(page.control("Recent operations"));
});

test("Sync now sends a change to AniList AND MyAnimeList and reports each platform", async () => {
    const { page, userId } = await converged([1]);

    entry(userId, 1, "WATCHING", 6);

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");
    page.press("Sync now");
    await wait(page, "Synchronisation completed.");

    assert.match(page.text(), /AniList: 1 updated · MyAnimeList: 1 updated/);
    assert.equal(world.mal.entries.get(101).num_episodes_watched, 6);
    assert.equal(world.anilist.entries.get(1).progress, 6);
});

test("a MyAnimeList failure during Sync now is shown as clearly as an AniList one, and is never 'completed'", async () => {
    const { page, userId } = await converged([1]);

    entry(userId, 1, "WATCHING", 6);
    world.failMal("PATCH", 500, 10, "/my_list_status");

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");
    page.press("Sync now");
    await wait(page, "Finished with errors");

    assert.match(page.text(), /Failed \(1\)/);
    assert.match(page.text(), /MyAnimeList: Anime 1/);
    assert.match(page.text(), /AniList: 1 updated/, "what did work is reported too");
    assert.doesNotMatch(page.text(), /Synchronisation completed/);
    assert.ok(page.control("Review changes again"));
});

test("an AniList failure during Sync now is reported under AniList, not under MyAnimeList", async () => {
    const { page, userId } = await converged([1]);

    entry(userId, 1, "WATCHING", 6);
    world.failAniList("SaveMediaListEntry", 500, 10);

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");
    page.press("Sync now");
    await wait(page, "Finished with errors");

    assert.match(page.text(), /AniList: Anime 1/);
    assert.match(page.text(), /MyAnimeList: 1 updated/);
});

test("pressing Sync now twice starts one synchronisation, not two", async () => {
    const { page, userId } = await converged([1]);

    entry(userId, 1, "WATCHING", 6);

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");

    const button = page.control("Sync now");

    browser.net.log.length = 0;
    button.click();
    button.click();

    await wait(page, "Synchronisation completed.");

    assert.equal(runs("/run").length, 1);
    assert.equal(world.requests.filter(r => r.host === "api.myanimelist.net" && r.method === "PATCH").length, 1);
});

test("Sync now while another synchronisation is running says nothing was synchronised, and changes nothing", async () => {
    const { page, userId } = await converged([1]);
    const { acquireSyncLock, releaseSyncLock } = svc("sync-lock.service");

    entry(userId, 1, "WATCHING", 6);

    const token = acquireSyncLock(userId);

    try {
        page.press("Synchronisation");
        await wait(page, "Last synchronisation");
        page.press("Sync now");
        await wait(page, "Nothing was synchronised");

        assert.match(page.text(), /already running/i);
        assert.ok(page.control("Try again"));
        assert.equal(world.mal.entries.get(101).num_episodes_watched, 1);
    } finally {
        releaseSyncLock(userId, token);
    }
});

test("Sync now never starts a first import: it says the provider still needs one", async () => {
    const { page, userId } = await registerViaMenu();

    connect(userId, { mal: false, initialized: false });
    world.setAniList(1, { status: "CURRENT", progress: 3, score100: 0 });

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");
    page.press("Sync now");
    await wait(page, "still needs its first synchronisation");

    assert.equal(svc("library.service").getLibrary(userId).length, 0);
    assert.ok(page.control("Review changes again"));
});

test("history and recent operations name the platform each operation went to", async () => {
    const { page, userId } = await converged([1]);

    entry(userId, 1, "WATCHING", 6);
    await svc("sync-engine.service").runSync(userId);

    page.press("Synchronisation");
    await wait(page, "Last synchronisation");
    page.press("Recent operations");
    await wait(page, "Update on MyAnimeList");

    assert.match(page.text(), /Update on MyAnimeList: Anime 1/);
    assert.match(page.text(), /Update on AniList: Anime 1/);

    page.press("Back");
    page.press("Synchronisation history");
    await wait(page, "changed");

    assert.match(page.text(), /completed/);
});

/* ==================================================
   3. THE FIRST CONNECTION OF EITHER PROVIDER
================================================== */

async function firstMal() {
    const made = await registerViaMenu();

    connect(made.userId, { anilist: false, initialized: false });
    world.setMal(102, { status: "watching", num_episodes_watched: 4, score: 0 });

    made.page.press("MyAnimeList");
    await wait(made.page, "First synchronisation: nothing has been imported from MyAnimeList yet");

    return made;
}

test("a first connection to MyAnimeList (not AniList) is reviewed and approved like any other", async () => {
    const { page, tab, userId } = await firstMal();

    page.press("Review first synchronisation");
    await wait(page, "First synchronisation. Nothing has been changed yet.");

    assert.match(page.text(), /MyAnimeList is being connected for the first time/);
    assert.match(page.text(), /Add to Anime-Shenron: Anime 2/);
    assert.equal(svc("library.service").getLibrary(userId).length, 0, "nothing imported before approval");

    page.press("Approve and synchronise");
    await wait(page, "Synchronisation completed.");

    await until(() => tab.Library.get(2), { label: "the list to be read again" });
    assert.equal(svc("library.service").getLibrary(userId).find(row => row.anilist_id === 2).progress, 4);
    assert.equal(svc("sync-state.service").isProviderInitialized(userId, "mal"), true);
});

test("a MyAnimeList list that cannot be read on the first connection blocks approval, imports nothing, and can be retried", async () => {
    const { page, userId } = await firstMal();

    world.failMal("GET", 503, 20, "/animelist");

    page.press("Review first synchronisation");
    await wait(page, "nothing can be approved yet");

    assert.match(page.text(), /MyAnimeList: MyAnimeList could not be reached/);
    assert.equal(page.control("Approve and synchronise"), null, "no approval button at all");
    assert.ok(page.control("Try again"));
    assert.equal(svc("library.service").getLibrary(userId).length, 0);
    assert.equal(svc("sync-state.service").isProviderInitialized(userId, "mal"), false);

    // Safe to retry once MyAnimeList answers again.
    world.mal.failures.length = 0;

    page.press("Try again");
    await wait(page, "Add to Anime-Shenron: Anime 2");
    page.press("Approve and synchronise");
    await wait(page, "Synchronisation completed.");

    assert.equal(svc("library.service").getLibrary(userId).length, 1);
});

test("a MyAnimeList list that fails its own count check is never imported as if it were complete", async () => {
    const { page, userId } = await firstMal();

    world.mal.statsOverride = 99;

    page.press("Review first synchronisation");
    await wait(page, "nothing can be approved yet");

    assert.match(page.text(), /MyAnimeList: MyAnimeList sent an incomplete answer/);
    assert.equal(page.control("Approve and synchronise"), null);
    assert.equal(svc("library.service").getLibrary(userId).length, 0);
});

test("an AniList first connection that fails says it is AniList's error, not MyAnimeList's", async () => {
    const made = await registerViaMenu();

    connect(made.userId, { mal: false, initialized: false });
    world.failAniList("MediaListCollection", 503, 20);

    made.page.press("AniList");
    await wait(made.page, "Review first synchronisation");
    made.page.press("Review first synchronisation");
    await wait(made.page, "nothing can be approved yet");

    assert.match(made.page.text(), /AniList: AniList could not be reached/);
    assert.doesNotMatch(made.page.text(), /MyAnimeList:/);
    assert.equal(made.page.control("Approve and synchronise"), null);
});

test("when both first connections fail, both errors are shown", async () => {
    const made = await registerViaMenu();

    connect(made.userId, { initialized: false });
    world.failAniList("MediaListCollection", 503, 20);
    world.failMal("GET", 503, 20, "/animelist");

    made.page.press("Synchronisation");
    await wait(made.page, "Last synchronisation");
    made.page.press("Review changes");
    await wait(made.page, "nothing can be approved yet");

    assert.match(made.page.text(), /AniList: AniList could not be reached/);
    assert.match(made.page.text(), /MyAnimeList: MyAnimeList could not be reached/);
});

test("a MyAnimeList login that has ended is offered a reconnect from the failed first import", async () => {
    const { page } = await firstMal();

    world.expireMalAccessToken();
    world.mal.refreshFails = true;

    page.press("Review first synchronisation");
    await wait(page, "has expired");

    assert.ok(page.control("Reconnect MyAnimeList"));
    assert.equal(page.control("Approve and synchronise"), null);
});

/* ==================================================
   4. REVIEWING CHANGES FOR ALL THREE PLATFORMS
================================================== */

async function reviewReady(edit) {
    const made = await converged([1, 2, 3]);

    edit(made);
    await made.tab.Library.refresh();

    made.page.press("Synchronisation");
    await wait(made.page, "Last synchronisation");
    made.page.press("Review changes");

    return made;
}

test("a change made here is listed under AniList AND under MyAnimeList, each with its current and proposed value", async () => {
    const { page } = await reviewReady(({ userId }) => entry(userId, 1, "WATCHING", 6));

    await wait(page, "Will be changed when you approve");

    assert.match(page.text(), /AniList \(1\)/);
    assert.match(page.text(), /MyAnimeList \(1\)/);
    assert.match(page.text(), /Update on AniList: Anime 1/);
    assert.match(page.text(), /Update on MyAnimeList: Anime 1/);
    assert.match(page.text(), /MyAnimeList has 1 episode now and will become 6 episodes/);
    assert.match(page.text(), /1 updated on AniList · 1 updated on MyAnimeList/);
    assert.match(page.text(), /MyAnimeList has \d+ change|contains 1 change for MyAnimeList/);
    assert.equal(world.mal.entries.get(101).num_episodes_watched, 1, "nothing written before approval");
});

test("a change made on MyAnimeList is listed for Anime-Shenron and AniList", async () => {
    const { page } = await reviewReady(() => world.setMal(102, { status: "watching", num_episodes_watched: 9 }));

    await wait(page, "Will be changed when you approve");

    assert.match(page.text(), /Anime-Shenron \(1\)/);
    assert.match(page.text(), /AniList \(1\)/);
    assert.doesNotMatch(page.text(), /MyAnimeList \(\d+\)/);
    assert.match(page.text(), /Update on Anime-Shenron: Anime 2/);
    assert.match(page.text(), /1 updated on AniList · 1 updated here/);
});

test("approving carries the reviewed changes out on every platform listed, and reports each", async () => {
    const { page, userId } = await reviewReady(({ userId: id }) => entry(id, 1, "WATCHING", 6));

    await wait(page, "Will be changed when you approve");
    page.press("Approve and synchronise");
    await wait(page, "Synchronisation completed.");

    assert.match(page.text(), /AniList: 1 updated · MyAnimeList: 1 updated/);
    assert.equal(world.mal.entries.get(101).num_episodes_watched, 6);
    assert.equal(world.anilist.entries.get(1).progress, 6);
    assert.ok(userId);
});

test("held-back removals are listed per platform, are not carried out unticked, and need a deliberate tick", async () => {
    const { page, userId, tab } = await reviewReady(({ userId: id }) => {
        svc("library.service").removeEntry(id, 1);
        svc("library.service").removeEntry(id, 2);
    });

    await wait(page, "Held back (not done unless you ask)");

    assert.match(page.text(), /AniList \(2\)/);
    assert.match(page.text(), /MyAnimeList \(2\)/);
    assert.match(page.text(), /4 held back/);
    assert.equal(page.checkboxes().length, 1);

    // Not ticked: nothing is removed anywhere.
    page.press("Approve and synchronise");
    await wait(page, "removal");

    assert.equal(world.mal.entries.has(101) && world.mal.entries.has(102), true, "still on MyAnimeList");
    assert.equal(world.anilist.entries.has(1) && world.anilist.entries.has(2), true, "still on AniList");

    // Offered again, and this time confirmed on purpose.
    await tab.Library.refresh();
    page.press("Review changes again");
    await wait(page, "Held back (not done unless you ask)");
    page.toggle(page.checkboxes()[0]);
    page.press("Approve and synchronise");
    await wait(page, "removed");

    assert.equal(world.mal.entries.has(101) || world.mal.entries.has(102), false);
    assert.equal(world.anilist.entries.has(1) || world.anilist.entries.has(2), false);
    assert.equal(world.mal.entries.has(103), true, "the untouched anime stays");
    assert.ok(userId);
});

test("an expired preview cannot be approved; a new one is offered and nothing is sent", async () => {
    const { page, userId } = await reviewReady(({ userId: id }) => entry(id, 1, "WATCHING", 6));

    await wait(page, "Will be changed when you approve");

    // The server keeps expiry in SQLite's own date format.
    backend.db.prepare("UPDATE sync_previews SET expires_at = datetime('now', '-1 minute') WHERE user_id = ?").run(userId);

    page.press("Approve and synchronise");
    await wait(page, "expired");

    assert.ok(page.control("Create a new preview"));
    assert.equal(world.mal.entries.get(101).num_episodes_watched, 1);
});

test("a preview that went out of date (MyAnimeList changed) is refused and nothing is sent", async () => {
    const { page } = await reviewReady(({ userId }) => entry(userId, 1, "WATCHING", 6));

    await wait(page, "Will be changed when you approve");

    world.setMal(103, { status: "watching", num_episodes_watched: 9 });      // changes after the preview
    world.requests.length = 0;

    page.press("Approve and synchronise");
    await wait(page, "changed since this preview");

    assert.ok(page.control("Create a new preview"));
    assert.equal(world.requests.filter(r => ["PATCH", "PUT", "DELETE"].includes(r.method)).length, 0);
});

test("a login that ends before approving stops everything, and the next account sees none of it", async () => {
    const { page, tab, userId } = await reviewReady(({ userId: id }) => entry(id, 1, "WATCHING", 6));

    await wait(page, "Will be changed when you approve");

    backend.db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);
    world.requests.length = 0;

    page.press("Approve and synchronise");
    await wait(page, "Your login has ended");

    assert.equal(tab.Backend.getState(), "guest");
    assert.equal(tab.Library.list().length, 0);
    assert.equal(world.requests.filter(r => ["PATCH", "PUT", "DELETE"].includes(r.method)).length, 0);
    assert.doesNotMatch(page.text(), /Approve and synchronise/);
});

test("switching accounts shows the new account's connections, never the old one's", async () => {
    const first = await converged([1]);

    first.page.press("MyAnimeList");
    await wait(first.page, "Connected as mal_user");
    first.page.press("Back");
    first.page.press("Log out");
    await wait(first.page, "Guest");

    first.page.press("Create account");
    first.page.fill([`tw_second_${++counter}`, "correct-horse", "correct-horse"]);
    first.page.submit();
    await wait(first.page, "0 anime in your account");
    await wait(first.page, "MyAnimeList: not connected");

    assert.equal(first.tab.Library.list().length, 0);

    first.page.press("MyAnimeList");
    await wait(first.page, "Connect MyAnimeList");

    assert.doesNotMatch(first.page.text(), /mal_user/);
});

/* ==================================================
   5. THREE-WAY CONFLICTS
================================================== */

async function threeWayConflict() {
    const made = await converged([3]);

    entry(made.userId, 3, "WATCHING", 7);
    world.setAniList(3, { status: "CURRENT", progress: 9, score100: 0 });
    world.setMal(103, { status: "watching", num_episodes_watched: 11 });

    await made.tab.Library.refresh();

    made.page.press("Synchronisation");
    await wait(made.page, "Last synchronisation");
    made.page.press("Review changes");
    await wait(made.page, "Conflicts: nothing changes until you choose");

    return made;
}

test("the review shows the conflict with the value each platform holds, and overwrites nothing", async () => {
    const { page, tab, userId } = await threeWayConflict();

    assert.match(page.text(), /Anime-Shenron has 7 episodes, AniList has 9 episodes, MyAnimeList has 11 episodes/);
    assert.equal(world.mal.entries.get(103).num_episodes_watched, 11);
    assert.equal(svc("library.service").getEntry(userId, 3).progress, 7);
    assert.ok(tab);
});

test("a conflict offers a button for each of the three platforms, and the chosen value reaches all three", async () => {
    const { page, userId } = await threeWayConflict();

    page.press("Approve and synchronise");
    await wait(page, "waiting for your choice");
    page.press("Resolve conflicts");
    await wait(page, "Keep Anime-Shenron");

    assert.match(page.text(), /Anime-Shenron: 7 episodes/);
    assert.match(page.text(), /AniList: 9 episodes/);
    assert.match(page.text(), /MyAnimeList: 11 episodes/);
    assert.ok(page.control("Keep Anime-Shenron: 7 episodes"));
    assert.ok(page.control("Keep AniList: 9 episodes"));
    assert.ok(page.control("Keep MyAnimeList: 11 episodes"));

    // Nothing is overwritten before the choice.
    assert.equal(world.mal.entries.get(103).num_episodes_watched, 11);
    assert.equal(world.anilist.entries.get(3).progress, 9);

    page.press("Keep MyAnimeList");
    await wait(page, "No conflicts");

    assert.equal(world.mal.entries.get(103).num_episodes_watched, 11);
    assert.equal(world.anilist.entries.get(3).progress, 11);
    assert.equal(svc("library.service").getEntry(userId, 3).progress, 11);
});

test("a conflict that was already settled elsewhere is refused with an explanation (stale)", async () => {
    const { page, userId } = await threeWayConflict();

    page.press("Approve and synchronise");
    await wait(page, "waiting for your choice");
    page.press("Resolve conflicts");
    await wait(page, "Keep Anime-Shenron");

    const { id } = backend.db.prepare("SELECT id FROM sync_conflicts WHERE user_id = ? AND status = 'pending'").get(userId);

    await svc("conflict-resolution.service").resolveConflict(userId, id, "mal");
    world.requests.length = 0;

    page.press("Keep AniList");
    await wait(page, "changed since this conflict was found");

    assert.ok(page.control("Review conflicts again"));
    assert.equal(world.requests.filter(r => ["PATCH", "PUT", "DELETE"].includes(r.method)).length, 0);
    assert.equal(world.mal.entries.get(103).num_episodes_watched, 11, "the earlier choice stands");
});

test("an anime removed here and changed on MyAnimeList: only the platforms that still have it can be kept, or delete everywhere", async () => {
    const made = await converged([2]);

    svc("library.service").removeEntry(made.userId, 2);
    world.setMal(102, { status: "watching", num_episodes_watched: 6 });
    await made.tab.Library.refresh();

    made.page.press("Synchronisation");
    await wait(made.page, "Last synchronisation");
    made.page.press("Review changes");
    await wait(made.page, "Conflicts: nothing changes until you choose");
    made.page.press("Approve and synchronise");
    await wait(made.page, "waiting for your choice");
    made.page.press("Resolve conflicts");
    await wait(made.page, "removed in one place");

    assert.equal(made.page.control("Keep Anime-Shenron's version"), null, "a removed version cannot be kept");
    assert.ok(made.page.control("Keep MyAnimeList's version"));
    assert.ok(made.page.control("Keep AniList's version"));
    assert.ok(made.page.control("Delete it everywhere"));

    made.page.press("Keep MyAnimeList's version");
    await wait(made.page, "No conflicts");

    assert.equal(world.mal.entries.has(102), true, "kept on MyAnimeList");
});

/* ==================================================
   6. MATCHING ANIME THE SERVER COULD NOT MATCH
================================================== */

const forms = page => page.menu().findAll(node => node.tag === "FORM");

async function unmatchedReady() {
    const made = await converged([1]);

    world.addAnime(7, null, "Anime 7");                       // AniList does not say which MyAnimeList entry it is
    world.setMal(107, { status: "watching", num_episodes_watched: 5, score: 0 });

    await svc("sync-engine.service").runSync(made.userId);

    made.page.press("Synchronisation");
    await wait(made.page, "Matching issues (1)");
    made.page.press("Matching issues");
    await wait(made.page, "No AniList anime is linked to this MyAnimeList entry");

    return made;
}

test("an unmatched MyAnimeList entry stays visible as a matching issue and is not imported or deleted", async () => {
    const { page, userId } = await unmatchedReady();

    assert.match(page.text(), /MAL 107/);
    assert.equal(svc("library.service").getLibrary(userId).length, 1, "it was not guessed into the library");
    assert.equal(world.mal.entries.has(107), true);
});

test("linking an unmatched entry by hand saves it, closes the issue, and the entry arrives at the next synchronisation", async () => {
    const { page, userId } = await unmatchedReady();

    page.fill(["7"]);                                          // the AniList number; the MyAnimeList number is pre-filled
    forms(page)[0].dispatch("submit");
    await wait(page, "Saved: AniList #7 is MyAnimeList #107");

    // AniList cannot confirm this match, so it is kept for this account only, never in the shared table.
    assert.equal(backend.db.prepare("SELECT COUNT(*) c FROM anime_mappings WHERE anilist_id = 7").get().c, 0);
    assert.equal(backend.db.prepare("SELECT user_id FROM user_anime_mappings WHERE anilist_id = 7 AND mal_id = 107").get().user_id, userId);
    assert.match(page.text(), /applies to your account only/);
    assert.doesNotMatch(page.text(), /No AniList anime is linked/);

    await svc("sync-engine.service").runSync(userId);
    assert.equal(svc("library.service").getEntry(userId, 7).progress, 5);
});

test("a link that contradicts a saved one is refused in the server's words, and nothing changes", async () => {
    const { page } = await unmatchedReady();

    const all = forms(page);
    const generic = all[all.length - 1];
    const before = backend.db.prepare("SELECT COUNT(*) c FROM anime_mappings").get().c;

    // AniList anime 1 is already MyAnimeList 101.
    const inputs = page.inputs();

    inputs[inputs.length - 2].value = "1";
    inputs[inputs.length - 1].value = "150";
    generic.dispatch("submit");
    await wait(page, "Not saved:");

    assert.match(page.text(), /already mapped/);
    assert.equal(backend.db.prepare("SELECT COUNT(*) c FROM anime_mappings").get().c, before);
});

test("numbers that are not whole numbers are caught before anything is sent", async () => {
    const { page } = await unmatchedReady();

    const all = forms(page);
    const generic = all[all.length - 1];
    const inputs = page.inputs();

    inputs[inputs.length - 2].value = "1.5";
    inputs[inputs.length - 1].value = "abc";
    browser.net.log.length = 0;
    generic.dispatch("submit");
    await wait(page, "whole numbers above zero");

    assert.equal(runs("/mappings/").filter(request => request.method === "POST").length, 0);
});

test("an ambiguous match shows each candidate and links only the one the user picks", async () => {
    const made = await converged([1]);

    world.addAnime(8, 108, "Anime 8");
    world.addAnime(9, 108, "Anime 9");                         // two AniList anime claim one MyAnimeList entry
    world.setMal(108, { status: "watching", num_episodes_watched: 2, score: 0 });

    await svc("sync-engine.service").runSync(made.userId);

    made.page.press("Synchronisation");
    await wait(made.page, "Matching issues (1)");
    made.page.press("Matching issues");
    await wait(made.page, "More than one AniList anime claims");

    assert.equal(svc("library.service").getLibrary(made.userId).length, 1, "none was chosen for the user");
    assert.ok(made.page.control("It is Anime 8 (AniList #8)"));
    assert.ok(made.page.control("It is Anime 9 (AniList #9)"));

    made.page.press("It is Anime 9");
    await wait(made.page, "Saved: AniList #9 is MyAnimeList #108");

    assert.equal(backend.db.prepare("SELECT COUNT(*) c FROM anime_mappings WHERE mal_id = 108").get().c, 0, "a choice among several candidates is never shared");
    assert.equal(backend.db.prepare("SELECT anilist_id FROM user_anime_mappings WHERE mal_id = 108").get().anilist_id, 9);
});

test("'Hide for now' hides the issue, changes nothing else, stays hidden, and can be shown again", async () => {
    const { page, userId } = await unmatchedReady();

    page.press("Hide for now");
    await wait(page, "Hidden for now");

    assert.match(page.text(), /Nothing is waiting/);
    assert.match(page.text(), /Hidden entries \(1\)/);
    assert.equal(svc("library.service").getLibrary(userId).length, 1);

    await svc("sync-engine.service").runSync(userId);
    page.press("Back");
    await wait(page, "Last synchronisation");
    page.press("Matching issues");
    await wait(page, "Hidden entries (1)");
    assert.match(page.text(), /Nothing is waiting/);

    page.press("Show again");
    await wait(page, "Shown again.");
    assert.match(page.text(), /No AniList anime is linked to this MyAnimeList entry/);
    assert.doesNotMatch(page.text(), /Hidden entries/);
});

test("a match that contradicts a saved one is shown as a conflict, with no way to overwrite it from the screen", async () => {
    const made = await converged([1]);

    // AniList later says anime 1 is MyAnimeList 150, but 101 is saved.
    world.catalog.find(item => item.anilistId === 1).malId = 150;
    await svc("sync-engine.service").runSync(made.userId);

    made.page.press("Synchronisation");
    await wait(made.page, "Matching issues (1)");
    made.page.press("Matching issues");
    await wait(made.page, "contradicts a match that was already saved");

    assert.match(made.page.text(), /Saved: AniList #1 is MyAnimeList #101/);
    assert.doesNotMatch(made.page.text(), /undefined/);
    assert.equal(made.page.control("It is "), null, "nothing to pick: the saved match was kept");
    assert.deepEqual(
        backend.db.prepare("SELECT anilist_id, mal_id FROM anime_mappings WHERE anilist_id = 1").get(),
        { anilist_id: 1, mal_id: 101 }
    );
});
