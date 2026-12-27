/* ==================================================
   ANIME-SHENRON BACKEND CLIENT
   ==================================================
   The one place that talks to the Anime-Shenron server (the Express
   backend). It draws nothing. library.js and account.js use it.

   Load it BEFORE library.js, on every page that loads library.js:
     <script src="js/backend.js"></script>
     <script src="js/library.js"></script>

   Where the server is
     By default: this page's host name on port 3000 (for example the page
     http://127.0.0.1:5500 talks to http://127.0.0.1:3000). Use the SAME host
     name for both: the login cookie belongs to one host name.
     Set it yourself before this file loads (needed once the site is online):
       window.ANIME_SHENRON = { apiBase: "https://api.example.com" };

   Login
     The server keeps the login in an HTTP-only cookie. This file never sees
     or stores the session token (not in localStorage, not anywhere), and
     every request is sent with credentials: "include". The user id comes
     from the server's answer; the server checks it again on every request.

   What it gives other scripts
     AnimeBackend.ready                 Promise, settles when the login state is known
     AnimeBackend.getUser()             { id, username } or null
     AnimeBackend.getState()            "loading" | "guest" | "member" | "unreachable"
     AnimeBackend.login / register / logout / changePassword / deleteAccount
     AnimeBackend.getProviders() / disconnectProvider(provider)
     AnimeBackend.getPendingConnections() / decideConnection(provider, confirmationId)
     AnimeBackend.startConnection(provider)  "anilist" | "mal": the address to log in at
     AnimeBackend.startAniListConnection()   the same for AniList
     AnimeBackend.library.*             the saved list (used by library.js)
     AnimeBackend.sync.*                status, Sync now, previews, approval, conflicts,
                                        history, recent operations
     AnimeBackend.mappings.*            AniList <-> MyAnimeList matches that need a person
     AnimeBackend.explain(error)        a plain-language message for any error

   Events on the document
     "animeshenron:session-changed"   detail { user, state, reason, previous }
        reason: restored | login | register | logout | expired | deleted |
                unreachable | switched
*/

(() => {
    "use strict";

    if (window.AnimeBackend) return;     // never set up twice

    const SETTINGS = window.ANIME_SHENRON || {};

    const API_BASE = String(
        SETTINGS.apiBase || `${window.location.protocol}//${window.location.hostname}:3000`
    ).replace(/\/+$/, "");

    const HINT_KEY = "animeShenronAccountHint";     // { id, username }: only used to paint faster
    const TIMEOUT_MS = 20000;
    // A synchronization is paced by the server (about 2 s per AniList request),
    // so the calls that wait for one to finish are given longer.
    const LONG_TIMEOUT_MS = 5 * 60 * 1000;
    const RETRY_DELAYS = [400, 1200];               // for requests that are safe to repeat
    const UNREACHABLE_RETRY_MS = 10000;


    /* ==================================================
       1. ERRORS
    ================================================== */

    class BackendError extends Error {
        constructor(message, { status = 0, code = null, network = false, body = null } = {}) {
            super(message);

            this.name = "BackendError";
            this.status = status;
            this.code = code;
            this.network = network;
            this.body = body;
        }
    }

    const MESSAGES = {
        ANILIST_REAUTH_REQUIRED: "Your AniList connection has expired. Connect AniList again.",
        ANILIST_NOT_CONNECTED: "AniList is not connected.",
        ANILIST_UNAVAILABLE: "AniList could not be reached. Nothing was changed. Try again in a moment.",
        ANILIST_RATE_LIMITED: "AniList is busy right now. Try again in a minute.",
        ANILIST_INCOMPLETE: "AniList sent an incomplete answer, so nothing was changed. Try again.",
        MAL_REAUTH_REQUIRED: "Your MyAnimeList connection has expired. Connect MyAnimeList again.",
        MAL_NOT_CONNECTED: "MyAnimeList is not connected.",
        MAL_UNAVAILABLE: "MyAnimeList could not be reached. Nothing was changed. Try again in a moment.",
        MAL_RATE_LIMITED: "MyAnimeList is busy right now. Try again in a minute.",
        MAL_INCOMPLETE: "MyAnimeList sent an incomplete answer, so nothing was changed. Try again.",
        SYNC_IN_PROGRESS: "Another synchronisation is running. Try again in a moment.",
        SYNC_LOCK_LOST: "The synchronisation was interrupted. Nothing further was sent.",
        ACCOUNT_MISMATCH: "A different AniList or MyAnimeList account is connected than the one this library was synchronised with. Reconnect it.",
        STATE_CHANGED: "Your library, AniList or MyAnimeList changed since this preview. Create a new preview.",
        PREVIEW_EXPIRED: "This preview has expired. Create a new one.",
        PREVIEW_NOT_PENDING: "This preview was already used.",
        CONFLICT_STALE: "One of the values changed since this conflict was found, or it was already settled. Nothing was changed. Review again."
    };

    /* Provider names the server knows, and how they are written for people. */
    const PROVIDERS = { anilist: "AniList", mal: "MyAnimeList" };

    function providerName(provider) {
        if (!Object.prototype.hasOwnProperty.call(PROVIDERS, provider)) {
            throw new BackendError("Unknown service.", { code: "UNKNOWN_PROVIDER" });
        }

        return provider;
    }

    /* A message a person can read, for any error. */
    function explain(error) {
        if (!error) return "Something went wrong.";
        if (error.network) return "Could not reach the Anime-Shenron server. Check your connection. Nothing was saved.";
        if (error.code && MESSAGES[error.code]) return MESSAGES[error.code];
        if (error.status === 401) return error.message || "Please log in.";
        if (error.status === 429) return "Too many requests. Wait a moment and try again.";
        if (error.status >= 500) return "The server had a problem. Try again in a moment.";

        return error.message || "Something went wrong.";
    }


    /* ==================================================
       2. REQUESTS
    ================================================== */

    const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

    /*
     * One running request per key. A second call made while the first is still
     * on its way gets the SAME answer instead of sending another request, so a
     * double click can never start two synchronisations or approve a preview twice.
     */
    const inFlight = new Map();

    function once(key, start) {
        if (inFlight.has(key)) return inFlight.get(key);

        const running = (async () => start())().finally(() => inFlight.delete(key));

        inFlight.set(key, running);

        return running;
    }

    /*
     * One request to the server.
     *   options.body       sent as JSON
     *   options.repeat     true when sending it twice is harmless (reading, or
     *                      saving a whole entry): then a dropped connection, 429 or
     *                      502-504 is retried twice before giving up
     *   options.headers    extra request headers
     *   options.loginCall  a 401 here means "wrong password", not "session ended"
     * Resolves to the parsed JSON, or throws a BackendError. Never resolves
     * for a failed request, so a failure can never be mistaken for a save.
     */
    async function request(method, path, { body, headers = {}, repeat = false, loginCall = false, timeoutMs = TIMEOUT_MS } = {}) {
        const attempts = repeat ? RETRY_DELAYS.length + 1 : 1;

        for (let attempt = 0; attempt < attempts; attempt++) {
            const last = attempt === attempts - 1;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);

            let response;

            try {
                response = await fetch(API_BASE + path, {
                    method,
                    credentials: "include",
                    headers: body === undefined
                        ? { Accept: "application/json", ...headers }
                        : { Accept: "application/json", "Content-Type": "application/json", ...headers },
                    body: body === undefined ? undefined : JSON.stringify(body),
                    signal: controller.signal
                });
            } catch (cause) {
                clearTimeout(timer);

                if (!last) {
                    await sleep(RETRY_DELAYS[attempt]);
                    continue;
                }

                throw new BackendError("Could not reach the Anime-Shenron server.", { network: true });
            }

            clearTimeout(timer);

            if (!last && [429, 502, 503, 504].includes(response.status)) {
                await sleep(RETRY_DELAYS[attempt]);
                continue;
            }

            let data = null;

            try {
                data = await response.json();
            } catch {
                // Not JSON: handled below.
            }

            if (!response.ok || !data) {
                const message = data?.message || data?.error || `The server answered with an error (${response.status}).`;

                // A login that has ended: everything that needs one stops working.
                if (response.status === 401 && !loginCall && user) sessionEnded("expired");

                throw new BackendError(message, { status: response.status, code: data?.code || null, body: data });
            }

            return data;
        }

        throw new BackendError("Could not reach the Anime-Shenron server.", { network: true });
    }


    /* ==================================================
       3. WHO IS LOGGED IN
    ================================================== */

    let user = null;                 // { id, username } or null
    let state = "loading";           // loading | guest | member | unreachable
    let retryTimer = null;

    function readHint() {
        try {
            const hint = JSON.parse(localStorage.getItem(HINT_KEY));

            return hint && Number.isInteger(hint.id) ? { id: hint.id, username: String(hint.username || "") } : null;
        } catch {
            return null;
        }
    }

    function writeHint(value) {
        try {
            const next = value ? JSON.stringify({ id: value.id, username: value.username }) : null;

            // Only write when it changed. (Every write tells the other tabs; a tab that
            // answers by writing again would start an endless echo between two tabs.)
            if (localStorage.getItem(HINT_KEY) === next) return;

            if (next) localStorage.setItem(HINT_KEY, next);
            else localStorage.removeItem(HINT_KEY);
        } catch {
            // Without it the page just paints a little later.
        }
    }

    function publicUser(raw) {
        return raw && Number.isInteger(raw.id) ? { id: raw.id, username: String(raw.username || "") } : null;
    }

    function announce(previous, reason) {
        document.dispatchEvent(new CustomEvent("animeshenron:session-changed", {
            detail: { user, state, reason, previous }
        }));
    }

    function setSession(nextUser, nextState, reason) {
        const previous = user;

        user = publicUser(nextUser);
        state = nextState;

        // The hint only follows what the server DEFINITELY said. "Could not reach the
        // server" says nothing about who is logged in, so it must not erase the hint.
        if (state === "member") writeHint(user);
        else if (state === "guest") writeHint(null);

        if (retryTimer && state !== "unreachable") {
            clearTimeout(retryTimer);
            retryTimer = null;
        }

        announce(previous, previous && user && previous.id !== user.id ? "switched" : reason);
    }

    function sessionEnded(reason) {
        if (!user) return;

        setSession(null, "guest", reason);
    }

    /* Asks the server who is logged in. Never throws. */
    async function restore() {
        try {
            const answer = await request("GET", "/api/auth/me", { repeat: true, loginCall: true });

            if (answer.authenticated && answer.user) setSession(answer.user, "member", "restored");
            else setSession(null, "guest", user ? "expired" : "restored");
        } catch (error) {
            // The server cannot be reached. A person who was logged in must not be
            // shown the guest list as if nothing was wrong: library.js treats this
            // state as "can read what is cached, cannot save".
            if (state !== "unreachable" || user) {
                const hint = readHint();

                if (hint && state === "loading") {
                    setSession(null, "unreachable", "unreachable");
                } else if (state === "loading") {
                    setSession(null, "guest", "restored");     // never used an account here
                } else if (user) {
                    setSession(user, "unreachable", "unreachable");
                }
            }

            if (state === "unreachable") {
                clearTimeout(retryTimer);
                retryTimer = setTimeout(restore, UNREACHABLE_RETRY_MS);
            }
        }

        return user;
    }

    const ready = restore();

    // Coming back online, or returning to the tab: check the login again if the server was out of reach.
    window.addEventListener("online", () => { if (state === "unreachable") restore(); });
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && state === "unreachable") restore();
    });

    // Another tab logged in or out: ask the server (the server is the only truth).
    window.addEventListener("storage", event => {
        if (event.key === HINT_KEY && state !== "loading") restore();
    });

    function requireUser() {
        if (!user) throw new BackendError("Please log in.", { status: 401, code: "NOT_LOGGED_IN" });

        return user.id;
    }

    async function authenticate(path, username, password, reason) {
        const answer = await request("POST", path, { body: { username, password }, loginCall: true });
        const next = publicUser(answer.user);

        if (!next) throw new BackendError("The server did not say who you are.");

        setSession(next, "member", reason);

        return next;
    }

    const login = (username, password) => authenticate("/api/auth/login", username, password, "login");
    const register = (username, password) => authenticate("/api/auth/register", username, password, "register");

    /* Fails (and stays logged in) when the server could not be told: a login that
       still exists on the server must not look ended on screen. */
    async function logout() {
        await request("POST", "/api/auth/logout", { loginCall: true });
        setSession(null, "guest", "logout");
    }

    async function changePassword(currentPassword, newPassword) {
        const answer = await request("POST", "/api/auth/change-password", {
            body: { currentPassword, newPassword },
            loginCall: true
        });

        return publicUser(answer.user);
    }

    async function deleteAccount(password) {
        await request("DELETE", "/api/auth/account", { body: { password }, loginCall: true });
        setSession(null, "guest", "deleted");
    }


    /* ==================================================
       4. CONNECTED SERVICES (AniList and MyAnimeList)
    ================================================== */

    async function getProviders() {
        const answer = await request("GET", `/api/providers/${requireUser()}`, { repeat: true });

        return answer.accounts || [];
    }

    /* A provider's login screen cannot be reached with fetch(): the browser has to
       go there. The server sets a one-time state cookie, sends the browser to the
       provider, and sends it back to the page the server is set up to return to
       (FRONTEND_REDIRECT_URL) with ?anilist=connected / ?mal=connected, or denied,
       invalid, already-connected or error. This page never sees a token. */
    async function startConnection(provider) {
        const name = providerName(provider);
        const userId = requireUser();

        return once(`connect:${userId}:${name}`, async () => {
            // Starting a connection is protected against other websites: the
            // server only accepts a POST that carries this session's token.
            const { csrfToken } = await request("GET", `/api/providers/${userId}/csrf-token`, { repeat: true });
            const { authorizationUrl } = await request("POST", `/api/providers/${name}/connect/${userId}`, {
                headers: { "X-CSRF-Token": csrfToken }
            });

            if (!/^https:\/\//i.test(authorizationUrl || "")) {
                throw new BackendError("The server sent an unusable login address.");
            }

            return authorizationUrl;
        });
    }

    const startAniListConnection = () => startConnection("anilist");

    // A connection the server holds until the user says the account is theirs.
    async function getPendingConnections() {
        const answer = await request("GET", `/api/providers/${requireUser()}/pending`, { repeat: true });

        return answer.pending || [];
    }

    // Without a confirmation id the held connection is discarded.
    async function decideConnection(provider, confirmationId) {
        const name = providerName(provider);
        const userId = requireUser();
        const { csrfToken } = await request("GET", `/api/providers/${userId}/csrf-token`, { repeat: true });
        const headers = { "X-CSRF-Token": csrfToken };

        return confirmationId
            ? request("POST", `/api/providers/${userId}/${name}/confirm`, { headers, body: { confirmationId } })
            : request("DELETE", `/api/providers/${userId}/${name}/pending`, { headers });
    }

    async function disconnectProvider(provider = "anilist") {
        return request("DELETE", `/api/providers/${requireUser()}/${providerName(provider)}`);
    }


    /* ==================================================
       5. THE SAVED LIST (used by library.js)
       Entries are whole rows: the server replaces the entire row on save.
    ================================================== */

    function forUser(userId) {
        // A request that was started for one login must never be sent for another.
        if (!user || user.id !== userId) {
            throw new BackendError("The login changed.", { status: 401, code: "SESSION_CHANGED" });
        }

        return userId;
    }

    const library = {
        list: userId => request("GET", `/api/library/${forUser(userId)}`, { repeat: true }),

        save: (userId, row) => request("POST", `/api/library/${forUser(userId)}`, { body: row, repeat: true }),

        remove: (userId, anilistId) => request("DELETE", `/api/library/${forUser(userId)}/${anilistId}`, { repeat: true }),

        bulk: (userId, entries, overwrite) => request("POST", `/api/library/${forUser(userId)}/bulk`, {
            body: { entries, overwrite },
            repeat: true
        })
    };


    /* ==================================================
       6. SYNCHRONISATION (Anime-Shenron, AniList and MyAnimeList)
       Everything goes through the server's preview and approval steps.
       Nothing here writes to AniList or MyAnimeList directly.
    ================================================== */

    const sync = {
        // First import from AniList only (selective; the older flow)
        initialPreview: () => request("GET", `/api/initial-sync/${requireUser()}/preview`),
        initialImport: selectedAniListIds => request("POST", `/api/initial-sync/${requireUser()}/import`, {
            body: { selectedAniListIds }, timeoutMs: LONG_TIMEOUT_MS
        }),

        // Connection health, the running state, the last run, what is waiting
        status: () => request("GET", `/api/sync/${requireUser()}/status`, { repeat: true }),

        // After an automatic synchronisation gave up (or hit an error that needs a person):
        // ask the server for another attempt. It answers 202, or 409 with the reason
        // (for instance a connection that must be renewed first).
        retryAutoSync: () => once(`auto-retry:${requireUser()}`, () => request("POST", `/api/sync/${requireUser()}/auto-sync/retry`, { body: {} })),

        // Sync now: one run at a time, however many times it is asked for
        run: () => once(`run:${requireUser()}`, () => request("POST", `/api/sync/${requireUser()}/run`, { body: {}, timeoutMs: LONG_TIMEOUT_MS })),

        // Review, then approve. A preview works for the first import of EITHER
        // provider too (answer.mode === "initial").
        createPreview: () => once(`preview:${requireUser()}`, () => request("POST", `/api/sync/${requireUser()}/preview`, { body: {} })),
        getPreview: previewId => request("GET", `/api/sync/preview/${encodeURIComponent(previewId)}`),
        approve: (previewId, { confirmBlockedRemovals = false } = {}) => once(
            `approve:${previewId}`,
            () => request(
                "POST", `/api/sync/preview/${encodeURIComponent(previewId)}/approve`,
                { body: { confirmBlockedRemovals }, timeoutMs: LONG_TIMEOUT_MS }
            )
        ),
        reject: previewId => request("POST", `/api/sync/preview/${encodeURIComponent(previewId)}/reject`, { body: {} }),

        // Conflicts, history, recent operations
        conflicts: () => request("GET", `/api/sync/${requireUser()}/conflicts`),
        // source: "anime-shenron" | "anilist" | "mal" | "custom" (a removed anime: also "delete").
        // The server turns the platform names into "keep-<platform>" for a removed anime.
        resolveConflict: (conflictId, source, customValue) => once(
            `conflict:${conflictId}`,
            () => request(
                "POST", `/api/sync/${requireUser()}/conflicts/${conflictId}/resolve`,
                { body: customValue === undefined ? { source } : { source, value: customValue } }
            )
        ),
        recoverConflict: conflictId => request("POST", `/api/sync/${requireUser()}/conflicts/${conflictId}/recover`, { body: {} }),
        runs: () => request("GET", `/api/sync/${requireUser()}/runs`),
        operations: (limit = 50) => request("GET", `/api/sync/${requireUser()}/operations?limit=${Number(limit) || 50}`)
    };


    /* ==================================================
       7. MATCHING AniList AND MyAnimeList ENTRIES
       Nothing is ever guessed: what the server could not match for certain
       waits here until a person confirms it.
    ================================================== */

    const mappings = {
        list: () => request("GET", `/api/mappings/${requireUser()}`, { repeat: true }),
        hidden: () => request("GET", `/api/mappings/${requireUser()}?status=dismissed`, { repeat: true }),
        resolve: (anilistId, malId) => once(
            `map:${anilistId}:${malId}`,
            () => request("POST", `/api/mappings/${requireUser()}/resolve`, { body: { anilistId, malId } })
        ),
        dismiss: issueId => request("POST", `/api/mappings/${requireUser()}/issues/${issueId}/dismiss`, { body: {} }),
        reopen: issueId => request("POST", `/api/mappings/${requireUser()}/issues/${issueId}/reopen`, { body: {} })
    };

    /*
     * An approval that ran but finished with errors is answered with HTTP 502
     * and a body that still holds the full result. Callers of approve() get a
     * BackendError for it; the result is in error.body.
     */

    window.AnimeBackend = {
        apiBase: API_BASE,
        ready,
        BackendError,
        explain,
        getUser: () => (user ? { ...user } : null),
        getState: () => state,
        getHint: readHint,
        recheck: restore,
        login,
        register,
        logout,
        changePassword,
        deleteAccount,
        getProviders,
        disconnectProvider,
        startConnection,
        getPendingConnections,
        decideConnection,
        startAniListConnection,
        providerNames: { ...PROVIDERS },
        library,
        sync,
        mappings
    };
})();
