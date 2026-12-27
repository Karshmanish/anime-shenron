// account.js and library-bridge.js, driven through a fake DOM against the REAL
// Anime-Shenron backend over real HTTP. AniList is a mock.
//
//   SHENRON_SERVER_DIR=../server node --test tests/

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startBackend, newBrowser, until, sleep, serverAvailable, SERVER_DIR, MemoryStorage } = require("./helpers/harness");
const { installPage } = require("./helpers/fake-dom");

if (!serverAvailable()) {
    console.log(`SKIPPED: the backend was not found at ${SERVER_DIR}. Set SHENRON_SERVER_DIR.`);
    process.exit(0);
}

console.error = () => {};
console.warn = () => {};

let backend;
let browser;
let counter = 0;

const SCRIPTS = ["backend.js", "library.js", "account.js"];

before(async () => { backend = await startBackend(); });
after(async () => { await backend.stop(); });
beforeEach(() => { browser = newBrowser(backend); backend.fake.reset(); });

const svc = name => backend.services(name);
const wait = async (page, text, label, timeout = 6000) => {
    try {
        await until(() => page.text().includes(text), { timeout, label: label || `the menu to say "${text}"` });
    } catch (error) {
        throw new Error(`${error.message}. The menu says: "${page.text()}"`);
    }
};

/* A page with the profile button, account.js loaded. */
function ui(options = {}) {
    let page;

    const tab = browser.openTab({
        scripts: SCRIPTS,
        sessionStorage: options.sessionStorage,
        setup: sandbox => { page = installPage(sandbox, options); }
    });

    return { tab, page };
}

/* Registers through the real menu. */
async function registerViaMenu(name = `ui_user_${++counter}`, password = "correct-horse", options = {}) {
    const { tab, page } = ui(options);

    await tab.Backend.ready;
    page.open();
    page.press("Create account");
    page.fill([name, password, password]);
    page.submit();

    // Done when the server has logged us in, the list is loaded, and the form is gone.
    try {
        await until(() => tab.Backend.getUser() && tab.Library.status().loaded && !page.text().includes("Repeat password"),
            { timeout: 6000, label: "the menu after registering" });
    } catch (error) {
        let probe;

        try {
            const started = Date.now();
            const r = await fetch(`${backend.base}/api/auth/me`, { signal: AbortSignal.timeout(3000) });

            probe = `server answers ${r.status} in ${Date.now() - started}ms`;
        } catch (failure) {
            probe = `server does NOT answer (${failure.name})`;
        }

        throw new Error(`${error.message}. probe=${probe}. user=${JSON.stringify(tab.Backend.getUser())} state=${tab.Backend.getState()} library=${JSON.stringify(tab.Library.status())} lastRequests=${JSON.stringify(browser.net.log.slice(-3))} menu="${page.text().slice(0, 200)}"`);
    }

    return { tab, page, name, userId: tab.Backend.getUser().id };
}

/* An account that already has AniList connected (as the OAuth callback would leave it). */
async function connectedUser(options = {}) {
    const made = await registerViaMenu(undefined, undefined, options);

    svc("provider.service").saveProviderAccount(made.userId, {
        provider: "anilist", providerUserId: String(7000 + counter), username: "ani_user", accessToken: "token-abc"
    });

    return made;
}

const entry = (userId, id, status, score = null, progress = 0) =>
    svc("library.service").saveEntry(userId, { anilistId: id, status, score, progress });

/* An account whose AniList list was already synchronised: both sides hold the same
   anime, the connection is initialised, and the agreement is recorded by a REAL run
   (the same way the server records it). Later edits then count as changes. */
async function convergedUser(ids, status = "COMPLETED", options = {}) {
    const made = await connectedUser(options);

    svc("sync-state.service").markProviderInitialized(made.userId, "anilist");

    for (const id of ids) {
        entry(made.userId, id, status);
        backend.fake.set(id, status, null, 0);
    }

    const run = await svc("sync-engine.service").runSync(made.userId);

    assert.equal(run.status, "completed", JSON.stringify(run.failures));
    backend.fake.requests.length = 0;

    return made;
}


/* ==================================================
   1. LOGIN, REGISTRATION, LOGOUT
================================================== */

test("a guest sees Log in, Create account and the MyAnimeList import; AniList is not a login any more", async () => {
    const { tab, page } = ui();

    await tab.Backend.ready;
    page.open();

    assert.ok(page.control("Log in"));
    assert.ok(page.control("Create account"));
    assert.ok(page.control("Import from MyAnimeList"));
    assert.equal(page.control("Log in with AniList"), null);
    assert.match(page.text(), /Guest/);
});

test("registering through the menu creates the account, logs in, and the login survives a reload", async () => {
    const { tab, page, name } = await registerViaMenu();

    assert.match(page.text(), new RegExp(name));
    assert.match(page.navButton.getAttribute("aria-label"), new RegExp(name));
    assert.equal(browser.cookie("shenron_session").httpOnly, true);

    const everything = JSON.stringify([browser.local.dump(), tab.sessionStorage.dump()]);

    assert.equal(everything.includes(browser.cookie("shenron_session").value), false, "no token in any storage");

    const next = ui({ sessionStorage: tab.sessionStorage });

    await next.tab.Backend.ready;
    assert.match(next.page.navButton.getAttribute("aria-label"), new RegExp(name), "restored after reload");
});

test("two different passwords are caught before anything is sent", async () => {
    const { tab, page } = ui();

    await tab.Backend.ready;
    page.open();
    page.press("Create account");
    page.fill(["mismatch_user", "aaaaaaaa", "bbbbbbbb"]);
    browser.net.log.length = 0;
    page.submit();

    assert.match(page.text(), /not the same/);
    assert.equal(browser.net.log.filter(r => r.method === "POST").length, 0);
});

test("a wrong password shows the server's message and stays on the login form", async () => {
    const { name, tab, page } = await registerViaMenu();

    page.press("Log out");
    await wait(page, "Guest");

    page.press("Log in");
    page.fill([name, "wrong-password"]);
    page.submit();

    await wait(page, "Wrong username or password");
    assert.equal(tab.Backend.getState(), "guest");
    assert.ok(page.menu().querySelector("form"), "still on the form");
});

test("an unreachable server during login is explained, not hidden", async () => {
    const { tab, page } = ui();

    await tab.Backend.ready;
    page.open();
    page.press("Log in");
    page.fill(["someone", "correct-horse"]);
    browser.net.down = true;
    page.submit();

    await wait(page, "Could not reach the Anime-Shenron server", "the unreachable message");
});

test("logging out returns to the guest menu and the account's list leaves the page", async () => {
    const { tab, page, userId } = await registerViaMenu();

    entry(userId, 5, "WATCHING");
    await tab.Library.refresh();
    assert.equal(tab.Library.list().length, 1);

    page.press("Log out");
    await wait(page, "Guest");

    assert.equal(tab.Backend.getState(), "guest");
    assert.equal(tab.Library.list().length, 0);
    assert.equal(page.navButton.getAttribute("aria-label"), "Account menu");
});

test("a logout the server could not be told about leaves the user logged in, and says so", async () => {
    const { tab, page } = await registerViaMenu();

    browser.net.down = true;
    page.press("Log out");

    await wait(page, "You are still logged in");
    assert.equal(tab.Backend.getState(), "member");
});

test("logging out with unsaved changes asks first, and 'Log out anyway' really logs out", async () => {
    const { tab, page } = await registerViaMenu();
    const release = browser.hold(r => r.method === "POST" && /\/api\/library\/\d+$/.test(r.path));

    tab.Library.set({ id: 9, title: "x" }, "WATCHING");     // its save is held back
    await sleep(30);

    page.press("Log out");
    await wait(page, "not been saved", "the unsaved-changes warning", 9000);   // after the short wait for saves

    assert.equal(tab.Backend.getState(), "member", "not logged out yet");

    release();
    page.press("Log out anyway");
    await wait(page, "Guest");
    assert.equal(tab.Backend.getState(), "guest");
});

test("an expired login is explained and the login form opens; nothing of the old account stays", async () => {
    const { tab, page, userId } = await connectedUser();

    entry(userId, 5, "COMPLETED");
    await tab.Library.refresh();

    backend.db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);

    page.press("AniList");                                   // needs the server: it answers 401

    await wait(page, "Your login has ended", "the expired-login message");
    assert.equal(tab.Backend.getState(), "guest");
    assert.equal(tab.Library.list().length, 0);
});

test("switching accounts in one browser shows the new account and none of the old one's data", async () => {
    const first = await registerViaMenu("switch_one");

    entry(first.userId, 5, "WATCHING");
    await first.tab.Library.refresh();

    first.page.press("Log out");
    await wait(first.page, "Guest");

    first.page.press("Create account");
    first.page.fill(["switch_two", "correct-horse", "correct-horse"]);
    first.page.submit();
    await wait(first.page, "switch_two");

    assert.equal(first.tab.Library.list().length, 0);
    assert.match(first.page.text(), /0 anime in your account/);
});

test("the old browser-held AniList login is removed, and the page never talks to AniList itself", async () => {
    browser.local.setItem("animeShenronAccount", JSON.stringify({ provider: "anilist", name: "old", token: "OLD-SECRET-TOKEN" }));

    const { tab, page } = await registerViaMenu();

    page.press("AniList");
    await wait(page, "Connect AniList");

    assert.equal(browser.local.getItem("animeShenronAccount"), null, "the old token is gone");
    assert.equal(JSON.stringify(browser.local.dump()).includes("OLD-SECRET-TOKEN"), false);
    assert.deepEqual(browser.net.external, [], "no request from the page to anything but the Anime-Shenron server");
});


/* ==================================================
   2. ANILIST CONNECTION (OAuth runs on the server)
================================================== */

test("'Connect AniList' sends the browser to the provider, via the SERVER", async () => {
    const { tab, page, userId } = await registerViaMenu();

    page.press("AniList");
    await wait(page, "Connect AniList");
    page.press("Connect AniList");

    await until(() => page.navigations.length > 0, { label: "the navigation" });

    assert.ok(page.navigations[0].startsWith("https://anilist.co/api/v2/oauth/authorize?"), page.navigations[0]);
    assert.ok(new URL(page.navigations[0]).searchParams.get("state"));
    assert.ok(tab.sessionStorage.getItem("animeShenronAuthReturn"), "where to come back to is remembered");
});

test("the server's connect request answers with the address of AniList with a one-time state, and keeps the secret server-side", async () => {
    const { userId } = await registerViaMenu();

    const headers = { Cookie: `shenron_session=${encodeURIComponent(browser.cookie("shenron_session").value)}`, Origin: "http://127.0.0.1:5500" };
    const { csrfToken } = await (await fetch(`${backend.base}/api/providers/${userId}/csrf-token`, { headers })).json();
    const response = await fetch(`${backend.base}/api/providers/anilist/connect/${userId}`, {
        method: "POST",
        headers: { ...headers, "X-CSRF-Token": csrfToken }
    });

    assert.equal(response.status, 200);

    const target = new URL((await response.json()).authorizationUrl);

    assert.equal(target.origin + target.pathname, "https://anilist.co/api/v2/oauth/authorize");
    assert.equal(target.searchParams.get("client_id"), "12345");
    assert.equal(target.searchParams.get("response_type"), "code");
    assert.equal(target.searchParams.has("client_secret"), false, "the client secret never leaves the server");
    // The server keeps the one-time state in an HttpOnly cookie (and its database), not in the address.
    assert.match(response.headers.getSetCookie().join(";"), /anilist_oauth_state=.*HttpOnly/i);
});

/* What the OAuth callback leaves behind when AniList returned no state. */
for (const [button, connected] of [['Yes, connect "held_user"', true], ["No, do not connect", false]]) {
    test(`coming back with ?anilist=confirm shows the account; "${button}" is respected`, async () => {
        const first = await registerViaMenu();
        const sessions = require(require("node:path").join(SERVER_DIR, "config", "database"))
            .prepare("SELECT token_hash FROM user_sessions WHERE user_id = ?").all(first.userId);

        assert.equal(sessions.length, 1);
        svc("pending-connection.service").savePending(first.userId, "anilist", sessions[0].token_hash, {
            providerUserId: "4242", username: "held_user", accessToken: "token-held"
        });

        const { page, tab } = ui({ sessionStorage: first.tab.sessionStorage, search: "?anilist=confirm" });

        await tab.Backend.ready;
        await wait(page, "to your Anime-Shenron account?");
        assert.match(page.text(), /held_user/);
        assert.ok(!svc("provider.service").getProviderAccount(first.userId, "anilist"), "nothing is connected yet");

        page.press(button);
        await wait(page, connected ? "AniList is connected." : "Nothing was connected.");
        assert.equal(Boolean(svc("provider.service").getProviderAccount(first.userId, "anilist")), connected);
    });
}

test("coming back with ?anilist=connected opens the AniList panel with a confirmation", async () => {
    const first = await connectedUser();
    const { page, tab } = ui({ sessionStorage: first.tab.sessionStorage, search: "?anilist=connected" });

    await tab.Backend.ready;
    await wait(page, "AniList is connected.");

    assert.ok(page.isOpen());
    assert.match(page.text(), /Connected as ani_user/);
    assert.equal(page.control("Import from AniList") !== null, true);
    assert.equal(tab.window.location.search, "", "?anilist= is removed from the address");
});

test("the result is carried back to the page the user came from", async () => {
    const first = await connectedUser();

    first.tab.sessionStorage.setItem("animeShenronAuthReturn", "http://127.0.0.1:5500/browse.html?view=library");

    const landing = ui({ sessionStorage: first.tab.sessionStorage, search: "?anilist=connected" });

    await landing.tab.Backend.ready;
    await until(() => landing.page.navigations.length > 0, { label: "the redirect" });

    assert.equal(landing.page.navigations[0], "http://127.0.0.1:5500/browse.html?view=library");
    assert.equal(landing.tab.sessionStorage.getItem("animeShenronOAuthResult"), "connected");

    const final = ui({ sessionStorage: first.tab.sessionStorage });

    await final.tab.Backend.ready;
    await wait(final.page, "AniList is connected.");
});

for (const [result, text] of [
    ["denied", /cancelled/i],
    ["invalid", /expired or was already used/i],
    ["already-connected", /already connected to another/i],
    ["error", /failed/i]
]) {
    test(`a failed AniList connection (${result}) is explained and nothing is connected`, async () => {
        const first = await registerViaMenu();
        const { page, tab } = ui({ sessionStorage: first.tab.sessionStorage, search: `?anilist=${result}` });

        await tab.Backend.ready;
        await until(() => page.isOpen(), { label: "the menu to open" });

        assert.match(page.text(), text);
        assert.ok(!svc("provider.service").getProviderAccount(first.userId, "anilist"), "nothing was connected");
    });
}

test("an AniList login that finishes after the session ended asks for a login instead of guessing", async () => {
    const { page, tab } = ui({ search: "?anilist=connected" });

    await tab.Backend.ready;
    await until(() => page.isOpen());

    assert.match(page.text(), /Log in to continue/);
});

test("disconnecting asks first, keeps the Anime-Shenron list, and reconnecting is offered", async () => {
    const { tab, page, userId } = await connectedUser();

    entry(userId, 5, "WATCHING");
    await tab.Library.refresh();

    page.press("AniList");
    await wait(page, "Connected as ani_user");
    page.press("Disconnect AniList");
    await wait(page, "Anime-Shenron forgets the AniList connection");
    page.press("Disconnect AniList");
    await wait(page, "AniList is disconnected");

    assert.ok(page.control("Connect AniList"), "can connect again");
    assert.ok(!svc("provider.service").getProviderAccount(userId, "anilist"), "the connection is gone");
    assert.equal(tab.Library.list().length, 1, "the list was not touched");
});

test("an expired AniList connection shows 'reconnect' and offers nothing that would fail", async () => {
    const { page, userId } = await connectedUser();

    backend.db.prepare("UPDATE provider_accounts SET token_expires_at = ? WHERE user_id = ?").run(new Date(Date.now() - 864e5).toISOString(), userId);

    page.press("AniList");
    await wait(page, "has expired");

    assert.ok(page.control("Reconnect AniList"));
    assert.equal(page.control("Review changes"), null);
    assert.equal(page.control("Import from AniList"), null);
});

test("when AniList rejects the token during a sync, the user is told to reconnect and nothing changed", async () => {
    const { tab, page, userId } = await connectedUser();

    entry(userId, 5, "WATCHING");
    await tab.Library.refresh();
    backend.fake.answer401 = true;

    page.press("AniList");
    await wait(page, "Connected as ani_user");
    page.press("Review changes");

    await wait(page, "connection has expired");
    assert.ok(page.control("Reconnect AniList"));
    assert.equal(backend.fake.mutations().length, 0);
    assert.equal(svc("provider.service").getProviderAccount(userId, "anilist").auth_status, "reauth_required");
});


/* ==================================================
   3. THE FIRST IMPORT FROM ANILIST
================================================== */

test("the first import shows what is on AniList, lets the user choose, adds only those, and writes nothing to AniList", async () => {
    const { tab, page, userId } = await connectedUser();

    backend.fake.set(31, "COMPLETED", 8, 12);
    backend.fake.set(32, "WATCHING", null, 3);
    backend.fake.set(33, "PLAN_TO_WATCH", null, 0);
    backend.fake.remote.get(32).status = "REPEATING";        // AniList's own status

    page.press("AniList");
    await wait(page, "Connected as ani_user");
    page.press("Import from AniList");
    await wait(page, "3 anime on AniList");

    assert.equal(page.checkboxes().length, 3);
    assert.match(page.text(), /Repeating on AniList\. It is saved here as Watching\./, "REPEATING is not hidden");

    page.toggle(page.checkboxes()[2]);                         // leave one out
    assert.ok(page.control("Add 2 selected"));

    page.press("Add 2 selected");
    await wait(page, "2 added to your account");

    assert.equal(svc("library.service").getLibrary(userId).length, 2);
    assert.equal(tab.Library.list().length, 2, "the page's list was read again");
    assert.equal(backend.fake.mutations().length, 0, "AniList was only read");
    await until(() => tab.Library.get(31)?.title === "Anime 31", { label: "titles" });
});

test("nothing new on AniList says so, and offers the review when the lists differ", async () => {
    const { tab, page, userId } = await connectedUser();

    entry(userId, 41, "WATCHING");
    await tab.Library.refresh();

    page.press("AniList");
    await wait(page, "Connected as ani_user");
    page.press("Import from AniList");
    await wait(page, "Nothing new to import from AniList");

    assert.ok(page.control("Review changes"));
});


/* ==================================================
   4. PREVIEW, APPROVAL, REJECTION
================================================== */

async function previewReady() {
    const made = await connectedUser();

    entry(made.userId, 10, "COMPLETED", 9, 12);          // only here
    backend.fake.set(11, "WATCHING", 7, 4);               // only on AniList

    await made.tab.Library.refresh();

    made.page.press("AniList");
    await wait(made.page, "Connected as ani_user");
    made.page.press("Review changes");
    await wait(made.page, "Will be changed when you approve");

    return made;
}

test("the preview shows additions on each side before anything happens", async () => {
    const { page } = await previewReady();

    assert.match(page.text(), /Add to AniList: Anime #10|Add to AniList: Anime 10/);
    assert.match(page.text(), /Add to Anime-Shenron: Anime 11/);
    assert.match(page.text(), /1 added to AniList · 1 added here/);
    assert.equal(backend.fake.mutations().length, 0, "nothing written yet");
    assert.ok(page.control("Approve and synchronise"));
    assert.ok(page.control("Cancel preview"));
});

test("approving synchronises both ways and shows the result; the library is read again", async () => {
    const { tab, page, userId } = await previewReady();

    page.press("Approve and synchronise");
    await wait(page, "Synchronisation completed.");

    assert.equal(backend.fake.remote.has(10), true, "added on AniList");
    assert.ok(svc("library.service").getLibrary(userId).find(r => r.anilist_id === 11), "added here");
    await until(() => tab.Library.get(11), { label: "the list to be read again" });
});

test("a preview can only be approved once: a second click sends nothing", async () => {
    const { page } = await previewReady();
    const approve = page.control("Approve and synchronise");

    approve.click();
    approve.click();

    await wait(page, "Synchronisation completed.");

    assert.equal(browser.net.log.filter(r => /\/approve$/.test(r.path)).length, 1);
    assert.equal(backend.fake.saves(10).length, 1);
});

test("cancelling a preview changes nothing and the preview cannot be used afterwards", async () => {
    const { page, userId } = await previewReady();

    page.press("Cancel preview");
    await wait(page, "Preview cancelled");

    assert.equal(backend.fake.mutations().length, 0);
    assert.equal(backend.db.prepare("SELECT status FROM sync_previews WHERE user_id = ? ORDER BY created_at DESC LIMIT 1").get(userId).status, "rejected");
});

test("a sync that partly fails is reported as errors, never as success, and says what failed", async () => {
    const made = await connectedUser();

    entry(made.userId, 51, "COMPLETED");
    entry(made.userId, 52, "COMPLETED");
    backend.fake.failMediaIds.add(52);

    await made.tab.Library.refresh();
    made.page.press("AniList");
    await wait(made.page, "Connected as ani_user");
    made.page.press("Review changes");
    await wait(made.page, "Will be changed when you approve");
    made.page.press("Approve and synchronise");

    await wait(made.page, "Finished with errors");

    assert.match(made.page.text(), /Failed \(1\)/);
    assert.doesNotMatch(made.page.text(), /Synchronisation completed/);
    assert.ok(made.page.control("Review changes again"));
    assert.equal(svc("baseline.service").getBaseline(made.userId).some(b => b.anilistId === 52), false, "the failed one is not recorded as synchronised");
});

test("a preview that went out of date is refused with a way to make a new one", async () => {
    const { tab, page, userId } = await previewReady();

    entry(userId, 99, "DROPPED");                            // the library changes after the preview

    page.press("Approve and synchronise");
    await wait(page, "changed since this preview");

    assert.ok(page.control("Create a new preview"));
    assert.equal(backend.fake.mutations().length, 0);
});

test("held-back removals are shown separately and need a deliberate tick", async () => {
    const made = await convergedUser([1, 2, 3]);

    // Two of three removed here: more than half, so the removals are held back.
    svc("library.service").removeEntry(made.userId, 1);
    svc("library.service").removeEntry(made.userId, 2);

    await made.tab.Library.refresh();
    made.page.press("AniList");
    await wait(made.page, "Connected as ani_user");
    made.page.press("Review changes");
    await wait(made.page, "Held back (not done unless you ask)");

    assert.equal(made.page.checkboxes().length, 1);
    assert.match(made.page.text(), /2 held back/);

    made.page.press("Approve and synchronise");
    await wait(made.page, "Synchronisation completed.");
    assert.equal(svc("library.service").getLibrary(made.userId).length, 1, "the two removed here stay removed here");
    assert.equal(backend.fake.remote.has(1) && backend.fake.remote.has(2), true, "not removed from AniList without the tick");
    assert.equal(backend.fake.deletes().length, 0);
});


/* ==================================================
   5. CONFLICTS AND HISTORY
================================================== */

async function conflictReady() {
    const made = await convergedUser([61], "PLAN_TO_WATCH");

    // Both sides now change the status, to different values.
    entry(made.userId, 61, "WATCHING", null, 3);
    backend.fake.set(61, "COMPLETED", null, 3);
    backend.fake.requests.length = 0;

    await made.tab.Library.refresh();
    made.page.press("AniList");
    await wait(made.page, "Connected as ani_user");
    made.page.press("Review changes");
    await wait(made.page, "Conflicts: nothing changes until you choose");

    // Approving records the conflict (nothing is overwritten); then the person chooses.
    made.page.press("Approve and synchronise");
    await wait(made.page, "waiting for your choice");
    made.page.press("Resolve conflicts");
    await wait(made.page, "Keep Anime-Shenron");

    return made;
}

test("a conflict shows both values and choosing one applies it; nothing is overwritten before that", async () => {
    const { page, userId } = await conflictReady();

    assert.match(page.text(), /Keep Anime-Shenron: Watching/);
    assert.match(page.text(), /Keep AniList: Completed/);
    assert.equal(backend.fake.mutations().length, 0);

    page.press("Keep Anime-Shenron");
    await wait(page, "No conflicts");

    assert.equal(backend.fake.remote.get(61).status, "CURRENT");
    assert.equal(svc("library.service").getLibrary(userId)[0].status, "WATCHING");
});

test("keeping AniList's value changes Anime-Shenron, and AniList keeps the value it already had", async () => {
    const { page, tab } = await conflictReady();

    page.press("Keep AniList");
    await wait(page, "No conflicts");

    // The server writes the chosen value to every platform in the conflict (a repeat of what AniList holds).
    assert.ok(backend.fake.saves(61).every(r => r.variables.status === "COMPLETED"), "AniList is only ever sent its own value");
    assert.equal(backend.fake.remote.get(61).status, "COMPLETED");
    await until(() => tab.Library.get(61)?.status === "COMPLETED", { label: "the list to follow" });
});

test("a conflict that was already settled elsewhere is refused with an explanation, and nothing changes", async () => {
    const { page, userId } = await conflictReady();

    // The same conflict is settled from another tab/device before this button is pressed.
    const { id } = backend.db.prepare("SELECT id FROM sync_conflicts WHERE user_id = ? AND status = 'pending'").get(userId);

    await svc("conflict-resolution.service").resolveConflict(userId, id, "anilist");
    backend.fake.requests.length = 0;

    page.press("Keep Anime-Shenron");
    await wait(page, "changed since this conflict was found");

    assert.ok(page.control("Review conflicts again"));
    assert.equal(backend.fake.mutations().length, 0);
    assert.equal(backend.fake.remote.get(61).status, "COMPLETED", "the earlier choice stands");
});

test("the synchronisation history lists what ran and how it ended", async () => {
    const { page } = await previewReady();

    page.press("Approve and synchronise");
    await wait(page, "Synchronisation completed.");
    page.press("Done");

    page.open();
    page.press("AniList");
    await wait(page, "Synchronisation history");
    page.press("Synchronisation history");
    await wait(page, "completed");

    assert.match(page.text(), /\d+ changed, \d+ in conflict/);
});


/* ==================================================
   6. THE BROWSER'S OLD LIST
================================================== */

function legacy(entries) {
    browser.local.setItem("animeShenronLibrary", JSON.stringify({
        version: 1,
        items: Object.fromEntries(entries.map(e => [e.id, { title: `Old ${e.id}`, image: "", rating: null, addedAt: 1, updatedAt: 2, ...e }]))
    }));
}

test("after logging in, the old browser list is offered, and uploaded only when the user agrees", async () => {
    legacy([{ id: 71, status: "COMPLETED", rating: 8 }, { id: 72, status: "WATCHING" }]);

    const { page, userId } = await registerViaMenu();

    await wait(page, "This browser has 2 anime saved from before accounts");
    assert.equal(svc("library.service").getLibrary(userId).length, 0, "offered, not uploaded");

    page.press("Add them to my account");
    await wait(page, "2 added to your account");

    assert.equal(svc("library.service").getLibrary(userId).length, 2);
    assert.ok(browser.local.getItem("animeShenronLibrary"), "the browser copy is still there");

    page.press("Remove the copy from this browser");
    assert.equal(browser.local.getItem("animeShenronLibrary"), null);
});

test("'Not now' keeps the offer in the menu and uploads nothing", async () => {
    legacy([{ id: 73, status: "COMPLETED" }]);

    const { page, userId } = await registerViaMenu();

    await wait(page, "This browser has 1 anime");
    page.press("Not now");

    assert.ok(page.control("Add this browser's saved list (1)"));
    assert.equal(svc("library.service").getLibrary(userId).length, 0);
});

test("the old list is never offered to, or uploaded for, an account that already took it", async () => {
    legacy([{ id: 74, status: "COMPLETED" }]);

    const first = await registerViaMenu("mig_one");

    await wait(first.page, "This browser has 1 anime");
    first.page.press("Add them to my account");
    await wait(first.page, "1 added to your account");

    first.page.press("Keep it");
    first.page.press("Log out");
    await wait(first.page, "Guest");

    first.page.press("Log in");
    first.page.fill(["mig_one", "correct-horse"]);
    first.page.submit();
    await wait(first.page, "Anime-Shenron account");

    assert.equal(first.page.control("Add this browser's saved list"), null, "already done for this account");
});


/* ==================================================
   7. PASSWORD AND DELETING THE ACCOUNT
================================================== */

test("changing the password works, checks the confirmation, and the old password stops working", async () => {
    const { page, name, tab } = await registerViaMenu();

    page.press("Change password");
    page.fill(["correct-horse", "new-password-1", "different"]);
    page.submit();
    await wait(page, "not the same");

    page.fill(["correct-horse", "new-password-1", "new-password-1"]);
    page.submit();
    await wait(page, "Password changed");

    await tab.Backend.logout();
    await assert.rejects(tab.Backend.login(name, "correct-horse"));
    await tab.Backend.login(name, "new-password-1");
});

test("a wrong current password is reported and changes nothing", async () => {
    const { page } = await registerViaMenu();

    page.press("Change password");
    page.fill(["not-my-password", "new-password-1", "new-password-1"]);
    page.submit();

    await wait(page, "Current password is wrong");
});

test("deleting the account needs the password, removes it from the server, and returns to guest", async () => {
    const { page, tab, userId } = await registerViaMenu();

    page.press("Delete account");
    page.fill(["wrong-password"]);
    page.submit();
    await sleep(150);
    assert.ok(backend.db.prepare("SELECT id FROM users WHERE id = ?").get(userId), "a wrong password deletes nothing");

    page.fill(["correct-horse"]);
    page.submit();
    await wait(page, "Your account was deleted.");

    assert.equal(backend.db.prepare("SELECT id FROM users WHERE id = ?").get(userId), undefined);
    assert.equal(tab.Backend.getState(), "guest");
});


/* ==================================================
   8. THE LIBRARY BRIDGE (the 'Add to list' picker)
================================================== */

function bridgeTab({ member = false } = {}) {
    let page;

    const statuses = [];
    const labels = [];

    const tab = browser.openTab({
        scripts: ["backend.js", "library.js"],
        setup: sandbox => {
            page = installPage(sandbox);

            const dialog = page.body;
            const actions = new (require("./helpers/fake-dom").FakeElement)("div", page.doc);
            const button = new (require("./helpers/fake-dom").FakeElement)("button", page.doc);

            actions.className = "ad-actions";
            button.setAttribute("data-ref", "addButton");
            actions.append(button);
            dialog.append(actions);

            const original = sandbox.document.querySelector;

            sandbox.document.querySelector = selector => {
                if (selector === 'dialog.anime-details[open]') return dialog;
                if (selector === '.anime-details [data-ref="addButton"]') return button;
                return original(selector);
            };

            sandbox.AnimeDetails = { setAddLabel: text => labels.push(text), setStatus: text => statuses.push(text) };
        }
    });

    return { tab, page, statuses, labels, open: anime => {
        tab.document.dispatchEvent(new tab.window.CustomEvent("animeshenron:details-opened", { detail: anime }));
    }, pick: async (anime, label) => {
        tab.document.dispatchEvent(new tab.window.CustomEvent("animeshenron:add-to-list", { detail: anime, cancelable: true }));
        const chip = page.body.findAll(n => n.tag === "BUTTON" && n.textContent.trim() === label)[0];
        chip.click();
    } };
}

async function loadBridge(env) {
    const vm = require("vm");
    const fs = require("fs");
    const path = require("path");

    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "js", "library-bridge.js"), "utf8"), env.tab.ctx, { filename: "library-bridge.js" });
}

test("the bridge saves through the library, shows 'Saving...' then the real outcome, and never talks to AniList", async () => {
    const env = bridgeTab();

    await env.tab.Backend.ready;
    await env.tab.Backend.register("bridge_user", "correct-horse");
    await until(() => env.tab.Library.status().loaded);
    await loadBridge(env);

    const anime = { id: 81, title: "Eighty-one", image: "i" };

    env.open(anime);
    await env.pick(anime, "Watching");
    await until(() => env.statuses.includes("Added to Watching.") && env.statuses.indexOf("Saving...") >= 0 && env.statuses.lastIndexOf("Added to Watching.") > env.statuses.indexOf("Saving..."), { label: "the real outcome" });

    const row = svc("library.service").getLibrary(env.tab.Backend.getUser().id).find(r => r.anilist_id === 81);

    assert.equal(row.status, "WATCHING");
    assert.deepEqual(browser.net.external, []);
    assert.equal(backend.fake.requests.length, 0, "AniList was not contacted by anything");
});

test("when the server cannot save, the bridge says so and the button goes back", async () => {
    const env = bridgeTab();

    await env.tab.Backend.ready;
    await env.tab.Backend.register("bridge_fail", "correct-horse");
    await until(() => env.tab.Library.status().loaded);
    await loadBridge(env);

    const anime = { id: 82, title: "Eighty-two", image: "" };

    env.open(anime);
    browser.net.down = true;
    await env.pick(anime, "Completed");

    await until(() => env.statuses.some(s => /nothing was saved/i.test(s)), { timeout: 6000, label: "the failure message" });

    assert.equal(env.tab.Library.get(82), null);
    assert.equal(env.labels[env.labels.length - 1], "Add to list", "the button reads 'Add to list' again");
});

test("as a guest the bridge still saves in the browser", async () => {
    const env = bridgeTab();

    await env.tab.Backend.ready;
    await loadBridge(env);

    const anime = { id: 83, title: "Eighty-three", image: "" };

    env.open(anime);
    await env.pick(anime, "Plan to watch");

    assert.equal(env.tab.Library.get(83).status, "PLAN_TO_WATCH");
    assert.ok(JSON.parse(browser.local.getItem("animeShenronLibrary")).items[83]);
    await until(() => env.statuses.includes("Added to Plan to watch."));
});

test("no script of the site writes to AniList directly any more", () => {
    const fs = require("fs");
    const path = require("path");
    const dir = path.join(__dirname, "..", "js");

    for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".js"))) {
        const code = fs.readFileSync(path.join(dir, file), "utf8");

        assert.equal(/updateAniListEntry|SaveMediaListEntry|DeleteMediaListEntry/.test(code), false, `${file} still writes to AniList`);
        assert.equal(/oauth\/authorize/.test(code), false, `${file} still starts a browser-side AniList login`);
        assert.equal(/Authorization:\s*`?Bearer/.test(code), false, `${file} sends a bearer token`);
    }
});
