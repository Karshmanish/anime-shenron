/* ==================================================
   ANIME-SHENRON UNDERRATED ANIME
   ==================================================
   Decides which anime the "Underrated Anime" row shows.

   An anime is underrated when it is better than its recognition suggests,
   so every candidate gets judged on two things, plus an optional third:

     QUALITY      its AniList score, but trusted only as far as the number
                  of users behind it. A 90 from 500 users is pulled toward
                  the average; a 90 from 50,000 users is not. (The same idea
                  IMDb uses for its top lists.)

     RECOGNITION  how far its "Most Popular" rank on AniList is behind its
     GAP          "Highest Rated" rank. Rated #180 but popular only at
                  #2,400 means people who see it love it, but few see it.

     TASTE        only for someone with a library or likes: a small boost for
                  anime that share genres with what they rated 8 or higher,
                  completed, or liked with the thumbs-up (likes count double);
                  and a bigger push DOWN for anime that share genres with
                  what they marked "Not interested". A guest gets the
                  general list.

   Then the list is cleaned up for DISCOVERY:
     - first seasons only (no earlier season, and not a side story)
     - nothing already in the user's library or history
     - one entry per franchise (no two seasons or versions of one show)

   How it works: about 400 candidates are fetched from AniList (the best
   scored ones inside a popularity band, 4 pages at a time), scored here in
   the browser, and kept for 24 hours so later visits are instant. The
   ranked list is handed to row.js, which shows it a few cards at a time
   as the user scrolls (best first). Rating, popularity and
   ranks come from AniList; no judgment of art or writing is attempted,
   because no data says that. Every number is in SETTINGS below.

   Needs (loaded first): utils.js, api.js. library.js is used when present.
   Load before row.js:
     <script src="underrated.js"></script>
     <script src="row.js"></script>
*/

(() => {
    "use strict";

    /* ==================================================
       1. SETTINGS  (the numbers are starting values, meant to be tuned)
    ================================================== */

    const SETTINGS = {
        // Which anime become candidates: the best scored ones inside this band.
        pool: {
            minScore: 72,                           // AniList score, 0 to 100
            minUsers: 6000,                         // users with it on a list
            maxUsers: 80000,
            formats: ["TV", "MOVIE", "ONA", "OVA"], // no specials, music videos or shorts
            pages: 8,                               // pages of 50 = 400 candidates
            perPage: 50,
            pageBatch: 4                            // pages asked for at the same time
        },

        // Quality: the score is blended with an average anime's score until
        // enough users stand behind it.
        priorUsers: 8000,
        priorScore: 65,

        // The final mark is   quality + gap bonus + taste bonus   (points)
        gapPoints: 10,          // given at the biggest gap
        gapCap: 20,             // a popularity rank 20x behind the rated rank counts as the biggest
        tastePoints: 6,         // given for a perfect genre match
        avoidPoints: 8,         // taken away for a perfect match with "Not interested" genres
        likeWeight: 2,          // a thumbs-up counts this many times a completed anime
        avoidFull: 4,           // this many "Not interested" anime in a genre mean "avoid it fully"

        show: 120,              // the most cards the row will ever list (best first)
        cacheHours: 12
    };

    const POOL_KEY = "animeShenronUnderratedPool";
    const TASTE_KEY = "animeShenronUnderratedProfile";


    /* ==================================================
       2. THE JUDGMENT (plain functions, no page needed)
    ================================================== */

    /* The score (0 to 100), trusted in proportion to the users behind it. */
    function weightedScore(score, users) {
        const votes = Math.max(0, Number(users) || 0);
        const weight = votes / (votes + SETTINGS.priorUsers);

        return weight * score + (1 - weight) * SETTINGS.priorScore;
    }

    function rankOf(anime, type) {
        return anime.rankings?.find(ranking => ranking.type === type)?.rank ?? null;
    }

    /*
     * 0 to 1: how far the popularity rank is behind the rating rank, on a
     * log scale. null when AniList gives no rank for one of them.
     */
    function recognitionGap(anime) {
        const rated = rankOf(anime, "RATED");
        const popular = rankOf(anime, "POPULAR");

        if (!rated || !popular) return null;

        const ratio = popular / rated;

        if (ratio <= 1) return 0;

        return Math.min(Math.log(ratio), Math.log(SETTINGS.gapCap)) / Math.log(SETTINGS.gapCap);
    }

    /*
     * 0 to 1: how well the genres fit a taste profile ({ genre: 0 to 1 }).
     * The three best matching genres count, so an anime is not punished for
     * having few genres.
     */
    function tasteMatch(anime, weights) {
        if (!weights) return 0;

        const best = (anime.genres || [])
            .map(genre => weights[genre] || 0)
            .sort((a, b) => b - a)
            .slice(0, 3);

        return best.reduce((sum, value) => sum + value, 0) / 3;
    }

    function judge(anime, weights, avoid = null) {
        const quality = weightedScore(anime.averageScore ?? 0, anime.popularity);
        const gap = recognitionGap(anime);
        const taste = tasteMatch(anime, weights);
        const avoided = tasteMatch(anime, avoid);

        return {
            anime,
            quality,
            gap,
            taste,
            avoided,
            total: quality
                + (gap ?? 0) * SETTINGS.gapPoints
                + taste * SETTINGS.tastePoints
                - avoided * SETTINGS.avoidPoints
        };
    }

    /* A first season (or a stand-alone anime): nothing before it. */
    function isEntryPoint(anime) {
        return !anime.hasPrequel && !(anime.relations || []).some(relation => relation.type === "PARENT");
    }

    /*
     * The ranked list: judge everyone, drop what is not an entry point or
     * is excluded, then take the best, never two from one franchise.
     */
    function pick(pool, { exclude = new Set(), weights = null, avoid = null, limit = SETTINGS.show } = {}) {
        const ranked = pool
            .filter(anime => !exclude.has(anime.id) && isEntryPoint(anime))
            .map(anime => judge(anime, weights, avoid))
            .sort((a, b) => b.total - a.total);

        const chosen = [];
        const blocked = new Set();      // ids of picked anime and everything linked to them

        for (const item of ranked) {
            if (chosen.length >= limit) break;

            const links = (item.anime.relations || []).map(relation => relation.id);

            if (blocked.has(item.anime.id) || links.some(id => blocked.has(id))) continue;

            chosen.push(item);
            blocked.add(item.anime.id);
            links.forEach(id => blocked.add(id));
        }

        return chosen;
    }

    function shortCount(users) {
        if (users >= 10000) return `${Math.round(users / 1000)}k`;
        if (users >= 1000) return `${(users / 1000).toFixed(1).replace(/\.0$/, "")}k`;

        return String(users);
    }

    /* The line on the card that says why it is here. */
    function reasonOf(item) {
        const rated = rankOf(item.anime, "RATED");
        const popular = rankOf(item.anime, "POPULAR");

        if (rated && popular) return `Rated #${formatNumber(rated)}, popular #${formatNumber(popular)}`;

        return `Score ${Math.round(item.anime.averageScore ?? 0)}, ${shortCount(item.anime.popularity)} users`;
    }


    /* ==================================================
       3. THE CANDIDATES (from AniList, kept for a day)
    ================================================== */

    function signature() {
        return JSON.stringify([SETTINGS.pool, "v1"]);
    }

    function readPoolCache() {
        try {
            const saved = JSON.parse(localStorage.getItem(POOL_KEY));

            if (
                saved &&
                saved.signature === signature() &&
                Date.now() - saved.time < SETTINGS.cacheHours * 60 * 60 * 1000 &&
                Array.isArray(saved.items) &&
                saved.items.length
            ) {
                return saved.items;
            }
        } catch {
            // Nothing saved, or it could not be read.
        }

        return null;
    }

    function writePoolCache(items) {
        try {
            localStorage.setItem(POOL_KEY, JSON.stringify({ signature: signature(), time: Date.now(), items }));
        } catch {
            // Storage full or blocked: it will simply be fetched again next time.
        }
    }

    /* Only what judging and drawing a card need, with a plain-text synopsis. */
    function slim(anime) {
        return {
            id: anime.id,
            title: anime.title,
            image: anime.image,
            description: htmlToText(anime.description).slice(0, 180),
            score: anime.score,
            ratingLabel: anime.ratingLabel,
            episodes: anime.episodes,
            episodesAired: anime.episodesAired,
            episodeLabel: anime.episodeLabel,
            status: anime.status,
            format: anime.format,
            genres: anime.genres,
            averageScore: anime.averageScore,
            popularity: anime.popularity,
            rankings: anime.rankings,
            relations: anime.relations,
            hasPrequel: anime.hasPrequel,
            hasSequel: anime.hasSequel
        };
    }

    async function loadPool() {
        const cached = readPoolCache();

        if (cached) return cached;

        const { pool } = SETTINGS;
        const items = [];
        const seen = new Set();

        let complete = true;
        let firstError = null;

        // Pages are asked for a few at a time (faster than one by one, and
        // gentler than all at once). A wave only follows if there is more.
        for (let start = 1; start <= pool.pages && complete; start += pool.pageBatch) {
            const wave = [];

            for (let page = start; page < start + pool.pageBatch && page <= pool.pages; page++) wave.push(page);

            const results = await Promise.allSettled(wave.map(page => fetchAnimeList(
                "SCORE_DESC",
                {
                    perPage: pool.perPage,
                    // AniList's "greater" and "lesser" leave the number itself out.
                    averageScore_greater: pool.minScore - 1,
                    popularity_greater: pool.minUsers - 1,
                    popularity_lesser: pool.maxUsers + 1,
                    format_in: pool.formats
                },
                page,
                { insights: true }
            )));

            results.forEach(result => {
                if (result.status === "rejected") {
                    complete = false;
                    firstError = firstError || result.reason;

                    return;
                }

                result.value.animeList.forEach(anime => {
                    if (!seen.has(anime.id)) {
                        seen.add(anime.id);
                        items.push(slim(anime));
                    }
                });
            });

            // The last page of the wave says whether anything follows it.
            const last = results[results.length - 1];

            if (last.status === "fulfilled" && !last.value.hasNextPage) break;
        }

        // Nothing at all: report it. Otherwise work with what arrived, and do
        // not keep an incomplete pool.
        if (!items.length) throw firstError || new Error("AniList returned no anime.");

        if (!complete) console.warn("Underrated: using a partial list.", firstError?.message);
        else writePoolCache(items);

        return items;
    }


    /* ==================================================
       4. TASTE (only when the user has a library)
    ================================================== */

    /*
     * What the user's own choices say about their taste, as two genre maps
     * ({ genre: 0 to 1 }, or null when there is nothing to go on):
     *   likes     genres of what they rated 8+, completed or are watching,
     *             and of what they liked with the thumbs-up (counted double)
     *   dislikes  genres of what they marked "Not interested"; one such anime
     *             is a gentle nudge, avoidFull of them in a genre mean "avoid"
     */
    let profileMemo = { key: "", promise: null };

    async function loadProfile() {
        const none = { likes: null, dislikes: null };

        if (typeof fetchAnimeCardsByIds !== "function") return none;

        const fromList = window.AnimeLibrary
            ? AnimeLibrary.list()
                .filter(entry => entry.rating
                    ? entry.rating >= 8
                    : entry.status === "COMPLETED" || entry.status === "WATCHING")
                .slice(0, 40)
                .map(entry => entry.id)
            : [];

        const liked = window.AnimeLikes ? AnimeLikes.list().slice(0, 40).map(entry => entry.id) : [];
        const disliked = window.AnimeHidden ? AnimeHidden.list().slice(0, 40).map(entry => entry.id) : [];

        if (!fromList.length && !liked.length && !disliked.length) return none;

        const sorted = ids => [...ids].sort((a, b) => a - b).join(",");

        // The same choices give the same profile, so it is kept until they change.
        const key = [sorted(fromList), sorted(liked), sorted(disliked)].join("|");

        if (profileMemo.key === key && profileMemo.promise) return profileMemo.promise;

        const promise = (async () => {
            try {
                const saved = JSON.parse(localStorage.getItem(TASTE_KEY));

                if (saved?.key === key) return { likes: saved.likes, dislikes: saved.dislikes };
            } catch {
                // Not saved yet.
            }

            try {
                const ids = [...new Set([...fromList, ...liked, ...disliked])];
                const batches = [];

                for (let start = 0; start < ids.length; start += 40) batches.push(ids.slice(start, start + 40));

                const cards = (await Promise.all(batches.map(batch => fetchAnimeCardsByIds(batch)))).flat();
                const genresOf = new Map(cards.map(card => [card.id, card.genres || []]));

                const count = (list, weight, into) => list.forEach(id => (genresOf.get(id) || []).forEach(genre => {
                    into[genre] = (into[genre] || 0) + weight;
                }));

                const likeCounts = {};
                const dislikeCounts = {};

                count(fromList, 1, likeCounts);
                count(liked, SETTINGS.likeWeight, likeCounts);
                count(disliked, 1, dislikeCounts);

                const most = Math.max(0, ...Object.values(likeCounts));

                const profile = {
                    likes: most
                        ? Object.fromEntries(Object.entries(likeCounts).map(([genre, value]) => [genre, value / most]))
                        : null,
                    dislikes: Object.keys(dislikeCounts).length
                        ? Object.fromEntries(Object.entries(dislikeCounts).map(([genre, value]) => [genre, Math.min(1, value / SETTINGS.avoidFull)]))
                        : null
                };

                try {
                    localStorage.setItem(TASTE_KEY, JSON.stringify({ key, ...profile }));
                } catch {
                    // Fine: it is worked out again next time.
                }

                return profile;
            } catch (error) {
                // Taste is a bonus. Without it the row is simply the general list.
                console.warn("Underrated: could not work out your taste.", error.message);

                return none;
            }
        })();

        profileMemo = { key, promise };

        return promise;
    }

    /* { genre: 0 to 1 } of what the user likes, or null. */
    async function loadTaste() {
        return (await loadProfile()).likes;
    }

    /* { genre: 0 to 1 } of what the user wants less of, or null. */
    async function loadAvoid() {
        return (await loadProfile()).dislikes;
    }


    /* ==================================================
       5. THE ROW
    ================================================== */

    /* Ready-made cards for row.js, best first. */
    async function fetchUnderratedAnime() {
        const [pool, profile] = await Promise.all([loadPool(), loadProfile()]);

        // Anything the user already has is not a discovery.
        const exclude = new Set();

        if (window.AnimeLibrary) {
            AnimeLibrary.list().forEach(entry => exclude.add(entry.id));
            AnimeLibrary.getHistory().forEach(entry => exclude.add(entry.id));
        }

        // ...and anything the user marked "Not interested" (hidden.js) or liked (likes.js).
        if (window.AnimeHidden) {
            AnimeHidden.list().forEach(entry => exclude.add(entry.id));
        }

        if (window.AnimeLikes) {
            AnimeLikes.list().forEach(entry => exclude.add(entry.id));
        }

        return pick(pool, { exclude, weights: profile.likes, avoid: profile.dislikes }).map(item => ({
            ...item.anime,
            note: reasonOf(item)
        }));
    }

    window.fetchUnderratedAnime = fetchUnderratedAnime;

    window.AnimeUnderrated = {
        SETTINGS,
        weightedScore,
        recognitionGap,
        tasteMatch,
        judge,
        pick,
        reasonOf,
        loadPool,
        loadProfile,
        loadTaste,
        loadAvoid
    };
})();
