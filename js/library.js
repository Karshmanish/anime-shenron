/* ==================================================
   ANIME-SHENRON LIBRARY AND HISTORY
   ==================================================
   One place that remembers the user's list (which anime they are watching,
   finished, plan to watch, put on hold or dropped, plus an optional rating
   from 1 to 10) and the history (the anime they opened recently).

   Every page that shows an "Add to list" control or the library pages loads
   this file, AFTER backend.js:
     <script src="js/backend.js"></script>
     <script src="js/library.js"></script>

   Use it from other scripts (this has not changed):
     AnimeLibrary.get(id)                    the saved entry, or null
     AnimeLibrary.set(anime, "WATCHING")     add or change the status
                                             (anime = { id, title, image })
     AnimeLibrary.setRating(id, 8)           1 to 10, or null to clear
     AnimeLibrary.remove(id)
     AnimeLibrary.importEntries(list, { replace })
                                             add many at once (an imported
                                             list). One save, one event.
     AnimeLibrary.list("COMPLETED")          newest change first (no argument = all)
     AnimeLibrary.counts()                   { ALL, WATCHING, ... }
     AnimeLibrary.recordView(anime)          remember that it was opened
     AnimeLibrary.getHistory()               newest first
     AnimeLibrary.removeFromHistory(id)      one id, or an array of ids
     AnimeLibrary.clearHistory()
     AnimeLibrary.STATUSES                   [{ value, label }, ...]

   Whenever something changes, "animeshenron:library-changed" is fired on
   the document, so a page can update itself. detail = { type, source }:
     type    "library" or "history"
     source  "local" (this tab changed it), "server" (the account's list was
             read again), "rollback" (a save failed and was undone),
             "session" (someone logged in or out), "metadata" (titles arrived),
             "tab" (another tab of this browser changed it)
   Nothing in this file saves in response to that event, so it can never
   loop.

   --------------------------------------------------
   WHERE THE LIST LIVES
   --------------------------------------------------
   Guest (not logged in)  in this browser's localStorage, as before.
   Logged in              on the Anime-Shenron server, in the user's account.
                          The page shows changes at once and saves them in
                          the background. If a save fails the change is undone,
                          "animeshenron:library-error" is fired, and
                          AnimeLibrary.whenSaved(id) tells how it ended.
                          Nothing is ever reported as saved before the server
                          said so.

   The server keeps: anime id, status, score, episode progress, dates.
   It does not keep titles, pictures or the history. Titles and pictures are
   public AniList information, kept in a small shared cache and looked up
   again when missing (read-only). The history stays in this browser, one
   history per account.

   Added for logged-in lists (nothing existing changed):
     AnimeLibrary.whenSaved(id)     Promise of { ok, message? } for the latest change of that anime
     AnimeLibrary.idle()            Promise that settles when nothing is waiting to be saved
     AnimeLibrary.pendingCount()    how many saves are waiting
     AnimeLibrary.refresh()         read the account's list from the server again
     AnimeLibrary.status()          { mode, loaded, pending, userId }
     AnimeLibrary.legacy()          what this browser saved before accounts existed
     AnimeLibrary.migrateLegacy()   add that to the logged-in account, safely
     AnimeLibrary.clearLegacy()     remove that browser copy (only after a successful migrate)
*/

(() => {
    "use strict";

    const LIBRARY_KEY = "animeShenronLibrary";          // guest list, and the pre-account list
    const HISTORY_KEY = "animeShenronHistory";          // guest history, and the pre-account history
    const HISTORY_PREFIX = "animeShenronHistory:u";     // + account id
    const CACHE_PREFIX = "animeShenronMemberCache:";    // sessionStorage, + account id
    const MIGRATION_PREFIX = "animeShenronMigration:";  // + account id
    const META_KEY = "animeShenronTitleCache";          // public anime titles and pictures
    const TICK_KEY = "animeShenronLibraryTick";         // tells other tabs "the account's list changed"
    const HISTORY_LIMIT = 200;
    const META_LIMIT = 4000;
    const BULK_CHUNK = 500;                             // the server takes at most 1000
    const FOCUS_REFRESH_MS = 30000;

    const STATUSES = [
        { value: "WATCHING", label: "Watching" },
        { value: "COMPLETED", label: "Completed" },
        { value: "PLAN_TO_WATCH", label: "Plan to watch" },
        { value: "ON_HOLD", label: "On hold" },
        { value: "DROPPED", label: "Dropped" }
    ];

    const STATUS_VALUES = new Set(STATUSES.map(status => status.value));

    const Backend = window.AnimeBackend || null;


    /* ==================================================
       1. READING AND SAVING (never throws)
    ================================================== */

    function readJSON(key, storage = localStorage) {
        try {
            return JSON.parse(storage.getItem(key));
        } catch {
            return null;
        }
    }

    function writeJSON(key, value, storage = localStorage) {
        try {
            storage.setItem(key, JSON.stringify(value));
            return true;
        } catch {
            return false;     // storage full or blocked
        }
    }

    function removeKey(key, storage = localStorage) {
        try {
            storage.removeItem(key);
        } catch {
            // Nothing to do.
        }
    }

    /* Keeps only well-formed entries, so a damaged file cannot break a page. */
    function cleanItems(raw) {
        const result = {};

        if (raw && typeof raw === "object" && raw.items && typeof raw.items === "object") {
            for (const entry of Object.values(raw.items)) {
                if (
                    entry &&
                    Number.isInteger(entry.id) &&
                    STATUS_VALUES.has(entry.status)
                ) {
                    result[entry.id] = {
                        id: entry.id,
                        title: String(entry.title || ""),
                        image: String(entry.image || ""),
                        status: entry.status,
                        rating: Number.isInteger(entry.rating) && entry.rating >= 1 && entry.rating <= 10
                            ? entry.rating
                            : null,
                        addedAt: Number(entry.addedAt) || Date.now(),
                        updatedAt: Number(entry.updatedAt) || Date.now()
                    };
                }
            }
        }

        return result;
    }

    function cleanHistory(raw) {
        const seen = new Set();

        return (Array.isArray(raw) ? raw : [])
            .filter(entry => {
                if (!entry || !Number.isInteger(entry.id) || seen.has(entry.id)) return false;
                seen.add(entry.id);
                return true;
            })
            .map(entry => ({
                id: entry.id,
                title: String(entry.title || ""),
                image: String(entry.image || ""),
                viewedAt: Number(entry.viewedAt) || Date.now()
            }))
            .slice(0, HISTORY_LIMIT);
    }

    function emit(type, source = "local") {
        document.dispatchEvent(new CustomEvent("animeshenron:library-changed", { detail: { type, source } }));
    }

    function reportError(kind, message, extra = {}) {
        lastError = { kind, message, ...extra };

        document.dispatchEvent(new CustomEvent("animeshenron:library-error", { detail: lastError }));
    }

    let lastError = null;


    /* ==================================================
       2. STATE
         guest        not logged in: the list is in localStorage
         loading      the login is not known yet (a logged-in user's list is shown from this tab's cache)
         member       logged in: the list is on the server
         unavailable  the server cannot be reached and a login existed: the list can be read, not changed
    ================================================== */

    let mode = "guest";
    let userId = null;               // the account whose list is shown (provisional while "loading")
    let generation = 0;              // goes up whenever the account changes: late answers are dropped
    let loaded = false;              // member: the server's list has been read at least once

    let items = {};                  // what the page sees: { id: entry }
    let history = [];

    // Member lists only:
    const extra = new Map();         // id -> { score, startedAt, completedAt }   (kept so a save never loses them)
    const confirmed = new Map();     // id -> what the server is known to hold
    const touched = new Map();       // id -> epoch of the latest local change
    let epoch = 0;

    const idOf = value => Number(value);

    const writableMode = () => mode === "member" && loaded;


    /* ==================================================
       3. TITLES AND PICTURES (public AniList information)
       The server does not keep them. They are cached for every account
       together, because they are not private.
    ================================================== */

    let meta = (() => {
        const raw = readJSON(META_KEY);

        return raw && typeof raw === "object" ? raw : {};
    })();

    let metaTimer = null;

    function metaOf(id) {
        const found = meta[id];

        return found ? { title: String(found[0] || ""), image: String(found[1] || "") } : { title: "", image: "" };
    }

    function rememberMeta(id, title, image) {
        if (!title && !image) return;

        const old = meta[id];

        if (old && old[0] === (title || old[0]) && old[1] === (image || old[1])) return;

        delete meta[id];                                  // newest last
        meta[id] = [String(title || old?.[0] || ""), String(image || old?.[1] || "")];

        const keys = Object.keys(meta);

        if (keys.length > META_LIMIT) keys.slice(0, keys.length - META_LIMIT).forEach(key => { delete meta[key]; });

        clearTimeout(metaTimer);
        metaTimer = setTimeout(() => writeJSON(META_KEY, meta), 300);
    }

    let hydrating = false;
    const hydrationTried = new Map();                     // id -> time of the last try

    /* Looks up the titles and pictures of listed anime that have none. */
    async function hydrate() {
        if (hydrating || typeof fetchAnimeCardsByIds !== "function") return;

        const now = Date.now();
        const missing = Object.values(items)
            .filter(entry => !entry.title && now - (hydrationTried.get(entry.id) || 0) > 60000)
            .map(entry => entry.id);

        if (!missing.length) return;

        hydrating = true;

        const gen = generation;
        let changed = false;

        try {
            for (let start = 0; start < missing.length; start += 50) {
                const batch = missing.slice(start, start + 50);

                batch.forEach(id => hydrationTried.set(id, Date.now()));

                let cards = [];

                try {
                    cards = await fetchAnimeCardsByIds(batch);
                } catch {
                    break;                                 // try again later; the list still works without titles
                }

                if (gen !== generation) return;

                for (const card of cards) {
                    rememberMeta(card.id, card.title, card.image);

                    const entry = items[card.id];

                    if (entry && !entry.title) {
                        entry.title = String(card.title || "");
                        entry.image = entry.image || String(card.image || "");
                        changed = true;
                    }
                }
            }
        } finally {
            hydrating = false;
        }

        if (changed) {
            writeCache();
            emit("library", "metadata");
        }
    }


    /* ==================================================
       4. SERVER ROWS <-> LIBRARY ENTRIES  (the mapping)

         server (library_entries)         this file's entry
         anilist_id                  <->  id
         status                      <->  status        (the same five words)
         score  0-10, may have a     <->  rating        whole number 1-10, or null
                decimal, or null                        (score null or 0 = no rating)
         progress  episodes watched  <->  progress      (kept, shown, never reset by a save)
         started_at / completed_at   <->  (kept in `extra`, sent back unchanged)
         created_at                  <->  addedAt       (milliseconds)
         updated_at                  <->  updatedAt     (milliseconds)
         (not stored on the server)       title, image  (the shared title cache)

       The server replaces the WHOLE row on every save, so a save always sends
       every field. A score such as 8.5 (set on AniList) is only replaced when
       the user picks a different whole number.
    ================================================== */

    const parseTime = text => {
        const value = Date.parse(String(text || "").replace(" ", "T") + "Z");

        return Number.isFinite(value) ? value : Date.now();
    };

    const ratingFromScore = score => {
        if (score === null || score === undefined || !(Number(score) > 0)) return null;

        return Math.min(10, Math.max(1, Math.round(Number(score))));
    };

    function entryFromServer(row, old) {
        const id = row.anilist_id;
        const known = metaOf(id);

        return {
            id,
            title: old?.title || known.title,
            image: old?.image || known.image,
            status: row.status,
            rating: ratingFromScore(row.score),
            addedAt: parseTime(row.created_at),
            updatedAt: parseTime(row.updated_at),
            progress: Number(row.progress) || 0
        };
    }

    function extraFromServer(row) {
        return {
            score: row.score === null || row.score === undefined ? null : Number(row.score),
            startedAt: row.started_at ?? null,
            completedAt: row.completed_at ?? null
        };
    }

    /* The whole row the server should hold for this anime now, or null when it is not listed. */
    function rowToSend(id) {
        const entry = items[id];

        if (!entry) return null;

        const more = extra.get(id) || { score: null, startedAt: null, completedAt: null };

        return {
            anilistId: id,
            status: entry.status,
            score: more.score,
            progress: entry.progress || 0,
            startedAt: more.startedAt,
            completedAt: more.completedAt
        };
    }

    function sameEntry(a, b) {
        return Boolean(a) && Boolean(b) &&
            a.status === b.status && a.rating === b.rating && a.progress === b.progress &&
            a.title === b.title && a.image === b.image && a.updatedAt === b.updatedAt;
    }

    function touch(id) {
        epoch += 1;
        touched.set(id, epoch);
    }


    /* ==================================================
       5. THE LOGGED-IN LIST'S CACHE FOR THIS TAB
       sessionStorage: it lets the next page of this tab paint at once, and
       it is gone when the tab closes. It is removed at logout. The server
       is always the truth: it is read again on every page.
    ================================================== */

    function writeCache() {
        if (mode !== "member" || !loaded || userId === null) return;

        writeJSON(CACHE_PREFIX + userId, {
            v: 1,
            items,
            extra: [...extra]
        }, sessionStorage);
    }

    function readCache(id) {
        const raw = readJSON(CACHE_PREFIX + id, sessionStorage);

        if (!raw || raw.v !== 1 || typeof raw.items !== "object") return false;

        items = {};

        for (const entry of Object.values(raw.items || {})) {
            if (entry && Number.isInteger(entry.id) && STATUS_VALUES.has(entry.status)) {
                items[entry.id] = {
                    id: entry.id,
                    title: String(entry.title || ""),
                    image: String(entry.image || ""),
                    status: entry.status,
                    rating: Number.isInteger(entry.rating) ? entry.rating : null,
                    addedAt: Number(entry.addedAt) || Date.now(),
                    updatedAt: Number(entry.updatedAt) || Date.now(),
                    progress: Number(entry.progress) || 0
                };
            }
        }

        extra.clear();

        for (const [id, more] of Array.isArray(raw.extra) ? raw.extra : []) {
            if (Number.isInteger(id) && more) extra.set(id, { score: more.score ?? null, startedAt: more.startedAt ?? null, completedAt: more.completedAt ?? null });
        }

        return true;
    }


    /* ==================================================
       6. HISTORY
       Guests and the pre-account list use "animeShenronHistory". A logged-in
       account has its own, so nobody sees another account's history. The
       server does not keep a history, so it is NOT removed at logout (that
       would destroy it): it is simply not shown to anyone else.
    ================================================== */

    const historyKey = () => (mode === "guest" || userId === null ? HISTORY_KEY : HISTORY_PREFIX + userId);

    function saveHistory() {
        return writeJSON(historyKey(), history);
    }

    function recordView(anime) {
        const id = idOf(anime?.id);

        if (!Number.isInteger(id)) return;

        history = [
            {
                id,
                title: String(anime.title || ""),
                image: String(anime.image || ""),
                viewedAt: Date.now()
            },
            ...history.filter(entry => entry.id !== id)
        ].slice(0, HISTORY_LIMIT);

        rememberMeta(id, anime.title, anime.image);
        saveHistory();
        emit("history");
    }

    function getHistory() {
        return history.map(entry => ({ ...entry }));
    }

    /*
     * Takes one anime, or a list of them, out of the history. One save and
     * one event however many there are. Returns how many were removed.
     */
    function removeFromHistory(ids) {
        const drop = new Set((Array.isArray(ids) ? ids : [ids]).map(idOf));
        const before = history.length;

        history = history.filter(entry => !drop.has(entry.id));

        const removed = before - history.length;

        if (removed) {
            saveHistory();
            emit("history");
        }

        return removed;
    }

    function clearHistory() {
        if (!history.length) return;

        history = [];
        saveHistory();
        emit("history");
    }


    /* ==================================================
       7. SAVING A LOGGED-IN LIST
       One queue, one request at a time, in the order the changes were made.
       Several changes to the same anime that are still waiting become ONE
       save of the latest state. Because the server replaces the whole row,
       the row that is sent is always built from the latest state at the
       moment it is sent.
    ================================================== */

    const queue = [];
    const pendingSave = new Map();            // id -> the waiting save task for that anime
    const inFlight = new Set();               // ids a request is running for
    const lastSaved = new Map();              // id -> Promise of the latest outcome
    let draining = false;
    let idleWaiters = [];

    const OK = { ok: true };

    function failureOf(error) {
        const message = Backend ? Backend.explain(error) : "Could not save.";

        return {
            ok: false,
            message,
            kind: error?.network ? "network" : (error?.status === 401 ? "auth" : "rejected")
        };
    }

    function notWritable() {
        const message = mode === "member"
            ? "Your list is still loading. Try again in a moment."
            : mode === "unavailable"
                ? "Could not reach the Anime-Shenron server, so your list cannot be changed right now."
                : "Your list is still loading. Try again in a moment.";

        reportError("not-ready", message);

        return null;
    }

    function finishTask(task, outcome) {
        task.waiters.splice(0).forEach(resolve => resolve(outcome));
    }

    /* Puts a change back to what the server holds (only when nothing newer exists). */
    function rollback(id) {
        const known = confirmed.get(id);

        if (known) {
            const old = items[id];

            items[id] = {
                id,
                title: old?.title || metaOf(id).title,
                image: old?.image || metaOf(id).image,
                status: known.status,
                rating: ratingFromScore(known.score),
                addedAt: known.addedAt,
                updatedAt: known.updatedAt,
                progress: known.progress
            };
            extra.set(id, { score: known.score, startedAt: known.startedAt, completedAt: known.completedAt });
        } else {
            delete items[id];
            extra.delete(id);
        }
    }

    async function runSave(task) {
        const id = task.id;
        const gen = generation;
        const uid = userId;

        task.started = true;

        if (pendingSave.get(id) === task) pendingSave.delete(id);

        const row = rowToSend(id);
        const seq = touched.get(id);

        inFlight.add(id);

        let outcome = OK;

        try {
            if (row) {
                await Backend.library.save(uid, row);

                confirmed.set(id, {
                    status: row.status,
                    score: row.score,
                    progress: row.progress,
                    startedAt: row.startedAt,
                    completedAt: row.completedAt,
                    addedAt: items[id]?.addedAt || Date.now(),
                    updatedAt: items[id]?.updatedAt || Date.now()
                });
            } else if (confirmed.has(id)) {
                await Backend.library.remove(uid, id);
                confirmed.delete(id);
            }
            // else: added and removed again before it was ever saved: nothing to tell the server
        } catch (error) {
            outcome = failureOf(error);
        }

        inFlight.delete(id);

        if (gen !== generation) {
            // The account changed while this was running: the result belongs to nobody now.
            finishTask(task, { ok: false, message: "The login changed.", kind: "auth", stale: true });
            return;
        }

        if (!outcome.ok) {
            const newerExists = pendingSave.has(id) || touched.get(id) !== seq;

            // A newer change will save the latest state itself. Only when this was
            // the last change is the screen put back to what the server holds.
            if (!newerExists) {
                rollback(id);
                writeCache();
                emit("library", "rollback");
            }

            reportError(outcome.kind, outcome.message, { id, action: row ? "save" : "remove" });
        } else {
            writeCache();
            announceToOtherTabs();
        }

        finishTask(task, outcome);
    }

    async function runBulk(task) {
        const gen = generation;
        const uid = userId;
        const accepted = new Set();          // ids the server confirmed
        let outcome = OK;

        task.started = true;

        try {
            for (let start = 0; start < task.rows.length; start += BULK_CHUNK) {
                const chunk = task.rows.slice(start, start + BULK_CHUNK);
                const answer = await Backend.library.bulk(uid, chunk.map(item => item.row), true);

                if (gen !== generation) break;

                const refused = new Set((answer.invalid || []).map(problem => problem.index));

                chunk.forEach((item, index) => {
                    if (refused.has(index)) return;

                    accepted.add(item.row.anilistId);
                    confirmed.set(item.row.anilistId, { ...item.row, addedAt: item.addedAt, updatedAt: item.updatedAt });
                });
            }
        } catch (error) {
            outcome = failureOf(error);
        }

        task.rows.forEach(item => inFlight.delete(item.row.anilistId));

        if (gen !== generation) {
            finishTask(task, { ok: false, message: "The login changed.", kind: "auth", stale: true });
            return;
        }

        // Whatever the server did not confirm (a failed request, a refused entry, a chunk never sent)
        // is put back, unless it was changed again since.
        const undone = task.rows.filter(item => !accepted.has(item.row.anilistId));

        if (undone.length) {
            let changed = false;

            for (const item of undone) {
                const id = item.row.anilistId;

                if (touched.get(id) === item.seq) {
                    rollback(id);
                    changed = true;
                }
            }

            if (changed) emit("library", "rollback");

            if (outcome.ok) outcome = { ok: false, message: "The server did not accept some of the anime.", kind: "rejected" };

            reportError(outcome.kind, outcome.message, { action: "import" });
        } else {
            announceToOtherTabs();
        }

        writeCache();
        finishTask(task, outcome);
    }

    async function drain() {
        if (draining) return;

        draining = true;

        try {
            while (queue.length) {
                const task = queue.shift();

                if (task.gen !== generation) {
                    finishTask(task, { ok: false, message: "The login changed.", kind: "auth", stale: true });
                    continue;
                }

                if (task.kind === "save") await runSave(task);
                else await runBulk(task);
            }
        } finally {
            draining = false;

            idleWaiters.splice(0).forEach(resolve => resolve());
        }
    }

    function scheduleSave(id) {
        let task = pendingSave.get(id);

        if (!task) {
            task = { kind: "save", id, gen: generation, started: false, waiters: [] };

            pendingSave.set(id, task);
            queue.push(task);
        }

        const promise = new Promise(resolve => task.waiters.push(resolve));

        lastSaved.set(id, promise);
        drain();

        return promise;
    }

    function scheduleBulk(rows) {
        const task = { kind: "bulk", rows, gen: generation, started: false, waiters: [] };

        rows.forEach(item => inFlight.add(item.row.anilistId));
        queue.push(task);

        const promise = new Promise(resolve => task.waiters.push(resolve));

        rows.forEach(item => lastSaved.set(item.row.anilistId, promise));
        drain();

        return promise;
    }

    const pendingCount = () => queue.length + (draining ? 1 : 0);

    function whenSaved(id) {
        return lastSaved.get(idOf(id)) || Promise.resolve(OK);
    }

    function idle() {
        return draining || queue.length ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve();
    }

    // A tab that closes while something is still being saved asks first.
    window.addEventListener("beforeunload", event => {
        if (pendingCount() > 0) {
            event.preventDefault();
            event.returnValue = "";
        }
    });


    /* ==================================================
       8. READING A LOGGED-IN LIST FROM THE SERVER
       An answer that was asked for before a later change was made here must
       never overwrite that change: an anime that was changed after the request
       started (or is still being saved) keeps its local state.
    ================================================== */

    let refreshing = null;
    let refreshAgain = false;

    function isBusy(id, startEpoch) {
        return pendingSave.has(id) || inFlight.has(id) || (touched.get(id) || 0) > startEpoch;
    }

    /*
     * Is this really the server's successful answer to "give me the list"?
     * Returns a short reason when it is not, or null when it is fine.
     *
     * The server answers { success: true, count: <number of rows>, library: [ ... ] }, and every
     * row is { anilist_id, status, score, progress, created_at, updated_at, ... }.
     * Anything else must NEVER be read as "the list is empty" (that would remove every anime
     * from the page and from the tab's copy), so the WHOLE answer is refused when:
     *   - it is not an object, or does not say success: true
     *   - "library" is not an array
     *   - "count" is missing, is not a whole number >= 0, or is not the number of rows
     *     (a cut-off list looks exactly like that)
     *   - a row is not an object, has no positive whole-number anilist_id, or has no status
     *   - a row with a status this page knows has: a score that is not null or a number from
     *     0 to 10; a progress that is not a whole number >= 0; no created_at or no updated_at
     *
     * A row whose status this page does NOT know (a status from a newer server) is not judged
     * further: it is neither imported nor used to delete anything (see applyServerList).
     */
    function checkListAnswer(answer) {
        if (!answer || typeof answer !== "object" || Array.isArray(answer)) return "the answer is not in the expected form";
        if (answer.success !== true) return "the server did not report success";
        if (!Array.isArray(answer.library)) return "the answer has no list of anime";
        if (!Number.isInteger(answer.count) || answer.count < 0) return "the answer has no valid count";
        if (answer.count !== answer.library.length) return "the list is incomplete";

        for (const row of answer.library) {
            if (!row || typeof row !== "object" || Array.isArray(row)) return "an entry is not in the expected form";
            if (!Number.isInteger(row.anilist_id) || row.anilist_id <= 0) return "an entry has no valid anime id";
            if (typeof row.status !== "string" || row.status === "") return "an entry has no status";

            // A status from a newer server: not this page's to judge.
            if (!STATUS_VALUES.has(row.status)) continue;

            if (row.score !== null && !(typeof row.score === "number" && Number.isFinite(row.score) && row.score >= 0 && row.score <= 10)) {
                return "an entry has an invalid score";
            }

            if (!Number.isInteger(row.progress) || row.progress < 0) return "an entry has an invalid progress";

            if (typeof row.created_at !== "string" || row.created_at === "" || typeof row.updated_at !== "string" || row.updated_at === "") {
                return "an entry has no timestamps";
            }
        }

        return null;
    }

    function applyServerList(rows, startEpoch) {
        const next = { ...items };
        const seen = new Set();
        let changed = !loaded;

        // (rows were checked by checkListAnswer: every one has an integer anilist_id)
        for (const row of rows) {
            const id = row.anilist_id;

            // The server has this anime. If its status is one this page does not know, it is
            // left as it is (not shown from the server, and not removed because of it).
            seen.add(id);

            if (!STATUS_VALUES.has(row.status)) continue;

            if (isBusy(id, startEpoch)) continue;

            const entry = entryFromServer(row, items[id]);

            if (!sameEntry(items[id], entry)) changed = true;

            next[id] = entry;
            extra.set(id, extraFromServer(row));
            confirmed.set(id, {
                status: entry.status,
                score: extra.get(id).score,
                progress: entry.progress,
                startedAt: extra.get(id).startedAt,
                completedAt: extra.get(id).completedAt,
                addedAt: entry.addedAt,
                updatedAt: entry.updatedAt
            });
        }

        // Listed here but not on the server any more (removed elsewhere, or by a synchronisation).
        for (const key of Object.keys(items)) {
            const id = Number(key);

            if (seen.has(id) || isBusy(id, startEpoch)) continue;

            delete next[id];
            extra.delete(id);
            confirmed.delete(id);
            changed = true;
        }

        items = next;

        return changed;
    }

    async function readFromServer() {
        const gen = generation;
        const uid = userId;
        const startEpoch = epoch;

        let answer;

        try {
            answer = await Backend.library.list(uid);
        } catch (error) {
            if (gen === generation) {
                reportError(error?.network ? "network" : "load", Backend.explain(error), { action: "load" });
                emit("library", "server");        // pages that waited for the list may stop waiting
            }

            return { ok: false, error };
        }

        if (gen !== generation) return { ok: false, stale: true };

        // Nothing below runs for an answer that cannot be trusted: the list on the page, the tab's
        // copy and the "loaded" state all stay exactly as they were. It is reported like any failed load.
        const problem = checkListAnswer(answer);

        if (problem) {
            reportError("load", `The server sent an answer that could not be used (${problem}). Your list was not changed.`, { action: "load", malformed: true });
            emit("library", "server");        // pages that waited for the list may stop waiting

            return { ok: false, error: new Error(problem) };
        }

        const changed = applyServerList(answer.library, startEpoch);

        loaded = true;
        writeCache();

        if (changed) emit("library", "server");

        hydrate();

        return { ok: true };
    }

    function refresh() {
        if (mode !== "member") return Promise.resolve({ ok: false, reason: "not-logged-in" });

        if (refreshing) {
            refreshAgain = true;
            return refreshing;
        }

        refreshing = (async () => {
            let result;

            do {
                refreshAgain = false;
                result = await readFromServer();
            } while (refreshAgain && mode === "member");

            return result;
        })().finally(() => { refreshing = null; });

        return refreshing;
    }


    /* ==================================================
       9. THE LIST
    ================================================== */

    function get(id) {
        const entry = items[idOf(id)];

        return entry ? { ...entry } : null;
    }

    function saveGuestLibrary() {
        return writeJSON(LIBRARY_KEY, { version: 1, items });
    }

    /*
     * Adds an anime or changes its status. The rating, if there is one, is
     * kept. Returns the entry, or null when the status is not valid or the
     * list cannot be changed right now.
     *
     * Logged in: the entry is returned at once and saved in the background.
     * If the save fails it is undone and "animeshenron:library-error" is
     * fired. AnimeLibrary.whenSaved(id) says how it ended.
     */
    function set(anime, status) {
        const id = idOf(anime?.id);

        if (!Number.isInteger(id) || !STATUS_VALUES.has(status)) return null;

        if (mode !== "guest" && !writableMode()) return notWritable();

        const before = items[id];
        const now = Date.now();
        const known = metaOf(id);

        items[id] = {
            id,
            title: String(anime.title || before?.title || known.title || ""),
            image: String(anime.image || before?.image || known.image || ""),
            status,
            rating: before?.rating ?? null,
            addedAt: before?.addedAt ?? now,
            updatedAt: now,
            ...(mode === "guest" ? {} : { progress: before?.progress ?? 0 })
        };

        if (mode === "guest") {
            if (!saveGuestLibrary()) {
                // Put things back so the page does not claim something was saved.
                if (before) items[id] = before;
                else delete items[id];

                return null;
            }
        } else {
            if (!extra.has(id)) extra.set(id, { score: null, startedAt: null, completedAt: null });

            rememberMeta(id, items[id].title, items[id].image);
            touch(id);
            scheduleSave(id);
        }

        emit("library");

        return { ...items[id] };
    }

    function setRating(id, rating) {
        const key = idOf(id);
        const entry = items[key];

        if (!entry) return null;

        const value = rating === null || rating === "" ? null : Number(rating);

        if (value !== null && !(Number.isInteger(value) && value >= 1 && value <= 10)) return null;

        if (mode !== "guest" && !writableMode()) return notWritable();

        const before = entry.rating;

        if (mode === "guest") {
            entry.rating = value;

            if (!saveGuestLibrary()) {
                entry.rating = before;
                return null;
            }
        } else {
            if (value === before) return { ...entry };

            const more = extra.get(key) || { score: null, startedAt: null, completedAt: null };

            // A score with a decimal (8.5) stays as it is when the whole number shown is unchanged.
            more.score = value === null ? null : value;

            extra.set(key, more);
            entry.rating = value;
            entry.updatedAt = Date.now();

            touch(key);
            scheduleSave(key);
        }

        emit("library");

        return { ...entry };
    }

    function remove(id) {
        const key = idOf(id);
        const before = items[key];

        if (!before) return false;

        if (mode !== "guest" && !writableMode()) {
            notWritable();
            return false;
        }

        delete items[key];

        if (mode === "guest") {
            if (!saveGuestLibrary()) {
                items[key] = before;
                return false;
            }
        } else {
            touch(key);
            scheduleSave(key);
        }

        emit("library");

        return true;
    }

    /*
     * Adds many entries at once, for example a list imported from MyAnimeList.
     *   entries: [{ id, title, image, status, rating, addedAt, updatedAt }]
     *   replace: true = forget everything saved before (default: merge,
     *            where an imported entry wins over a saved one with the
     *            same id and saved anime that are not imported stay).
     * One save and one event, however many entries there are. Entries that
     * are not valid are skipped. Returns { added, updated, total }, or null
     * when the list could not be changed (nothing is changed then).
     *
     * Logged in: "replace" is not available (it would delete the account's
     * list from the server). An imported anime that is already in the account
     * keeps its episode progress and dates.
     */
    function importEntries(entries, { replace = false } = {}) {
        const now = Date.now();
        let added = 0;
        let updated = 0;

        if (mode === "guest") {
            const before = items;
            const next = replace ? {} : { ...items };

            for (const raw of Array.isArray(entries) ? entries : []) {
                const id = idOf(raw?.id);

                if (!Number.isInteger(id) || !STATUS_VALUES.has(raw.status)) continue;

                const old = next[id];
                const rating = Number(raw.rating);

                next[id] = {
                    id,
                    title: String(raw.title || old?.title || ""),
                    image: String(raw.image || old?.image || ""),
                    status: raw.status,
                    rating: Number.isInteger(rating) && rating >= 1 && rating <= 10 ? rating : (old?.rating ?? null),
                    addedAt: Number(raw.addedAt) || old?.addedAt || now,
                    updatedAt: Number(raw.updatedAt) || now
                };

                if (old) updated++;
                else added++;
            }

            items = next;

            if (!saveGuestLibrary()) {
                items = before;
                return null;
            }

            emit("library");

            return { added, updated, total: Object.keys(items).length };
        }

        if (!writableMode()) return notWritable();

        if (replace) {
            reportError("unsupported", "Replacing the list of a logged-in account is not available. Merge instead.");
            return null;
        }

        const rows = [];

        for (const raw of Array.isArray(entries) ? entries : []) {
            const id = idOf(raw?.id);

            if (!Number.isInteger(id) || !STATUS_VALUES.has(raw.status)) continue;

            const old = items[id];
            const rating = Number(raw.rating);
            const newRating = Number.isInteger(rating) && rating >= 1 && rating <= 10 ? rating : (old?.rating ?? null);
            const known = metaOf(id);

            rememberMeta(id, raw.title, raw.image);

            items[id] = {
                id,
                title: String(raw.title || old?.title || known.title || ""),
                image: String(raw.image || old?.image || known.image || ""),
                status: raw.status,
                rating: newRating,
                addedAt: old?.addedAt || Number(raw.addedAt) || now,
                updatedAt: now,
                progress: old?.progress ?? 0
            };

            const more = extra.get(id) || { score: null, startedAt: null, completedAt: null };

            if (newRating !== old?.rating || !old) more.score = newRating;

            extra.set(id, more);
            touch(id);

            rows.push({ row: rowToSend(id), addedAt: items[id].addedAt, updatedAt: items[id].updatedAt, seq: touched.get(id) });

            if (old) updated++;
            else added++;
        }

        if (rows.length) scheduleBulk(rows);

        emit("library");

        return { added, updated, total: Object.keys(items).length };
    }

    /* Everything on the list (or one status), the most recently changed first. */
    function list(status = null) {
        return Object.values(items)
            .filter(entry => !status || entry.status === status)
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map(entry => ({ ...entry }));
    }

    function counts() {
        const result = { ALL: 0 };

        STATUSES.forEach(status => { result[status.value] = 0; });

        Object.values(items).forEach(entry => {
            result.ALL++;
            result[entry.status]++;
        });

        return result;
    }


    /* ==================================================
       10. THE LIST THIS BROWSER SAVED BEFORE ACCOUNTS (migration)
       Rules:
         - nothing is deleted until the person asks, and only after the server
           has confirmed the upload;
         - nothing is uploaded unless the person confirmed it, for THIS account;
         - anime the account already has are left exactly as they are
           (the server also refuses to overwrite them);
         - running it twice cannot create a duplicate (the server keeps one
           entry per anime) and the second run reports "already there";
         - if it fails halfway, nothing is marked as done: it can simply be run again.
    ================================================== */

    function legacy() {
        const entries = Object.values(cleanItems(readJSON(LIBRARY_KEY)));
        const marker = userId !== null ? readJSON(MIGRATION_PREFIX + userId) : null;

        return {
            count: entries.length,
            historyCount: cleanHistory(readJSON(HISTORY_KEY)).length,
            migrated: Boolean(marker),
            marker,
            entries
        };
    }

    let migrating = false;

    async function migrateLegacy({ includeHistory = true } = {}) {
        if (mode !== "member" || !loaded) {
            return { ok: false, kind: "not-ready", message: "Your account's list has not been loaded yet." };
        }

        if (migrating) return { ok: false, kind: "busy", message: "The import is already running." };

        migrating = true;

        const gen = generation;
        const uid = userId;

        try {
            const found = legacy();
            const onServer = new Set(Object.keys(items).map(Number));
            const toSend = found.entries.filter(entry => !onServer.has(entry.id));

            found.entries.forEach(entry => rememberMeta(entry.id, entry.title, entry.image));

            const rows = toSend.map(entry => ({
                anilistId: entry.id,
                status: entry.status,
                score: entry.rating,
                progress: 0,
                startedAt: null,
                completedAt: null
            }));

            let uploaded = 0;
            let skipped = 0;
            const invalid = [];

            for (let start = 0; start < rows.length; start += BULK_CHUNK) {
                let answer;

                try {
                    // overwrite: false  ->  the server leaves any anime it already has alone
                    answer = await Backend.library.bulk(uid, rows.slice(start, start + BULK_CHUNK), false);
                } catch (error) {
                    return { ok: false, kind: failureOf(error).kind, message: failureOf(error).message, uploaded, skipped };
                }

                if (gen !== generation) return { ok: false, kind: "auth", message: "The login changed.", uploaded, skipped };

                uploaded += answer.imported || 0;
                skipped += answer.skipped || 0;
                (answer.invalid || []).forEach(problem => invalid.push(problem));
            }

            if (invalid.length) {
                return {
                    ok: false,
                    kind: "rejected",
                    message: `${invalid.length} anime were refused by the server. Nothing was removed from this browser.`,
                    uploaded,
                    skipped
                };
            }

            // The server now holds them: read its list back so the page shows the truth.
            await refresh();

            if (gen !== generation) return { ok: false, kind: "auth", message: "The login changed.", uploaded, skipped };

            if (includeHistory) {
                const mine = history.map(entry => ({ ...entry }));
                const merged = new Map();

                [...cleanHistory(readJSON(HISTORY_KEY)), ...mine].forEach(entry => {
                    const old = merged.get(entry.id);

                    if (!old || entry.viewedAt > old.viewedAt) merged.set(entry.id, entry);
                });

                history = [...merged.values()].sort((a, b) => b.viewedAt - a.viewedAt).slice(0, HISTORY_LIMIT);
                saveHistory();
                emit("history");
            }

            const result = {
                ok: true,
                total: found.entries.length,
                uploaded,
                alreadyThere: found.entries.length - toSend.length + skipped,
                history: includeHistory
            };

            // Only now is it recorded as done.
            writeJSON(MIGRATION_PREFIX + uid, { at: Date.now(), ...result });

            return result;
        } finally {
            migrating = false;
        }
    }

    /* Removes the browser's pre-account copy. Only after a successful migrate for this account. */
    function clearLegacy() {
        if (mode !== "member" || !legacy().migrated) return false;

        removeKey(LIBRARY_KEY);
        removeKey(HISTORY_KEY);

        return true;
    }


    /* ==================================================
       11. LOGIN CHANGES (logging in, out, switching account)
    ================================================== */

    function resetMemberState() {
        queue.splice(0).forEach(task => finishTask(task, { ok: false, message: "The login changed.", kind: "auth", stale: true }));
        pendingSave.clear();
        inFlight.clear();
        lastSaved.clear();
        confirmed.clear();
        extra.clear();
        touched.clear();
        epoch = 0;
        loaded = false;
        refreshing = null;
        refreshAgain = false;
        hydrationTried.clear();
        idleWaiters.splice(0).forEach(resolve => resolve());
    }

    function applySession(detail) {
        const state = detail?.state;
        const user = detail?.user || null;
        const reason = detail?.reason;

        const nextMode = state === "member" ? "member" : state === "unreachable" ? "unavailable" : state === "guest" ? "guest" : "loading";
        const nextUser = user ? user.id : (nextMode === "unavailable" ? (Backend.getHint()?.id ?? null) : null);

        if (nextMode === mode && nextUser === userId) return;

        const sameAccount = nextUser !== null && nextUser === userId;

        // Leaving an account (logout, expired login, switching, deleting): its list leaves the page and the tab's cache.
        if (userId !== null && !sameAccount) {
            removeKey(CACHE_PREFIX + userId, sessionStorage);

            if (reason === "deleted") {
                removeKey(HISTORY_PREFIX + userId);
                removeKey(MIGRATION_PREFIX + userId);
            }
        }

        const keepPainted = sameAccount && (mode === "loading" || mode === "unavailable") && nextMode === "member";

        if (!keepPainted) {
            generation += 1;
            resetMemberState();
        }

        mode = nextMode;
        userId = nextUser;

        if (mode === "guest") {
            items = cleanItems(readJSON(LIBRARY_KEY));
            history = cleanHistory(readJSON(historyKey()));
            loaded = false;
        } else if (!keepPainted) {
            items = {};

            if (userId !== null) readCache(userId);

            history = cleanHistory(readJSON(historyKey()));
        }

        emit("library", "session");
        emit("history", "session");

        if (mode === "member") refresh();
    }

    function announceToOtherTabs() {
        writeJSON(TICK_KEY, { u: userId, t: Date.now(), r: Math.random() });
    }


    /* ==================================================
       12. OTHER TABS
       Guest: if another tab changes the list, read it again.
       Logged in: if another tab saved something, ask the server again.
    ================================================== */

    let tabTimer = null;
    let lastFocusRefresh = 0;

    window.addEventListener("storage", event => {
        if (event.key === LIBRARY_KEY && mode === "guest") {
            items = cleanItems(readJSON(LIBRARY_KEY));
            emit("library", "tab");
        } else if (event.key === historyKey()) {
            history = cleanHistory(readJSON(historyKey()));
            emit("history", "tab");
        } else if (event.key === TICK_KEY && mode === "member") {
            const tick = readJSON(TICK_KEY);

            if (tick && tick.u === userId) {
                clearTimeout(tabTimer);
                tabTimer = setTimeout(refresh, 300);
            }
        }
    });

    window.addEventListener("focus", () => {
        if (mode === "member" && Date.now() - lastFocusRefresh > FOCUS_REFRESH_MS) {
            lastFocusRefresh = Date.now();
            refresh();
        }
    });

    window.addEventListener("online", () => { if (mode === "member") refresh(); });


    /* ==================================================
       13. START
    ================================================== */

    (() => {
        const hint = Backend ? Backend.getHint() : null;

        if (Backend && hint) {
            // A login probably exists. Until the server confirms it, show this tab's copy of that account's list (or nothing),
            // never the guest list.
            mode = "loading";
            userId = hint.id;
            readCache(userId);
            history = cleanHistory(readJSON(historyKey()));
        } else {
            items = cleanItems(readJSON(LIBRARY_KEY));
            history = cleanHistory(readJSON(HISTORY_KEY));
        }

        if (Backend) {
            document.addEventListener("animeshenron:session-changed", event => applySession(event.detail));

            // backend.js may already know the answer.
            if (Backend.getState() !== "loading") applySession({ state: Backend.getState(), user: Backend.getUser(), reason: "restored" });
        }
    })();

    window.AnimeLibrary = {
        STATUSES,
        get,
        set,
        setRating,
        remove,
        importEntries,
        list,
        counts,
        recordView,
        getHistory,
        removeFromHistory,
        clearHistory,

        // for logged-in lists
        whenSaved,
        idle,
        pendingCount,
        refresh,
        lastError: () => (lastError ? { ...lastError } : null),
        status: () => ({ mode, loaded, pending: pendingCount(), userId: mode === "member" ? userId : null }),
        legacy,
        migrateLegacy,
        clearLegacy
    };
})();
