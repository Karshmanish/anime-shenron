// The website's backend client (backend.js) and library (library.js), tested
// against the REAL Anime-Shenron backend over real HTTP. AniList is a mock.
//
//   SHENRON_SERVER_DIR=../server node --test tests/
//
// (needs the hardened server project and its dependencies installed there)

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { startBackend, newBrowser, until, sleep, serverAvailable, SERVER_DIR, ORIGIN } = require("./helpers/harness");

if (!serverAvailable()) {
    console.log(`SKIPPED: the backend was not found at ${SERVER_DIR}. Set SHENRON_SERVER_DIR.`);
    process.exit(0);
}

console.error = () => {};
console.warn = () => {};

let backend;
let browser;
let counter = 0;

const SCRIPTS = ["backend.js", "library.js"];

before(async () => { backend = await startBackend(); });
after(async () => { await backend.stop(); });
beforeEach(() => { browser = newBrowser(backend); backend.fake.reset(); });

const serverRows = userId => backend.services("library.service").getLibrary(userId);
const serverRow = (userId, id) => serverRows(userId).find(row => row.anilist_id === id);
const postsToLibrary = () => browser.net.log.filter(r => r.method === "POST" && /\/api\/library\/\d+$/.test(r.path));
const libraryPost = r => r.method === "POST" && /\/api\/library\/\d+$/.test(r.path);
const libraryGet = r => r.method === "GET" && /\/api\/library\/\d+$/.test(r.path);

/* A tab with a freshly registered, logged-in account whose list is loaded. */
async function memberTab(options = {}) {
    counter += 1;

    const tab = browser.openTab({ scripts: SCRIPTS, ...options });

    await tab.Backend.ready;
    await tab.Backend.register(`site_user_${counter}`, "correct-horse");
    await until(() => tab.Library.status().loaded, { label: "the account's list to load" });

    return { tab, userId: tab.Backend.getUser().id, username: `site_user_${counter}` };
}

function legacyList(browserLocal, entries) {
    browserLocal.setItem("animeShenronLibrary", JSON.stringify({
        version: 1,
        items: Object.fromEntries(entries.map(e => [e.id, { addedAt: 1000, updatedAt: 2000, title: `Old ${e.id}`, image: "", rating: null, ...e }]))
    }));
}


/* ==================================================
   1. LOGIN STATE AND THE SESSION COOKIE
================================================== */

test("the login survives a page reload, and the session token is never visible to scripts", async () => {
    const { tab, userId } = await memberTab();

    const cookie = browser.cookie("shenron_session");

    assert.ok(cookie, "the server set the session cookie");
    assert.equal(cookie.httpOnly, true, "HttpOnly: scripts cannot read it");

    const next = tab.reload();

    await next.Backend.ready;

    assert.equal(next.Backend.getState(), "member");
    assert.equal(next.Backend.getUser().id, userId);

    // The token is not in any storage, ever.
    const everything = JSON.stringify([browser.local.dump(), tab.sessionStorage.dump(), next.sessionStorage.dump()]);

    assert.equal(everything.includes(cookie.value), false);
    assert.ok(!Object.keys(browser.local.dump()).some(key => /token|session$/i.test(key)));
});

test("a wrong password is reported without ending a login, and the server's message is shown", async () => {
    const { tab, username } = await memberTab();

    await tab.Backend.logout();

    await assert.rejects(tab.Backend.login(username, "wrong-password"), error => {
        assert.equal(error.status, 401);
        assert.match(tab.Backend.explain(error), /wrong username or password/i);
        return true;
    });

    assert.equal(tab.Backend.getState(), "guest");
});

test("registering a taken name and a too-short password are explained", async () => {
    const { tab, username } = await memberTab();

    await tab.Backend.logout();

    await assert.rejects(tab.Backend.register(username, "correct-horse"), error => error.status === 409);
    await assert.rejects(tab.Backend.register("fresh_name", "short"), error => error.status === 400 && /8 to 128/.test(error.message));
});

test("the website is allowed by CORS with credentials, another website is refused", async () => {
    const allowed = await fetch(`${backend.base}/api/auth/me`, { headers: { Origin: ORIGIN } });

    assert.equal(allowed.headers.get("access-control-allow-origin"), ORIGIN);
    assert.equal(allowed.headers.get("access-control-allow-credentials"), "true");

    const refused = await fetch(`${backend.base}/api/auth/login`, {
        method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}"
    });

    assert.equal(refused.status, 403);
});


/* ==================================================
   2. SAVING: ADD, STATUS, SCORE, DELETE
================================================== */

test("add, change status, rate and remove are saved on the server, and reported only after the server said so", async () => {
    const { tab, userId } = await memberTab();

    const entry = tab.Library.set({ id: 11, title: "Eleven", image: "https://img/11.jpg" }, "WATCHING");

    assert.equal(entry.status, "WATCHING", "shown at once");
    assert.equal(serverRow(userId, 11), undefined, "but not yet claimed as saved");

    assert.equal((await tab.Library.whenSaved(11)).ok, true);
    assert.equal(serverRow(userId, 11).status, "WATCHING");

    tab.Library.set({ id: 11, title: "Eleven" }, "COMPLETED");
    tab.Library.setRating(11, 9);
    await tab.Library.whenSaved(11);

    const row = serverRow(userId, 11);

    assert.equal(row.status, "COMPLETED");
    assert.equal(row.score, 9);
    assert.equal(tab.Library.get(11).rating, 9);

    tab.Library.setRating(11, null);
    await tab.Library.whenSaved(11);
    assert.equal(serverRow(userId, 11).score, null);

    assert.equal(tab.Library.remove(11), true);
    await tab.Library.whenSaved(11);
    assert.equal(serverRow(userId, 11), undefined);
    assert.equal(tab.Library.get(11), null);
});

test("saving never loses what the page does not know: progress, dates and a decimal score survive a status change", async () => {
    const { tab, userId } = await memberTab();

    // AniList-style data written by the server side (as a sync or import would).
    backend.services("library.service").saveEntry(userId, {
        anilistId: 21, status: "WATCHING", score: 8.5, progress: 7, startedAt: "2024-03-01", completedAt: null
    });

    await tab.Library.refresh();

    assert.equal(tab.Library.get(21).rating, 9, "8.5 is shown as a whole number");
    assert.equal(tab.Library.get(21).progress, 7);

    tab.Library.set({ id: 21, title: "Twenty-one" }, "ON_HOLD");
    await tab.Library.whenSaved(21);

    const row = serverRow(userId, 21);

    assert.equal(row.status, "ON_HOLD");
    assert.equal(row.progress, 7, "progress is not reset");
    assert.equal(row.score, 8.5, "the exact score is not rounded away");
    assert.equal(row.started_at, "2024-03-01");

    tab.Library.setRating(21, 6);          // a real change by the user
    await tab.Library.whenSaved(21);
    assert.equal(serverRow(userId, 21).score, 6);
});

test("a status the page cannot save is refused before anything is sent", async () => {
    const { tab } = await memberTab();

    browser.net.log.length = 0;

    assert.equal(tab.Library.set({ id: 5 }, "NOPE"), null);
    assert.equal(tab.Library.set({ id: "abc" }, "WATCHING"), null);
    assert.equal(tab.Library.setRating(5, 3), null, "rating an anime that is not listed");
    assert.equal(postsToLibrary().length, 0);
});


/* ==================================================
   3. FAILURES ARE NEVER REPORTED AS SAVES
================================================== */

test("network failure: the change is undone, the error is reported, and nothing is claimed as saved", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 31, title: "Thirty-one" }, "WATCHING");
    await tab.Library.whenSaved(31);

    tab.events.length = 0;
    browser.net.down = true;

    const optimistic = tab.Library.set({ id: 31, title: "Thirty-one" }, "DROPPED");

    assert.equal(optimistic.status, "DROPPED");

    const outcome = await tab.Library.whenSaved(31);

    assert.equal(outcome.ok, false);
    assert.equal(outcome.kind, "network");
    assert.match(outcome.message, /nothing was saved/i);
    assert.equal(tab.Library.get(31).status, "WATCHING", "back to what the server holds");
    assert.equal(serverRow(userId, 31).status, "WATCHING");
    assert.ok(tab.eventsOf("animeshenron:library-error").some(e => e.kind === "network"));
    assert.ok(tab.eventsOf("animeshenron:library-changed").some(e => e.source === "rollback"), "pages are told to redraw");
    assert.equal(postsToLibrary().filter(r => r.status === "network-error").length, 3, "tried 3 times, then gave up");
});

test("a new anime that could not be saved disappears again", async () => {
    const { tab, userId } = await memberTab();

    browser.net.down = true;

    tab.Library.set({ id: 41, title: "Forty-one" }, "PLAN_TO_WATCH");

    assert.equal((await tab.Library.whenSaved(41)).ok, false);
    assert.equal(tab.Library.get(41), null);
    assert.equal(serverRow(userId, 41), undefined);
});

test("a delete that fails brings the anime back", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 51, title: "Fifty-one" }, "COMPLETED");
    await tab.Library.whenSaved(51);

    browser.net.down = true;

    assert.equal(tab.Library.remove(51), true);
    assert.equal(tab.Library.get(51), null, "gone from the screen at once");
    assert.equal((await tab.Library.whenSaved(51)).ok, false);
    assert.equal(tab.Library.get(51).status, "COMPLETED", "restored");
    assert.ok(serverRow(userId, 51));
});

test("the server refusing a save (400) is also undone", async () => {
    const { tab } = await memberTab();

    browser.net.rewrite = request => (libraryPost(request)
        ? { ok: false, status: 400, headers: { get: () => null, getSetCookie: () => [] }, json: async () => ({ success: false, message: "Invalid anime status." }) }
        : null);

    tab.Library.set({ id: 61, title: "Sixty-one" }, "WATCHING");

    const outcome = await tab.Library.whenSaved(61);

    assert.equal(outcome.ok, false);
    assert.equal(outcome.message, "Invalid anime status.");
    assert.equal(tab.Library.get(61), null);
});

test("a save that fails must not undo a NEWER change made while it was running", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 71, title: "Seventy-one" }, "WATCHING");
    await tab.Library.whenSaved(71);

    // The next save is held, then answered with a refusal.
    const release = browser.hold(libraryPost);
    let refusals = 1;

    browser.net.rewrite = request => {
        if (libraryPost(request) && refusals > 0) {
            refusals -= 1;
            return { ok: false, status: 400, headers: { get: () => null, getSetCookie: () => [] }, json: async () => ({ success: false, message: "refused once" }) };
        }

        return null;
    };

    tab.Library.set({ id: 71, title: "Seventy-one" }, "COMPLETED");     // in flight (held)
    await sleep(30);
    tab.Library.setRating(71, 8);                                       // newer change while it runs

    release();

    const outcome = await tab.Library.whenSaved(71);

    await tab.Library.idle();

    assert.equal(outcome.ok, true, "the newer save carried everything");
    assert.equal(tab.Library.get(71).status, "COMPLETED", "the newer state was not rolled back");
    assert.equal(tab.Library.get(71).rating, 8);
    assert.equal(serverRow(userId, 71).status, "COMPLETED");
    assert.equal(serverRow(userId, 71).score, 8);
});


/* ==================================================
   4. SIMULTANEOUS EDITS AND STALE ANSWERS
================================================== */

test("quick edits to one anime end with the latest state on the server, in order, as few saves as possible", async () => {
    const { tab, userId } = await memberTab();

    const release = browser.hold(libraryPost);

    tab.Library.set({ id: 81, title: "Eighty-one" }, "WATCHING");       // goes out (held)
    await sleep(30);
    tab.Library.set({ id: 81, title: "Eighty-one" }, "ON_HOLD");        // waits
    tab.Library.set({ id: 81, title: "Eighty-one" }, "COMPLETED");      // replaces the waiting one
    tab.Library.setRating(81, 10);                                      // joins it

    release();
    await tab.Library.idle();

    assert.equal(serverRow(userId, 81).status, "COMPLETED");
    assert.equal(serverRow(userId, 81).score, 10);
    assert.equal(postsToLibrary().length, 2, "the three waiting edits became one save");
});

test("an older answer from the server never overwrites a newer local edit", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 91, title: "Ninety-one" }, "WATCHING");
    await tab.Library.whenSaved(91);

    // The server answers the list request now (it says WATCHING) but the answer arrives late.
    const deliver = browser.holdResponse(libraryGet);
    const reading = tab.Library.refresh();

    await sleep(50);

    tab.Library.set({ id: 91, title: "Ninety-one" }, "COMPLETED");      // the user edits meanwhile
    await tab.Library.whenSaved(91);

    deliver();
    await reading;

    assert.equal(tab.Library.get(91).status, "COMPLETED", "the stale answer was ignored");
    assert.equal(serverRow(userId, 91).status, "COMPLETED");
});

test("an anime removed here while an older list is on its way is not brought back", async () => {
    const { tab } = await memberTab();

    tab.Library.set({ id: 92, title: "Ninety-two" }, "WATCHING");
    await tab.Library.whenSaved(92);

    const deliver = browser.holdResponse(libraryGet);
    const reading = tab.Library.refresh();

    await sleep(50);
    tab.Library.remove(92);
    await tab.Library.whenSaved(92);

    deliver();
    await reading;

    assert.equal(tab.Library.get(92), null);
});

test("reading the list again never saves anything (no loops)", async () => {
    const { tab, userId } = await memberTab();

    backend.services("library.service").saveEntry(userId, { anilistId: 101, status: "COMPLETED", score: 7, progress: 3 });

    browser.net.log.length = 0;

    await tab.Library.refresh();
    await tab.Library.refresh();
    await sleep(100);

    assert.ok(tab.Library.get(101), "the server's anime arrived");
    assert.equal(postsToLibrary().length, 0, "reading is not saving");
    assert.equal(browser.net.log.filter(r => r.method !== "GET").length, 0);
});

test("an anime removed on the server (for example by a synchronisation) leaves the page", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 102, title: "x" }, "WATCHING");
    await tab.Library.whenSaved(102);

    backend.services("library.service").removeEntry(userId, 102);
    await tab.Library.refresh();

    assert.equal(tab.Library.get(102), null);
});


/* ==================================================
   5. LOGOUT, SESSION EXPIRY, ACCOUNT SWITCHING
================================================== */

test("logout removes the account's list from the page and the tab's cache; the next account sees none of it", async () => {
    const first = await memberTab();

    first.tab.Library.set({ id: 111, title: "One-eleven" }, "COMPLETED");
    await first.tab.Library.whenSaved(111);

    const cacheKey = Object.keys(first.tab.sessionStorage.dump()).find(key => key.startsWith("animeShenronMemberCache:"));

    assert.ok(cacheKey, "the tab keeps a copy while logged in");

    await first.tab.Backend.logout();

    assert.equal(first.tab.Library.status().mode, "guest");
    assert.equal(first.tab.Library.list().length, 0, "nothing of the account is shown");
    assert.equal(first.tab.sessionStorage.getItem(cacheKey), null, "the copy is gone");

    await first.tab.Backend.register("second_person", "correct-horse");
    await until(() => first.tab.Library.status().loaded);

    assert.equal(first.tab.Library.list().length, 0, "another account does not see the first one's anime");
    assert.equal(first.tab.Library.get(111), null);

    // and the first account's anime is still safely on the server
    assert.equal(serverRow(first.userId, 111).status, "COMPLETED");
});

test("a save that was already on its way when the user logged out does not touch the next account", async () => {
    const first = await memberTab();
    const deliver = browser.holdResponse(libraryPost);

    first.tab.Library.set({ id: 121, title: "x" }, "WATCHING");     // reaches the server; the answer is held
    await until(() => serverRow(first.userId, 121), { label: "the save to reach the server" });

    await first.tab.Backend.logout();
    await first.tab.Backend.register("someone_else", "correct-horse");
    await until(() => first.tab.Library.status().loaded);

    deliver();
    await sleep(50);

    assert.equal(first.tab.Library.get(121), null, "the late answer was dropped");
    assert.equal(first.tab.Library.list().length, 0);
    assert.equal(serverRow(first.tab.Backend.getUser().id, 121), undefined);
    assert.ok(serverRow(first.userId, 121), "and nothing was lost for the first account");
});

test("an expired login ends the session cleanly: guest mode, a session event, and no false 'saved'", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 131, title: "x" }, "WATCHING");
    await tab.Library.whenSaved(131);

    backend.db.prepare("DELETE FROM user_sessions WHERE user_id = ?").run(userId);   // the server forgets the login
    tab.events.length = 0;

    tab.Library.set({ id: 131, title: "x" }, "COMPLETED");

    const outcome = await tab.Library.whenSaved(131);

    assert.equal(outcome.ok, false);
    assert.equal(tab.Backend.getState(), "guest");
    assert.equal(tab.Library.status().mode, "guest");
    assert.ok(tab.eventsOf("animeshenron:session-changed").some(e => e.reason === "expired"));
    assert.equal(tab.Library.get(131), null, "the account's anime are no longer shown");
    assert.equal(serverRow(userId, 131).status, "WATCHING", "the unsaved change did not reach the server");
});

test("each account has its own history; logging out does not show it to anyone else", async () => {
    const first = await memberTab();

    first.tab.Library.recordView({ id: 141, title: "Seen by one", image: "" });
    assert.equal(first.tab.Library.getHistory().length, 1);

    await first.tab.Backend.logout();
    assert.equal(first.tab.Library.getHistory().length, 0, "a guest does not see it");

    await first.tab.Backend.register("history_two", "correct-horse");
    assert.equal(first.tab.Library.getHistory().length, 0, "nor does the next account");

    await first.tab.Backend.logout();
    await first.tab.Backend.login(first.username, "correct-horse");
    assert.equal(first.tab.Library.getHistory().length, 1, "the first account gets its own back");
});


/* ==================================================
   6. START-UP STATES
================================================== */

test("while the login is being checked, a logged-in user sees their cached list, never the guest list", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 151, title: "Cached" }, "WATCHING");
    await tab.Library.whenSaved(151);

    legacyList(browser.local, [{ id: 999, status: "DROPPED" }]);     // the browser's old guest list

    const release = browser.hold(r => r.path === "/api/auth/me");
    const next = tab.reload();

    assert.equal(next.Library.status().mode, "loading");
    assert.deepEqual(next.Library.list().map(e => e.id), [151], "the cached account list, not the guest one");
    assert.equal(next.Library.set({ id: 5, title: "x" }, "WATCHING"), null, "no changes until the server is known");

    release();
    await until(() => next.Library.status().loaded);

    assert.equal(next.Library.status().mode, "member");
    assert.equal(next.Library.status().userId, userId);
});

test("a cached list is only trusted for the account the server confirms", async () => {
    const { tab } = await memberTab();

    tab.Library.set({ id: 161, title: "Mine" }, "WATCHING");
    await tab.Library.whenSaved(161);

    // Someone else's login is now what the server sees (the cookie belongs to another account).
    const other = await backend.services("auth.service").registerUser("cookie_owner", "correct-horse");
    const { token } = backend.services("auth.service").createSession(other.id);

    browser.jar.set("shenron_session", { value: token, httpOnly: true, expires: null });

    const next = tab.reload();

    await until(() => next.Library.status().loaded);

    assert.equal(next.Library.status().userId, other.id);
    assert.equal(next.Library.get(161), null, "the earlier account's cached anime is not shown");
});

test("server out of reach for a logged-in user: the list can be read, not changed, and it recovers", async () => {
    const { tab } = await memberTab();

    tab.Library.set({ id: 171, title: "Offline" }, "WATCHING");
    await tab.Library.whenSaved(171);

    browser.net.down = true;

    const next = tab.reload();

    await next.Backend.ready;

    assert.equal(next.Library.status().mode, "unavailable");
    assert.equal(next.Library.get(171).status, "WATCHING", "readable from the tab's copy");
    assert.equal(next.Library.set({ id: 171, title: "Offline" }, "DROPPED"), null, "but not changeable");
    assert.match(next.Library.lastError().message, /could not reach/i);

    browser.net.down = false;
    await next.Backend.recheck();
    await until(() => next.Library.status().loaded);

    assert.equal(next.Library.status().mode, "member");
});

test("a guest with the server down still has a working local list", async () => {
    browser.net.down = true;

    const tab = browser.openTab({ scripts: SCRIPTS });

    await tab.Backend.ready;

    assert.equal(tab.Library.status().mode, "guest");
    assert.equal(tab.Library.set({ id: 181, title: "Local" }, "WATCHING").status, "WATCHING");
    assert.ok(JSON.parse(browser.local.getItem("animeShenronLibrary")).items[181], "saved in this browser, as before");
    assert.equal(tab.Library.remove(181), true);
});


/* ==================================================
   7. TITLES AND PICTURES
================================================== */

test("anime that only the server knows get their titles looked up once and remembered", async () => {
    const { tab, userId } = await memberTab();

    backend.services("library.service").saveEntries(userId, [
        { anilistId: 191, status: "COMPLETED", score: 8 },
        { anilistId: 192, status: "WATCHING" }
    ], {});

    await tab.Library.refresh();
    await until(() => tab.Library.get(191)?.title, { label: "titles to arrive" });

    assert.equal(tab.Library.get(191).title, "Anime 191");
    assert.equal(tab.titleCalls.length, 1);
    assert.deepEqual(tab.titleCalls[0].sort(), [191, 192]);

    const next = tab.reload();

    await until(() => next.Library.status().loaded);
    assert.equal(next.Library.get(191).title, "Anime 191", "from the shared title cache");
    assert.equal(next.titleCalls.length, 0, "no second lookup");
});


/* ==================================================
   8. OTHER TABS
================================================== */

test("a change saved in one tab shows up in another tab of the same browser", async () => {
    const { tab } = await memberTab();
    const other = browser.openTab({ scripts: SCRIPTS });

    await other.Backend.ready;
    await until(() => other.Library.status().loaded);

    tab.Library.set({ id: 201, title: "Shared" }, "COMPLETED");
    await tab.Library.whenSaved(201);

    await until(() => other.Library.get(201), { label: "the other tab to notice" });

    assert.equal(other.Library.get(201).status, "COMPLETED");
    assert.ok(other.eventsOf("animeshenron:library-changed").some(e => e.source === "server"));
});

test("logging out in one tab logs the others out too (the server is asked)", async () => {
    const { tab } = await memberTab();
    const other = browser.openTab({ scripts: SCRIPTS });

    await other.Backend.ready;
    assert.equal(other.Backend.getState(), "member");

    await tab.Backend.logout();

    // the first tab's hint change reaches the other tab as a storage event
    await until(() => other.Backend.getState() === "guest", { label: "the other tab to notice the logout" });
    assert.equal(other.Library.status().mode, "guest");
});


/* ==================================================
   9. IMPORTING A LIST (for example from MyAnimeList)
================================================== */

test("an imported list is saved in one request per 500, merged, and keeps progress of anime already in the account", async () => {
    const { tab, userId } = await memberTab();

    backend.services("library.service").saveEntry(userId, { anilistId: 301, status: "WATCHING", score: null, progress: 4 });
    await tab.Library.refresh();

    const result = tab.Library.importEntries([
        { id: 301, title: "Old", status: "COMPLETED", rating: 9 },
        { id: 302, title: "New", status: "PLAN_TO_WATCH" },
        { id: 303, title: "Bad", status: "NOT_A_STATUS" }
    ]);

    assert.deepEqual({ added: result.added, updated: result.updated }, { added: 1, updated: 1 });

    await tab.Library.idle();

    assert.equal(serverRow(userId, 301).status, "COMPLETED");
    assert.equal(serverRow(userId, 301).progress, 4, "progress was kept");
    assert.equal(serverRow(userId, 301).score, 9);
    assert.equal(serverRow(userId, 302).status, "PLAN_TO_WATCH");
    assert.equal(serverRow(userId, 303), undefined);
});

test("importing with 'replace' is refused for an account (it would delete the account's list)", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.set({ id: 311, title: "Keep me" }, "WATCHING");
    await tab.Library.whenSaved(311);

    assert.equal(tab.Library.importEntries([{ id: 312, status: "WATCHING" }], { replace: true }), null);
    assert.match(tab.Library.lastError().message, /replac/i);
    assert.ok(serverRow(userId, 311));
    assert.equal(serverRow(userId, 312), undefined);
});

test("a failed import is undone for what the server did not take", async () => {
    const { tab, userId } = await memberTab();

    browser.net.down = true;

    tab.Library.importEntries([{ id: 321, title: "a", status: "WATCHING" }, { id: 322, title: "b", status: "COMPLETED" }]);

    assert.equal(tab.Library.list().length, 2, "shown at once");

    await tab.Library.idle();

    assert.equal(tab.Library.list().length, 0);
    assert.equal(serverRows(userId).length, 0);
});


/* ==================================================
   10. MIGRATING THE BROWSER'S OLD LIST
================================================== */

test("the old browser list is never uploaded by itself, to any account", async () => {
    legacyList(browser.local, [{ id: 401, status: "COMPLETED", rating: 8 }, { id: 402, status: "WATCHING" }]);

    const first = await memberTab();

    assert.equal(first.tab.Library.legacy().count, 2, "it is offered");
    assert.equal(serverRows(first.userId).length, 0, "but not uploaded");

    await first.tab.Backend.logout();
    const second = await memberTab();

    assert.equal(serverRows(second.userId).length, 0, "nor into a second account");
    assert.equal(first.tab.Library.list().length, 0);
});

test("migration uploads only what the account does not have, keeps the browser copy, and is safe to repeat", async () => {
    legacyList(browser.local, [
        { id: 411, status: "WATCHING", rating: 5, title: "Old 411" },
        { id: 412, status: "COMPLETED", rating: 9 },
        { id: 413, status: "DROPPED" }
    ]);

    const { tab, userId } = await memberTab();

    // The account already has 411, with different data. The account wins.
    backend.services("library.service").saveEntry(userId, { anilistId: 411, status: "COMPLETED", score: 10, progress: 12 });
    await tab.Library.refresh();

    tab.Library.recordView({ id: 7, title: "x" });
    browser.local.setItem("animeShenronHistory", JSON.stringify([{ id: 99, title: "Browser history", image: "", viewedAt: 5000 }]));

    const result = await tab.Library.migrateLegacy();

    assert.equal(result.ok, true);
    assert.equal(result.total, 3);
    assert.equal(result.uploaded, 2);
    assert.equal(result.alreadyThere, 1);

    assert.equal(serverRow(userId, 411).status, "COMPLETED", "the account's entry was not overwritten");
    assert.equal(serverRow(userId, 411).score, 10);
    assert.equal(serverRow(userId, 412).score, 9);
    assert.equal(serverRow(userId, 413).status, "DROPPED");
    assert.equal(serverRows(userId).length, 3);

    assert.ok(browser.local.getItem("animeShenronLibrary"), "the browser copy is still there");
    assert.equal(tab.Library.legacy().migrated, true, "recorded as done");
    assert.ok(tab.Library.getHistory().some(h => h.id === 99), "the viewing history came along");
    assert.equal(tab.Library.get(412).title, "Old 412", "titles came from the browser copy");

    const again = await tab.Library.migrateLegacy();

    assert.equal(again.ok, true);
    assert.equal(again.uploaded, 0, "nothing is added twice");
    assert.equal(serverRows(userId).length, 3);

    // Only on request, and only after success, the browser copy is removed.
    assert.equal(tab.Library.clearLegacy(), true);
    assert.equal(browser.local.getItem("animeShenronLibrary"), null);
});

test("a migration that fails halfway marks nothing as done, removes nothing, and finishes on a second try without duplicates", async () => {
    const entries = Array.from({ length: 600 }, (_, i) => ({ id: 1000 + i, status: "PLAN_TO_WATCH" }));

    legacyList(browser.local, entries);

    const { tab, userId } = await memberTab();

    let bulkCalls = 0;

    browser.net.rewrite = request => {
        if (request.method === "POST" && /\/bulk$/.test(request.path)) {
            bulkCalls += 1;

            if (bulkCalls === 2) {
                return { ok: false, status: 400, headers: { get: () => null, getSetCookie: () => [] }, json: async () => ({ success: false, message: "second chunk refused" }) };
            }
        }

        return null;
    };

    const failed = await tab.Library.migrateLegacy();

    assert.equal(failed.ok, false);
    assert.equal(failed.uploaded, 500, "the first chunk went through");
    assert.equal(tab.Library.legacy().migrated, false, "not marked as done");
    assert.equal(tab.Library.legacy().count, 600, "the browser copy is untouched");
    assert.equal(tab.Library.clearLegacy(), false, "and cannot be removed yet");
    assert.equal(serverRows(userId).length, 500);

    browser.net.rewrite = null;

    const second = await tab.Library.migrateLegacy();

    assert.equal(second.ok, true);
    assert.equal(second.uploaded, 100);
    assert.equal(serverRows(userId).length, 600, "no duplicates");
});

test("migration refuses to run before the account's list is known", async () => {
    legacyList(browser.local, [{ id: 421, status: "WATCHING" }]);

    const { tab } = await memberTab();
    const release = browser.hold(r => r.path === "/api/auth/me");
    const next = tab.reload();

    const result = await next.Library.migrateLegacy();

    assert.equal(result.ok, false);
    assert.equal(result.kind, "not-ready");

    release();
});

test("deleting an account also removes its history and migration record from this browser", async () => {
    const { tab, userId } = await memberTab();

    tab.Library.recordView({ id: 431, title: "x" });
    assert.ok(browser.local.getItem(`animeShenronHistory:u${userId}`));

    await tab.Backend.deleteAccount("correct-horse");

    assert.equal(browser.local.getItem(`animeShenronHistory:u${userId}`), null);
    assert.equal(tab.Library.status().mode, "guest");
});


/* ==================================================
   11. GUESTS: NOTHING CHANGED
================================================== */

test("a guest's list works exactly as before: localStorage, events, ratings, import and other tabs", async () => {
    const tab = browser.openTab({ scripts: SCRIPTS });

    await tab.Backend.ready;

    assert.equal(tab.Library.status().mode, "guest");

    const added = tab.Library.set({ id: 501, title: "Local", image: "i" }, "WATCHING");

    assert.equal(added.status, "WATCHING");
    assert.equal(tab.Library.setRating(501, 7).rating, 7);
    assert.equal(tab.Library.counts().WATCHING, 1);
    const imported = tab.Library.importEntries([{ id: 502, title: "Imp", status: "COMPLETED", rating: 3 }]);

    assert.deepEqual([imported.added, imported.updated, imported.total], [1, 0, 2]);
    assert.equal(tab.Library.importEntries([{ id: 503, status: "DROPPED" }], { replace: true }).total, 1);
    assert.equal(tab.Library.remove(503), true);
    assert.equal(browser.net.log.length > 0, true, "the session check was made");
    assert.equal(postsToLibrary().length, 0, "but the library was never sent to the server");
    assert.ok(tab.eventsOf("animeshenron:library-changed").length >= 4);

    const other = browser.openTab({ scripts: SCRIPTS });

    await other.Backend.ready;
    tab.Library.set({ id: 504, title: "Two tabs" }, "ON_HOLD");
    await until(() => other.Library.get(504), { label: "the other tab to notice" });
});


/* ==================================================
   12. HOW MUCH A PAGE ASKS THE SERVER
================================================== */

test("opening a page of a logged-in user asks the server twice (who, and the list) and writes nothing; idle tabs stay quiet", async () => {
    const { tab } = await memberTab();
    const other = tab.reload();

    browser.net.log.length = 0;

    await until(() => other.Library.status().loaded);
    await sleep(400);

    assert.deepEqual(browser.net.log.map(r => `${r.method} ${r.path.replace(/\d+/g, "N")}`), ["GET /api/auth/me", "GET /api/library/N"]);

    // Two tabs of one browser must not keep asking each other to check the login.
    const second = browser.openTab({ scripts: SCRIPTS });

    await second.Backend.ready;
    await until(() => second.Library.status().loaded);

    browser.net.log.length = 0;
    await sleep(600);

    assert.equal(browser.net.log.length, 0, "nothing is sent while nobody does anything");
});


/* ==================================================
   13. A MALFORMED LIST ANSWER IS NEVER "AN EMPTY LIST"
   The server answers { success: true, count, library: [...] }. Anything that is
   not that must leave the list on the page, the tab's copy and the "loaded"
   state exactly as they were, and be reported like any other failed load.
================================================== */

const answerWith = (body, status = 200) => request => (libraryGet(request)
    ? { ok: status >= 200 && status < 300, status, headers: { get: () => null, getSetCookie: () => [] }, json: async () => body }
    : null);

const cacheKeyOf = tab => Object.keys(tab.sessionStorage.dump()).find(key => key.startsWith("animeShenronMemberCache:"));

/* A logged-in tab whose list (two anime) has been loaded and cached. */
async function tabWithTwoAnime() {
    const made = await memberTab();

    made.tab.Library.set({ id: 901, title: "Nine-oh-one" }, "WATCHING");
    made.tab.Library.set({ id: 902, title: "Nine-oh-two" }, "COMPLETED");
    await made.tab.Library.idle();

    assert.equal(made.tab.Library.list().length, 2);

    made.cacheKey = cacheKeyOf(made.tab);
    made.cacheBefore = made.tab.sessionStorage.getItem(made.cacheKey);
    made.tab.events.length = 0;

    return made;
}

function assertUntouched({ tab, cacheKey, cacheBefore }, label) {
    assert.deepEqual(tab.Library.list().map(e => e.id).sort(), [901, 902], `${label}: the anime are still listed`);
    assert.equal(tab.sessionStorage.getItem(cacheKey), cacheBefore, `${label}: the tab's copy was not touched`);
    assert.equal(tab.Library.status().loaded, true, `${label}: still loaded from the earlier good answer`);
}

const MALFORMED = [
    ["a missing 'library' property", { success: true, count: 0 }],
    ["library set to null", { success: true, count: 0, library: null }],
    ["library set to an object instead of an array", { success: true, count: 0, library: {} }],
    ["library set to a string", { success: true, library: "nothing" }],
    ["an answer that does not say success", { library: [] }],
    ["an answer that says success: false", { success: false, count: 0, library: [] }],
    ["a count that does not match the rows (an incomplete list)", { success: true, count: 5, library: [] }],
    ["a row without an anime id", { success: true, count: 1, library: [{ status: "WATCHING", score: null, progress: 0 }] }],
    ["a row whose anime id is not a whole number", { success: true, count: 1, library: [{ anilist_id: "901", status: "WATCHING" }] }],
    ["an empty object", {}],
    ["a JSON list instead of an object", []]
];

for (const [name, body] of MALFORMED) {
    test(`malformed list answer (${name}) changes nothing and is reported`, async () => {
        const made = await tabWithTwoAnime();
        const { tab } = made;

        browser.net.rewrite = answerWith(body);

        const result = await tab.Library.refresh();

        assert.equal(result.ok, false, "the load is reported as failed");
        assertUntouched(made, name);

        const reported = tab.eventsOf("animeshenron:library-error").find(e => e.action === "load");

        assert.ok(reported, "an error event was fired");
        assert.equal(reported.kind, "load");
        assert.equal(reported.malformed, true);
        assert.match(tab.Library.lastError().message, /could not be used.*not changed/i);

        // The page is still fully usable, and the next good answer is applied normally.
        browser.net.rewrite = null;

        tab.Library.set({ id: 903, title: "Nine-oh-three" }, "PLAN_TO_WATCH");
        assert.equal((await tab.Library.whenSaved(903)).ok, true, "saving still works");

        await tab.Library.refresh();
        assert.deepEqual(tab.Library.list().map(e => e.id).sort(), [901, 902, 903]);
    });
}

test("a JSON null body is a failed load, not an empty list", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith(null);

    assert.equal((await made.tab.Library.refresh()).ok, false);
    assertUntouched(made, "null body");
});

test("a page whose FIRST list answer is malformed keeps its cached list, is not 'loaded', and cannot be changed", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith({ success: true, count: 0, library: null });

    const next = made.tab.reload();

    await until(() => next.eventsOf("animeshenron:library-error").some(e => e.malformed), { label: "the malformed answer to be reported" });

    assert.equal(next.Library.status().loaded, false, "not marked as loaded");
    assert.deepEqual(next.Library.list().map(e => e.id).sort(), [901, 902], "the cached list is still shown");
    assert.equal(next.sessionStorage.getItem(made.cacheKey), made.cacheBefore, "and the cache is untouched");
    assert.equal(next.Library.set({ id: 904, title: "x" }, "WATCHING"), null, "nothing can be saved on top of an unknown list");

    browser.net.rewrite = null;
    await next.Library.refresh();

    assert.equal(next.Library.status().loaded, true);
    assert.equal(next.Library.list().length, 2);
});

test("a malformed FIRST answer for a tab with no cache is not turned into a loaded, empty library", async () => {
    const { tab } = await memberTab();

    browser.net.rewrite = answerWith({ success: true });

    const fresh = browser.openTab({ scripts: SCRIPTS });          // a new tab: no cached list

    await fresh.Backend.ready;
    await until(() => fresh.eventsOf("animeshenron:library-error").some(e => e.malformed), { label: "the malformed answer to be reported" });

    assert.equal(fresh.Library.status().mode, "member");
    assert.equal(fresh.Library.status().loaded, false, "an unreadable answer is not 'an empty library, loaded'");
    assert.equal(fresh.Library.set({ id: 905, title: "x" }, "WATCHING"), null);

    browser.net.rewrite = null;
    await fresh.Library.refresh();
    assert.equal(fresh.Library.status().loaded, true);
});

test("a genuinely empty library (a valid answer with an empty array) still loads as empty", async () => {
    const { tab } = await memberTab();                 // a brand-new account: its list really is empty

    assert.equal(tab.Library.status().loaded, true);
    assert.equal(tab.Library.list().length, 0);
    assert.equal(tab.eventsOf("animeshenron:library-error").some(e => e.action === "load"), false, "no error for a valid empty list");

    tab.Library.set({ id: 906, title: "x" }, "WATCHING");
    assert.equal((await tab.Library.whenSaved(906)).ok, true, "and it can be added to");
});

test("a valid empty answer DOES clear anime that were really removed on the server", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith({ success: true, count: 0, library: [] });

    const result = await made.tab.Library.refresh();

    assert.equal(result.ok, true);
    assert.equal(made.tab.Library.list().length, 0, "a real empty list is applied");
    assert.equal(made.tab.Library.status().loaded, true);
    assert.deepEqual(JSON.parse(made.tab.sessionStorage.getItem(made.cacheKey)).items, {}, "and the tab's copy follows");
});

test("an unreadable row leaves that anime alone instead of deleting it", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith({
        success: true,
        count: 2,
        library: [
            { anilist_id: 901, status: "A_STATUS_FROM_THE_FUTURE", score: null, progress: 0 },
            { anilist_id: 902, status: "DROPPED", score: 4, progress: 2, created_at: "2026-01-01 00:00:00", updated_at: "2026-01-02 00:00:00" }
        ]
    });

    const result = await made.tab.Library.refresh();

    assert.equal(result.ok, true);
    assert.equal(made.tab.Library.get(901).status, "WATCHING", "the anime this page cannot read is still listed, as it was");
    assert.equal(made.tab.Library.get(902).status, "DROPPED", "the readable one was updated");
});

const FAILED_RESPONSES = [
    ["a server error (500)", answerWith({ success: false, message: "Failed to retrieve library." }, 500)],
    ["a refusal (400)", answerWith({ success: false, message: "Invalid user ID." }, 400)],
    ["an answer that is not JSON", request => (libraryGet(request)
        ? { ok: true, status: 200, headers: { get: () => null, getSetCookie: () => [] }, json: async () => { throw new SyntaxError("Unexpected token <"); } }
        : null)]
];

for (const [name, rewrite] of FAILED_RESPONSES) {
    test(`a failed list answer after a good one (${name}) keeps the loaded list`, async () => {
        const made = await tabWithTwoAnime();

        browser.net.rewrite = rewrite;

        const result = await made.tab.Library.refresh();

        assert.equal(result.ok, false);
        assertUntouched(made, name);
        assert.ok(made.tab.eventsOf("animeshenron:library-error").some(e => e.action === "load"), "reported");
    });
}

test("a dropped connection after a good load keeps the loaded list", async () => {
    const made = await tabWithTwoAnime();

    browser.net.down = true;

    const result = await made.tab.Library.refresh();

    assert.equal(result.ok, false);
    assertUntouched(made, "network down");
    assert.ok(made.tab.eventsOf("animeshenron:library-error").some(e => e.kind === "network"));
});


/* ==================================================
   14. STRICT CHECKS OF THE LIST ANSWER: count, score, progress, timestamps
   A real row is
     { id, user_id, anilist_id, status, score, progress, started_at, completed_at, created_at, updated_at }
   and the answer is { success: true, count: <rows>, library: [rows] }.
   One bad field anywhere refuses the WHOLE answer: nothing from it is applied, not even
   the good rows, and the list, the tab's copy and the loaded state stay as they were.
================================================== */

const goodRow = (anilistId, over = {}) => ({
    id: anilistId, user_id: 1, anilist_id: anilistId, status: "WATCHING", score: 7, progress: 3,
    started_at: null, completed_at: null, created_at: "2026-01-01 10:00:00", updated_at: "2026-01-02 10:00:00", ...over
});

const without = (row, ...keys) => { const copy = { ...row }; keys.forEach(key => delete copy[key]); return copy; };
const answerOf = (rows, count = rows.length) => ({ success: true, count, library: rows });

/* Row 901 is valid AND changed (it would become PLAN_TO_WATCH); row 902 is the damaged one. */
const withDamagedSecondRow = damaged => answerOf([goodRow(901, { status: "PLAN_TO_WATCH" }), damaged]);

const STRICT_CASES = [
    // --- count
    ["a missing count", { success: true, library: [goodRow(901, { status: "PLAN_TO_WATCH" }), goodRow(902, { status: "COMPLETED" })] }],
    ["a negative count", answerOf([goodRow(901), goodRow(902)], -1)],
    ["a fractional count", answerOf([goodRow(901), goodRow(902)], 2.5)],
    ["a count that is a string", answerOf([goodRow(901), goodRow(902)], "2")],
    ["a count that is null", answerOf([goodRow(901), goodRow(902)], null)],
    ["a count larger than the rows (a cut-off list)", answerOf([goodRow(901), goodRow(902)], 3)],
    ["a count smaller than the rows", answerOf([goodRow(901), goodRow(902)], 1)],

    // --- progress
    ["a missing progress", withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "progress"))],
    ["a null progress", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", progress: null }))],
    ["a negative progress", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", progress: -1 }))],
    ["a fractional progress", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", progress: 2.5 }))],
    ["a progress that is a string", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", progress: "3" }))],

    // --- score
    ["a missing score", withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "score"))],
    ["a score that is a string", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", score: "8" }))],
    ["a score above 10", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", score: 10.5 }))],
    ["a score below 0", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", score: -0.5 }))],
    ["a score that is a boolean", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", score: true }))],
    ["a score that is an object", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", score: {} }))],

    // --- timestamps
    ["a missing created_at", withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "created_at"))],
    ["a missing updated_at", withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "updated_at"))],
    ["both timestamps missing", withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "created_at", "updated_at"))],
    ["an empty created_at", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", created_at: "" }))],
    ["a null updated_at", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", updated_at: null }))],
    ["a timestamp that is a number", withDamagedSecondRow(goodRow(902, { status: "COMPLETED", created_at: 1700000000 }))],

    // --- identity and status of a row
    ["a row without a status", withDamagedSecondRow(without(goodRow(902), "status"))],
    ["a row whose status is not text", withDamagedSecondRow(goodRow(902, { status: 5 }))],
    ["an anime id of 0", withDamagedSecondRow(goodRow(902, { anilist_id: 0 }))],
    ["a negative anime id", withDamagedSecondRow(goodRow(902, { anilist_id: -902 }))],
    ["a row that is null", withDamagedSecondRow(null)],
    ["a row that is an array", withDamagedSecondRow([])]
];

for (const [name, body] of STRICT_CASES) {
    test(`strict answer check: ${name} refuses the whole answer`, async () => {
        const made = await tabWithTwoAnime();
        const { tab } = made;

        browser.net.rewrite = answerWith(body);

        const result = await tab.Library.refresh();

        assert.equal(result.ok, false, "reported as a failed load");

        // Nothing advanced, not even the valid row that was changed in the same answer.
        assertUntouched(made, name);
        assert.equal(tab.Library.get(901).status, "WATCHING", "the good row of a bad answer was not applied");
        assert.equal(tab.Library.get(902).status, "COMPLETED");

        const reported = tab.eventsOf("animeshenron:library-error").find(e => e.action === "load");

        assert.ok(reported && reported.malformed === true, "reported as an unusable answer");
        assert.match(tab.Library.lastError().message, /could not be used.*not changed/i);

        // The very next good answer is applied normally.
        browser.net.rewrite = null;

        assert.equal((await tab.Library.refresh()).ok, true);
        assert.deepEqual(tab.Library.list().map(e => e.id).sort(), [901, 902]);
    });
}

test("strict answer check: a first load with a bad count or bad row stays 'not loaded' and keeps the cache", async () => {
    const made = await tabWithTwoAnime();

    for (const body of [
        { success: true, library: [goodRow(901), goodRow(902)] },                                  // no count
        withDamagedSecondRow(without(goodRow(902, { status: "COMPLETED" }), "progress"))           // missing progress
    ]) {
        browser.net.rewrite = answerWith(body);

        const next = made.tab.reload();

        await until(() => next.eventsOf("animeshenron:library-error").some(e => e.malformed), { label: "the refusal" });

        assert.equal(next.Library.status().loaded, false);
        assert.deepEqual(next.Library.list().map(e => e.id).sort(), [901, 902], "the cached list is still shown");
        assert.equal(next.sessionStorage.getItem(made.cacheKey), made.cacheBefore, "the cache was not touched");
        assert.equal(next.Library.set({ id: 950, title: "x" }, "WATCHING"), null);
    }
});

test("strict answer check: every valid edge value is still accepted (scores 0, 10, 8.5 and null; progress 0 and large)", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith(answerOf([
        goodRow(901, { status: "WATCHING", score: 0, progress: 0 }),
        goodRow(902, { status: "COMPLETED", score: 10, progress: 1500 }),
        goodRow(903, { status: "ON_HOLD", score: 8.5, progress: 7 }),
        goodRow(904, { status: "DROPPED", score: null, progress: 2, started_at: "2025-03-01", completed_at: null })
    ]));

    const result = await made.tab.Library.refresh();

    assert.equal(result.ok, true);
    assert.deepEqual(made.tab.Library.list().map(e => e.id).sort(), [901, 902, 903, 904]);
    assert.equal(made.tab.Library.get(901).rating, null, "score 0 means no rating");
    assert.equal(made.tab.Library.get(902).rating, 10);
    assert.equal(made.tab.Library.get(902).progress, 1500);
    assert.equal(made.tab.Library.get(903).rating, 9, "8.5 is shown as 9");
    assert.equal(made.tab.Library.get(904).rating, null);
    assert.equal(made.tab.eventsOf("animeshenron:library-error").some(e => e.action === "load"), false);
});

test("strict answer check: a real server answer (minimal saves, score 0, decimals) passes unchanged", async () => {
    const { tab, userId } = await memberTab();
    const library = backend.services("library.service");

    library.saveEntry(userId, { anilistId: 961, status: "WATCHING" });                                // nothing but the status
    library.saveEntry(userId, { anilistId: 962, status: "COMPLETED", score: 0, progress: 12 });
    library.saveEntry(userId, { anilistId: 963, status: "DROPPED", score: 8.5, progress: 3, startedAt: "2025-01-01" });

    const result = await tab.Library.refresh();

    assert.equal(result.ok, true, "the validator accepts what the real server sends");
    assert.deepEqual(tab.Library.list().map(e => e.id).sort(), [961, 962, 963]);
});

test("a status from a newer server stays untouched, even when its row has nothing else", async () => {
    const made = await tabWithTwoAnime();

    browser.net.rewrite = answerWith(answerOf([
        { anilist_id: 901, status: "A_STATUS_FROM_THE_FUTURE" },                 // no score, progress or timestamps: not judged
        goodRow(902, { status: "DROPPED", score: 4, progress: 2 })
    ]));

    const result = await made.tab.Library.refresh();

    assert.equal(result.ok, true, "an unknown status is not a malformed answer");
    assert.equal(made.tab.Library.get(901).status, "WATCHING", "kept as it was: not overwritten and not deleted");
    assert.equal(made.tab.Library.get(902).status, "DROPPED", "the readable row was applied");
});
