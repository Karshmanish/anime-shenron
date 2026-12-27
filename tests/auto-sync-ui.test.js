// What the website shows when an AUTOMATIC synchronisation did not finish, and the
// retry it offers (account.js autoSyncLines / retryAutoSync, backend.js
// sync.retryAutoSync). Driven through a fake DOM against the REAL Anime-Shenron
// backend over real HTTP. AniList and MyAnimeList are MOCKS: nothing here says
// how the real services behave. This is NOT a test in a real browser.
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

before(async () => { backend = await startBackend({ threeWay: true }); world = backend.world; });
after(async () => { await backend.stop(); });

beforeEach(() => {
    browser = newBrowser(backend);
    world.reset();
    world.hooks.length = 0;

    backend.db.prepare("DELETE FROM anime_mappings").run();
    backend.db.prepare("DELETE FROM sync_mapping_issues").run();
    backend.db.prepare("DELETE FROM sync_auto_failures").run();
    backend.db.prepare("DELETE FROM sync_schedule").run();

    for (let id = 1; id <= 5; id++) world.addAnime(id, 100 + id, `Anime ${id}`);
});

const svc = name => backend.services(name);
const SCRIPTS = ["backend.js", "library.js", "account.js"];

const wait = async (page, text, timeout = 6000) => {
    try {
        await until(() => page.text().includes(text), { timeout, label: `the menu to say "${text}"` });
    } catch (error) {
        throw new Error(`${error.message}. The menu says: "${page.text()}"`);
    }
};

async function member() {
    let page;

    const tab = browser.openTab({ scripts: SCRIPTS, setup: sandbox => { page = installPage(sandbox, {}); } });

    await tab.Backend.ready;
    page.open();
    page.press("Create account");
    page.fill([`auto_user_${++counter}`, "correct-horse", "correct-horse"]);
    page.submit();

    await until(() => tab.Backend.getUser() && tab.Library.status().loaded && !page.text().includes("Repeat password"),
        { timeout: 6000, label: "the menu after registering" });

    const userId = tab.Backend.getUser().id;
    const soon = new Date(Date.now() + 30 * 864e5).toISOString();

    svc("provider.service").saveProviderAccount(userId, {
        provider: "anilist", providerUserId: world.anilist.viewerId, username: world.anilist.name,
        accessToken: world.anilist.token, takeOver: true
    });
    svc("provider.service").saveProviderAccount(userId, {
        provider: "mal", providerUserId: world.mal.userId, username: world.mal.name,
        accessToken: world.mal.accessToken, refreshToken: world.mal.refreshToken,
        tokenExpiresAt: soon, refreshTokenExpiresAt: soon, takeOver: true
    });
    svc("sync-state.service").markProviderInitialized(userId, "anilist");
    svc("sync-state.service").markProviderInitialized(userId, "mal");

    return { tab, page, userId };
}

const record = (userId, failure, extra) =>
    svc("auto-sync-failure.service").recordAutoFailure(userId, failure, extra);

const failureOf = userId => svc("auto-sync-failure.service").getAutoSyncFailure(userId);

test("with no failure the Synchronisation page says nothing about automatic synchronisation", async () => {
    const { page } = await member();

    page.press("Synchronisation");
    await wait(page, "Connections");

    assert.ok(!/did not finish/.test(page.text()));
    assert.equal(page.control("Retry automatic sync"), null);
});

test("a request that was GIVEN UP is shown with its reason, and a Retry button", async () => {
    const { page, userId } = await member();

    record(userId,
        { category: "network", code: "unavailable", provider: "anilist", message: "AniList is unavailable (503)." },
        { state: "gave_up", attempts: 5 });

    page.press("Synchronisation");
    await wait(page, "Automatic synchronisation did not finish.");

    assert.match(page.text(), /AniList could not be reached/);
    assert.match(page.text(), /AniList is unavailable \(503\)/, "the server's own reason is shown");
    assert.match(page.text(), /stopped after 5 tries/);
    assert.match(page.text(), /Nothing in your lists was lost/);
    assert.ok(page.control("Retry automatic sync"));
});

test("pressing Retry asks the server, which runs it; the failure record is cleared when it works", async () => {
    const { tab, page, userId } = await member();

    svc("library.service").saveEntry(userId, { anilistId: 1, status: "WATCHING", score: null, progress: 2, title: "Anime 1" });
    record(userId,
        { category: "network", code: "unavailable", provider: "anilist", message: "AniList is unavailable (503)." },
        { state: "gave_up", attempts: 5 });

    page.press("Synchronisation");
    await wait(page, "Retry automatic sync");
    page.press("Retry automatic sync");

    await wait(page, "Another automatic synchronisation was scheduled.");

    assert.equal(browser.net.log.filter(r => r.path.endsWith("/auto-sync/retry")).length, 1);

    await until(() => failureOf(userId) === null && world.anilist.entries.has(1), { timeout: 8000, label: "the retry to run" });

    assert.equal((await tab.Backend.sync.status()).autoSync.lastFailure, null);
    assert.equal(world.mal.entries.get(101)?.num_episodes_watched, 2, "and the synchronisation really happened");
});

test("a request that is still retrying says when, and offers no button (it is already on its way)", async () => {
    const { page, userId } = await member();

    record(userId,
        { category: "rate_limit", code: "rate_limited", provider: "mal", message: "MyAnimeList is rate limiting requests." },
        { state: "retrying", attempts: 2, nextRetryAt: new Date(Date.now() + 120_000).toISOString() });

    page.press("Synchronisation");
    await wait(page, "Automatic synchronisation did not finish.");

    assert.match(page.text(), /MyAnimeList asked for a pause/);
    assert.match(page.text(), /Trying again after .* \(attempt 2\)/);
    assert.equal(page.control("Retry automatic sync"), null);
});

test("an expired login is explained and NOT offered a retry (it would only fail again); Reconnect is the way forward", async () => {
    const { page, userId } = await member();

    svc("provider.service").markAccountStatus(userId, "mal", "needs_reauth", "MyAnimeList login expired.");
    record(userId,
        { category: "auth", code: "auth_expired", provider: "mal", message: "MyAnimeList login expired." },
        { state: "blocked", attempts: 1 });

    page.press("Synchronisation");
    await wait(page, "Automatic synchronisation did not finish.");

    assert.match(page.text(), /MyAnimeList has to be connected again/);
    assert.equal(page.control("Retry automatic sync"), null);
    assert.ok(page.control("Reconnect MyAnimeList"));
});

test("an error that retrying cannot fix is shown as such, with a manual retry", async () => {
    const { page, userId } = await member();

    record(userId,
        { category: "permanent", code: "api_error", provider: "anilist", message: "AniList rejected the request." },
        { state: "blocked", attempts: 1 });

    page.press("Synchronisation");
    await wait(page, "Automatic synchronisation did not finish.");

    assert.match(page.text(), /will not fix by itself/);
    assert.ok(page.control("Retry automatic sync"));
});

test("a pending automatic synchronisation is mentioned", async () => {
    const { page, userId } = await member();

    backend.db.prepare("INSERT INTO sync_schedule (user_id, due_at) VALUES (?, ?)")
        .run(userId, new Date(Date.now() + 600_000).toISOString());

    page.press("Synchronisation");
    await wait(page, "An automatic synchronisation is waiting");
});

test("if the session ended meanwhile, Retry asks for a login instead of pretending", async () => {
    const { tab, page, userId } = await member();

    record(userId,
        { category: "network", code: "unavailable", provider: "anilist", message: "AniList is unavailable (503)." },
        { state: "gave_up", attempts: 5 });

    page.press("Synchronisation");
    await wait(page, "Retry automatic sync");

    backend.db.prepare("DELETE FROM user_sessions").run();
    page.press("Retry automatic sync");

    await until(() => !tab.Backend.getUser(), { timeout: 6000, label: "the session to be noticed as ended" });

    assert.equal(browser.net.log.filter(r => r.path.endsWith("/auto-sync/retry") && r.status === 202).length, 0, "nothing was scheduled");
});
