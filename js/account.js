/* ==================================================
   ANIME-SHENRON ACCOUNT
   ==================================================
   Makes the profile button in the navbar work.

   Guest      the button opens a menu: Log in, Create account, and an import
              from MyAnimeList (the imported list stays in this browser).
   Logged in  an Anime-Shenron account (username and password, kept on the
              Anime-Shenron server). The menu offers: connect, reconnect and
              disconnect AniList and MyAnimeList, Sync now, review and approve
              synchronisation between Anime-Shenron, AniList and MyAnimeList,
              resolve conflicts, match anime the server could not match for
              certain, the synchronisation history and recent operations, import
              from AniList, add this browser's old list to the account, change
              password, delete the account, My Library, Watchlist, History and
              Log out.

   How it works (the server does the real work; this file is only the screen)

     Login        POST /api/auth/login and /register. The server answers with
                  an HTTP-only cookie. This page never sees the session token
                  and never stores it. Who is logged in is always asked from
                  the server (AnimeBackend, backend.js).

     AniList      The server runs AniList's login (OAuth) and keeps the access
                  token. "Connect AniList" sends the browser to the server,
                  the server sends it to AniList, and AniList's answer comes
                  back to the server, never to this page. The server then
                  returns the browser to this site with ?anilist=connected
                  (or denied, invalid, already-connected, error).

     MyAnimeList  Connected exactly like AniList: the SERVER runs MyAnimeList's
                  login (OAuth with PKCE) and keeps the tokens; the browser only
                  goes to the server's connect address and comes back with
                  ?mal=connected (or denied, invalid, already-connected, error).

     Sync         Nothing is written to AniList or MyAnimeList from here.
                  "Review changes" asks the server for a PREVIEW: what would be
                  added, updated or removed on Anime-Shenron, on AniList and on
                  MyAnimeList (each change names the platform it changes), and
                  which platform holds which value. Nothing happens until the
                  preview is approved, and a preview can run only once. The
                  first connection of EITHER provider goes through the same
                  preview. "Sync now" runs the server's synchronisation at once;
                  removals that look like a mistake are held back for review.

     MyAnimeList  (import) Separately from the connection above, a list can be
     import       imported without connecting: the user's public list is read
                  through Jikan (a free, unofficial MAL API), or MAL's own export
                  file (.xml or .xml.gz, also for private lists). It is added to
                  the list with AnimeLibrary.importEntries. Nothing is sent
                  back to MAL by the import.

   --------------------------------------------------
   SETUP (once)
   --------------------------------------------------
   Server side (see the server's README and .env.example):
     - ANILIST_CLIENT_ID, ANILIST_CLIENT_SECRET and ANILIST_REDIRECT_URI
       (the redirect URL registered at anilist.co/settings/developer is the
       SERVER's /api/providers/anilist/callback address)
     - MAL_CLIENT_ID, MAL_CLIENT_SECRET (if the app has one) and MAL_REDIRECT_URI
       (the SERVER's /api/providers/mal/callback address, registered at
       myanimelist.net/apiconfig)
     - FRONTEND_REDIRECT_URL: the page of THIS site the providers' logins return
       to (for example http://127.0.0.1:5500/index.html)
     - FRONTEND_ORIGINS: this site's address
     - ONE host name everywhere: 127.0.0.1 or localhost, never a mix.
   Site side: nothing, when the server is on the same host name, port 3000.
   Otherwise, before backend.js loads:
     window.ANIME_SHENRON = { apiBase: "https://api.example.com" };

   Load on every page, after library.js (and backend.js before that):
     <link rel="stylesheet" href="account.css">
     <script src="account.js"></script>
*/

(() => {
    "use strict";

    const profileButton = document.querySelector(".profile-button");

    if (!profileButton) return;

    const Backend = window.AnimeBackend;

    if (!Backend) {
        console.error("account.js needs backend.js loaded before it.");
        return;
    }


    /* ==================================================
       1. SETTINGS
    ================================================== */

    const RETURN_KEY = "animeShenronAuthReturn";            // where the user was before AniList's login
    const RESULT_KEY = "animeShenronOAuthResult";           // the answer to show after returning
    const OLD_ACCOUNT_KEY = "animeShenronAccount";          // the OLD browser-held AniList login (removed)
    const OLD_PENDING_KEY = "animeShenronPendingImport";

    const GRAPHQL_URL = "https://graphql.anilist.co";       // public anime information only (no login)
    const JIKAN_URL = "https://api.jikan.moe/v4";

    // MAL writes statuses as numbers (Jikan) or words (export file).
    const MAL_STATUS = {
        "1": "WATCHING", "watching": "WATCHING",
        "2": "COMPLETED", "completed": "COMPLETED",
        "3": "ON_HOLD", "on-hold": "ON_HOLD", "on hold": "ON_HOLD", "onhold": "ON_HOLD",
        "4": "DROPPED", "dropped": "DROPPED",
        "6": "PLAN_TO_WATCH", "plan to watch": "PLAN_TO_WATCH",
        "plan_to_watch": "PLAN_TO_WATCH", "plantowatch": "PLAN_TO_WATCH"
    };

    // Providers the server can connect, in the order they are shown.
    const PROVIDERS = [
        { id: "anilist", label: "AniList" },
        { id: "mal", label: "MyAnimeList" }
    ];

    // The three places a library lives, as the server names them.
    const PLATFORMS = [
        { id: "anime-shenron", label: "Anime-Shenron" },
        { id: "anilist", label: "AniList" },
        { id: "mal", label: "MyAnimeList" }
    ];

    const providerLabel = id => PROVIDERS.find(item => item.id === id)?.label || String(id);
    const platformLabel = id => PLATFORMS.find(item => item.id === id)?.label || String(id);

    // What a login's return address says (?anilist=... or ?mal=...), in words.
    function oauthMessage(provider, result) {
        const name = providerLabel(provider);

        return {
            connected: { text: `${name} is connected.` },
            confirm: { text: `One more step: confirm which ${name} account to connect.` },
            denied: { text: `The ${name} login was cancelled. Nothing was connected.`, error: true },
            invalid: { text: `That ${name} login attempt has expired or was already used. Please try again.`, error: true },
            "already-connected": { text: `That ${name} account is already connected to another Anime-Shenron account.`, error: true },
            error: { text: `Connecting ${name} failed. Please try again.`, error: true }
        }[result] || null;
    }


    /* ==================================================
       2. SMALL HELPERS
    ================================================== */

    const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

    function el(tag, className, text) {
        const node = document.createElement(tag);

        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;

        return node;
    }

    function actionButton(text, className, onClick) {
        const node = el("button", className, text);

        node.type = "button";
        node.addEventListener("click", onClick);

        return node;
    }

    function externalLink(text, href) {
        const node = el("a", "account-link", text);

        node.href = href;
        node.target = "_blank";
        node.rel = "noopener noreferrer";

        return node;
    }

    function pageLink(text, href) {
        const node = el("a", "account-link", text);

        node.href = href;

        return node;
    }

    function ratingFrom(score) {
        const value = Math.round(Number(score));

        return value >= 1 && value <= 10 ? value : null;
    }

    function malStatus(value) {
        return MAL_STATUS[String(value ?? "").trim().toLowerCase()] || null;
    }

    function titleOf(media) {
        return media?.title?.english || media?.title?.romaji || "Untitled anime";
    }

    const statusLabel = status =>
        window.AnimeLibrary?.STATUSES.find(item => item.value === status)?.label || (status ? String(status) : "none");

    /* A field's value in words: "Completed", "8 / 10", "12 episodes", "none". */
    function valueText(field, value) {
        if (value === null || value === undefined || value === "") return "none";
        if (field === "status") return statusLabel(value);
        if (field === "score") return `${value} / 10`;
        if (field === "progress") return `${value} episode${Number(value) === 1 ? "" : "s"}`;

        return String(value);
    }

    const fieldLabel = field => ({ status: "Status", score: "Score", progress: "Progress" }[field] || field);

    /* The best name for an anime id: one the server sent, one in the list, or its number. */
    function nameOf(id, given) {
        return given || window.AnimeLibrary?.get(id)?.title || `Anime #${id}`;
    }

    // The signed-in Anime-Shenron user, or null.
    let account = null;
    // What the server says about each provider for this user:
    //   { anilist: {connected, name, needsReconnect, initialized, needsInitialSync, lastSuccessAt, lastError, ...}, mal: {...} }
    // or null while unknown. `syncStatus` is the server's whole /status answer (running, last run, what waits).
    let providers = null;
    let syncStatus = null;

    const forget = () => { providers = null; syncStatus = null; };

    function syncAccountFromBackend() {
        const user = Backend.getUser();

        account = user ? { name: user.username, userId: user.id } : null;
    }

    syncAccountFromBackend();

    const isMember = () => account !== null;


    /* ==================================================
       3. THE PROFILE BUTTON
       The server does not keep a picture, so the drawn default icon
       is used.
    ================================================== */

    function drawButton() {
        profileButton.querySelector(".profile-avatar")?.remove();
        profileButton.classList.remove("has-avatar");

        profileButton.setAttribute("aria-label", account ? `Account menu, ${account.name}` : "Account menu");
    }


    /* ==================================================
       4. PUBLIC ANIME INFORMATION FROM ANILIST (no login, read-only)
       Only used to turn MyAnimeList's numbers into AniList's.
    ================================================== */

    async function graphql(query, variables) {
        for (let attempt = 0; attempt < 3; attempt++) {
            let response;

            try {
                response = await fetch(GRAPHQL_URL, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "Accept": "application/json" },
                    body: JSON.stringify({ query, variables })
                });
            } catch {
                throw new Error("Could not reach AniList. Check your connection and try again.");
            }

            // Too many requests: wait as long as AniList asks, then try again.
            if (response.status === 429) {
                const seconds = Math.min(Number(response.headers.get("Retry-After")) || 5, 60);

                await sleep(seconds * 1000);
                continue;
            }

            let body = null;

            try {
                body = await response.json();
            } catch {
                // Handled below.
            }

            if (!response.ok || !body || body.errors) {
                throw new Error(body?.errors?.[0]?.message || `AniList answered with an error (${response.status}).`);
            }

            return body.data;
        }

        throw new Error("AniList is busy right now. Try again in a minute.");
    }


    /* ==================================================
       5. MYANIMELIST (import only)
       This site works with AniList's numbers, so MAL's numbers are turned
       into AniList ones (AniList knows each anime's MAL number).
    ================================================== */

    const MAL_MATCH_QUERY = `
        query ($ids: [Int]) {
            Page(page: 1, perPage: 50) {
                media(idMal_in: $ids, type: ANIME) {
                    id
                    idMal
                    title { english romaji }
                    coverImage { large }
                }
            }
        }
    `;

    /* malEntries: [{ malId, status, rating }] -> library entries. */
    async function matchMalEntries(malEntries, progress) {
        const ids = [...new Set(malEntries.map(entry => entry.malId))];
        const matches = new Map();

        for (let start = 0; start < ids.length; start += 50) {
            const data = await graphql(MAL_MATCH_QUERY, { ids: ids.slice(start, start + 50) });

            (data.Page?.media || []).forEach(media => matches.set(media.idMal, media));

            progress(`Matching anime... ${Math.min(start + 50, ids.length)} of ${ids.length}`);
        }

        const entries = new Map();
        let skipped = 0;

        malEntries.forEach(entry => {
            const media = matches.get(entry.malId);

            if (!media) {
                skipped++;
                return;
            }

            entries.set(media.id, {
                id: media.id,
                title: titleOf(media),
                image: media.coverImage?.large || "",
                status: entry.status,
                rating: entry.rating
            });
        });

        return { entries: [...entries.values()], skipped };
    }

    async function jikan(path) {
        for (let attempt = 0; attempt < 3; attempt++) {
            let response;

            try {
                response = await fetch(JIKAN_URL + path, { headers: { Accept: "application/json" } });
            } catch {
                throw new Error(
                    "Could not reach the MyAnimeList data service (Jikan). " +
                    "Try again later, or use your MAL export file instead."
                );
            }

            // Jikan allows about 3 requests a second.
            if (response.status === 429) {
                await sleep(1500 * (attempt + 1));
                continue;
            }

            if (response.status === 404) throw new Error("No MyAnimeList user with that name.");

            if (response.status === 400 || response.status === 403) {
                throw new Error("That list is private. Make it public on MAL, or use your MAL export file.");
            }

            if (!response.ok) {
                throw new Error(`The MyAnimeList data service answered with an error (${response.status}).`);
            }

            return response.json();
        }

        throw new Error("The MyAnimeList data service is busy. Try again in a minute.");
    }

    /* The public list of a MAL user, read through Jikan. */
    async function loadMalUsername(name, progress) {
        const malEntries = [];

        for (let page = 1; page <= 60; page++) {
            const body = await jikan(`/users/${encodeURIComponent(name)}/animelist?page=${page}`);

            (body.data || []).forEach(item => {
                const malId = Number((item.entry || item.anime)?.mal_id);
                const status = malStatus(item.watching_status ?? item.status);

                if (Number.isInteger(malId) && status) {
                    malEntries.push({ malId, status, rating: ratingFrom(item.score) });
                }
            });

            progress(`Loading your list... ${malEntries.length} anime`);

            if (!body.pagination?.has_next_page) break;

            await sleep(400);
        }

        return matchMalEntries(malEntries, progress);
    }

    /* MAL's export file: the text of an .xml, or a gzipped .xml.gz. */
    async function readMalFile(file, progress) {
        const start = new Uint8Array(await file.slice(0, 2).arrayBuffer());
        const gzipped = start[0] === 0x1f && start[1] === 0x8b;

        let text;

        if (gzipped) {
            if (!("DecompressionStream" in window)) {
                throw new Error("This browser cannot open .gz files. Unzip the file first and choose the .xml.");
            }

            text = await new Response(file.stream().pipeThrough(new DecompressionStream("gzip"))).text();
        } else {
            text = await file.text();
        }

        const xml = new DOMParser().parseFromString(text, "application/xml");

        if (xml.querySelector("parsererror") || !xml.querySelector("myanimelist")) {
            throw new Error("That is not a MyAnimeList export file.");
        }

        const malEntries = [...xml.querySelectorAll("myanimelist > anime")]
            .map(node => ({
                malId: Number(node.querySelector("series_animedb_id")?.textContent),
                status: malStatus(node.querySelector("my_status")?.textContent),
                rating: ratingFrom(node.querySelector("my_score")?.textContent)
            }))
            .filter(entry => Number.isInteger(entry.malId) && entry.status);

        return matchMalEntries(malEntries, progress);
    }

    /* ==================================================
       6. IMPORTING A LIST INTO THE LIBRARY (MyAnimeList)
    ================================================== */

    let workingLine = null;

    function setWorking(text) {
        if (workingLine) workingLine.textContent = text;
    }

    /*
     * loader(progress) resolves to { entries, skipped }. In a browser list that is
     * not empty the user picks Merge or Replace first. A logged-in account can
     * only Merge (Replace would delete the account's list on the server).
     * Returns false when the list could not be loaded.
     */
    async function runImport(loader) {
        if (!window.AnimeLibrary) {
            show(() => viewMessage("Importing needs library.js, which is not loaded on this page.", { error: true }));
            return false;
        }

        show(() => viewWorking("Loading your list...", "Importing"));

        try {
            const { entries, skipped } = await loader(setWorking);

            if (!entries.length) {
                show(() => viewMessage("Nothing to import. The list is empty, or none of it could be matched.", { back: true }));
                return true;
            }

            const saved = AnimeLibrary.counts().ALL;

            if (isMember() || saved === 0) finishImport(entries, skipped, !isMember());
            else show(() => viewChoice(entries, skipped, saved));

            return true;
        } catch (error) {
            console.error("Import failed:", error.message);
            show(() => viewMessage(error.message, { error: true, back: true }));

            return false;
        }
    }

    async function finishImport(entries, skipped, replace) {
        const result = AnimeLibrary.importEntries(entries, { replace });

        if (!result) {
            show(() => viewMessage(AnimeLibrary.lastError()?.message || "Could not save. Your browser may be blocking storage.", { error: true, back: true }));
            return;
        }

        if (isMember()) {
            // Saved in the background: wait for the server before saying it is done.
            const firstId = entries.map(entry => Number(entry.id)).find(Number.isInteger);

            show(() => viewWorking("Saving to your account...", "Importing"));

            const outcome = await AnimeLibrary.whenSaved(firstId);

            if (!outcome.ok) {
                show(() => viewMessage(`${outcome.message} What could not be saved was removed from your list again.`, { error: true, back: true }));
                return;
            }
        }

        show(() => viewDone(result, skipped));
    }

    function importFromMalUsername(name) {
        const username = name.trim();

        if (!username) return;

        show(() => viewWorking("Looking up your MyAnimeList profile...", "Importing"));

        // The profile is only checked. MyAnimeList is not "connected": nothing about it is kept.
        jikan(`/users/${encodeURIComponent(username)}`)
            .then(profile => runImport(progress => loadMalUsername(String(profile.data?.username || username), progress)))
            .catch(error => show(() => viewMessage(error.message, { error: true, back: true })));
    }


    /* ==================================================
       7. THE MENU
    ================================================== */

    const menu = el("div", "account-menu");

    menu.hidden = true;
    menu.setAttribute("role", "dialog");
    menu.setAttribute("aria-label", "Account");
    // On <body> so the full-screen profile is not trapped inside the navbar.
    document.body.append(menu);

    profileButton.setAttribute("aria-haspopup", "dialog");
    profileButton.setAttribute("aria-expanded", "false");

    let currentView = null;

    /* Puts a view (a function that returns the menu's content) on screen. */
    function show(view, { focus = true } = {}) {
        currentView = view;
        workingLine = null;

        const bar = el("div", "account-bar");
        const close = el("button", "account-close", "Close");

        close.type = "button";
        close.addEventListener("click", event => {
            event.stopPropagation();
            closeMenu({ restoreFocus: true });
        });
        bar.append(el("h2", "account-bar-title", "Your profile"), close);
        menu.replaceChildren(bar, ...view());
        window.EasySync?.decorate(menu, linkEntries);

        if (focus) menu.querySelector("input, button:not(.account-close), a")?.focus();
    }

    const home = () => (account ? viewMember : viewGuest);

    function openMenu(view) {
        menu.hidden = false;
        document.documentElement.classList.add("account-open");
        profileButton.setAttribute("aria-expanded", "true");

        show(view || home());
    }

    function closeMenu({ restoreFocus = false } = {}) {
        if (menu.hidden) return;

        menu.hidden = true;
        document.documentElement.classList.remove("account-open");
        profileButton.setAttribute("aria-expanded", "false");

        if (restoreFocus) profileButton.focus();
    }

    profileButton.addEventListener("click", () => {
        if (menu.hidden) openMenu();
        else closeMenu();
    });

    // A button inside the menu may redraw the menu, which removes that button
    // before this runs. composedPath() still lists where the click started.
    document.addEventListener("click", event => {
        const path = event.composedPath();

        if (!menu.hidden && !path.includes(menu) && !path.includes(profileButton)) closeMenu();
    });

    document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !menu.hidden) {
            event.preventDefault();
            closeMenu({ restoreFocus: true });
        }
    });


    /* ==================================================
       8. WHAT THE MENU DOES
    ================================================== */

    /* Shows an error. A login that has ended is handled by the session event instead. */
    function showFailure(error, { back = true } = {}) {
        if (error?.status === 401 && !Backend.getUser()) return;

        // "<PROVIDER>_REAUTH_REQUIRED": that provider's login no longer works.
        const expired = /^(ANILIST|MAL)_REAUTH_REQUIRED$/.exec(error?.code || "");

        if (expired) {
            const provider = expired[1] === "MAL" ? "mal" : "anilist";

            providers = { ...(providers || {}), [provider]: { ...(providers?.[provider] || { connected: true }), needsReconnect: true } };
            show(() => viewReconnect(provider));
            return;
        }

        console.error("Account action failed:", error?.message);
        show(() => viewMessage(Backend.explain(error), { error: true, back }));
    }

    async function waitForLibrary(timeout = 8000) {
        const start = Date.now();

        while (window.AnimeLibrary && !AnimeLibrary.status().loaded && Date.now() - start < timeout) await sleep(100);

        return Boolean(window.AnimeLibrary?.status().loaded);
    }

    /* After a login: offer the browser's old list when there is one that was never added. */
    async function afterLogin() {
        await waitForLibrary();

        const old = window.AnimeLibrary?.legacy();

        if (old && old.count > 0 && !old.migrated) show(() => viewMigrate(old));
        else show(viewMember);

        loadProviders().then(() => { if (currentView === viewMember) show(viewMember, { focus: false }); }).catch(() => {});
    }

    async function submitAuth(mode, username, password) {
        const user = mode === "register" ? await Backend.register(username, password) : await Backend.login(username, password);

        syncAccountFromBackend();
        drawButton();

        return user;
    }

    async function logout() {
        // Changes that are still being saved are not thrown away without asking.
        if (window.AnimeLibrary?.pendingCount() > 0) {
            await Promise.race([AnimeLibrary.idle(), sleep(5000)]);

            if (AnimeLibrary.pendingCount() > 0) {
                show(() => viewLogoutPending(AnimeLibrary.pendingCount()));
                return;
            }
        }

        await finishLogout();
    }

    async function finishLogout() {
        show(() => viewWorking("Logging out...", account?.name || ""));

        try {
            await Backend.logout();
        } catch (error) {
            // The server could not be told: the login still exists there, so do not look logged out.
            show(() => viewMessage(`${Backend.explain(error)} You are still logged in.`, { error: true, back: true }));
            return;
        }

        syncAccountFromBackend();
        forget();
        drawButton();
        show(viewGuest);
    }

    /* ---------- AniList and MyAnimeList ---------- */

    /* Reads who is connected and how healthy each connection is. One answer for both providers. */
    async function loadProviders() {
        const [status, accounts] = await Promise.all([Backend.sync.status(), Backend.getProviders()]);
        const next = {};

        for (const item of status.providers || []) {
            const account = accounts.find(found => found.provider === item.provider);

            // AniList's own token has a fixed end date; MyAnimeList renews its token by itself.
            const expired = item.provider === "anilist" && account?.token_expires_at && Date.parse(account.token_expires_at) < Date.now();

            next[item.provider] = {
                connected: Boolean(item.connected),
                configured: item.configured !== false,
                name: item.username,
                needsReconnect: Boolean(item.needsReauth) || account?.auth_status === "reauth_required" || Boolean(expired),
                initialized: Boolean(item.initialized),
                needsInitialSync: Boolean(item.needsInitialSync),
                lastSuccessAt: item.lastSuccessAt || null,
                lastError: item.lastError || null,
                retryAfter: item.retryAfter || null
            };
        }

        for (const { id } of PROVIDERS) next[id] = next[id] || { connected: false, configured: true };

        syncStatus = status;
        providers = next;

        return providers;
    }

    async function openProvider(provider, notice) {
        show(() => viewWorking(`Checking your ${providerLabel(provider)} connection...`, providerLabel(provider)));

        try {
            await loadProviders();
            show(() => viewProvider(provider, notice));
        } catch (error) {
            showFailure(error);
        }
    }

    const openAniList = notice => openProvider("anilist", notice);

    async function openSync(notice) {
        show(() => viewWorking("Checking your connections...", "Synchronisation"));

        try {
            await loadProviders();
            show(() => viewSync(notice));
        } catch (error) {
            showFailure(error);
        }
    }

    async function connectProvider(provider) {
        // Leaving the page while a save is running would lose it.
        if (window.AnimeLibrary) await Promise.race([AnimeLibrary.idle(), sleep(5000)]);

        try {
            sessionStorage.setItem(RETURN_KEY, window.location.href.split("#")[0]);
        } catch {
            // Without it the user just stays on the page the server sends them to.
        }

        try {
            // The server prepares the login; the browser then goes to the provider.
            window.location.href = await Backend.startConnection(provider);
        } catch (error) {
            showFailure(error);
        }
    }

    async function disconnectProvider(provider) {
        show(() => viewWorking(`Disconnecting ${providerLabel(provider)}...`, providerLabel(provider)));

        try {
            await Backend.disconnectProvider(provider);
            await loadProviders().catch(() => {
                providers = { ...(providers || {}), [provider]: { connected: false, configured: true } };
            });
            show(() => viewProvider(provider, `${providerLabel(provider)} is disconnected. Your Anime-Shenron list was not changed.`));
        } catch (error) {
            showFailure(error);
        }
    }

    /* The result a login came back with: ?anilist=... or ?mal=... on the address, or kept from before the redirect. */
    async function handleOAuthReturn() {
        const params = new URLSearchParams(window.location.search);
        const found = PROVIDERS.find(item => params.get(item.id));
        let provider = null;
        let result = null;

        if (found) {
            provider = found.id;
            result = params.get(provider);

            [provider, "provider_connected", "provider_confirm", "provider_error", "message"].forEach(name => params.delete(name));

            const rest = params.toString();
            const clean = window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash;

            history.replaceState(null, "", clean);

            let back = null;

            try {
                back = sessionStorage.getItem(RETURN_KEY);
                sessionStorage.removeItem(RETURN_KEY);
            } catch {
                // No session storage: stay here.
            }

            // The server returns to one fixed page: carry on to the page the user came from.
            if (back && back !== window.location.href.split("#")[0].split("?")[0] + (rest ? `?${rest}` : "")) {
                try {
                    sessionStorage.setItem(RESULT_KEY, provider === "anilist" ? result : `${provider}:${result}`);
                } catch {
                    // Then the message is simply not shown there.
                }

                window.location.replace(back);
                return true;
            }
        } else {
            try {
                const kept = sessionStorage.getItem(RESULT_KEY);

                sessionStorage.removeItem(RESULT_KEY);

                // "mal:connected"; an older "connected" means AniList.
                const [first, second] = String(kept || "").includes(":") ? kept.split(":") : ["anilist", kept];

                provider = first;
                result = second;
            } catch {
                result = null;
            }
        }

        const known = result && PROVIDERS.some(item => item.id === provider) ? oauthMessage(provider, result) : null;

        if (!known) return false;

        if (!isMember()) {
            openMenu(() => viewAuth("login", `${known.text} Log in to continue.`));
            return false;
        }

        if (result === "confirm") {
            await openMenuWith(() => openConfirmation(provider));
        } else if (result === "connected") {
            await openMenuWith(() => openProvider(provider, known.text));
        } else {
            openMenu(() => viewMessage(known.text, { error: Boolean(known.error), back: true }));
        }

        return false;
    }

    /* ---------- "is this your account?" ---------- */

    async function openConfirmation(provider) {
        const name = providerLabel(provider);

        show(() => viewWorking(`Checking the ${name} login...`, name));

        try {
            const item = (await Backend.getPendingConnections()).find(found => found.provider === provider);

            if (!item) {
                show(() => viewMessage(`That ${name} request has expired. Connect ${name} again.`, { error: true, back: true }));
                return;
            }

            show(() => viewConfirmConnection(item));
        } catch (error) {
            showFailure(error);
        }
    }

    async function decideConnection(provider, confirmationId) {
        const name = providerLabel(provider);

        show(() => viewWorking(confirmationId ? `Connecting ${name}...` : `Discarding the ${name} login...`, name));

        try {
            await Backend.decideConnection(provider, confirmationId);

            if (confirmationId) await openProvider(provider, `${name} is connected.`);
            else show(() => viewMessage(`Nothing was connected.`, { back: true }));
        } catch (error) {
            showFailure(error);
        }
    }

    function viewConfirmConnection(item) {
        const name = providerLabel(item.provider);
        const lines = [
            identity(account?.name || name, name),
            el("p", "account-note", `Connect the ${name} account "${item.username}" (number ${item.providerUserId}) to your Anime-Shenron account?`),
            el("p", "account-hint", `Say no if this is not your own ${name} account, or if you did not just sign in to ${name}.`)
        ];

        if (item.currentUsername && item.currentUsername !== item.username) {
            lines.push(el("p", "account-error", `This replaces the connected account "${item.currentUsername}".`));
        }

        lines.push(
            actionButton(`Yes, connect "${item.username}"`, "account-btn account-btn-primary", () => decideConnection(item.provider, item.confirmationId)),
            actionButton("No, do not connect", "account-btn", () => decideConnection(item.provider, null))
        );

        return lines;
    }

    async function openMenuWith(action) {
        menu.hidden = false;
        document.documentElement.classList.add("account-open");
        profileButton.setAttribute("aria-expanded", "true");

        await action();
    }

    /* ---------- the first import from AniList ---------- */

    async function startInitialImport() {
        if (window.AnimeLibrary) await Promise.race([AnimeLibrary.idle(), sleep(5000)]);

        show(() => viewWorking("Reading your AniList list...", "Import from AniList"));

        try {
            const data = await Backend.sync.initialPreview();

            show(() => viewInitial(data));
        } catch (error) {
            showFailure(error);
        }
    }

    async function runInitialImport(ids, data) {
        show(() => viewWorking(`Adding ${ids.length} anime...`, "Import from AniList"));

        try {
            const result = await Backend.sync.initialImport(ids);

            await AnimeLibrary.refresh();
            show(() => viewImportResult(result, data));
        } catch (error) {
            showFailure(error);
        }
    }

    /* ---------- preview, approval, rejection ---------- */

    // Is this preview still good? A preview belongs to the login that made it and
    // to a few minutes of time; the server checks both again, this only avoids a pointless request.
    function previewProblem(created) {
        if (!account || created.ownerId !== account.userId) {
            return "This preview was made for another login. Create a new one.";
        }

        if (created.canApprove === false) {
            return "This preview cannot be approved because a connection could not be read. Create a new one.";
        }

        if (created.expiresAt && Date.now() > Date.parse(created.expiresAt)) {
            return "This preview has expired. Create a new one.";
        }

        return null;
    }

    function viewNewPreview(text) {
        return viewMessage(text, {
            error: true,
            back: true,
            extra: actionButton("Create a new preview", "account-btn account-btn-primary", startPreview)
        });
    }

    /* A preview that could not be made because a connection could not be read: say which one, and make retrying easy. */
    function viewPreviewBlocked(error) {
        const failed = error.body?.providers?.length ? error.body.providers : [{ provider: error.body?.provider, message: Backend.explain(error), code: error.code }];

        const lines = [
            identity(account.name, "Review changes"),
            el("p", "account-error", "Nothing was changed, and nothing can be approved yet.")
        ];

        for (const item of failed) {
            lines.push(el("p", "account-error", `${item.provider ? `${providerLabel(item.provider)}: ` : ""}${Backend.explain({ ...error, code: item.code, message: item.message })}`));

            if (/_REAUTH_REQUIRED$/.test(item.code || "") && item.provider) {
                lines.push(actionButton(`Reconnect ${providerLabel(item.provider)}`, "account-btn account-btn-primary", () => connectProvider(item.provider)));
            }
        }

        lines.push(
            actionButton("Try again", "account-btn account-btn-primary", startPreview),
            el("p", "account-hint", "Trying again is safe: nothing is imported until you approve a preview that could be read completely."),
            backButton("Back", viewSync)
        );

        return lines;
    }

    async function startPreview() {
        if (window.AnimeLibrary) await Promise.race([AnimeLibrary.idle(), sleep(5000)]);

        show(() => viewWorking("Comparing Anime-Shenron, AniList and MyAnimeList...", "Review changes"));

        try {
            const created = await Backend.sync.createPreview();

            created.ownerId = account?.userId ?? null;
            show(() => viewPreview(created));
        } catch (error) {
            if (error.body?.canApprove === false || error.body?.providers) {
                if (!(error.status === 401 && !Backend.getUser())) show(() => viewPreviewBlocked(error));
            } else {
                showFailure(error);
            }
        }
    }

    async function approvePreview(created, confirmBlockedRemovals) {
        const problem = previewProblem(created);

        if (problem) {
            show(() => viewNewPreview(problem));
            return;
        }

        show(() => viewWorking("Synchronising...", "Review changes"));

        let body;

        try {
            body = await Backend.sync.approve(created.previewId, { confirmBlockedRemovals });
        } catch (error) {
            // A run that finished with errors is answered 502 with the full result.
            if (error.body?.synchronization) {
                body = error.body;
            } else {
                // The preview may be expired, used, or out of date: say so, and offer a new one.
                if (["STATE_CHANGED", "PREVIEW_EXPIRED", "PREVIEW_NOT_PENDING"].includes(error.code)) {
                    show(() => viewNewPreview(Backend.explain(error)));
                } else {
                    showFailure(error);
                }

                return;
            }
        }

        // Changes from AniList or MyAnimeList may have been copied into the list: read it again.
        AnimeLibrary.refresh();
        loadProviders().catch(() => {});

        show(() => viewSyncResult(body));
    }

    async function rejectPreview(created) {
        try {
            await Backend.sync.reject(created.previewId);
            show(() => viewMessage("Preview cancelled. Nothing was changed.", { back: true }));
        } catch (error) {
            showFailure(error);
        }
    }

    /* ---------- Sync now ---------- */

    async function syncNow() {
        if (window.AnimeLibrary) await Promise.race([AnimeLibrary.idle(), sleep(5000)]);

        show(() => viewWorking("Synchronising Anime-Shenron, AniList and MyAnimeList...", "Sync now"));

        try {
            const body = await Backend.sync.run();

            AnimeLibrary.refresh();
            loadProviders().catch(() => {});
            show(() => viewSyncResult(body));
        } catch (error) {
            showFailure(error);
        }
    }

    /* ---------- conflicts, history, operations, matching ---------- */

    async function openConflicts(notice) {
        show(() => viewWorking("Loading conflicts...", "Conflicts"));

        try {
            // The counts on the Synchronisation page follow what is settled here.
            await loadProviders().catch(() => {});

            const answer = await Backend.sync.conflicts();

            show(() => viewConflicts(answer.conflicts || [], notice));
        } catch (error) {
            showFailure(error);
        }
    }

    /* One choice applied to many value conflicts, one at a time. Failures stay open. */
    async function resolveMany(conflicts, source) {
        let failed = 0;

        for (const [index, conflict] of conflicts.entries()) {
            show(() => viewWorking(`Saving ${index + 1} of ${conflicts.length}...`, "Conflicts"));

            try {
                await Backend.sync.resolveConflict(conflict.id, source);
            } catch {
                failed += 1;
            }
        }

        AnimeLibrary.refresh();
        await openConflicts(failed ? `${failed} could not be saved and are still listed.` : "All saved.");
    }

    async function resolve(conflict, source) {
        show(() => viewWorking("Saving your choice...", "Conflicts"));

        try {
            await Backend.sync.resolveConflict(conflict.id, source);
            AnimeLibrary.refresh();
            await openConflicts(source === "delete"
                ? "Saved. The anime will be removed everywhere at the next synchronisation."
                : "Saved.");
        } catch (error) {
            if (error.code === "CONFLICT_STALE") {
                show(() => viewMessage(Backend.explain(error), {
                    error: true,
                    back: true,
                    extra: actionButton("Review conflicts again", "account-btn account-btn-primary", () => openConflicts())
                }));
            } else {
                showFailure(error);
            }
        }
    }

    async function openRuns() {
        show(() => viewWorking("Loading history...", "Synchronisation history"));

        try {
            const answer = await Backend.sync.runs();

            show(() => viewRuns(answer.runs || []));
        } catch (error) {
            showFailure(error);
        }
    }

    async function openOperations() {
        show(() => viewWorking("Loading recent operations...", "Recent operations"));

        try {
            const answer = await Backend.sync.operations(50);

            show(() => viewOperations(answer.operations || []));
        } catch (error) {
            showFailure(error);
        }
    }

    async function openMappings(notice) {
        show(() => viewWorking("Loading matching issues...", "Matching"));

        try {
            await loadProviders().catch(() => {});

            const answer = await Backend.mappings.list();
            // Extra information: the open issues are shown even without it.
            const hidden = await Backend.mappings.hidden().catch(() => ({ issues: [] }));

            show(() => viewMappings(answer.issues || [], notice, hidden.issues || []));
        } catch (error) {
            showFailure(error);
        }
    }

    /* Links one AniList anime to one MyAnimeList entry. Both numbers are checked here and again by the server. */
    async function linkEntries(anilistId, malId) {
        const valid = value => Number.isInteger(value) && value > 0 && value <= 2147483647;

        if (!valid(anilistId) || !valid(malId)) {
            await openMappings("Both numbers must be whole numbers above zero. Nothing was changed.");
            return;
        }

        show(() => viewWorking("Saving the match...", "Matching"));

        try {
            const answer = await Backend.mappings.resolve(anilistId, malId);

            // AniList confirms some matches (shared with everyone); one it cannot confirm stays this account's own.
            const scope = answer && answer.scope === "user"
                ? " AniList could not confirm it, so it applies to your account only."
                : "";

            await openMappings(`Saved: AniList #${anilistId} is MyAnimeList #${malId}.${scope} It is used from the next synchronisation.`);
        } catch (error) {
            // The server refuses a match that contradicts one it already has: say so in its words.
            if (error.status === 400) await openMappings(`Not saved: ${error.message}`);
            else showFailure(error);
        }
    }

    async function dismissMapping(issue) {
        try {
            await Backend.mappings.dismiss(issue.id);
            await openMappings("Hidden for now. It stays hidden while nothing about it changes, and you can show it again below.");
        } catch (error) {
            if (error.status === 404) await openMappings("That one was already settled.");
            else showFailure(error);
        }
    }

    async function reopenMapping(issue) {
        try {
            await Backend.mappings.reopen(issue.id);
            await openMappings("Shown again.");
        } catch (error) {
            if (error.status === 404) await openMappings("That one was already settled.");
            else showFailure(error);
        }
    }

    /* ---------- this browser's list from before accounts ---------- */

    async function runMigration(includeHistory) {
        show(() => viewWorking("Adding your saved list to your account...", "Browser list"));

        const result = await AnimeLibrary.migrateLegacy({ includeHistory });

        if (result.ok) show(() => viewMigrated(result));
        else show(() => viewMessage(`${result.message} Nothing was removed from this browser. You can try again.`, { error: true, back: true }));
    }

    /* ---------- password and deleting the account ---------- */

    async function changePassword(current, next) {
        await Backend.changePassword(current, next);
    }

    async function deleteAccount(password) {
        await Backend.deleteAccount(password);

        syncAccountFromBackend();
        forget();
        drawButton();
        show(() => viewMessage("Your account was deleted.", { back: true }));
    }


    /* ==================================================
       9. THE MENU'S VIEWS
    ================================================== */

    function identity(name, subtitle) {
        const avatar = el("span", "account-avatar");

        avatar.append(el("span", "profile-icon"));

        const text = el("div", "account-id-text");

        text.append(el("p", "account-name", name), el("p", "account-sub", subtitle));

        const row = el("div", "account-id");

        row.append(avatar, text);

        return row;
    }

    function backButton(label = "Back", to = null) {
        return actionButton(label, "account-btn account-btn-quiet", () => show(to || home()));
    }

    function heading(text) {
        return el("p", "account-heading", text);
    }

    function list(items) {
        const container = el("ul", "account-list");

        items.forEach(item => container.append(item));

        return container;
    }

    function listItem(title, lines = []) {
        const item = el("li", "account-item");

        item.append(el("strong", "", title));
        lines.filter(Boolean).forEach(line => item.append(el("small", "", line)));

        return item;
    }

    function serverNote() {
        return Backend.getState() === "unreachable"
            ? [
                el("p", "account-error", "The Anime-Shenron server cannot be reached. Your list can be read but not changed."),
                actionButton("Try again", "account-btn", () => Backend.recheck().then(() => show(home())))
            ]
            : [];
    }

    function viewGuest() {
        return [
            identity("Guest", "Log in to keep your list in your account."),
            ...serverNote(),
            actionButton("Log in", "account-btn account-btn-primary", () => show(() => viewAuth("login"))),
            actionButton("Create account", "account-btn", () => show(() => viewAuth("register"))),
            el("hr", "account-divider"),
            el("p", "account-note", "Bring a list over from another site:"),
            actionButton("Import from MyAnimeList", "account-btn", () => show(viewMal))
        ];
    }

    function viewAuth(mode, notice = "") {
        const registering = mode === "register";
        const form = el("form", "account-form");
        const error = el("p", "account-error");

        error.setAttribute("role", "alert");
        error.hidden = true;

        const userLabel = el("label", "account-label", "Username");
        const user = el("input", "account-input");

        user.type = "text";
        user.autocomplete = "username";
        user.spellcheck = false;
        user.maxLength = 24;
        user.required = true;
        userLabel.append(user);

        const passLabel = el("label", "account-label", "Password");
        const pass = el("input", "account-input");

        pass.type = "password";
        pass.autocomplete = registering ? "new-password" : "current-password";
        pass.maxLength = 128;
        pass.required = true;
        passLabel.append(pass);

        const fields = [userLabel, passLabel];
        let again = null;

        if (registering) {
            const againLabel = el("label", "account-label", "Repeat password");

            again = el("input", "account-input");
            again.type = "password";
            again.autocomplete = "new-password";
            again.maxLength = 128;
            again.required = true;
            againLabel.append(again);
            fields.push(againLabel);
        }

        const submit = el("button", "account-btn account-btn-primary", registering ? "Create account" : "Log in");

        submit.type = "submit";

        form.append(...fields, error, submit);
        form.addEventListener("submit", async event => {
            event.preventDefault();

            error.hidden = true;

            if (registering && pass.value !== again.value) {
                error.textContent = "The two passwords are not the same.";
                error.hidden = false;
                return;
            }

            submit.disabled = true;
            submit.textContent = "One moment...";

            try {
                await submitAuth(mode, user.value.trim(), pass.value);
                pass.value = "";

                if (again) again.value = "";

                await afterLogin();
            } catch (failure) {
                submit.disabled = false;
                submit.textContent = registering ? "Create account" : "Log in";
                error.textContent = Backend.explain(failure);
                error.hidden = false;
            }
        });

        const note = registering
            ? "3 to 24 letters, numbers or underscores. Password: 8 to 128 characters."
            : "";

        return [
            identity(registering ? "Create account" : "Log in", "Your Anime-Shenron account"),
            ...(notice ? [el("p", "account-note", notice)] : []),
            form,
            ...(note ? [el("p", "account-hint", note)] : []),
            actionButton(registering ? "I already have an account" : "Create an account instead", "account-btn account-btn-quiet", () => show(() => viewAuth(registering ? "login" : "register"))),
            backButton()
        ];
    }

    function providerSummary(id) {
        const name = providerLabel(id);
        const found = providers?.[id];

        if (!found) return `${name}: checking...`;
        if (!found.connected) return `${name}: not connected`;
        if (found.needsReconnect) return `${name}: reconnect needed`;

        return `${name}: connected as ${found.name}`;
    }

    function viewMember() {
        const saved = window.AnimeLibrary ? AnimeLibrary.counts().ALL : 0;
        const links = el("div", "account-links");
        const old = window.AnimeLibrary?.legacy();

        links.append(
            pageLink("My Library", "browse.html?view=library"),
            pageLink("Watchlist", "browse.html?view=watchlist"),
            pageLink("History", "browse.html?view=history")
        );

        const loaded = window.AnimeLibrary?.status().loaded;

        return [
            identity(account.name, "Anime-Shenron account"),
            ...serverNote(),
            el("p", "account-note", loaded ? `${saved} anime in your account.` : "Loading your list..."),
            ...PROVIDERS.map(item => el("p", "account-hint", providerSummary(item.id))),
            actionButton("AniList", "account-btn account-btn-primary", () => openProvider("anilist")),
            actionButton("MyAnimeList", "account-btn account-btn-primary", () => openProvider("mal")),
            actionButton("Synchronisation", "account-btn", () => openSync()),
            ...(old && old.count > 0 && !old.migrated
                ? [actionButton(`Add this browser's saved list (${old.count})`, "account-btn", () => show(() => viewMigrate(old)))]
                : []),
            actionButton("Import from MyAnimeList", "account-btn", () => show(viewMal)),
            links,
            el("hr", "account-divider"),
            actionButton("Change password", "account-btn account-btn-quiet", () => show(viewPassword)),
            actionButton("Delete account", "account-btn account-btn-quiet", () => show(viewDelete)),
            actionButton("Log out", "account-btn account-btn-danger", logout)
        ];
    }

    function viewLogoutPending(count) {
        return [
            identity(account.name, "Not saved yet"),
            el("p", "account-error", `${count} change${count === 1 ? " has" : "s have"} not been saved to your account yet. Logging out now loses ${count === 1 ? "it" : "them"}.`),
            actionButton("Wait and try again", "account-btn account-btn-primary", logout),
            actionButton("Log out anyway", "account-btn account-btn-danger", finishLogout),
            backButton("Stay logged in")
        ];
    }

    /* ---------- the actions that apply to every connection ---------- */

    // Buttons shared by every connection page and the Synchronisation page: one set of
    // controls, one synchronisation engine on the server.
    function syncActions() {
        const waiting = syncStatus || {};

        return [
            actionButton("Sync now", "account-btn account-btn-primary", syncNow),
            el("p", "account-hint", "Synchronises all connected lists at once. Removals that look like a mistake are held back for your review."),
            actionButton("Review changes", "account-btn", startPreview),
            el("p", "account-hint", "Compares Anime-Shenron, AniList and MyAnimeList. Nothing changes until you approve."),
            actionButton(waiting.pendingConflicts ? `Conflicts (${waiting.pendingConflicts})` : "Conflicts", "account-btn", () => openConflicts()),
            actionButton(waiting.openMappingIssues ? `Matching issues (${waiting.openMappingIssues})` : "Matching issues", "account-btn", () => openMappings()),
            actionButton("Synchronisation history", "account-btn", openRuns),
            actionButton("Recent operations", "account-btn", openOperations)
        ];
    }

    /* ---------- one connection: AniList or MyAnimeList ---------- */

    const INTRO = {
        anilist: "Connect AniList to import your list and keep your lists in step. You log in on anilist.co: Anime-Shenron never sees your AniList password, and the access token stays on the server.",
        mal: "Connect MyAnimeList to keep it in step with Anime-Shenron and AniList. You log in on myanimelist.net: Anime-Shenron never sees your MyAnimeList password, and the access tokens stay on the server."
    };

    const SIGN_UP = {
        anilist: "https://anilist.co/signup",
        mal: "https://myanimelist.net/register.php"
    };

    function viewProvider(id, notice = "") {
        const name = providerLabel(id);
        const found = providers?.[id];
        const lines = [identity(account.name, name)];

        if (notice) lines.push(el("p", "account-note", notice));

        if (!found || !found.connected) {
            lines.push(el("p", "account-note", INTRO[id]));

            if (found && found.configured === false) {
                lines.push(el("p", "account-error", `This server has no ${name} login set up yet, so ${name} cannot be connected. The person who runs the server can add it (see the server's .env.example).`));
            } else {
                lines.push(actionButton(`Connect ${name}`, "account-btn account-btn-primary", () => connectProvider(id)));
            }

            lines.push(externalLink(`Sign up on ${name}`, SIGN_UP[id]));
        } else {
            lines.push(el("p", "account-note", `Connected as ${found.name}.`));

            if (found.needsReconnect) {
                lines.push(
                    el("p", "account-error", `The ${name} connection has expired. Connect again to keep syncing.`),
                    actionButton(`Reconnect ${name}`, "account-btn account-btn-primary", () => connectProvider(id))
                );
            } else {
                if (found.lastError) lines.push(el("p", "account-error", `${name}: ${found.lastError}`));
                if (found.retryAfter) lines.push(el("p", "account-hint", `${name} will be tried again after ${when(found.retryAfter) || found.retryAfter}.`));

                lines.push(
                    found.needsInitialSync
                        ? el("p", "account-note", `First synchronisation: nothing has been imported from ${name} yet. Review it first; nothing changes until you approve.`)
                        : el("p", "account-hint", found.lastSuccessAt ? `Last successful synchronisation: ${when(found.lastSuccessAt)}.` : "Not synchronised yet.")
                );

                if (found.needsInitialSync) {
                    lines.push(actionButton("Review first synchronisation", "account-btn account-btn-primary", startPreview));
                }

                if (id === "anilist") {
                    lines.push(
                        actionButton("Import from AniList", "account-btn", startInitialImport),
                        el("p", "account-hint", "Brings in anime you have on AniList and not here. You choose which.")
                    );
                }

                lines.push(...syncActions());
            }

            lines.push(
                el("hr", "account-divider"),
                actionButton(`Disconnect ${name}`, "account-btn account-btn-danger", () => show(() => viewDisconnect(id)))
            );
        }

        lines.push(backButton());

        return lines;
    }

    const viewAniList = notice => viewProvider("anilist", notice);

    function viewReconnect(id = "anilist") {
        const name = providerLabel(id);

        return [
            identity(account?.name || name, name),
            el("p", "account-error", `The ${name} connection has expired. Nothing was changed. Connect ${name} again to continue.`),
            actionButton(`Reconnect ${name}`, "account-btn account-btn-primary", () => connectProvider(id)),
            backButton()
        ];
    }

    function viewDisconnect(id = "anilist") {
        const name = providerLabel(id);

        return [
            identity(account.name, `Disconnect ${name}`),
            el("p", "account-note", `Anime-Shenron forgets the ${name} connection. Your Anime-Shenron list and your ${name} list both stay exactly as they are. You can connect again later.`),
            actionButton(`Disconnect ${name}`, "account-btn account-btn-danger", () => disconnectProvider(id)),
            backButton("Cancel", () => viewProvider(id))
        ];
    }

    /* ---------- automatic synchronisation: never fails silently ---------- */

    // What the server records when an automatic synchronisation could not finish
    // (status.autoSync.lastFailure), in plain words, with the way forward.
    function autoSyncLines(status) {
        const auto = status.autoSync || {};
        const failure = auto.lastFailure;
        const lines = [];

        if (!failure) {
            if (auto.pending) {
                lines.push(el("p", "account-hint", `An automatic synchronisation is waiting${auto.pending.dueAt ? ` (due ${when(auto.pending.dueAt) || auto.pending.dueAt})` : ""}.`));
            }

            return lines;
        }

        const who = failure.provider ? providerLabel(failure.provider) : "A connected list";

        const cause = {
            auth: `${who} has to be connected again before automatic synchronisation can continue.`,
            rate_limit: `${who} asked for a pause.`,
            network: `${who} could not be reached.`,
            busy: "Another synchronisation was running or an anime changed at the same time.",
            permanent: "It hit an error that trying again will not fix by itself."
        }[failure.category] || "Something went wrong.";

        lines.push(el("p", "account-error", `Automatic synchronisation did not finish. ${cause}`));

        if (failure.message) lines.push(el("p", "account-hint", failure.message));

        if (failure.state === "retrying") {
            lines.push(el("p", "account-hint", `Trying again${failure.nextRetryAt ? ` after ${when(failure.nextRetryAt) || failure.nextRetryAt}` : " at the next scheduled time"} (attempt ${failure.attempts}).`));
        } else if (failure.state === "gave_up") {
            lines.push(el("p", "account-hint", `Automatic attempts stopped after ${failure.attempts} tries. Nothing in your lists was lost.`));
        }

        // A login that must be renewed cannot be retried until it is: the Reconnect button below is the way forward.
        if (failure.category !== "auth" && failure.state !== "retrying") {
            lines.push(actionButton("Retry automatic sync", "account-btn account-btn-primary", retryAutoSync));
        }

        return lines;
    }

    async function retryAutoSync() {
        show(() => viewWorking("Asking for another automatic synchronisation...", "Synchronisation"));

        try {
            await Backend.sync.retryAutoSync();

            await loadProviders().catch(() => {});
            show(() => viewSync("Another automatic synchronisation was scheduled."));
        } catch (error) {
            showFailure(error);
        }
    }

    /* ---------- the Synchronisation page ---------- */

    function viewSync(notice = "") {
        const lines = [identity(account.name, "Synchronisation")];
        const status = syncStatus || {};
        const run = status.lastRun || null;

        if (notice) lines.push(el("p", "account-note", notice));

        if (status.running) lines.push(el("p", "account-note", "A synchronisation is running right now."));

        lines.push(...autoSyncLines(status));

        lines.push(heading("Connections"));

        for (const { id } of PROVIDERS) {
            const found = providers?.[id];
            const name = providerLabel(id);
            const item = el("li", "account-item");

            item.append(el("strong", "", name));

            if (!found || !found.connected) item.append(el("small", "", found?.configured === false ? "Not set up on this server" : "Not connected"));
            else if (found.needsReconnect) item.append(el("small", "", `Connected as ${found.name}. Reconnect needed.`));
            else item.append(el("small", "", `Connected as ${found.name}.`));

            if (found?.connected && !found.needsReconnect) {
                item.append(el("small", "", found.needsInitialSync
                    ? "First synchronisation still to do."
                    : (found.lastSuccessAt ? `Last successful synchronisation: ${when(found.lastSuccessAt)}.` : "Not synchronised yet.")));
            }

            if (found?.lastError) item.append(el("small", "account-error", `Error: ${found.lastError}`));

            const buttons = [];

            if (!found?.connected) {
                if (found?.configured !== false) buttons.push(actionButton(`Connect ${name}`, "account-btn", () => connectProvider(id)));
            } else {
                if (found.needsReconnect) buttons.push(actionButton(`Reconnect ${name}`, "account-btn account-btn-primary", () => connectProvider(id)));
                buttons.push(actionButton(`Manage ${name}`, "account-btn account-btn-quiet", () => show(() => viewProvider(id))));
            }

            if (buttons.length) {
                const row = el("div", "account-choice");

                row.append(...buttons);
                item.append(row);
            }

            lines.push(list([item]));
        }

        lines.push(heading("Last synchronisation"));

        if (!run) {
            lines.push(el("p", "account-note", "No synchronisation has been run yet."));
        } else {
            lines.push(el("p", "account-note", `${when(run.completedAt || run.startedAt)}: ${run.status}${run.trigger ? ` (${run.trigger})` : ""}`));
            if (run.error) lines.push(el("p", "account-error", run.error));
        }

        lines.push(el("p", "account-hint",
            "Automatic synchronisation is run by the server on its own schedule and after list changes; this page shows when it last ran. It can be switched off in the server's settings."));

        if (status.pendingDeletions) lines.push(el("p", "account-hint", `${status.pendingDeletions} removal${status.pendingDeletions === 1 ? " is" : "s are"} held back until you review them.`));

        lines.push(...syncActions(), backButton());

        return lines;
    }

    /* ---------- the first import ---------- */

    function viewInitial(data) {
        const only = data.preview?.onlyInAniList || [];
        const summary = data.summary || {};
        const selected = new Set(only.map(item => item.anilistId));
        const shown = only.slice(0, 500);

        const boxes = new Map();
        const importButton = el("button", "account-btn account-btn-primary");

        importButton.type = "button";

        function update() {
            importButton.textContent = `Add ${selected.size} selected`;
            importButton.disabled = selected.size === 0;
        }

        importButton.addEventListener("click", () => runInitialImport([...selected], data));

        const rows = shown.map(item => {
            const entry = item.anilist || {};
            const label = el("label", "account-check");
            const box = el("input");

            box.type = "checkbox";
            box.checked = true;
            box.addEventListener("change", () => {
                if (box.checked) selected.add(item.anilistId);
                else selected.delete(item.anilistId);

                update();
            });
            boxes.set(item.anilistId, box);

            const text = el("span", "account-check-text");

            text.append(el("strong", "", nameOf(item.anilistId, entry.title)));
            text.append(el("small", "", [
                statusLabel(entry.status),
                entry.score ? `${entry.score} / 10` : null,
                entry.progress ? valueText("progress", entry.progress) : null
            ].filter(Boolean).join(" · ")));

            if (entry.originalStatus === "REPEATING") {
                text.append(el("small", "", "Repeating on AniList. It is saved here as Watching."));
            }

            label.append(box, text);

            const row = el("li", "account-item");

            row.append(label);

            return row;
        });

        const all = actionButton("Select none", "account-btn account-btn-quiet", () => {
            const select = selected.size === 0;

            only.forEach(item => (select ? selected.add(item.anilistId) : selected.delete(item.anilistId)));
            boxes.forEach((box, id) => { box.checked = selected.has(id); });
            all.textContent = select ? "Select none" : "Select all";
            update();
        });

        update();

        const lines = [
            identity(account.name, "Import from AniList"),
            el("p", "account-note",
                `${data.fetchedFromAniList ?? 0} anime on AniList. ${summary.onlyInAniList || 0} are not here yet, ${summary.onlyInAnimeShenron || 0} are only here, ${summary.differences || 0} differ, ${summary.matching || 0} match.`)
        ];

        if (!only.length) {
            lines.push(el("p", "account-note", "Nothing new to import from AniList."));

            if (summary.onlyInAnimeShenron || summary.differences) {
                lines.push(
                    el("p", "account-hint", "To bring the two lists in step, review the changes."),
                    actionButton("Review changes", "account-btn account-btn-primary", startPreview)
                );
            }
        } else {
            lines.push(
                el("p", "account-hint", "Only anime that are not in your account are added. Nothing is changed on AniList."),
                all,
                list(rows)
            );

            if (only.length > shown.length) {
                lines.push(el("p", "account-hint", `Showing the first ${shown.length} of ${only.length}. All ${only.length} are selected.`));
            }

            lines.push(importButton);
        }

        lines.push(backButton("Back", viewAniList));

        return lines;
    }

    function viewImportResult(result, data) {
        const lines = [
            identity(account.name, "Import finished"),
            el("p", "account-note", `${result.importedCount} added to your account${result.skippedCount ? `, ${result.skippedCount} skipped (already here or not valid)` : ""}.`)
        ];

        const other = (data?.summary?.onlyInAnimeShenron || 0) + (data?.summary?.differences || 0);

        if (other) {
            lines.push(
                el("p", "account-hint", "Some anime are only here, or differ from AniList. Review the changes to bring them in step."),
                actionButton("Review changes", "account-btn account-btn-primary", startPreview)
            );
        }

        lines.push(
            pageLink("Open My Library", "browse.html?view=library"),
            actionButton("Done", "account-btn account-btn-quiet", () => closeMenu({ restoreFocus: true }))
        );

        return lines;
    }

    /* ---------- preview, approval ---------- */

    // The server's names for a platform in a change's `target`, and the matching value columns.
    const VALUE_KEY = { "anime-shenron": "animeShenron", anilist: "anilist", mal: "mal" };

    function currentLine(current) {
        if (!current) return null;

        const parts = [];

        if (current.status) parts.push(statusLabel(current.status));
        if (current.score !== null && current.score !== undefined) parts.push(valueText("score", current.score));
        if (current.progress !== null && current.progress !== undefined) parts.push(valueText("progress", current.progress));

        return parts.length ? `Now: ${parts.join(", ")}` : null;
    }

    function fieldLine(change, field) {
        const label = fieldLabel(field.field);

        if (change.type === "add") {
            return `${label}: ${valueText(field.field, field.willBecome)}`;
        }

        if (change.type === "conflict") {
            // One entry per platform that holds the anime, each with its own value.
            const holders = (field.available || ["anime-shenron", "anilist"]).map(id =>
                `${platformLabel(id)} has ${valueText(field.field, field[VALUE_KEY[id]])}`);

            return `${label}: ${holders.join(", ")}`;
        }

        const target = platformLabel(change.target);
        const now = field[VALUE_KEY[change.target]];

        return `${label}: ${target} has ${valueText(field.field, now)} now and will become ${valueText(field.field, field.willBecome)}.`;
    }

    function describeChange(change) {
        const name = nameOf(change.anilistId, change.title);
        const where = platformLabel(change.target);

        if (change.type === "delete") {
            return listItem(`Remove from ${where}: ${name}`, [
                currentLine(change.current),
                change.reason,
                change.blocked ? "Held back by a safety limit." : null
            ]);
        }

        const title = change.type === "add" ? `Add to ${where}: ${name}`
            : change.type === "update" ? `Update on ${where}: ${name}`
                : `Conflict: ${name}`;

        return listItem(title, (change.fields || []).map(field => fieldLine(change, field)));
    }

    /* The changes of one group, split by the platform they will change. */
    function platformGroups(group) {
        const parts = [];

        for (const { id, label } of PLATFORMS) {
            const mine = group.filter(change => change.target === id);

            if (!mine.length) continue;

            parts.push(heading(`${label} (${mine.length})`), list(mine.slice(0, 300).map(describeChange)));

            if (mine.length > 300) parts.push(el("p", "account-hint", `Showing the first 300 of ${mine.length}.`));
        }

        return parts;
    }

    function viewPreview(created) {
        const data = created.preview || {};
        const changes = data.changes || [];
        const summary = data.changeSummary || { added: {}, updated: {}, deleted: {}, conflicts: 0 };
        const lines = [identity(account.name, "Review changes")];

        const toDo = changes.filter(change => change.type !== "conflict" && !change.blocked);
        const held = changes.filter(change => change.blocked);
        const conflicts = changes.filter(change => change.type === "conflict");

        // The first connection of a provider (either one): say so and say what approving does.
        const first = created.initializeProviders || [];

        if (created.mode === "initial" || first.length) {
            const names = first.map(providerLabel).join(" and ") || "A connection";

            lines.push(el("p", "account-note", `First synchronisation. Nothing has been changed yet. ${names} is being connected for the first time: approving adds its list here and changes the other platforms only where they are listed below.`));
        }

        (data.warnings || []).forEach(text => lines.push(el("p", "account-hint", text)));

        if (!changes.length) {
            lines.push(el("p", "account-note", "All connected lists already match. Nothing to do."));
            lines.push(backButton("Back", viewSync));
            return lines;
        }

        const part = (text, count) => (count ? `${count} ${text}` : null);

        lines.push(el("p", "account-note", [
            part("added to AniList", summary.added.toAniList),
            part("added to MyAnimeList", summary.added.toMal),
            part("added here", summary.added.toAnimeShenron),
            part("updated on AniList", summary.updated.onAniList),
            part("updated on MyAnimeList", summary.updated.onMal),
            part("updated here", summary.updated.inAnimeShenron),
            part("removed from AniList", summary.deleted.fromAniList),
            part("removed from MyAnimeList", summary.deleted.fromMal),
            part("removed here", summary.deleted.fromAnimeShenron),
            part("held back", summary.deleted.heldBack),
            part("in conflict", summary.conflicts)
        ].filter(Boolean).join(" · ")));

        if (toDo.length) lines.push(heading("Will be changed when you approve"), ...platformGroups(toDo));

        if (held.length) {
            lines.push(heading("Held back (not done unless you ask)"), ...platformGroups(held));
        }

        if (conflicts.length) {
            lines.push(
                heading("Conflicts: nothing changes until you choose"),
                list(conflicts.slice(0, 300).map(describeChange)),
                el("p", "account-hint", "Approving records these conflicts. Nothing is overwritten: you pick which value to keep afterwards.")
            );
        }

        (data.skipped || []).slice(0, 20).forEach(item => lines.push(el("p", "account-hint",
            `Skipped: ${nameOf(item.anilistId, item.title)}${item.target ? ` on ${platformLabel(item.target)}` : ""}${item.reason ? `: ${item.reason}` : ""}`)));

        let confirm = null;

        if (held.length) {
            const label = el("label", "account-check");

            confirm = el("input");
            confirm.type = "checkbox";

            const text = el("span", "account-check-text");

            text.append(el("strong", "", `Also carry out the ${held.length} held-back removal${held.length === 1 ? "" : "s"}`));
            text.append(el("small", "", "These look like a mistake (for example an empty answer from AniList or MyAnimeList). Only tick this if you really deleted them."));
            label.append(confirm, text);
            lines.push(label);
        }

        const minutes = created.expiresAt ? Math.max(1, Math.round((Date.parse(created.expiresAt) - Date.now()) / 60000)) : null;

        if (toDo.length || held.length || conflicts.length) {
            const approve = actionButton("Approve and synchronise", "account-btn account-btn-primary", () => {
                approve.disabled = true;                      // one click, one approval
                approvePreview(created, Boolean(confirm?.checked));
            });

            // A preview that cannot be approved (or already ran out) offers no live button.
            if (created.canApprove === false || previewProblem(created)) approve.disabled = true;

            lines.push(approve);
        }

        lines.push(actionButton("Cancel preview", "account-btn account-btn-quiet", () => rejectPreview(created)));

        if (minutes) lines.push(el("p", "account-hint", `This preview is valid for about ${minutes} minute${minutes === 1 ? "" : "s"} and can be used once.`));

        return lines;
    }

    /* ---------- the result of a synchronisation ---------- */

    function platformSummary(platform) {
        return [
            platform.created ? `${platform.created} added` : null,
            platform.updated ? `${platform.updated} updated` : null,
            platform.deleted ? `${platform.deleted} removed` : null
        ].filter(Boolean).join(", ");
    }

    function viewSyncResult(body) {
        const run = body.synchronization || {};
        const platforms = run.platforms || {};
        const outcome = run.outcome || (body.success ? "success" : "partial");
        const ok = outcome === "success";
        const lines = [identity(account.name, ok ? "Synchronisation finished" : (outcome === "not_run" ? "Nothing was synchronised" : "Finished with errors"))];

        if (outcome === "not_run") {
            lines.push(
                el("p", "account-note", run.message || body.message || "No synchronisation was run."),
                actionButton("Try again", "account-btn account-btn-primary", syncNow),
                backButton("Back", viewSync)
            );

            return lines;
        }

        lines.push(el("p", ok ? "account-note" : "account-error", ok
            ? "Synchronisation completed."
            : "Some changes could not be made. What failed was not recorded as synchronised and will be tried again next time."));

        // What happened on each of the three platforms.
        const perPlatform = PLATFORMS.map(({ id, label }) => {
            const text = platformSummary(platforms[id] || {});

            return text ? `${label}: ${text}` : null;
        }).filter(Boolean);

        lines.push(el("p", "account-note", perPlatform.join(" · ") || "Nothing needed changing."));

        // Every failure, under the platform it happened on: MyAnimeList's are as visible as AniList's.
        let failedCount = 0;
        const failedItems = [];

        for (const { id, label } of PLATFORMS) {
            for (const item of platforms[id]?.failedOperations || []) {
                failedCount++;
                failedItems.push(listItem(`${label}: ${nameOf(item.anilistId, null)}`, [item.error]));
            }
        }

        if (failedCount) lines.push(heading(`Failed (${failedCount})`), list(failedItems.slice(0, 20)));

        // A whole platform that could not be reached or whose login ended.
        for (const { id, label } of PLATFORMS) {
            const platform = platforms[id];

            if (!platform) continue;

            if (platform.error) {
                lines.push(el("p", "account-error", `${label}: ${platform.error.message || Backend.explain({ code: platform.error.code })}`));

                if (/_REAUTH_REQUIRED$/.test(platform.error.code || "") && id !== "anime-shenron") {
                    lines.push(actionButton(`Reconnect ${label}`, "account-btn account-btn-primary", () => connectProvider(id)));
                }
            }

            if (platform.skipped) lines.push(el("p", "account-hint", `${label}: ${platform.skipped} were not tried because the connection stopped.`));
        }

        // Anything the run left for a person.
        for (const id of run.needsInitialSync || []) {
            lines.push(el("p", "account-hint", `${providerLabel(id)} still needs its first synchronisation. Review it first.`));
        }

        if (run.heldDeletions) {
            lines.push(el("p", "account-hint", `${run.heldDeletions} removal${run.heldDeletions === 1 ? " was" : "s were"} held back. Review them before they are carried out.`));
        }

        const waiting = run.summary?.conflictsAwaitingApproval || run.pendingConflicts || 0;

        if (waiting) {
            lines.push(
                el("p", "account-hint", `${waiting} conflict${waiting === 1 ? " is" : "s are"} waiting for your choice.`),
                actionButton("Resolve conflicts", "account-btn account-btn-primary", () => openConflicts())
            );
        }

        if (!ok || run.heldDeletions || (run.needsInitialSync || []).length) lines.push(actionButton("Review changes again", "account-btn", startPreview));

        lines.push(actionButton("Done", "account-btn account-btn-quiet", () => closeMenu({ restoreFocus: true })));

        return lines;
    }

    /* ---------- conflicts ---------- */

    function conflictValues(conflict) {
        const values = conflict.values || {};
        const available = conflict.available || ["anime-shenron", "anilist"];

        return available.map(id => ({
            id,
            label: platformLabel(id),
            value: values[{ "anime-shenron": "animeShenron", anilist: "aniList", mal: "mal" }[id]]
        }));
    }

    function viewConflicts(conflicts, notice = "") {
        const lines = [identity(account.name, "Conflicts")];

        if (notice) lines.push(el("p", "account-note", notice));

        if (!conflicts.length) {
            lines.push(el("p", "account-note", "No conflicts. Nothing is waiting for your choice."), backButton("Back", viewSync));
            return lines;
        }

        lines.push(
            el("p", "account-hint", "The same anime was changed in more than one place. Nothing is overwritten until you choose."),
            el("p", "account-hint", "Your choice is written to every platform listed for that anime, even where it changed again since this was found.")
        );

        const items = conflicts.map(conflict => {
            const isEntry = conflict.kind === "entry" || conflict.field === "entry";
            const holders = conflictValues(conflict);
            const deleted = conflict.deletedOn || [];

            const item = listItem(
                isEntry
                    ? `${nameOf(conflict.anilistId, conflict.title)}: removed in one place, still there in another`
                    : `${nameOf(conflict.anilistId, conflict.title)}: ${fieldLabel(conflict.field)}`,
                holders.map(holder => `${holder.label}: ${isEntry ? holder.value : valueText(conflict.field, holder.value)}`)
            );

            const row = el("div", "account-choice");

            for (const holder of holders) {
                // A platform that no longer has the anime has no version to keep.
                if (isEntry && deleted.includes(holder.id)) continue;

                row.append(actionButton(
                    isEntry
                        ? `Keep ${holder.label}'s version (${holder.value})`
                        : `Keep ${holder.label}: ${valueText(conflict.field, holder.value)}`,
                    "account-btn",
                    () => resolve(conflict, holder.id)
                ));
            }

            if (isEntry) row.append(actionButton("Delete it everywhere", "account-btn account-btn-danger", () => resolve(conflict, "delete")));

            item.append(row);
            Object.assign(item.dataset, { anime: conflict.anilistId || "", title: conflict.title || "" });

            return item;
        });

        const bulk = window.EasySync?.bulk(conflicts, platformLabel, resolveMany);

        if (bulk) lines.push(bulk);
        lines.push(list(items), backButton("Back", viewSync));

        return lines;
    }

    function when(text) {
        const time = Date.parse(String(text || "").replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(String(text || "")) ? "" : "Z"));

        return Number.isFinite(time) ? new Date(time).toLocaleString() : "";
    }

    /* ---------- history and recent operations ---------- */

    function viewRuns(runs) {
        const lines = [identity(account.name, "Synchronisation history")];

        if (!runs.length) {
            lines.push(el("p", "account-note", "No synchronisation has been run yet."));
        } else {
            lines.push(list(runs.map(run => listItem(
                `${when(run.started_at)}: ${run.status}`,
                [
                    `${run.entries_updated || 0} changed, ${run.conflicts_found || 0} in conflict`,
                    run.trigger_type ? `Started: ${run.trigger_type}` : null,
                    run.error_message
                ]
            ))));
        }

        lines.push(backButton("Back", viewSync));

        return lines;
    }

    const OPERATION_WORD = { create: "Add to", update: "Update on", delete: "Remove from" };

    function viewOperations(operations) {
        const lines = [identity(account.name, "Recent operations")];

        if (!operations.length) {
            lines.push(el("p", "account-note", "Nothing has been sent yet."));
        } else {
            lines.push(list(operations.map(op => {
                const platform = platformLabel(String(op.target || "").replace("_", "-"));
                const failed = op.status && !["succeeded", "completed"].includes(op.status);

                return listItem(
                    `${OPERATION_WORD[op.type] || op.type} ${platform}: ${nameOf(op.anilistId, null)}`,
                    [
                        `${op.status}${op.completedAt ? ` · ${when(op.completedAt)}` : ""}`,
                        failed ? op.errorMessage : null
                    ]
                );
            })));
        }

        lines.push(backButton("Back", viewSync));

        return lines;
    }

    /* ---------- matching AniList and MyAnimeList entries ---------- */

    const ISSUE_TEXT = {
        unmatched: "No AniList anime is linked to this MyAnimeList entry, so it was not imported.",
        ambiguous: "More than one AniList anime claims this MyAnimeList entry, so none was chosen for you.",
        conflicting_mapping: "This contradicts a match that was already saved. The saved match was kept and nothing was changed.",
        missing_mal_id: "AniList does not say which MyAnimeList entry this anime is, so it was not sent to MyAnimeList.",
        unavailable: "MyAnimeList does not accept this anime, so it is skipped."
    };

    function numberField(label) {
        const wrapper = el("label", "account-label", label);
        const input = el("input", "account-input");

        input.type = "number";
        input.min = "1";
        input.step = "1";
        input.inputMode = "numeric";
        wrapper.append(input);

        return { wrapper, input };
    }

    /* "Link them": two numbers and a button. Pre-filled with whatever the issue already knows. */
    function linkForm(anilistId, malId) {
        const form = el("form", "account-form");
        const first = numberField("AniList anime number");
        const second = numberField("MyAnimeList number");

        if (anilistId) first.input.value = String(anilistId);
        if (malId) second.input.value = String(malId);

        const submit = el("button", "account-btn account-btn-primary", "Link them");

        submit.type = "submit";
        form.append(first.wrapper, second.wrapper, submit);
        form.addEventListener("submit", event => {
            event.preventDefault();
            submit.disabled = true;                          // one click, one save
            linkEntries(Number(first.input.value), Number(second.input.value));
        });

        return form;
    }

    const issueName = issue => issue.title ||
        (issue.provider === "mal" ? `MyAnimeList #${issue.providerMediaId}` : `AniList #${issue.anilistId}`);

    function viewMappings(issues, notice = "", hidden = []) {
        const lines = [identity(account.name, "Matching issues")];

        if (notice) lines.push(el("p", "account-note", notice));

        lines.push(el("p", "account-hint", "We could not match these between your lists. Tap the picture that is the same anime."));

        if (!issues.length) {
            lines.push(el("p", "account-note", "Nothing is waiting. Every entry was matched."));
        }

        const items = issues.map(issue => {
            const item = listItem(issueName(issue), [ISSUE_TEXT[issue.kind] || issue.kind, issue.detail]);
            const candidates = issue.candidates || [];

            if (issue.kind === "ambiguous" && issue.providerMediaId) {
                const row = el("div", "account-choice");

                for (const candidate of candidates) {
                    row.append(actionButton(
                        `It is ${candidate.title || `AniList #${candidate.anilistId}`} (AniList #${candidate.anilistId})`,
                        "account-btn",
                        () => linkEntries(candidate.anilistId, issue.providerMediaId)
                    ));
                }

                item.append(row);
            }

            if (issue.kind === "conflicting_mapping") {
                // Already saved matches: shown so the person can see what is in the way.
                candidates.forEach(saved => item.append(el("small", "", saved.malId
                    ? `Saved: AniList #${saved.anilistId} is MyAnimeList #${saved.malId}`
                    : `In the way: ${saved.title || "AniList"} (AniList #${saved.anilistId})`)));
            }

            if (["unmatched", "ambiguous", "missing_mal_id"].includes(issue.kind)) {
                const manual = el("details", "easy-manual");

                manual.append(el("summary", "", "Enter numbers instead"), linkForm(issue.anilistId, issue.provider === "mal" ? issue.providerMediaId : null));
                item.append(manual);
                Object.assign(item.dataset, {
                    pick: "1",
                    anime: issue.anilistId || "",
                    mal: issue.provider === "mal" ? issue.providerMediaId || "" : "",
                    title: issue.title || ""
                });
            }

            item.append(actionButton("Hide for now", "account-btn account-btn-quiet", () => dismissMapping(issue)));

            return item;
        });

        if (items.length) lines.push(list(items));

        if (hidden.length) {
            lines.push(heading(`Hidden entries (${hidden.length})`), list(hidden.map(issue => {
                const item = listItem(issueName(issue), [ISSUE_TEXT[issue.kind] || issue.kind]);

                item.append(actionButton("Show again", "account-btn account-btn-quiet", () => reopenMapping(issue)));

                return item;
            })));
        }

        lines.push(
            backButton("Back", viewSync)
        );

        return lines;
    }

    /* ---------- this browser's list from before accounts ---------- */

    function viewMigrate(old) {
        let history = true;
        const label = el("label", "account-check");
        const box = el("input");

        box.type = "checkbox";
        box.checked = true;
        box.addEventListener("change", () => { history = box.checked; });

        const text = el("span", "account-check-text");

        text.append(el("strong", "", `Also bring my viewing history (${old.historyCount})`));
        label.append(box, text);

        return [
            identity(account.name, "This browser's saved list"),
            el("p", "account-note", `This browser has ${old.count} anime saved from before accounts. Add them to your account (${account.name})?`),
            el("p", "account-hint", "Anime your account already has are left exactly as they are. Nothing is deleted from this browser."),
            ...(old.historyCount ? [label] : []),
            actionButton("Add them to my account", "account-btn account-btn-primary", () => runMigration(old.historyCount ? history : false)),
            actionButton("Not now", "account-btn account-btn-quiet", () => show(viewMember))
        ];
    }

    function viewMigrated(result) {
        return [
            identity(account.name, "Added to your account"),
            el("p", "account-note", `${result.uploaded} added to your account, ${result.alreadyThere} were already there.`),
            el("p", "account-hint", "The copy in this browser is still here. Remove it once you are sure everything is in your account."),
            actionButton("Remove the copy from this browser", "account-btn account-btn-danger", () => {
                AnimeLibrary.clearLegacy();
                show(viewMember);
            }),
            actionButton("Keep it", "account-btn account-btn-quiet", () => show(viewMember))
        ];
    }

    /* ---------- password and deleting the account ---------- */

    function passwordForm({ fields, submitText, danger = false, onSubmit, intro }) {
        const form = el("form", "account-form");
        const error = el("p", "account-error");

        error.setAttribute("role", "alert");
        error.hidden = true;

        const inputs = fields.map(([label, autocomplete]) => {
            const wrapper = el("label", "account-label", label);
            const input = el("input", "account-input");

            input.type = "password";
            input.autocomplete = autocomplete;
            input.maxLength = 128;
            input.required = true;
            wrapper.append(input);
            form.append(wrapper);

            return input;
        });

        const submit = el("button", `account-btn ${danger ? "account-btn-danger" : "account-btn-primary"}`, submitText);

        submit.type = "submit";
        form.append(error, submit);
        form.addEventListener("submit", async event => {
            event.preventDefault();

            error.hidden = true;
            submit.disabled = true;

            try {
                await onSubmit(inputs.map(input => input.value));
            } catch (failure) {
                submit.disabled = false;
                error.textContent = failure.message && !failure.status ? failure.message : Backend.explain(failure);
                error.hidden = false;
            }
        });

        return [...(intro ? [el("p", "account-note", intro)] : []), form];
    }

    function viewPassword() {
        return [
            identity(account.name, "Change password"),
            ...passwordForm({
                fields: [["Current password", "current-password"], ["New password", "new-password"], ["Repeat new password", "new-password"]],
                submitText: "Change password",
                onSubmit: async ([current, next, again]) => {
                    if (next !== again) throw new Error("The two new passwords are not the same.");

                    await changePassword(current, next);
                    show(() => viewMessage("Password changed. You were logged out on your other devices.", { back: true }));
                }
            }),
            backButton()
        ];
    }

    function viewDelete() {
        return [
            identity(account.name, "Delete account"),
            ...passwordForm({
                intro: "This permanently deletes your Anime-Shenron account and everything saved in it: your list, the AniList connection and the synchronisation history. Anime on AniList is not touched. Enter your password to confirm.",
                fields: [["Password", "current-password"]],
                submitText: "Delete my account permanently",
                danger: true,
                onSubmit: async ([password]) => { await deleteAccount(password); }
            }),
            backButton("Keep my account")
        ];
    }

    /* ---------- MyAnimeList import ---------- */

    function viewMal() {
        const form = el("form", "account-form");
        const label = el("label", "account-label", "MyAnimeList username");
        const input = el("input", "account-input");

        input.type = "text";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.maxLength = 40;
        input.placeholder = "for example Xinil";
        label.append(input);

        const submit = el("button", "account-btn account-btn-primary", "Import my public list");

        submit.type = "submit";
        form.append(label, submit);
        form.addEventListener("submit", event => {
            event.preventDefault();
            importFromMalUsername(input.value);
        });

        const file = el("input", "account-file");

        file.type = "file";
        file.accept = ".xml,.gz,application/xml,text/xml,application/gzip,application/x-gzip";
        file.id = "accountMalFile";
        file.addEventListener("change", () => {
            if (file.files[0]) runImport(progress => readMalFile(file.files[0], progress));
        });

        const fileLabel = el("label", "account-btn", "Choose MAL export file");

        fileLabel.htmlFor = "accountMalFile";
        fileLabel.tabIndex = 0;
        fileLabel.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                file.click();
            }
        });

        const exportHelp = el("p", "account-note");

        exportHelp.append(
            "Private list? Export it at ",
            externalLink("myanimelist.net/panel.php?go=export", "https://myanimelist.net/panel.php?go=export"),
            ", then choose the .xml or .xml.gz file here."
        );

        return [
            identity("MyAnimeList", "Bring your list over."),
            form,
            el("p", "account-note",
                "This reads your public list once. It is not a login, and nothing is sent back to MyAnimeList. The anime are added to your list here."),
            el("hr", "account-divider"),
            fileLabel,
            file,
            exportHelp,
            externalLink("Sign up on MyAnimeList", "https://myanimelist.net/register.php"),
            backButton()
        ];
    }

    function viewWorking(text, subtitle = "One moment") {
        const line = el("p", "account-working", text);

        line.setAttribute("role", "status");
        workingLine = line;

        return [identity(account ? account.name : "One moment", subtitle), line];
    }

    function viewChoice(entries, skipped, saved) {
        return [
            identity("Import your list", `Found ${entries.length} anime.`),
            el("p", "account-note", `You already have ${saved} saved on this device. What should happen?`),
            actionButton("Merge", "account-btn account-btn-primary", () => finishImport(entries, skipped, false)),
            el("p", "account-hint", "Your imported list wins for anime in both. Anime only saved here stay."),
            actionButton("Replace my library", "account-btn", () => finishImport(entries, skipped, true)),
            el("p", "account-hint", "Removes what is saved here first, so it matches your list exactly."),
            actionButton("Not now", "account-btn account-btn-quiet", () => show(home()))
        ];
    }

    function viewDone(result, skipped) {
        const lines = [
            identity(account ? account.name : "Your list", "Import finished"),
            el("p", "account-note", `${result.added} added, ${result.updated} updated. ${result.total} anime in your library now.`)
        ];

        if (skipped) {
            lines.push(el("p", "account-hint",
                `${skipped} could not be matched on AniList and were left out.`));
        }

        lines.push(
            pageLink("Open My Library", "browse.html?view=library"),
            actionButton("Done", "account-btn account-btn-quiet", () => closeMenu({ restoreFocus: true }))
        );

        return lines;
    }

    function viewMessage(text, { error = false, back = false, extra = null } = {}) {
        const line = el("p", error ? "account-error" : "account-note", text);

        line.setAttribute("role", error ? "alert" : "status");

        return [line, ...(extra ? [extra] : []), ...(back ? [backButton()] : [])];
    }


    /* ==================================================
       10. KEEP EVERYTHING CORRECT
    ================================================== */

    // The saved-anime count in the menu follows the library.
    document.addEventListener("animeshenron:library-changed", () => {
        if (!menu.hidden && currentView === viewMember) show(viewMember, { focus: false });
    });

    // A save that failed: say so in the menu if it is open (the page's own control already went back).
    document.addEventListener("animeshenron:library-error", event => {
        if (!menu.hidden && currentView === viewMember && event.detail?.message) {
            show(() => [...viewMember(), el("p", "account-error", event.detail.message)], { focus: false });
        }
    });

    // Logging in or out, in this tab or another one, and a login that has ended.
    document.addEventListener("animeshenron:session-changed", event => {
        const reason = event.detail?.reason;

        syncAccountFromBackend();
        forget();
        drawButton();
        document.dispatchEvent(new CustomEvent("animeshenron:account-changed"));

        if (reason === "expired") {
            openMenu(() => viewAuth("login", "Your login has ended. Please log in again. Anything that was not saved yet was not kept."));
            return;
        }

        if (!menu.hidden && (currentView === viewMember || currentView === viewGuest)) {
            show(home(), { focus: false });
        }

        if (account && (reason === "restored" || reason === "switched")) {
            loadProviders().then(() => {
                if (!menu.hidden && currentView === viewMember) show(viewMember, { focus: false });
            }).catch(() => {});
        }
    });

    window.AnimeAccount = {
        get: () => (account ? { provider: "anime-shenron", name: account.name, avatar: "", id: account.userId } : null),
        isLoggedIn: () => account !== null,
        logout
    };

    /* ==================================================
       11. START
    ================================================== */

    drawButton();

    (async () => {
        // The old version kept an AniList access token in this browser. The server keeps it now,
        // so the old copy is removed. (To cancel it on AniList's side: anilist.co/settings/apps.)
        try {
            localStorage.removeItem(OLD_ACCOUNT_KEY);
            sessionStorage.removeItem(OLD_PENDING_KEY);
        } catch {
            // Nothing to remove.
        }

        await Backend.ready;

        syncAccountFromBackend();
        drawButton();

        // Coming back from AniList's login (through the server)?
        await handleOAuthReturn();
    })();
})();
