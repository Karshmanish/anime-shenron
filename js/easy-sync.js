/* Pictures and tap-to-choose for the sync screens. All text is set with textContent. */
window.EasySync = (() => {
    const cache = new Map();
    const make = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text || "" });
    const FIELDS = "id idMal title{english romaji} coverImage{medium} seasonYear format episodes";

    async function anilist(query, variables) {
        const res = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query, variables })
        });
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()).data.Page.media;
    }

    const shape = m => ({
        id: m.id, mal: m.idMal, title: m.title.english || m.title.romaji,
        image: m.coverImage?.medium, info: [m.format, m.seasonYear, m.episodes && `${m.episodes} ep`].filter(Boolean).join(" · ")
    });

    function card(anime) {
        const box = make("span", "easy-card");
        const img = make("img", "easy-poster");
        img.alt = "";
        if (anime.image) img.src = anime.image;
        const text = make("span", "easy-text");
        text.append(make("strong", "", anime.title), make("small", "", anime.info));
        box.append(img, text);
        return box;
    }

    // Pictures for every item that already has an AniList number, in one request.
    async function posters(items) {
        const ids = [...new Set(items.map(i => Number(i.dataset.anime)).filter(id => id && !cache.has(id)))];
        for (let at = 0; at < ids.length; at += 50) {
            const found = await anilist(`query($ids:[Int]){Page(perPage:50){media(id_in:$ids,type:ANIME){${FIELDS}}}}`, { ids: ids.slice(at, at + 50) });
            found.forEach(m => cache.set(m.id, shape(m)));
        }
        for (const item of items) {
            const anime = cache.get(Number(item.dataset.anime));
            if (anime && !item.querySelector(":scope > .easy-card")) item.prepend(card(anime));
        }
    }

    // Look-alikes from the other list, so nobody has to find a number.
    async function search(item) {
        const malId = Number(item.dataset.mal);
        const title = item.dataset.title || cache.get(Number(item.dataset.anime))?.title;
        if (!title) return [];
        if (malId) {
            const found = await anilist(`query($s:String){Page(perPage:4){media(search:$s,type:ANIME){${FIELDS}}}}`, { s: title });
            return found.map(m => ({ ...shape(m), anilistId: m.id, malId }));
        }
        const res = await fetch(`https://api.jikan.moe/v4/anime?limit=4&q=${encodeURIComponent(title)}`);
        if (!res.ok) throw new Error(String(res.status));
        return (await res.json()).data.map(m => ({
            anilistId: Number(item.dataset.anime), malId: m.mal_id, title: m.title_english || m.title,
            image: m.images?.jpg?.image_url, info: [m.type, m.year, m.episodes && `${m.episodes} ep`].filter(Boolean).join(" · ")
        }));
    }

    function picker(item, link) {
        const open = make("button", "account-btn account-btn-primary", "Find the matching anime");
        open.type = "button";
        open.addEventListener("click", async () => {
            open.disabled = true;
            open.textContent = "Searching...";
            try {
                const results = await search(item);
                const grid = make("div", "easy-grid");
                for (const result of results) {
                    const choice = make("button", "easy-choice");
                    choice.type = "button";
                    choice.append(card(result));
                    choice.addEventListener("click", () => link(result.anilistId, result.malId));
                    grid.append(choice);
                }
                open.replaceWith(results.length ? grid : make("small", "", "No look-alike found. You can hide it or enter the numbers."));
            } catch {
                open.disabled = false;
                open.textContent = "Search failed. Try again";
            }
        });
        return open;
    }

    function bulk(conflicts, label, apply) {
        const values = conflicts.filter(c => c.kind !== "entry" && c.field !== "entry");
        if (values.length < 2) return null;
        const box = make("div", "easy-bulk");
        box.append(make("strong", "", `Settle ${values.length} differences at once. Keep the values from:`));
        for (const source of ["anime-shenron", "anilist", "mal"]) {
            const usable = values.filter(c => (c.available || ["anime-shenron", "anilist"]).includes(source));
            if (!usable.length) continue;
            const button = make("button", "account-btn", `${label(source)} (${usable.length})`);
            let armed = false;
            button.type = "button";
            button.addEventListener("click", () => {
                if (armed) return apply(usable, source);
                armed = true;
                button.textContent = `Tap again to overwrite with ${label(source)}`;
            });
            box.append(button);
        }
        return box;
    }

    // Profile photo, kept in this browser only, one per account name.
    const store = {
        get: key => { try { return localStorage.getItem(key); } catch { return null; } },
        set: (key, value) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key); return true; } catch { return false; } }
    };

    function paint(target, src) {
        if (!target) return;
        target.querySelector(".easy-avatar")?.remove();
        target.classList.toggle("easy-has-avatar", Boolean(src));
        if (!src) return;
        const img = make("img", "easy-avatar");
        img.alt = "";
        img.src = src;
        target.append(img);
    }

    async function shrink(file) {
        const bitmap = await createImageBitmap(file);
        const side = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 192;
        canvas.getContext("2d").drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 192, 192);
        return canvas.toDataURL("image/jpeg", 0.85);
    }

    function avatar(menu) {
        const header = menu.querySelector(":scope > .account-id");
        const name = header?.querySelector(".account-name")?.textContent;
        const signedIn = header && /Anime-Shenron account/.test(header.textContent);
        if (header && !signedIn && name !== "Guest") return;
        if (!header) return;

        store.set("easy-avatar-current", signedIn ? name : "");
        const key = `easy-avatar:${name}`;
        const show = () => {
            const src = signedIn ? store.get(key) : null;
            paint(header.querySelector(".account-avatar"), src);
            paint(document.querySelector(".profile-button"), src);
        };
        show();
        if (!signedIn) return;

        const row = make("div", "easy-photo");
        const input = make("input", "");
        input.type = "file";
        input.accept = "image/*";
        input.hidden = true;
        const change = make("button", "account-btn", "Profile picture");
        const remove = make("button", "account-btn account-btn-quiet", "Remove photo");
        change.type = remove.type = "button";
        change.addEventListener("click", () => input.click());
        remove.addEventListener("click", event => { event.stopPropagation(); store.set(key, ""); show(); });
        input.addEventListener("change", async () => {
            try {
                if (!store.set(key, await shrink(input.files[0]))) throw new Error("full");
                change.textContent = "Profile picture";
                show();
            } catch {
                change.textContent = "Could not use that image. Try another";
            }
        });
        row.append(change, remove, input);
        header.after(row);
    }

    const current = store.get("easy-avatar-current");
    if (current) paint(document.querySelector(".profile-button"), store.get(`easy-avatar:${current}`));

    // Public copy (GitHub Pages): there is no server, so account buttons are hidden.
    const PUBLIC = location.hostname.endsWith(".github.io");
    const LIST_STATUS = { CURRENT: "WATCHING", REPEATING: "WATCHING", COMPLETED: "COMPLETED", PLANNING: "PLAN_TO_WATCH", PAUSED: "ON_HOLD", DROPPED: "DROPPED" };

    async function importAniList(userName) {
        const res = await fetch("https://graphql.anilist.co", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                query: "query($u:String){MediaListCollection(userName:$u,type:ANIME){lists{entries{status score(format:POINT_10) updatedAt media{id title{english romaji} coverImage{large}}}}}}",
                variables: { u: userName }
            })
        });
        if (res.status === 404) throw new Error("No AniList user with that name.");
        if (res.status === 429) throw new Error("AniList is busy. Wait a minute and try again.");
        const lists = (await res.json()).data?.MediaListCollection?.lists;
        if (!lists) throw new Error("Could not read that list. Is it public?");

        const entries = lists.flatMap(list => list.entries).map(e => ({
            id: e.media.id,
            title: e.media.title.english || e.media.title.romaji,
            image: e.media.coverImage?.large,
            status: LIST_STATUS[e.status],
            rating: Math.round(e.score) || null,
            updatedAt: e.updatedAt ? e.updatedAt * 1000 : undefined
        }));
        const result = AnimeLibrary.importEntries(entries);
        if (!result) throw new Error("Could not save in this browser.");
        return `Done: ${result.added} added, ${result.updated} updated.`;
    }

    function guest(menu) {
        if (menu.querySelector(":scope > .account-id .account-name")?.textContent !== "Guest") return;
        const anchor = [...menu.querySelectorAll(":scope > button")].find(b => b.textContent === "Import from MyAnimeList");
        if (!anchor) return;

        if (PUBLIC) {
            for (const node of menu.querySelectorAll(":scope > button, :scope > .account-error")) {
                if (/^(Log in|Create account|Try again)$/.test(node.textContent) || node.classList.contains("account-error")) node.remove();
            }
            const hint = menu.querySelector(":scope > .account-id");
            hint.lastElementChild.lastElementChild.textContent = "Your list is saved in this browser.";
        }

        const account = window.AniListLogin;
        if (account) {
            const panel = make("div", "easy-import");
            const note = make("p", "account-note", account.message());
            const action = (text, cls, run) => {
                const b = make("button", cls, text);
                b.type = "button";
                b.addEventListener("click", async event => { event.stopPropagation(); b.disabled = true; await run(); b.disabled = false; });
                panel.append(b);
            };
            const draw = () => {
                panel.replaceChildren();
                if (account.user()) {
                    panel.append(make("strong", "", `AniList: ${account.user()}`));
                    action("Refresh from AniList", "account-btn", async () => { await account.refresh(); note.textContent = account.message(); });
                    action("Log out of AniList", "account-btn account-btn-quiet", async () => { await account.logout(); draw(); });
                } else {
                    action("Login with AniList", "account-btn account-btn-primary", account.login);
                }
                panel.append(note);
            };
            draw();
            anchor.before(panel);
            if (account.user()) return;
        }

        const box = make("div", "easy-import");
        const input = make("input", "account-input");
        input.placeholder = "Your AniList username";
        input.setAttribute("aria-label", "AniList username");
        const button = make("button", "account-btn account-btn-primary", "Import from AniList");
        button.type = "button";
        const status = make("p", "account-note");
        status.setAttribute("role", "status");
        const run = async () => {
            const name = input.value.trim();
            if (!name || button.disabled) return;
            button.disabled = true;
            status.textContent = "Importing...";
            try {
                status.textContent = await importAniList(name);
            } catch (error) {
                status.textContent = error.message;
            }
            button.disabled = false;
        };
        button.addEventListener("click", run);
        input.addEventListener("keydown", event => { if (event.key === "Enter") run(); });
        box.append(input, button, status);
        anchor.before(box);
    }

    function decorate(menu, link) {
        avatar(menu);
        guest(menu);
        const items = [...menu.querySelectorAll(".account-item[data-anime], .account-item[data-pick]")];
        items.filter(i => i.dataset.pick).forEach(i => i.querySelector(".easy-manual").before(picker(i, link)));
        if (items.length) posters(items).catch(() => {});

        // AniList and MyAnimeList side by side.
        const accounts = [...menu.querySelectorAll(":scope > button")].filter(b => /^(AniList|MyAnimeList)$/.test(b.textContent));
        if (accounts.length === 2) {
            const row = make("div", "easy-accounts");
            accounts[0].before(row);
            row.append(...accounts);
        }
        menu.querySelector('a[href*="browse.html"]')?.parentElement.classList.add("easy-library");
    }

    return { decorate, bulk };
})();
