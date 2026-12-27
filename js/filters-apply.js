/* ==================================================
   ANIME-SHENRON APPLY FILTERS
   ==================================================
   Makes the Apply and Reset buttons on the recommendation page work.

   Apply  reads all eleven filters, turns them into the words AniList
          expects, and shows the matching anime in the results grid
          (results.js) with the same endless scrolling.
   Reset  (the page's own code clears the filters) then returns the
          grid to the random "Discover" feed.

   Needs, loaded earlier on the page:
     utils.js, api.js (anilistRequest, fetchAnimeList), results.js
     (ResultsGrid), recommendation.js (the five older filters) and
     filters-extra.js (ExtraFilters).
   Load this file last:
     <script src="filters-apply.js"></script>

   The five older filters (Genre, Tags, Year, Status, Format) keep their
   choices inside recommendation.js, which hands them over through
   window.RecommendationFilters (one small function per filter), so this
   file never depends on how those filters are drawn on the page.
*/

(() => {
    "use strict";

    const applyButton = document.getElementById("applyFilters");
    const resetButton = document.getElementById("resetFilters");

    if (!applyButton) return;

    if (!window.ResultsGrid) {
        console.error("filters-apply.js needs results.js loaded before it.");
        return;
    }


    /* ==================================================
       1. WORDS ON SCREEN -> WORDS ANILIST EXPECTS
    ================================================== */

    const STATUS = {
        "finished": "FINISHED",
        "releasing": "RELEASING",
        "not yet released": "NOT_YET_RELEASED",
        "cancelled": "CANCELLED",
        "hiatus": "HIATUS"
    };

    /*
     * Popularity is AniList's count of users who have the anime on a list.
     * min and max are the lowest and highest count that is still included.
     */
    const POPULARITY = {
        HIDDEN: { max: 9999 },
        NICHE: { max: 29999 },
        LESS_KNOWN: { max: 99999 },
        WELL_KNOWN: { min: 100000 },
        MAINSTREAM: { min: 300000 }
    };

    const FORMAT = {
        "tv": "TV",
        "tv short": "TV_SHORT",
        "movie": "MOVIE",
        "special": "SPECIAL",
        "ova": "OVA",
        "ona": "ONA",
        "music": "MUSIC"
    };


    /* ==================================================
       2. READ THE FIVE OLDER FILTERS
       recommendation.js offers window.RecommendationFilters with
       genres(), tags(), year(), status() and format().
    ================================================== */

    /* A chosen label counts only if it is one of the real choices. */
    function choice(label, choices) {
        const value = label ? choices[String(label).toLowerCase()] : null;

        return value ? { label: String(label), value } : null;
    }

    function readOlderFilters() {
        const read = window.RecommendationFilters;

        if (!read) {
            console.warn("filters-apply.js: recommendation.js did not provide the Genre, Tags, Year, Status and Format filters.");
        }

        const chosen = name => read?.[name]?.();
        const yearValue = Number(chosen("year"));

        return {
            genres: chosen("genres") || [],
            tags: chosen("tags") || [],
            year: Number.isInteger(yearValue) && yearValue >= 1900 && yearValue <= 2100 ? yearValue : null,
            status: choice(chosen("status"), STATUS),
            format: choice(chosen("format"), FORMAT)
        };
    }


    /* ==================================================
       3. ANILIST'S REAL GENRE AND TAG NAMES
       The page lists a few genres and tags by hand, and AniList only
       accepts its own names (for example "Historical" is a tag there,
       not a genre). The real lists come from loadFilterVocabulary() in
       api.js (loaded once, kept for a week), and any unknown choice is
       moved or left out with a note.
    ================================================== */

    function resolveNames(genres, tags, vocabulary) {
        // No list available: send the names as they are.
        if (!vocabulary) return { genres, tags, notes: [] };

        const genreNames = new Map(vocabulary.genres.map(name => [name.toLowerCase(), name]));
        const tagNames = new Map(vocabulary.tags.map(name => [name.toLowerCase(), name]));

        const outGenres = [];
        const outTags = new Set();
        const movedToTags = [];
        const unknown = [];

        genres.forEach(name => {
            const key = name.toLowerCase();

            if (genreNames.has(key)) {
                outGenres.push(genreNames.get(key));
            } else if (tagNames.has(key)) {
                outTags.add(tagNames.get(key));
                movedToTags.push(name);
            } else {
                unknown.push(name);
            }
        });

        tags.forEach(name => {
            const key = name.toLowerCase();

            if (tagNames.has(key)) outTags.add(tagNames.get(key));
            else unknown.push(name);
        });

        const notes = [];

        if (movedToTags.length) {
            notes.push(`Used as a tag, because AniList has no genre with that name: ${movedToTags.join(", ")}.`);
        }

        if (unknown.length) {
            notes.push(`Left out, because AniList does not recognize: ${unknown.join(", ")}.`);
        }

        return { genres: outGenres, tags: [...outTags], notes };
    }


    /* ==================================================
       4. BUILD WHAT THE RESULTS GRID NEEDS
    ================================================== */

    /*
     * Year uses the start DATE, not AniList's "season year": about half of
     * all movies and most ONAs have no season year, so it would hide them.
     * Dates are numbers like 20200315 (year, month, day).
     */
    function yearRange(year) {
        return {
            startDate_greater: (year - 1) * 10000 + 1231,
            startDate_lesser: (year + 1) * 10000 + 101
        };
    }

    function buildDescriptor(older, extra, vocabulary, studio = null) {
        const names = resolveNames(older.genres, older.tags, vocabulary);
        const options = {};
        const summary = [];
        const notes = [...names.notes];

        if (names.genres.length) {
            options.genre_in = names.genres;
            summary.push(`Genre: ${names.genres.join(", ")}`);
        }

        if (names.tags.length) {
            options.tag_in = names.tags;
            summary.push(`Tags: ${names.tags.join(", ")}`);
        }

        if (older.year) {
            Object.assign(options, yearRange(older.year));
            summary.push(`Year: ${older.year}`);
        }

        if (older.status) {
            options.status = older.status.value;
            summary.push(`Status: ${older.status.label}`);
        }

        if (older.format) {
            options.format = older.format.value;
            summary.push(`Format: ${older.format.label}`);
        }

        // The extra filters (values are already in AniList's words).
        if (extra.score) {
            // AniList's "greater" and "lesser" leave the number itself out.
            if (extra.score.min > 0) options.averageScore_greater = extra.score.min - 1;
            if (extra.score.max < 100) options.averageScore_lesser = extra.score.max + 1;
        }

        if (extra.episodes) {
            // AniList's "greater" and "lesser" leave the number itself out.
            if (extra.episodes.min !== null) options.episodes_greater = extra.episodes.min - 1;
            if (extra.episodes.max !== null) options.episodes_lesser = extra.episodes.max + 1;

            // AniList has no episode total for anime that are still airing
            // without an announced end, so a range cannot include them.
            notes.push("Anime that are still airing without a known episode total are not included.");
        }

        // Series cannot be asked of AniList: the results grid checks it
        // (see results.js), so it travels beside the options, not in them.
        if (extra.series) {
            notes.push("Series uses AniList's links between seasons. Anime without links count as one season.");
        }

        // Genres and tags to hide (the Exclude filter). They are real AniList
        // names, so nothing needs to be translated.
        if (extra.exclude) {
            const hiddenGenres = extra.exclude.genres || [];
            const hiddenTags = extra.exclude.tags || [];

            if (hiddenGenres.length) options.genre_not_in = hiddenGenres;
            if (hiddenTags.length) options.tag_not_in = hiddenTags;

            // Asking for something and hiding it at once can match nothing.
            const wanted = new Set([...(options.genre_in || []), ...(options.tag_in || [])].map(name => name.toLowerCase()));
            const both = [...hiddenGenres, ...hiddenTags].filter(name => wanted.has(name.toLowerCase()));

            if (both.length) {
                notes.push(`Chosen and excluded at the same time, so nothing can match: ${[...new Set(both)].join(", ")}.`);
            }
        }

        const popularity = POPULARITY[extra.popularity];

        if (popularity) {
            // AniList's "greater" and "lesser" leave the number itself out.
            if (popularity.min != null) options.popularity_greater = popularity.min - 1;
            if (popularity.max != null) options.popularity_lesser = popularity.max + 1;
        }

        // Studio: AniList cannot filter by studio directly, so its anime ids
        // (found in section 3) are handed over as the list to pick from. Every
        // other filter then works on top of that list as usual.
        if (studio) {
            options.id_in = studio.ids.length ? studio.ids : [0];     // 0 matches nothing

            if (studio.error) {
                notes.push(`The studio "${studio.name}" could not be looked up. Try Apply again.`);
            } else if (!studio.ids.length) {
                notes.push(`No anime were found for the studio "${studio.name}".`);
            } else if (studio.capped) {
                notes.push(`Only the ${studio.ids.length} most popular anime of ${studio.name} are searched.`);
            }
        }

        if (extra.season) options.season = extra.season;
        if (extra.source) options.source = extra.source;
        if (extra.country) options.countryOfOrigin = extra.country;

        // Adult content: leaving it out means non-adult only.
        if (extra.adult === "ONLY") options.isAdult = true;
        else if (extra.adult === "BOTH") options.isAdult = null;

        if (window.ExtraFilters) {
            window.ExtraFilters.describe().forEach(item => {
                summary.push(`${item.title}: ${item.text}`);
            });
        }

        return {
            sort: extra.sort || "POPULARITY_DESC",
            options,
            summary,
            notes,
            series: extra.series || null
        };
    }


    /* ==================================================
       4b. STUDIO LOOKUP
       AniList has no "studio" filter on its anime search, so the studio is
       found by name first, then its anime ids are read (50 per request,
       main studio only). Each studio is looked up once per visit.
    ================================================== */

    const STUDIO_PAGE_LIMIT = 8;     // 8 x 50 = at most 400 anime per studio
    const studioCache = new Map();

    const STUDIO_SEARCH_QUERY = `
        query ($search: String) {
            Page(perPage: 10) {
                studios(search: $search) { id name isAnimationStudio }
            }
        }`;

    const STUDIO_MEDIA_QUERY = `
        query ($id: Int, $page: Int) {
            Studio(id: $id) {
                media(page: $page, perPage: 50, isMain: true, sort: POPULARITY_DESC) {
                    pageInfo { hasNextPage }
                    nodes { id type }
                }
            }
        }`;

    const plain = text => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");

    async function loadStudioIds(name) {
        const found = await anilistRequest(STUDIO_SEARCH_QUERY, { search: name });
        const studios = found.Page?.studios || [];

        // The exact name if there is one, otherwise AniList's best animation studio.
        const match = studios.find(item => plain(item.name) === plain(name))
            || studios.find(item => item.isAnimationStudio);

        if (!match) return { name, ids: [], capped: false, error: false };

        const ids = [];
        let capped = false;

        for (let page = 1; page <= STUDIO_PAGE_LIMIT; page++) {
            const data = await anilistRequest(STUDIO_MEDIA_QUERY, { id: match.id, page });
            const media = data.Studio?.media;

            (media?.nodes || []).filter(node => node.type === "ANIME").forEach(node => ids.push(node.id));

            if (!media?.pageInfo?.hasNextPage) break;
            if (page === STUDIO_PAGE_LIMIT) capped = true;
        }

        return { name, ids, capped, error: false };
    }

    /* Never throws: a failed lookup comes back as { error: true } and is not cached. */
    async function findStudio(name) {
        if (!studioCache.has(name)) {
            studioCache.set(name, loadStudioIds(name).catch(error => {
                console.warn(`Studio "${name}" could not be looked up:`, error);
                studioCache.delete(name);
                return { name, ids: [], capped: false, error: true };
            }));
        }

        return studioCache.get(name);
    }


    /* ==================================================
       5. THE BUTTONS
    ================================================== */

    /*
     * Everything the user has chosen, turned into what the results grid
     * needs (the same thing Apply shows). It also says whether anything was
     * chosen at all (chosen) and whether Sort By was (sortChosen), which the
     * discovery cards (modes.js) need to know.
     */
    async function readCurrentDescriptor() {
        const older = readOlderFilters();
        const extra = window.ExtraFilters ? window.ExtraFilters.get() : {};

        let vocabulary = null;

        try {
            vocabulary = await loadFilterVocabulary();
        } catch (error) {
            // Not fatal: the filters are sent as they are.
            console.warn("Could not load AniList's genre and tag names:", error);
        }

        const studio = extra.studio ? await findStudio(extra.studio) : null;
        const descriptor = buildDescriptor(older, extra, vocabulary, studio);

        descriptor.chosen = Boolean(
            older.genres.length || older.tags.length || older.year || older.status || older.format
            || Object.values(extra).some(value => value !== null)
        );
        descriptor.sortChosen = Boolean(extra.sort);

        return descriptor;
    }

    // modes.js reads the chosen filters through this, so a discovery card
    // can search inside them.
    window.FilterBridge = { read: readCurrentDescriptor };

    let applying = false;

    applyButton.addEventListener("click", async () => {
        if (applying) return;

        applying = true;
        applyButton.disabled = true;

        try {
            window.ResultsGrid.showFiltered(await readCurrentDescriptor());
        } finally {
            applying = false;
            applyButton.disabled = false;
        }
    });

    /* ==================================================
       6. ARRIVING FROM A GENRE LINK
       The genre row on index.html links here as
       recommendation.html?genre=Ecchi (several: ?genre=Ecchi,Comedy).
       The genre is chosen in the Genre filter, where it can be seen and
       changed, and Apply runs, so the results are already there.
    ================================================== */

    function applyGenresFromAddress() {
        const asked = (new URLSearchParams(window.location.search).get("genre") || "")
            .split(",")
            .map(name => name.trim().toLowerCase())
            .filter(Boolean);

        if (!asked.length || !window.RecommendationFilters?.addGenre) return;

        // Only genres the Genre filter offers; anything else in the address is ignored.
        const offered = [...document.querySelectorAll("#genreMenu [data-genre]")]
            .map(option => option.dataset.genre);

        const chosen = asked
            .map(name => offered.find(genre => genre.toLowerCase() === name))
            .filter(Boolean);

        if (!chosen.length) return;

        chosen.forEach(genre => window.RecommendationFilters.addGenre(genre));
        applyButton.click();
    }

    applyGenresFromAddress();

    // The page's own code clears the filters; this puts the random feed back.
    resetButton?.addEventListener("click", () => {
        if (window.ResultsGrid.mode() === "filter") window.ResultsGrid.showDiscover();
    });
})();
