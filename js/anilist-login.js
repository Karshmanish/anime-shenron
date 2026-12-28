/* "Login with AniList" for the public (GitHub Pages) copy. AniList holds the main list; this browser mirrors it. */
(() => {
    if (!location.hostname.endsWith(".github.io") || !window.AnimeLibrary) return;

    const CLIENT_ID = 61971;
    const TOKEN = "anilist-web-token", SNAP = "anilist-web-snapshot", BACKUP = "anilist-web-backup", FLAG = "anilist-web-login";
    const TO_SITE = { CURRENT: "WATCHING", REPEATING: "WATCHING", COMPLETED: "COMPLETED", PLANNING: "PLAN_TO_WATCH", PAUSED: "ON_HOLD", DROPPED: "DROPPED" };
    const TO_ANILIST = { WATCHING: "CURRENT", COMPLETED: "COMPLETED", PLAN_TO_WATCH: "PLANNING", ON_HOLD: "PAUSED", DROPPED: "DROPPED" };
    const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
    const write = (key, value) => value === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value));
    let message = "", applying = false, chain = Promise.resolve(), timer = 0, last = 0;

    async function api(query, variables) {
        const res = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${read(TOKEN)}` },
            body: JSON.stringify({ query, variables })
        });
        if (res.status === 401 || res.status === 400 && !read(SNAP)) {
            write(TOKEN, null);
            throw new Error("AniList login ended. Please log in again.");
        }
        const body = await res.json();
        if (!res.ok || body.errors) throw new Error(body.errors?.[0]?.message || `AniList error ${res.status}`);
        return body.data;
    }

    // Sends what was changed on this site since the last successful load.
    async function push() {
        const snap = read(SNAP);
        if (!snap) return;
        const local = new Map(AnimeLibrary.list().map(e => [String(e.id), e]));
        const changed = [...local].filter(([id, e]) => snap.items[id]?.s !== e.status || (snap.items[id]?.r ?? null) !== (e.rating ?? null));
        const removed = Object.keys(snap.items).filter(id => !local.has(id));

        if (changed.length > 10 && !confirm(`Send ${changed.length} changes to your AniList account?`)) return;

        for (const [id, e] of changed) {
            const old = snap.items[id];
            const vars = { mediaId: Number(id) };
            if (old?.s !== e.status) vars.status = TO_ANILIST[e.status];
            if ((old?.r ?? null) !== (e.rating ?? null)) vars.scoreRaw = (e.rating || 0) * 10;
            const data = await api("mutation($mediaId:Int,$status:MediaListStatus,$scoreRaw:Int){SaveMediaListEntry(mediaId:$mediaId,status:$status,scoreRaw:$scoreRaw){id}}", vars);
            snap.items[id] = { s: e.status, r: e.rating ?? null, e: data.SaveMediaListEntry.id };
            write(SNAP, snap);
        }

        // Many removals at once looks like cleared storage, so nothing is deleted; the next load restores them.
        if (removed.length > 3) {
            message = "Several removals were not sent to AniList, to protect your list.";
            return;
        }
        for (const id of removed) {
            if (!confirm("Remove this anime from your AniList account too?")) continue;
            await api("mutation($id:Int){DeleteMediaListEntry(id:$id){deleted}}", { id: snap.items[id].e });
            delete snap.items[id];
            write(SNAP, snap);
        }
    }

    async function pull() {
        const { Viewer } = await api("query{Viewer{id name}}");
        const data = await api("query($id:Int){MediaListCollection(userId:$id,type:ANIME){lists{entries{id status score(format:POINT_10) media{id title{english romaji} coverImage{large}}}}}}", { id: Viewer.id });
        const entries = new Map();
        for (const list of data.MediaListCollection.lists) {
            for (const e of list.entries) {
                entries.set(e.media.id, {
                    id: e.media.id, title: e.media.title.english || e.media.title.romaji, image: e.media.coverImage?.large,
                    status: TO_SITE[e.status], rating: Math.round(e.score) || null, entryId: e.id
                });
            }
        }
        if (!read(BACKUP)) write(BACKUP, AnimeLibrary.list());
        applying = true;
        const saved = AnimeLibrary.importEntries([...entries.values()], { replace: true });
        applying = false;
        if (!saved) throw new Error("Could not save in this browser.");
        const items = {};
        for (const e of AnimeLibrary.list()) items[e.id] = { s: e.status, r: e.rating ?? null, e: entries.get(Number(e.id))?.entryId };
        write(SNAP, { name: Viewer.name, items });
    }

    function sync() {
        chain = chain.then(async () => {
            if (!read(TOKEN)) return;
            message = "";
            try {
                await push();
                await pull();
                last = Date.now();
                message ||= "Up to date with AniList.";
            } catch (error) {
                applying = false;
                message = error.message;
            }
            document.dispatchEvent(new CustomEvent("anilist-web:status"));
        });
        return chain;
    }

    window.AniListLogin = {
        user: () => read(TOKEN) ? read(SNAP)?.name || "AniList user" : null,
        message: () => message,
        refresh: sync,
        login() {
            sessionStorage.setItem(FLAG, "1");
            location.href = `https://anilist.co/api/v2/oauth/authorize?client_id=${CLIENT_ID}&response_type=token`;
        },
        async logout() {
            await sync();
            const backup = read(BACKUP);
            write(TOKEN, null);
            write(SNAP, null);
            if (backup) AnimeLibrary.importEntries(backup, { replace: true });
            write(BACKUP, null);
        }
    };

    // Coming back from AniList: accept a token only if this tab started the login.
    const token = new URLSearchParams(location.hash.slice(1)).get("access_token");
    if (token) {
        history.replaceState(null, "", location.pathname + location.search);
        if (sessionStorage.getItem(FLAG)) write(TOKEN, token);
        sessionStorage.removeItem(FLAG);
    }

    document.addEventListener("animeshenron:library-changed", () => {
        if (applying || !read(TOKEN)) return;
        clearTimeout(timer);
        timer = setTimeout(sync, 1500);
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && Date.now() - last > 60000) sync();
    });
    sync();
})();
