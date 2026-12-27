/* ==================================================
   ANIME-SHENRON "BECAUSE YOU LIKED ..." ROW
   ==================================================
   The row between the hero and Underrated Anime. It takes one anime the user
   enjoyed and shows what AniList's community recommends to people who liked
   it: "Because you liked Solo Leveling".

   VARIETY (so it never feels like the same three anime again and again)
     - The reason is picked at random from ALL the anime the user liked, the
       ones they liked more are just more likely.
     - The last few reasons are remembered and skipped next time.
     - The recommended cards are shuffled too, so even the same reason shows
       different suggestions on every visit.
     - The Shuffle button asks for another reason right away.

   SEARCH
     - The search box lets the user type any anime ("More like Death Note").
       "My picks" goes back to the automatic suggestions.
     - A user with nothing liked yet sees the row with just the search box.

   Which anime counts as liked (a score for each, higher = more likely):
     - anime the user gave the thumbs-up (likes.js)           +3
     - a score of 8 or more (+3), 7 (+2) in the library
     - Completed anime count a little more than Watching ones +1
   Plan to Watch, On Hold and Dropped anime are never used as a reason.

   Left out of the automatic suggestions: anime already in the library, anime
   marked "Not interested", adult titles and anything the community voted down.
   (A search is the user's own choice, so library anime are allowed there.)

   Needs (loaded first): utils.js, api.js, library.js, hidden.js, likes.js
   and row.js (createCard). Load after row.js:
     <script src="because.js"></script>
   and the styles in because.css.

   index.html provides the empty #becauseSection (hidden) with #becauseTitle
   and #becauseRow. The search box and buttons are built here.
*/

(() => {
    "use strict";

    const section = document.getElementById("becauseSection");
    const row = document.getElementById("becauseRow");
    const heading = document.getElementById("becauseTitle");

    if (!section || !row || !heading || !window.AnimeLibrary
        || typeof createCard !== "function" || typeof anilistRequest !== "function") return;

    const SEEDS_TO_TRY = 4;       // how many different ones a visit may try
    const MIN_CARDS = 4;          // automatic picks need at least this many suggestions
    const MAX_CARDS = 14;
    const RECENT_KEY = "animeShenronBecauseRecent";
    const RECENT_LIMIT = 4;       // the last few reasons are skipped next time
    const SEARCH_LIMIT = 6;

    // Only the ids and votes: the full cards are loaded for the ones kept.
    const RECOMMENDATIONS_QUERY = `
        query ($id: Int) {
            Media(id: $id, type: ANIME) {
                recommendations(perPage: 30, sort: RATING_DESC) {
                    nodes {
                        rating
                        mediaRecommendation { id }
                    }
                }
            }
        }`;

    const recommendationCache = new Map();    // seed id -> promise of recommended ids
    let current = null;                       // the anime the row is built from
    let running = false;
    let rerun = false;


    /* ==================================================
       1. WHICH ANIME THE USER LIKED
    ================================================== */

    function likedAnime() {
        const seeds = new Map();

        window.AnimeLibrary.list().forEach(entry => {
            if (entry.status !== "COMPLETED" && entry.status !== "WATCHING") return;

            let score = entry.status === "COMPLETED" ? 1 : 0;

            if (entry.rating >= 8) score += 3;
            else if (entry.rating >= 7) score += 2;

            seeds.set(String(entry.id), { id: entry.id, title: entry.title, score, rated: entry.rating >= 7 });
        });

        (window.AnimeLikes?.list() || []).forEach(entry => {
            const key = String(entry.id);
            const known = seeds.get(key);

            // The thumbs-up counts most. Anime that are only liked (not in the
            // library) can be a reason too, as long as the library does not
            // say Plan to Watch, On Hold or Dropped.
            if (known) { known.score += 3; known.rated = true; return; }

            const entryInLibrary = window.AnimeLibrary.get(entry.id);

            if (!entryInLibrary) seeds.set(key, { id: entry.id, title: entry.title, score: 3, rated: true });
        });

        return [...seeds.values()].filter(seed => seed.score > 0);
    }

    function shuffled(list) {
        const copy = [...list];

        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));

            [copy[i], copy[j]] = [copy[j], copy[i]];
        }

        return copy;
    }

    /* A random order where a higher score is more likely to come first. */
    function weightedOrder(list) {
        const pool = [...list];
        const order = [];

        while (pool.length) {
            let ticket = Math.random() * pool.reduce((sum, seed) => sum + seed.score, 0);
            let index = 0;

            for (; index < pool.length - 1; index++) {
                ticket -= pool[index].score;
                if (ticket <= 0) break;
            }

            order.push(pool.splice(index, 1)[0]);
        }

        return order;
    }

    function recentIds() {
        try {
            const saved = JSON.parse(localStorage.getItem(RECENT_KEY));

            return Array.isArray(saved) ? saved.map(String) : [];
        } catch (error) {
            return [];
        }
    }

    function rememberSeed(id) {
        const list = [String(id), ...recentIds().filter(item => item !== String(id))].slice(0, RECENT_LIMIT);

        try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (error) { /* private mode */ }
    }

    /* The order to try the liked anime in: not shown lately first (random,
       favourites more likely), then the ones shown longest ago. */
    function seedOrder(liked) {
        const recent = recentIds();
        const fresh = liked.filter(seed => !recent.includes(String(seed.id)));
        const stale = liked
            .filter(seed => recent.includes(String(seed.id)))
            .sort((a, b) => recent.indexOf(String(b.id)) - recent.indexOf(String(a.id)));

        return [...weightedOrder(fresh), ...stale];
    }


    /* ==================================================
       2. WHAT TO SUGGEST FOR ONE LIKED ANIME
    ================================================== */

    function recommendedIds(seedId) {
        if (!recommendationCache.has(seedId)) {
            const promise = anilistRequest(RECOMMENDATIONS_QUERY, { id: Number(seedId) }).then(data =>
                (data.Media?.recommendations?.nodes || [])
                    .filter(node => node.rating > 0 && node.mediaRecommendation?.id)
                    .map(node => node.mediaRecommendation.id)
            );

            // A failed request must be asked again next time.
            promise.catch(() => recommendationCache.delete(seedId));
            recommendationCache.set(seedId, promise);
        }

        return recommendationCache.get(seedId);
    }

    /* The cards for one anime, or [] when too few are left to show.
       The recommended ids are shuffled, so the same anime gives different
       cards each time. A search (manual) may also show anime from the library. */
    async function suggestionsFor(seed, { manual = false } = {}) {
        const ids = (await recommendedIds(seed.id))
            .filter(id => id !== Number(seed.id))
            .filter(id => !window.AnimeHidden?.shouldSkip(id, { listed: true }))
            .filter(id => manual || !window.AnimeLibrary.get(id));

        // The same card data the other rows use. Adult titles are not asked for.
        const cards = (await fetchAnimeCardsByIds(shuffled(ids).slice(0, MAX_CARDS + 6))).slice(0, MAX_CARDS);

        return cards.length >= (manual ? 1 : MIN_CARDS) ? cards : [];
    }


    /* ==================================================
       3. THE ROW, ITS SEARCH BOX AND ITS BUTTONS
    ================================================== */

    let manual = null;          // an anime the user searched for, or null for automatic picks
    let loadToken = 0;          // a newer request makes an older one stop

    const escape = text => String(text ?? "").replace(/[&<>"']/g, ch =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

    const nameOf = anime => anime.title?.english || anime.title?.romaji || anime.title?.native || "Unknown";

    // Built here so index.html does not need to change.
    const head = document.createElement("div");
    const tools = document.createElement("div");
    const hint = document.createElement("p");

    head.className = "because-head";
    tools.className = "because-tools";
    hint.className = "because-hint";
    hint.hidden = true;

    tools.innerHTML = `
        <form class="because-search" role="search" autocomplete="off">
            <svg class="because-search-icon" viewBox="0 0 24 24" width="18" height="18" fill="none"
                stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path>
            </svg>
            <input class="because-input" type="text" inputmode="search" enterkeyhint="search"
                placeholder="Find anime like..." aria-label="Type an anime you like to get similar suggestions"
                role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="becauseSuggest">
            <ul class="because-suggest" id="becauseSuggest" role="listbox" hidden></ul>
        </form>
        <button type="button" class="because-btn because-shuffle" aria-label="Show another pick" title="Show another pick" hidden>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
                stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"></path>
            </svg>
            <span class="because-btn-label">Shuffle</span>
        </button>
        <button type="button" class="because-btn because-auto" hidden>My picks</button>`;

    heading.before(head);
    head.append(heading, tools);
    head.after(hint);

    const form = tools.querySelector(".because-search");
    const input = tools.querySelector(".because-input");
    const suggest = tools.querySelector(".because-suggest");
    const shuffleButton = tools.querySelector(".because-shuffle");
    const autoButton = tools.querySelector(".because-auto");
    const wrapper = row.closest(".row-wrapper") || row;

    function setView({ title, cards = null, note = "", showRow = true }) {
        heading.textContent = title;
        heading.title = title;                 // the full text on hover when it is shortened with ...
        row.innerHTML = cards ? cards.map(createCard).join("") : "";
        wrapper.hidden = !showRow;
        hint.textContent = note;
        hint.hidden = !note;
        section.hidden = false;
        shuffleButton.hidden = !cards;
        autoButton.hidden = !manual;
    }

    function show(seed, cards) {
        current = seed.id;
        setView({
            title: manual
                ? `More like ${seed.title}`
                : (seed.rated ? `Because you liked ${seed.title}` : `Because you watched ${seed.title}`),
            cards
        });

        if (!manual) rememberSeed(seed.id);
    }

    /* Nothing to base the row on yet: only the search box and a short invitation. */
    function showInvitation() {
        current = null;
        setView({
            title: "Find anime like the ones you love",
            note: "Type an anime you enjoyed and we will suggest similar ones.",
            showRow: false
        });
    }

    async function refresh({ shuffle = false } = {}) {
        // One at a time; a change while it runs starts one more afterwards.
        if (running) { rerun = true; return; }

        running = true;

        try {
            if (manual) { await showManual(); return; }

            const liked = likedAnime();

            if (!liked.length) { showInvitation(); return; }

            // On a library/likes change the anime on screen stays; Shuffle asks for a different one.
            const keep = !shuffle && liked.find(seed => String(seed.id) === String(current));
            let order = keep
                ? [keep, ...seedOrder(liked.filter(seed => seed !== keep))]
                : seedOrder(liked);

            if (shuffle && liked.length > 1) order = order.filter(seed => String(seed.id) !== String(current));

            for (const seed of order.slice(0, SEEDS_TO_TRY)) {
                const cards = await suggestionsFor(seed);

                if (cards.length) { show(seed, cards); return; }
            }

            // Nothing good for any of them: the search box is still useful.
            showInvitation();
        } catch (error) {
            // Offline or AniList busy: never leave a broken row on the page.
            console.warn("The suggestions row could not be loaded:", error);
        } finally {
            running = false;

            if (rerun) { rerun = false; refresh(); }
        }
    }

    async function showManual() {
        const token = ++loadToken;
        const seed = manual;

        setView({ title: `More like ${seed.title}`, note: "Finding similar anime..." });
        shuffleButton.hidden = true;

        try {
            const cards = await suggestionsFor(seed, { manual: true });

            if (token !== loadToken || manual !== seed) return;

            if (cards.length) {
                show(seed, cards);
            } else {
                setView({
                    title: `More like ${seed.title}`,
                    note: "There are not enough recommendations for this one yet. Try another anime."
                });
            }
        } catch (error) {
            if (token !== loadToken) return;

            setView({ title: `More like ${seed.title}`, note: "Could not load suggestions. Check your connection and try again." });
        }
    }

    function chooseAnime(anime) {
        closeSuggest();
        input.value = "";
        input.blur();
        manual = { id: anime.id, title: nameOf(anime), rated: true };
        refresh();
    }


    /* ---------- the search box ---------- */

    let results = [];
    let active = -1;
    let searchToken = 0;
    let typing = 0;

    function closeSuggest() {
        suggest.hidden = true;
        suggest.innerHTML = "";
        results = [];
        active = -1;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
    }

    function highlight(index) {
        active = index;

        suggest.querySelectorAll("li").forEach((item, i) => {
            item.classList.toggle("is-active", i === index);
            item.setAttribute("aria-selected", String(i === index));
        });

        if (index >= 0) input.setAttribute("aria-activedescendant", `becauseOption${index}`);
        else input.removeAttribute("aria-activedescendant");
    }

    function renderSuggest(list, message = "") {
        results = list;
        active = -1;

        suggest.innerHTML = list.length
            ? list.map((anime, index) => {
                const meta = [anime.seasonYear, anime.format?.replace(/_/g, " ")].filter(Boolean).join(" \u00b7 ");
                const image = (anime.coverImage?.large || anime.coverImage?.medium);

                return `<li id="becauseOption${index}" role="option" aria-selected="false" data-index="${index}">
                    ${image ? `<img src="${escape(image)}" alt="" width="36" height="50" loading="lazy">` : '<span class="because-thumb"></span>'}
                    <span class="because-suggest-text">
                        <strong>${escape(nameOf(anime))}</strong>
                        ${meta ? `<small>${escape(meta)}</small>` : ""}
                    </span>
                </li>`;
            }).join("")
            : `<li class="because-suggest-empty" role="presentation">${escape(message || "No anime found")}</li>`;

        suggest.hidden = false;
        input.setAttribute("aria-expanded", "true");
    }

    async function runSearch() {
        const term = input.value.trim();
        const token = ++searchToken;

        if (term.length < 2) { closeSuggest(); return; }

        try {
            const found = await searchAnime(term, SEARCH_LIMIT);

            if (token === searchToken) renderSuggest(found);
        } catch (error) {
            if (token === searchToken) renderSuggest([], "Search is not available right now");
        }
    }

    input.addEventListener("input", () => {
        clearTimeout(typing);
        typing = setTimeout(runSearch, 160);
    });

    input.addEventListener("keydown", event => {
        if (event.key === "Escape") { closeSuggest(); return; }

        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!results.length) return;

            event.preventDefault();
            highlight((active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
        }
    });

    form.addEventListener("submit", async event => {
        event.preventDefault();

        // Enter picks the highlighted one, or the best match.
        if (results.length) { chooseAnime(results[Math.max(active, 0)]); return; }

        const term = input.value.trim();

        if (term.length < 2) return;

        try {
            const found = await searchAnime(term, 1);

            if (found[0]) chooseAnime(found[0]);
            else renderSuggest([]);
        } catch (error) {
            renderSuggest([], "Search is not available right now");
        }
    });

    suggest.addEventListener("pointerdown", event => {
        const item = event.target.closest("li[data-index]");

        if (!item) return;

        event.preventDefault();               // keep the input from losing focus first
        chooseAnime(results[Number(item.dataset.index)]);
    });

    suggest.addEventListener("pointermove", event => {
        const item = event.target.closest("li[data-index]");

        if (item) highlight(Number(item.dataset.index));
    });

    document.addEventListener("click", event => {
        if (!form.contains(event.target)) closeSuggest();
    });

    shuffleButton.addEventListener("click", () => refresh({ shuffle: true }));

    autoButton.addEventListener("click", () => {
        manual = null;
        current = null;
        refresh();
    });

    refresh();

    // A change in the library or likes updates the automatic row (a searched anime stays).
    document.addEventListener("animeshenron:library-changed", () => { if (!manual) refresh(); });
    document.addEventListener("animeshenron:likes-changed", () => { if (!manual) refresh(); });
})();
