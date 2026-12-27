/* ==================================================
   ANIME-SHENRON DISCOVERY MODES
   ==================================================
   A row of cards on the recommendation page. Each card is a ready-made
   way to look for anime: one press runs it and the results appear in the
   grid below, like Apply does with the filters. Reset goes back to the
   random feed.

     Hidden Masterpieces   acclaimed, thoughtful anime that never became
                           mega-hits (think Shinsekai Yori, Haibane Renmei)
     Forgotten Classics    older anime that still hold up
     Underground           strange, atmospheric, rarely discussed anime
                           (think Serial Experiments Lain)
     Outside Your Taste    acclaimed anime from genres that are rare in the
                           user's own list (think Mushishi); "Roll again"
                           picks three different genres

   AniList reads a list of genres or tags as "has ALL of them". The cards
   that want "any of these" give the grid an anyOf list instead, and the
   grid runs one search per value and merges them (see results.js).

   Every card uses AniList's own data: the score, how many users have the
   anime on a list, its genres and tags, and how many episodes it has. Long
   series (kids' shows, endless shonen) are left out of the three "find
   something special" cards by an episode limit, because a good short
   series is what these cards are for. The numbers for each card are in
   MODES below, and are meant to be tuned.

   Filters and cards work together: whatever is chosen in the filters above
   (genre, tags, year, status, format, studio, episodes, and so on) is applied
   to the card that is pressed, so Hidden Masterpieces with Romance chosen
   gives hidden masterpieces that are romances. With nothing chosen the card
   runs on its own, as before. How the two are combined is in withUserFilters().

   The checkbox "Hide anime already in my list" (hidden.js) keeps the
   anime the user has added out of these results.

   Needs on the page: utils.js, api.js, results.js (ResultsGrid) and
   hidden.js. underrated.js and library.js make "Outside Your Taste"
   personal. The page holds an empty
     <section class="discovery-modes" id="discoveryModes"> ... </section>
   and modes.css.
*/

(() => {
    "use strict";

    const root = document.getElementById("discoveryModes");

    if (!root || !window.ResultsGrid) return;


    /* ==================================================
       1. THE MODES (the numbers are starting values, meant to be tuned)
    ================================================== */

    // No specials, music videos or shorts.
    const FORMATS = ["TV", "MOVIE", "ONA", "OVA"];

    /* min and max are the lowest and highest value still included. */
    function between(field, min, max) {
        const options = {};

        // AniList's "greater" and "lesser" leave the number itself out.
        if (min != null) options[`${field}_greater`] = min - 1;
        if (max != null) options[`${field}_lesser`] = max + 1;

        return options;
    }

    function users(number) {
        return number.toLocaleString("en-US");
    }

    const GENRES = [
        "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror",
        "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological", "Romance",
        "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller"
    ];

    // Japanese anime only, and nothing made for small children.
    const JAPAN_ONLY = { countryOfOrigin: "JP" };
    const NOT_FOR_KIDS = { tag_not_in: ["Kids"] };

    // Long-running series (Doraemon, Shin-chan, Pokemon, and most endless
    // shonen) have hundreds of episodes. A short complete story has at most
    // this many; Monster, one of the longest great ones, has 74.
    const MAX_EPISODES = 80;

    // Genres of the thoughtful, mature stories these cards are about. Kids'
    // cartoons almost never carry them.
    const SERIOUS_GENRES = ["Psychological", "Mystery", "Drama", "Thriller", "Horror"];

    // Tags of strange, atmospheric, philosophical anime. Only the names AniList
    // really has are used (they are checked when the card runs).
    // How many of those tags one press looks through.
    const UNDERGROUND_TAG_COUNT = 5;

    const ATMOSPHERIC_TAGS = [
        "Surreal", "Philosophy", "Cyberpunk", "Dystopian", "Avant Garde", "Conspiracy",
        "Existentialism", "Body Horror", "Psychological Horror", "Memory Manipulation",
        "Isolation", "Artificial Intelligence", "Post-Apocalyptic"
    ];

    const MODES = [
        {
            id: "hidden-masterpieces",
            title: "Hidden Masterpieces",
            text: "Acclaimed, thoughtful anime that never became mega-hits.",
            rule: "Score 79+, 20,000 to 300,000 users, under 80 episodes, drama / mystery / psychological",
            build: () => ({
                sort: "SCORE_DESC",
                options: {
                    format_in: FORMATS,
                    ...JAPAN_ONLY,
                    ...NOT_FOR_KIDS,
                    ...between("averageScore", 79, null),
                    ...between("popularity", 20000, 300000),
                    ...between("episodes", null, MAX_EPISODES)
                },
                anyOf: { field: "genre_in", values: SERIOUS_GENRES },

                // Starting points only, and nothing whose franchise is a mega-hit
                // (the movies, recaps and OVAs of the biggest series).
                series: "ENTRY",
                franchiseLimit: 400000,

                summary: ["Score: 79+", `Users: ${users(20000)} to ${users(300000)}`, `Up to ${MAX_EPISODES} episodes`, `Any of these genres: ${SERIOUS_GENRES.join(", ")}`, "Japanese anime"],
                notes: ["Best scores first. Mega-hits are left out (too many users), and so are long-running series, kids' shows, and the movies and recaps of famous franchises."]
            })
        },
        {
            id: "forgotten-classics",
            title: "Forgotten Classics",
            text: "Older anime that still hold up and deserve another look.",
            rule: "Before 2010, score 74+, 15,000 to 150,000 users",
            build: () => ({
                sort: "SCORE_DESC",
                options: {
                    format_in: FORMATS,
                    startDate_lesser: 20100101,
                    ...between("averageScore", 74, null),
                    ...between("popularity", 15000, 150000)
                },
                summary: ["Started before 2010", "Score: 74+", `Users: ${users(15000)} to ${users(150000)}`],
                notes: ["Best scores first. The biggest hits are left out, since everyone has heard of those."]
            })
        },
        {
            id: "underground",
            title: "Underground",
            text: "Strange, atmospheric anime that are rarely discussed.",
            rule: "Score 73+, 3,000 to 80,000 users, surreal / philosophical / dystopian, under 80 episodes",
            reroll: true,       // a different handful of tags each time
            build: buildUnderground
        },
        {
            id: "outside-your-taste",
            title: "Outside Your Taste",
            text: "Acclaimed anime from genres you rarely watch.",
            rule: "Three genres from outside your list, score 78+, under 80 episodes",
            reroll: true,       // three different genres each time
            build: buildOutsideYourTaste
        }
    ];


    /* ==================================================
       1b. UNDERGROUND
       Looks for atmospheric, philosophical, strange anime by their tags.
       The tag names are checked against AniList's real list first (a
       wrong name would simply match nothing); if that list cannot be
       loaded, genres stand in for the tags.
    ================================================== */

    async function buildUnderground() {
        let tags = [];

        try {
            const real = new Set((await loadFilterVocabulary()).tags);

            tags = ATMOSPHERIC_TAGS.filter(tag => real.has(tag));
        } catch {
            // Genres stand in below.
        }

        // A different handful each time (one search runs per tag, so not all of them).
        const chosen = tags.length >= 3
            ? tags.sort(() => Math.random() - 0.5).slice(0, UNDERGROUND_TAG_COUNT)
            : [];

        const anyOf = chosen.length
            ? { field: "tag_in", values: chosen }
            : { field: "genre_in", values: ["Psychological", "Mystery", "Sci-Fi"] };

        return {
            sort: "SCORE_DESC",
            anyOf,
            options: {
                format_in: FORMATS,
                ...JAPAN_ONLY,
                ...NOT_FOR_KIDS,
                ...between("averageScore", 73, null),
                ...between("popularity", 3000, 80000),
                ...between("episodes", null, MAX_EPISODES)
            },
            series: "ENTRY",
            franchiseLimit: 100000,

            summary: [
                "Score: 73+",
                `Users: ${users(3000)} to ${users(80000)}`,
                `Up to ${MAX_EPISODES} episodes`,
                chosen.length ? `Any of these tags: ${chosen.join(", ")}` : "Any of these genres: Psychological, Mystery, Sci-Fi",
                "Japanese anime"
            ],
            notes: [
                "Few people have these on a list, so scores are less certain than for popular anime. Best scores first."
                + (chosen.length ? " Press Roll again to look through other tags." : "")
            ]
        };
    }


    /* ==================================================
       2. OUTSIDE YOUR TASTE
       Needs the user's taste (genre weights from underrated.js, worked
       out from their library). Without a library the genres are random.
    ================================================== */

    // Roughly how many anime each genre has. Big genres are picked more often,
    // so the result is never just a handful of anime from two tiny genres.
    const GENRE_SIZE = {
        "Action": 3, "Adventure": 3, "Comedy": 3, "Drama": 3, "Fantasy": 3, "Romance": 3,
        "Sci-Fi": 3, "Slice of Life": 3, "Supernatural": 3,
        "Mystery": 2, "Psychological": 2, "Thriller": 2, "Horror": 2, "Sports": 2, "Mecha": 2, "Ecchi": 2,
        "Music": 1, "Mahou Shoujo": 1
    };

    const OUTSIDE_GENRE_COUNT = 3;

    /* Picks genres at random, a bigger genre (and one the user watches less) more likely. */
    function pickGenres(candidates, weights, count) {
        const pool = candidates.map(genre => ({
            genre,
            chance: (GENRE_SIZE[genre] || 1) * (1 - Math.min(1, (weights?.[genre] || 0)))
        }));

        const picked = [];

        while (picked.length < count && pool.length) {
            const total = pool.reduce((sum, item) => sum + item.chance, 0);

            let roll = Math.random() * total;
            let index = pool.findIndex(item => (roll -= item.chance) < 0);

            if (index === -1) index = pool.length - 1;

            picked.push(pool.splice(index, 1)[0].genre);
        }

        return picked;
    }

    async function buildOutsideYourTaste() {
        let weights = null;
        let avoid = null;

        try {
            ({ likes: weights, dislikes: avoid } = (await window.AnimeUnderrated?.loadProfile?.()) || {});
        } catch {
            // Without taste it is simply random.
        }

        // Never genres the user has marked "Not interested" a lot.
        const allowed = GENRES.filter(genre => (avoid?.[genre] || 0) < 0.5);
        const pool = allowed.length >= OUTSIDE_GENRE_COUNT ? allowed : GENRES;

        // Genres that hardly appear in what the user likes.
        const rare = weights ? pool.filter(genre => (weights[genre] || 0) < 0.2) : [];
        const personal = rare.length >= OUTSIDE_GENRE_COUNT;
        const genres = pickGenres(personal ? rare : pool, personal ? weights : null, OUTSIDE_GENRE_COUNT);

        return {
            sort: "SCORE_DESC",
            anyOf: { field: "genre_in", values: genres },
            options: {
                format_in: FORMATS,
                ...JAPAN_ONLY,
                ...NOT_FOR_KIDS,
                ...between("averageScore", 78, null),
                ...between("popularity", 20000, 400000),
                ...between("episodes", null, MAX_EPISODES)
            },
            summary: [`Any of these genres: ${genres.join(", ")}`, "Score: 78+", `Users: ${users(20000)} to ${users(400000)}`, `Up to ${MAX_EPISODES} episodes`],
            notes: [
                personal
                    ? `Picked from genres that are rare in your list: ${genres.join(", ")}. Anime from any of them are shown. Press Roll again for three others.`
                    : "Add anime to your list and this will keep away from the genres you usually watch. For now the genres are picked at random. Press Roll again for three others."
            ]
        };
    }


    /* ==================================================
       3. THE CARDS
    ================================================== */

    root.innerHTML = `
        <h2 class="modes-title" id="discoveryModesHeading">Discovery modes</h2>
        <p class="modes-text">Press a card to run a ready-made search. Press it again, or Reset, to go back.</p>
        <ul class="modes-list"></ul>
        <label class="modes-option">
            <input type="checkbox" id="hideListedToggle">
            <span>Hide anime already in my list</span>
        </label>
    `;

    root.setAttribute("aria-labelledby", "discoveryModesHeading");

    const list = root.querySelector(".modes-list");
    const toggle = root.querySelector("#hideListedToggle");

    const buttons = new Map();
    const rerolls = new Map();

    MODES.forEach(mode => {
        const item = document.createElement("li");
        const button = document.createElement("button");

        button.type = "button";
        button.className = "mode-card";
        button.setAttribute("aria-pressed", "false");
        button.innerHTML = `
            <span class="mode-card-title"></span>
            <span class="mode-card-text"></span>
            <span class="mode-card-rule"></span>
        `;

        button.querySelector(".mode-card-title").textContent = mode.title;
        button.querySelector(".mode-card-text").textContent = mode.text;
        button.querySelector(".mode-card-rule").textContent = mode.rule;

        // Pressing the card that is on turns it off and brings back the random feed.
        button.addEventListener("click", () => {
            if (button.getAttribute("aria-pressed") === "true") turnOff();
            else run(mode, button);
        });

        item.append(button);

        // Cards that pick something at random can pick again. The button sits
        // beside the card (a button cannot hold another button) and only shows
        // while the card is on.
        if (mode.reroll) {
            const again = document.createElement("button");

            again.type = "button";
            again.className = "mode-reroll";
            again.textContent = "Roll again";
            again.hidden = true;
            again.addEventListener("click", () => run(mode, button));

            item.append(again);
            rerolls.set(mode.id, again);
        }

        list.append(item);
        buttons.set(mode.id, button);
    });

    /* Scrolls down just enough that the top of the results is on screen. */
    function showResultsStart() {
        const results = document.getElementById("searchResultsSection");

        if (!results) return;

        const past = results.getBoundingClientRect().top - window.innerHeight * 0.55;

        if (past > 0) window.scrollBy({ top: past, behavior: "smooth" });
    }

    function setActive(activeButton) {
        buttons.forEach((button, id) => {
            button.setAttribute("aria-pressed", String(button === activeButton));

            const again = rerolls.get(id);

            if (again) again.hidden = button !== activeButton;
        });
    }

    /* Turns the card off and brings back the random feed. */
    function turnOff() {
        setActive(null);

        // Only when the results on screen are the card's own.
        if (window.ResultsGrid.mode() === "filter") window.ResultsGrid.showDiscover();
    }

    /* ==================================================
       3b. THE USER'S FILTERS + A CARD
       mine = what filters-apply.js read from the filters (FilterBridge).
       - Genre, tags, format, status, season, source, country, studio and
         episodes: the user's choice REPLACES the card's own (the card's
         genres are only its starting taste; the episode limit is only a default).
       - Score, popularity and year: the two ranges must OVERLAP. If they do
         not, the card keeps its own range and says so.
       - Hidden genres and tags: both lists are used.
       - Sort By and Series: used only when the user chose one.
    ================================================== */

    const RANGES = [
        ["averageScore", "Average Score"],
        ["popularity", "Popularity"],
        ["startDate", "Year"]
    ];

    function withUserFilters(mode, mine) {
        const own = mine.options || {};
        const options = { ...mode.options };
        const notes = [...(mode.notes || [])];
        let summary = [...(mode.summary || [])];
        let anyOf = mode.anyOf || null;

        const dropSummary = (...starts) => {
            summary = summary.filter(line => !starts.some(start => line.startsWith(start)));
        };

        const dropNotes = word => {
            for (let i = notes.length - 1; i >= 0; i--) if (notes[i].includes(word)) notes.splice(i, 1);
        };

        // Ranges that must overlap.
        RANGES.forEach(([field, label]) => {
            const greater = [options[`${field}_greater`], own[`${field}_greater`]].filter(v => v != null);
            const lesser = [options[`${field}_lesser`], own[`${field}_lesser`]].filter(v => v != null);

            if (own[`${field}_greater`] == null && own[`${field}_lesser`] == null) return;

            const low = greater.length ? Math.max(...greater) : null;
            const high = lesser.length ? Math.min(...lesser) : null;

            if (low != null && high != null && high - low < 2) {
                notes.push(`Your ${label} choice does not overlap this card's own range, so the card's range is used.`);
                return;
            }

            if (low != null) options[`${field}_greater`] = low;
            if (high != null) options[`${field}_lesser`] = high;
        });

        // Episodes: the user's length replaces the card's default limit.
        if (own.episodes_greater != null || own.episodes_lesser != null) {
            delete options.episodes_greater;
            delete options.episodes_lesser;
            Object.assign(options, {
                ...(own.episodes_greater != null && { episodes_greater: own.episodes_greater }),
                ...(own.episodes_lesser != null && { episodes_lesser: own.episodes_lesser })
            });
            dropSummary("Up to");
        }

        // Genres and tags the user wants replace the card's "any of these".
        if (own.genre_in) {
            options.genre_in = own.genre_in;

            if (anyOf?.field === "genre_in") {
                anyOf = null;
                dropSummary("Any of these genres");
                dropNotes("genres");
            }
        }

        if (own.tag_in) {
            options.tag_in = own.tag_in;

            if (anyOf?.field === "tag_in") {
                anyOf = null;
                dropSummary("Any of these tags");
                dropNotes("tags");
            }
        }

        // Hidden genres and tags: both lists.
        ["genre_not_in", "tag_not_in"].forEach(key => {
            if (own[key]) options[key] = [...new Set([...(options[key] || []), ...own[key]])];
        });

        if (own.format) {
            delete options.format_in;
            options.format = own.format;
        }

        ["status", "season", "source", "id_in"].forEach(key => {
            if (own[key] != null) options[key] = own[key];
        });

        if (own.countryOfOrigin) {
            options.countryOfOrigin = own.countryOfOrigin;
            dropSummary("Japanese anime");
        }

        if ("isAdult" in own) options.isAdult = own.isAdult;

        return {
            ...mode,
            sort: mine.sortChosen ? mine.sort : mode.sort,
            options,
            anyOf,
            series: mine.series || mode.series,
            summary: [...summary, ...(mine.summary || [])],
            notes: [...notes, ...(mine.notes || [])]
        };
    }

    async function run(mode, button) {
        if (button.disabled) return;

        const again = rerolls.get(mode.id);

        button.disabled = true;
        if (again) again.disabled = true;

        try {
            let descriptor = await mode.build();

            // Search inside whatever is chosen in the filters (nothing chosen: the card alone).
            try {
                const mine = await window.FilterBridge?.read();

                if (mine?.chosen) descriptor = withUserFilters(descriptor, mine);
            } catch (error) {
                console.warn("The chosen filters could not be read, so the card runs on its own:", error);
            }

            setActive(button);

            // Do not jump the page down: the cards stay in view so another one
            // can be pressed. Only scroll as far as needed to see the results start.
            window.ResultsGrid.showFiltered({
                ...descriptor,
                title: mode.title,
                scroll: false
            });

            showResultsStart();
        } finally {
            button.disabled = false;
            if (again) again.disabled = false;
        }
    }

    // Apply and Reset take over the results, so no mode is "on" any more.
    ["applyFilters", "resetFilters"].forEach(id => {
        document.getElementById(id)?.addEventListener("click", () => setActive(null));
    });


    /* ==================================================
       4. HIDE ANIME ALREADY IN MY LIST
    ================================================== */

    if (window.AnimeHidden) {
        toggle.checked = window.AnimeHidden.hideListed;

        toggle.addEventListener("change", () => window.AnimeHidden.setHideListed(toggle.checked));

        // Changed in another tab.
        document.addEventListener("animeshenron:hidden-changed", () => {
            toggle.checked = window.AnimeHidden.hideListed;
        });
    } else {
        root.querySelector(".modes-option").hidden = true;
    }
})();
