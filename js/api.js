
/* =========================================================
   ANIME-SHENRON API
   Data source: AniList GraphQL API
   ========================================================= */

const API_URL = "https://graphql.anilist.co";


/* =========================================================
   1. SHARED GRAPHQL REQUEST HELPER
   ========================================================= */

/**
 * Sends a GraphQL query to AniList and returns its data.
 *
 * Centralizing requests keeps headers and error handling
 * consistent across anime lists and detail requests.
 */
// AniList allows about 90 requests a minute and also limits bursts. When it
// answers "too many requests" (429), or is briefly down (502 to 504), the
// request is repeated after a short wait, at most this many times.
const ANILIST_MAX_RETRIES = 2;
const ANILIST_RETRY_WAIT_MS = 2000;
const ANILIST_RETRY_WAIT_MAX_MS = 65000;

/*
 * PACING. AniList's documentation says the API is "in a degraded state" and
 * allows 30 requests a minute; one request over that earns a one-minute
 * timeout for everybody on the page. So every request here waits for its turn:
 *   - at most ANILIST_MAX_PER_WINDOW requests in any ANILIST_WINDOW_MS (a few
 *     under the limit, to leave room for a second tab), and
 *   - none at all while a 429 timeout is running (anilistBlockedUntil).
 * Requests that have to wait just take longer; they no longer fail.
 */
const ANILIST_WINDOW_MS = 60 * 1000;
const ANILIST_MAX_PER_WINDOW = 25;
const anilistSent = [];             // when the latest requests were sent
let anilistBlockedUntil = 0;        // set after a 429, for every request

async function anilistWaitForTurn() {
    for (;;) {
        const now = Date.now();

        while (anilistSent.length && now - anilistSent[0] >= ANILIST_WINDOW_MS) anilistSent.shift();

        const blocked = anilistBlockedUntil - now;
        const full = anilistSent.length >= ANILIST_MAX_PER_WINDOW
            ? anilistSent[0] + ANILIST_WINDOW_MS - now
            : 0;
        const wait = Math.max(blocked, full);

        if (wait <= 0) {
            anilistSent.push(now);
            return;
        }

        await new Promise(resolve => setTimeout(resolve, wait + 50));
    }
}

async function anilistRequest(query, variables = {}) {
    let response;

    for (let attempt = 0; ; attempt++) {
        await anilistWaitForTurn();

        try {
            response = await fetch(API_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify({ query, variables })
            });
        } catch (error) {
            // Network failures, connection errors and similar issues.
            throw new Error(
                `Could not connect to AniList: ${error.message}`
            );
        }

        const busy = response.status === 429 ||
            (response.status >= 502 && response.status <= 504);

        if (!busy || attempt >= ANILIST_MAX_RETRIES) break;

        // Retry-After is in seconds (the browser may not show it to us).
        const asked = Number(response.headers.get("Retry-After")) * 1000;
        // Too many requests (429): AniList's timeout is a minute long, so wait
        // that long (or what it asks for) and hold back every other request too.
        // A short outage (502 to 504) only needs a few seconds.
        const wait = Number.isFinite(asked) && asked > 0
            ? Math.min(asked, ANILIST_RETRY_WAIT_MAX_MS)
            : response.status === 429
                ? 61 * 1000
                : ANILIST_RETRY_WAIT_MS * (attempt + 1);

        if (response.status === 429) anilistBlockedUntil = Date.now() + wait;

        await new Promise(resolve => setTimeout(resolve, wait));
    }

    // Read the response body once. GraphQL errors can exist
    // even when the HTTP response itself is successful.
    let result;

    try {
        result = await response.json();
    } catch {
        throw new Error(
            `AniList returned an invalid response (${response.status}).`
        );
    }

    if (!response.ok || result.errors?.length) {
        const messages = result.errors
            ?.map(error => error.message)
            .filter(Boolean)
            .join("; ");

        console.error("AniList API errors:", result.errors || result);

        throw new Error(
            messages ||
            `AniList request failed with status ${response.status}.`
        );
    }

    if (!result.data) {
        throw new Error("AniList returned no data.");
    }

    return result.data;
}


/* =========================================================
   2. CURRENT ANIME SEASON
   ========================================================= */

/**
 * AniList seasons follow the calendar:
 * Winter: January–March
 * Spring: April–June
 * Summer: July–September
 * Fall: October–December
 */
function getCurrentAnimeSeason() {
    const now = new Date();
    const month = now.getMonth();

    let season;

    if (month <= 2) {
        season = "WINTER";
    } else if (month <= 5) {
        season = "SPRING";
    } else if (month <= 8) {
        season = "SUMMER";
    } else {
        season = "FALL";
    }

    return {
        season,
        seasonYear: now.getFullYear()
    };
}


/* =========================================================
   3. ANIME LIST QUERY
   ========================================================= */

/*
 * Shared query for all anime rows.
 *
 * The individual fetch functions below only choose the sort
 * order and filters. This avoids duplicating the same query.
 */
const ANIME_LIST_QUERY = `
    query (
        $page: Int
        $perPage: Int
        $sort: [MediaSort]
        $season: MediaSeason
        $seasonYear: Int
        $averageScore_greater: Int
        $id_in: [Int]
        $averageScore_lesser: Int
        $popularity_greater: Int
        $popularity_lesser: Int
        $format_in: [MediaFormat]
        $episodes_greater: Int
        $episodes_lesser: Int
        $genre_in: [String]
        $tag_in: [String]
        $genre_not_in: [String]
        $tag_not_in: [String]
        $status: MediaStatus
        $format: MediaFormat
        $source: MediaSource
        $countryOfOrigin: CountryCode
        $startDate_greater: FuzzyDateInt
        $startDate_lesser: FuzzyDateInt
        $isAdult: Boolean
    ) {
        Page(page: $page, perPage: $perPage) {
            pageInfo {
                currentPage
                hasNextPage
                total
            }

            media(
                type: ANIME
                sort: $sort
                season: $season
                seasonYear: $seasonYear
                averageScore_greater: $averageScore_greater
                id_in: $id_in
                averageScore_lesser: $averageScore_lesser
                popularity_greater: $popularity_greater
                popularity_lesser: $popularity_lesser
                format_in: $format_in
                episodes_greater: $episodes_greater
                episodes_lesser: $episodes_lesser
                genre_in: $genre_in
                tag_in: $tag_in
                genre_not_in: $genre_not_in
                tag_not_in: $tag_not_in
                status: $status
                format: $format
                source: $source
                countryOfOrigin: $countryOfOrigin
                startDate_greater: $startDate_greater
                startDate_lesser: $startDate_lesser
                isAdult: $isAdult
            ) {
                id

                title {
                    english
                    romaji
                }

                coverImage {
                    extraLarge
                }

                bannerImage
                description
                averageScore
                episodes
                status
                format
                season
                seasonYear
                genres

                nextAiringEpisode {
                    episode
                    airingAt
                }
            }
        }
    }
`;

/*
 * The same list query plus each anime's relations (prequels, sequels, side
 * stories ...). Only the Series filter needs them, so every other list keeps
 * the lighter query above.
 */
const ANIME_LIST_WITH_RELATIONS_QUERY = ANIME_LIST_QUERY.replace(
    "nextAiringEpisode {",
    `relations {
                    edges {
                        relationType
                        node {
                            id
                            format
                            type
                            popularity
                        }
                    }
                }

                nextAiringEpisode {`
);

// Only these formats count as "another season". A sequel movie, OVA or
// special does not make a TV series a multi-season one.
const SEASON_FORMATS = ["TV", "TV_SHORT", "ONA"];

// Relations that mean "part of the same franchise" (not the manga it came from).
const FRANCHISE_RELATIONS = [
    "PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "SPIN_OFF",
    "ALTERNATIVE", "SUMMARY", "FULL_STORY", "COMPILATION", "CONTAINS"
];

/*
 * { hasPrequel, hasSequel, franchisePopularity } from one anime's AniList
 * relations. franchisePopularity is how many users the most popular related
 * ANIME has on a list (0 when it stands alone). A movie or OVA of a famous
 * series has few users itself, but this number shows how famous its franchise is.
 */
function seasonLinks(media) {
    const edges = media.relations?.edges || [];

    const linked = type => edges.some(edge =>
        edge.relationType === type && SEASON_FORMATS.includes(edge.node?.format)
    );

    return {
        hasPrequel: linked("PREQUEL"),
        hasSequel: linked("SEQUEL"),
        franchisePopularity: Math.max(0, ...edges
            .filter(edge => FRANCHISE_RELATIONS.includes(edge.relationType) && edge.node?.type === "ANIME")
            .map(edge => edge.node.popularity || 0))
    };
}

/*
 * The list query plus what the Underrated row needs to judge an anime: how
 * many users have it (popularity), where it stands in AniList's all-time
 * rankings, and its relations. See underrated.js.
 */
const ANIME_LIST_WITH_INSIGHTS_QUERY = ANIME_LIST_QUERY.replace(
    "nextAiringEpisode {",
    `popularity

                rankings {
                    rank
                    type
                    allTime
                }

                relations {
                    edges {
                        relationType
                        node {
                            id
                            format
                            type
                            popularity
                        }
                    }
                }

                nextAiringEpisode {`
);

/* The raw numbers the Underrated row works with (normal cards do not carry them). */
function insightFields(media) {
    return {
        averageScore: media.averageScore ?? null,       // 0 to 100
        popularity: media.popularity ?? 0,              // users with it on a list

        // Only the all-time ranks: { type: "RATED" | "POPULAR", rank }
        rankings: (media.rankings || [])
            .filter(ranking => ranking.allTime)
            .map(ranking => ({ type: ranking.type, rank: ranking.rank })),

        relations: (media.relations?.edges || [])
            .map(edge => ({ type: edge.relationType, id: edge.node?.id, format: edge.node?.format }))
    };
}

/**
 * Fetches one page of anime and converts API data into the
 * consistent object structure expected by row.js.
 *
 * { relations: true } as the fourth argument also asks for the anime's
 * relations and adds hasPrequel / hasSequel to each one (see seasonLinks).
 * { insights: true } does that too, and adds averageScore, popularity,
 * rankings and relations (see insightFields) for the Underrated row.
 *
 * Returns:
 * {
 *   animeList: [...],
 *   hasNextPage: true/false
 * }
 */
async function fetchAnimeList(sort, options = {}, page = 1, { relations = false, insights = false } = {}) {
    const variables = {
        page,
        perPage: 15,
        sort: [sort],
        isAdult: false,
        ...options
    };

    const query = insights
        ? ANIME_LIST_WITH_INSIGHTS_QUERY
        : relations
            ? ANIME_LIST_WITH_RELATIONS_QUERY
            : ANIME_LIST_QUERY;

    const data = await anilistRequest(query, variables);

    const pageData = data.Page;

    if (!pageData) {
        throw new Error("AniList returned no anime list.");
    }

    const animeList = (pageData.media || [])
        .map(anime => {
            const nextEpisode =
                anime.nextAiringEpisode?.episode ?? null;

            /*
             * For finished anime, all listed episodes have aired.
             * For currently airing anime, the next airing episode
             * gives us an estimate of how many have aired.
             */
            let episodesAired = null;

            if (
                anime.status === "FINISHED" &&
                anime.episodes != null
            ) {
                episodesAired = anime.episodes;
            } else if (
                nextEpisode != null &&
                nextEpisode > 1
            ) {
                episodesAired = nextEpisode - 1;
            }

            const episodeLabels = {
                FINISHED: "Completed",
                NOT_YET_RELEASED: "Upcoming",
                HIATUS: "On hiatus",
                RELEASING: "Ongoing"
            };

            return {
                id: anime.id,

                // Prefer the English title, with safe fallbacks.
                title:
                    anime.title?.english ||
                    anime.title?.romaji ||
                    "Untitled Anime",

                image: anime.coverImage?.extraLarge || "",
                bannerImage: anime.bannerImage || "",
                description: anime.description || "",

                // AniList returns scores from 0–100.
                // The UI displays them on a 0–10 scale.
                score: anime.averageScore != null
                    ? anime.averageScore / 10
                    : null,

                ratingLabel:
                    anime.averageScore != null ? "Rated" : "TBA",

                episodes: anime.episodes,
                episodesAired,

                episodeLabel:
                    episodeLabels[anime.status] || "TBA",

                status: anime.status || "UNKNOWN",
                format: anime.format || "UNKNOWN",
                season: anime.season || null,
                seasonYear: anime.seasonYear || null,
                genres: anime.genres || [],

                nextEpisode,
                nextAiringAt:
                    anime.nextAiringEpisode?.airingAt ?? null,

                ...(relations || insights ? seasonLinks(anime) : {}),
                ...(insights ? insightFields(anime) : {})
            };
        })
        // Ignore entries that cannot display a usable poster.
        .filter(anime => anime.title && anime.image);

    return {
        animeList,
        hasNextPage:
            pageData.pageInfo?.hasNextPage ?? false,
        total: pageData.pageInfo?.total ?? null
    };
}


/* =========================================================
   4. PUBLIC FUNCTIONS FOR ANIME ROWS
   ========================================================= */

// Seasonal Anime: current season, ordered by popularity.
async function fetchSeasonalAnime(page = 1) {
    // Trending, not all-time popularity: it moves every day, so the row does too.
    return fetchAnimeList(
        "TRENDING_DESC",
        getCurrentAnimeSeason(),
        page
    );
}

// Popular Anime: ordered by AniList popularity.
async function fetchPopularAnime(page = 1) {
    return fetchAnimeList(
        "POPULARITY_DESC",
        {},
        page
    );
}

// Top Rated: exclude anime with scores of 70 or lower.
async function fetchTopRatedAnime(page = 1) {
    return fetchAnimeList(
        "SCORE_DESC",
        { averageScore_greater: 70 },
        page
    );
}

/*
 * Temporary substitute for a true Most Watched section.
 * Popularity is not an actual watch count.
 */
async function fetchFanFavoritesAnime(page = 1) {
    return fetchAnimeList(
        "FAVOURITES_DESC",
        {},
        page
    );
}

// Trending Anime: ordered by AniList's trending metric.
async function fetchTrendingAnime(page = 1) {
    return fetchAnimeList(
        "TRENDING_DESC",
        {},
        page
    );
}

// Recently Updated: recently updated catalogue entries.
async function fetchRecentlyUpdatedAnime(page = 1) {
    return fetchAnimeList(
        "UPDATED_AT_DESC",
        {},
        page
    );
}


/* =========================================================
   5. FULL ANIME DETAILS QUERY
   ========================================================= */

/*
 * Used by the universal details dialog (details.js).
 *
 * Changes from the old query:
 *  - stats: powers the Stats tab (it was never requested before)
 *  - characters: uses edges + sort [ROLE, RELEVANCE], so main
 *    characters come first and each one has a role
 *  - staff: uses edges so every person has an image and a role
 *  - coverImage.color: used as the banner fallback color
 *  - nextAiringEpisode: shows when the next episode airs
 */
const ANIME_DETAILS_QUERY = `
    query ($id: Int) {
        Media(id: $id, type: ANIME) {
            id

            title {
                english
                romaji
                native
            }

            coverImage {
                extraLarge
                color
            }

            bannerImage
            description(asHtml: false)

            averageScore
            meanScore
            popularity
            favourites

            episodes
            duration
            status
            format
            season
            seasonYear

            startDate {
                year
                month
                day
            }

            endDate {
                year
                month
                day
            }

            nextAiringEpisode {
                episode
                airingAt
            }

            source
            genres
            synonyms

            rankings {
                rank
                type
                allTime
            }

            tags {
                name
                rank
                isMediaSpoiler
            }

            allStudios: studios {
                edges {
                    isMain
                    node {
                        name
                    }
                }
            }

            hashtag
            countryOfOrigin

            streamingEpisodes {
                title
                thumbnail
                url
            }

            reviews(perPage: 4, sort: RATING_DESC) {
                nodes {
                    id
                    summary
                    score
                    rating
                    ratingAmount
                    siteUrl
                    user {
                        name
                        avatar {
                            medium
                        }
                    }
                }
            }

            recommendations(perPage: 8, sort: RATING_DESC) {
                nodes {
                    mediaRecommendation {
                        id
                        averageScore
                        title {
                            english
                            romaji
                        }
                        coverImage {
                            large
                        }
                    }
                }
            }

            studios(isMain: true) {
                nodes {
                    name
                }
            }

            characters(perPage: 12, sort: [ROLE, RELEVANCE]) {
                edges {
                    role
                    voiceActors(language: JAPANESE) {
                        id
                        name {
                            full
                        }
                        image {
                            large
                        }
                    }
                    node {
                        id
                        name {
                            full
                        }
                        image {
                            large
                        }
                    }
                }
            }

            staff(perPage: 12) {
                edges {
                    role
                    node {
                        id
                        name {
                            full
                        }
                        image {
                            large
                        }
                    }
                }
            }

            relations {
                edges {
                    relationType
                    node {
                        id
                        type
                        format
                        status
                        title {
                            english
                            romaji
                        }
                        coverImage {
                            large
                        }
                    }
                }
            }

            externalLinks {
                site
                url
                type
                language
            }

            trailer {
                site
                id
            }

            stats {
                scoreDistribution {
                    score
                    amount
                }
                statusDistribution {
                    status
                    amount
                }
            }

            siteUrl
        }
    }
`;


/*
 * Details are cached for 10 minutes. Reopening an anime (or
 * clicking between related anime) is instant and does not use
 * up AniList's request limit. The cache stores the promise, so
 * two quick clicks on the same anime share one request.
 */
const ANIME_DETAILS_CACHE_MS = 10 * 60 * 1000;
const animeDetailsCache = new Map();


/**
 * Fetches detailed information for one anime ID.
 * The returned object is the AniList Media object.
 */
function fetchAnimeDetails(animeId) {
    const id = Number(animeId);

    if (!Number.isInteger(id) || id <= 0) {
        return Promise.reject(new Error("A valid anime ID is required."));
    }

    const cached = animeDetailsCache.get(id);

    if (cached && Date.now() - cached.time < ANIME_DETAILS_CACHE_MS) {
        return cached.promise;
    }

    const promise = anilistRequest(ANIME_DETAILS_QUERY, { id }).then(data => {
        if (!data.Media) {
            throw new Error("Anime details were not found.");
        }

        return data.Media;
    });

    animeDetailsCache.set(id, { time: Date.now(), promise });

    // Do not keep failed requests, so "Try again" really retries.
    promise.catch(() => animeDetailsCache.delete(id));

    return promise;
}
/* =========================================================
   6. SEARCH
   ========================================================= */

/*
 * Search runs on a LOCAL INDEX: a list of anime titles that lives in
 * the browser, so searching is instant, works from a single letter,
 * and never hits AniList's rate limit while the user types.
 *
 * Where the index comes from (first one that works):
 *
 *  1. search-index.json   Every anime on AniList. You build it once with
 *                         build-search-index.html and put it next to
 *                         index.html. Counts such as "View all 2,256" are
 *                         real. Rebuild it now and then to add new anime.
 *
 *  2. Live fallback       If search-index.json is missing (for example the
 *                         page was opened as a plain file), the 1,000 most
 *                         popular anime are downloaded from AniList and
 *                         saved in the browser for a week. AniList's own
 *                         search is then also asked for 3+ characters.
 *
 *  Fresh anime            search-index.json is a snapshot. Once it is loaded,
 *                         a few requests ask AniList for what is new (anime
 *                         airing this season and next, and the newest
 *                         entries) and add them to the list in memory. The
 *                         answer is kept for 12 hours, so most page loads
 *                         make no request. Needs getCurrentAnimeSeason()
 *                         from the top of api.js.
 *
 *  searchAnime(term)      quick: up to 8 matches for the dropdown
 *  searchAnimeAll(term)   every match, as a list of { id, alias }. Its
 *                         length is the number shown on "View all", and
 *                         the results page loads the full cards for them.
 */

const SEARCH_INDEX_FILE = "search-index.json";

const SEARCH_FIELDS = `
    id
    title {
        english
        romaji
        native
    }
    synonyms
    coverImage {
        large
    }
    format
    seasonYear
    averageScore
    popularity
`;

const SEARCH_INDEX_QUERY = `
    query ($page: Int) {
        Page(page: $page, perPage: 50) {
            media(type: ANIME, sort: POPULARITY_DESC, isAdult: false) {
                ${SEARCH_FIELDS}
            }
        }
    }
`;

const ANIME_SEARCH_QUERY = `
    query ($search: String, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
            pageInfo {
                hasNextPage
            }
            media(
                search: $search
                type: ANIME
                isAdult: false
                sort: [SEARCH_MATCH]
            ) {
                ${SEARCH_FIELDS}
            }
        }
    }
`;

const FRESH_SEASON_QUERY = `
    query ($page: Int, $season: MediaSeason, $seasonYear: Int) {
        Page(page: $page, perPage: 50) {
            media(
                type: ANIME
                season: $season
                seasonYear: $seasonYear
                sort: [POPULARITY_DESC]
                isAdult: false
            ) {
                ${SEARCH_FIELDS}
            }
        }
    }
`;

const FRESH_NEWEST_QUERY = `
    query ($page: Int) {
        Page(page: $page, perPage: 50) {
            media(type: ANIME, sort: [ID_DESC], isAdult: false) {
                ${SEARCH_FIELDS}
            }
        }
    }
`;

// Live fallback settings (only used when search-index.json is missing)
const SEARCH_INDEX_PAGES = 20;          // 20 pages x 50 = the 1000 most popular anime
const SEARCH_INDEX_KEY = "animeShenronSearchIndex3";
const SEARCH_INDEX_MAX_AGE = 7 * 24 * 60 * 60 * 1000;
const SEARCH_CANDIDATES = 25;           // AniList candidates for the dropdown (fallback only)
const SEARCH_DEEP_MAX_PAGES = 6;        // up to 6 pages x 50 AniList candidates (fallback only)
const SEARCH_DEEP_BATCH = 2;            // pages requested at the same time (fallback only)

const SEARCH_CACHE_LIMIT = 40;
const SEARCH_LAST_KEY = "animeShenronLastSearch";
const SEARCH_LAST_MAX_AGE = 10 * 60 * 1000;

// Keeping the list fresh
const FRESH_KEY = "animeShenronFreshAnime";
const FRESH_MAX_AGE = 12 * 60 * 60 * 1000;           // ask AniList at most twice a day
const FRESH_TRIED_KEY = "animeShenronFreshTried";
const FRESH_RETRY_AFTER = 10 * 60 * 1000;            // after a failure, wait before trying again

let freshAnimePromise = null;
let searchIndexPromise = null;
let searchIndexComplete = false;        // true when search-index.json was loaded
const animeSearchCache = new Map();
const deepSearches = new Map();


/* ---------- Matching and ranking ---------- */

/* "Pokémon: Re:Zero" -> "pokemon re zero" (no accents, symbols or capitals) */
function normalizeSearchText(value) {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim();
}

/*
 * The normalized names of an anime, worked out once and kept on the
 * object, so searching thousands of anime stays fast.
 */
function searchKeys(anime) {
    if (!anime._keys) {
        const shownTitle = anime.title?.english || anime.title?.romaji || "";

        Object.defineProperty(anime, "_keys", {
            value: {
                shownText: normalizeSearchText(shownTitle),
                // official: the romaji and native titles. The rest are alternate
                // names (fan names, abbreviations) that many anime can share.
                hidden: [
                    { name: anime.title?.romaji, official: true },
                    { name: anime.title?.native, official: true },
                    ...(anime.synonyms || []).map(name => ({ name, official: false }))
                ]
                    .filter(item => item.name && item.name !== shownTitle)
                    .map(item => ({ name: item.name, official: item.official, text: normalizeSearchText(item.name) }))
                    .filter(item => item.text)
            }
        });
    }

    return anime._keys;
}

/*
 * How well does this anime match what the user typed?
 * Returns { score, alias }. score 0 = no match (the anime is removed).
 * Higher scores come first.
 *
 * Rules, so results always make sense to the person typing:
 *  - The title the user SEES (English, else romaji) is matched from the
 *    start of the title or the start of any word in it.
 *  - Hidden names (the romaji title and alternate names such as "SnK")
 *    only match from the very start of the name, and only once the user
 *    has typed 3+ characters. Typing the romaji title in full ranks it just
 *    below an exact title; typing an alternate name in full ranks it just
 *    below a title that starts with the text. When one of them is the reason an anime
 *    appears, it is returned as `alias` so the UI can show
 *    "Also known as ...".
 *  - Letters in the middle of a word never match.
 */
function searchMatch(anime, term) {
    const { shownText, hidden } = searchKeys(anime);
    const tokens = term.split(" ");

    // One character is too short to match every word of a title,
    // so for a single letter or digit only the title's first letter counts.
    const titleStartOnly = term.length === 1;

    let best = { score: 0, alias: "" };

    if (shownText) {
        const words = shownText.split(" ");
        let score = 0;

        if (shownText === term) score = 100;                           // exact title
        else if (shownText.startsWith(term)) score = 80;               // title starts with it
        else if (!titleStartOnly) {
            if (` ${shownText}`.includes(` ${term}`)) score = 60;      // a word (or phrase) starts with it
            else if (tokens.every(token =>
                words.some(word => word.startsWith(token))
            )) score = 50;                                             // every typed word starts some word
        }

        best = { score, alias: "" };
    }

    if (term.length >= 3) {
        for (const { name, text, official } of hidden) {
            if (text === term) {
                // Typed in full. The romaji title counts almost as an exact title,
                // so the real show is not buried under obscure entries whose
                // displayed title merely starts the same way. An alternate name
                // ("SnK") ranks just below a title that starts with the text, so a
                // name shared by an unrelated anime cannot beat the real series.
                const exact = official ? 90 : 78;

                if (best.score < exact) best = { score: exact, alias: name };
            } else if (text.startsWith(term) && best.score < 55) {
                best = { score: 55, alias: name };
            }
        }
    }

    return best;
}

/* Removes duplicates, drops non-matches and sorts best match first. */
function rankSearchResults(lists, normalized) {
    const seen = new Set();

    return lists
        .flat()
        .filter(anime => {
            if (seen.has(anime.id)) return false;
            seen.add(anime.id);
            return true;
        })
        .map(anime => ({ anime, ...searchMatch(anime, normalized) }))
        .filter(item => item.score > 0)
        .sort((a, b) =>
            b.score - a.score ||
            (b.anime.popularity || 0) - (a.anime.popularity || 0)
        );
}


/* ---------- Loading the index ---------- */

/*
 * search-index.json is a compact file made by build-search-index.html:
 *   { version, builtAt, coverBase, anime: [ [id, english, romaji,
 *     synonyms, format, year, score, popularity, cover], ... ] }
 * This turns each row back into the same shape AniList gives us.
 */
async function loadStaticSearchIndex() {
    const response = await fetch(SEARCH_INDEX_FILE);

    if (!response.ok) {
        throw new Error(`${SEARCH_INDEX_FILE} was not found (${response.status}).`);
    }

    const data = await response.json();

    if (data?.version !== 1 || !Array.isArray(data.anime) || !data.anime.length) {
        throw new Error(`${SEARCH_INDEX_FILE} has an unexpected format.`);
    }

    const base = data.coverBase || "";

    return data.anime.map(row => {
        const anime = {
            id: row[0],
            title: { english: row[1], romaji: row[2], native: null },
            synonyms: row[3] || [],
            format: row[4],
            seasonYear: row[5],
            averageScore: row[6],
            popularity: row[7],
            coverImage: {
                medium: row[8]
                    ? (/^https?:/.test(row[8]) ? row[8] : base + row[8])
                    : null
            }
        };

        searchKeys(anime);   // prepare once now, not while the user types

        return anime;
    });
}

function readSearchIndexCache() {
    try {
        const cached = JSON.parse(localStorage.getItem(SEARCH_INDEX_KEY));

        if (
            cached &&
            Date.now() - cached.time < SEARCH_INDEX_MAX_AGE &&
            Array.isArray(cached.anime) &&
            cached.anime.length > 0
        ) {
            return cached.anime;
        }
    } catch {
        // No cache, or it could not be read. Download a fresh index.
    }

    return null;
}

/* Fallback: the 1000 most popular anime, straight from AniList. */
async function downloadSearchIndex() {
    const pages = Array.from({ length: SEARCH_INDEX_PAGES }, (_, i) => i + 1);
    const anime = [];
    let failedPages = 0;

    // Batches of 5 keep us well under AniList's request limit.
    for (let start = 0; start < pages.length; start += 5) {
        const batch = await Promise.allSettled(
            pages.slice(start, start + 5).map(page =>
                anilistRequest(SEARCH_INDEX_QUERY, { page })
            )
        );

        batch.forEach(result => {
            if (result.status === "fulfilled") {
                anime.push(...(result.value.Page?.media || []));
            } else {
                failedPages++;
            }
        });
    }

    if (!anime.length) {
        throw new Error("Could not load the search index.");
    }

    const trimmed = anime.map(item => ({
        ...item,
        synonyms: (item.synonyms || []).slice(0, 6)
    }));

    // Only keep the cache if every page loaded, so a partial
    // index is never remembered for a week.
    if (!failedPages) {
        try {
            localStorage.setItem(SEARCH_INDEX_KEY, JSON.stringify({
                time: Date.now(),
                anime: trimmed
            }));
        } catch {
            // Storage full or blocked. Search still works this session.
        }
    }

    return trimmed;
}

async function loadFallbackSearchIndex() {
    return readSearchIndexCache() || downloadSearchIndex();
}

/* Starts loading the index (once). Safe to call many times. */
function warmSearchIndex() {
    if (!searchIndexPromise) {
        searchIndexPromise = loadStaticSearchIndex()
            .then(anime => {
                searchIndexComplete = true;
                return anime;
            })
            .catch(error => {
                console.warn(
                    `${SEARCH_INDEX_FILE} could not be used (${error.message}). ` +
                    "Using the live list of popular anime instead."
                );

                return loadFallbackSearchIndex();
            })
            .then(index => {
                // Add what is new since the list was made (see "Keeping the list fresh").
                topUpSearchIndex(index);

                return index;
            });

        // If everything failed, allow another attempt next time.
        searchIndexPromise.catch(() => {
            searchIndexPromise = null;
        });
    }

    return searchIndexPromise;
}


/* ---------- Keeping the list fresh ---------- */

/* This season and the next one, for example FALL 2026 and WINTER 2027. */
function seasonsToTopUp() {
    const names = ["WINTER", "SPRING", "SUMMER", "FALL"];
    const { season, seasonYear } = getCurrentAnimeSeason();
    const next = (names.indexOf(season) + 1) % 4;

    return [
        { season, seasonYear },
        { season: names[next], seasonYear: next === 0 ? seasonYear + 1 : seasonYear }
    ];
}

/* Four requests: this season (2 pages), next season, and the newest entries. */
async function fetchFreshAnime() {
    const [now, later] = seasonsToTopUp();

    const results = await Promise.allSettled([
        anilistRequest(FRESH_SEASON_QUERY, { page: 1, season: now.season, seasonYear: now.seasonYear }),
        anilistRequest(FRESH_SEASON_QUERY, { page: 2, season: now.season, seasonYear: now.seasonYear }),
        anilistRequest(FRESH_SEASON_QUERY, { page: 1, season: later.season, seasonYear: later.seasonYear }),
        anilistRequest(FRESH_NEWEST_QUERY, { page: 1 })
    ]);

    const fresh = results.flatMap(result =>
        result.status === "fulfilled" ? result.value.Page?.media || [] : []
    );

    // Use whatever arrived. Only fail when nothing did.
    if (!fresh.length) {
        throw results.find(result => result.status === "rejected")?.reason ||
            new Error("AniList returned nothing new.");
    }

    return fresh.map(item => ({
        ...item,
        synonyms: (item.synonyms || []).slice(0, 6)
    }));
}

/*
 * Adds the fresh anime to the search list in memory, and updates the
 * numbers of the ones it already has. Remembered search answers are
 * dropped, because they were made without the new anime.
 */
function applyFreshAnime(index, fresh) {
    const byId = new Map(index.map(anime => [anime.id, anime]));
    let changed = 0;

    for (const item of fresh) {
        const existing = byId.get(item.id);

        if (existing) {
            if (
                existing.popularity !== item.popularity ||
                existing.averageScore !== item.averageScore
            ) {
                changed++;
            }

            existing.popularity = item.popularity;
            existing.averageScore = item.averageScore;

            if (item.format) existing.format = item.format;
            if (item.seasonYear) existing.seasonYear = item.seasonYear;
        } else {
            index.push(item);
            byId.set(item.id, item);
            changed++;
        }
    }

    if (changed) {
        animeSearchCache.clear();
        deepSearches.clear();

        try {
            sessionStorage.removeItem(SEARCH_LAST_KEY);
        } catch {
            // Nothing to remove.
        }
    }

    return changed;
}

function readFreshCache() {
    try {
        const saved = JSON.parse(localStorage.getItem(FRESH_KEY));

        if (saved && Array.isArray(saved.anime) && saved.anime.length) return saved;
    } catch {
        // Nothing saved, or it could not be read.
    }

    return null;
}

function saveFreshCache(fresh) {
    try {
        localStorage.setItem(FRESH_KEY, JSON.stringify({ time: Date.now(), anime: fresh }));
    } catch {
        // Storage full or blocked. It will be asked for again next time.
    }
}

/*
 * Called once the search list has loaded. What was remembered last time is
 * added straight away (no request). If it is older than 12 hours, or there
 * is nothing remembered, AniList is asked in the background, and the new
 * anime join the list as soon as the answer arrives.
 */
function topUpSearchIndex(index) {
    const cached = readFreshCache();

    if (cached) applyFreshAnime(index, cached.anime);

    if (cached && Date.now() - cached.time < FRESH_MAX_AGE) {
        return Promise.resolve();
    }

    // Do not try again straight away after a failure, or in every new tab.
    try {
        const last = Number(sessionStorage.getItem(FRESH_TRIED_KEY));

        if (last && Date.now() - last < FRESH_RETRY_AFTER) return Promise.resolve();

        sessionStorage.setItem(FRESH_TRIED_KEY, String(Date.now()));
    } catch {
        // Session storage is blocked: just try.
    }

    freshAnimePromise = fetchFreshAnime()
        .then(fresh => {
            saveFreshCache(fresh);
            applyFreshAnime(index, fresh);
        })
        .catch(error => {
            console.warn("Could not fetch the newest anime for search:", error.message);
        });

    return freshAnimePromise;
}


/* ---------- Quick search (dropdown) ---------- */

async function searchAnime(term, limit = 8) {
    const search = String(term ?? "").trim();
    const normalized = normalizeSearchText(search);

    if (!normalized) return [];

    const key = `${limit}:${normalized}`;

    if (animeSearchCache.has(key)) return animeSearchCache.get(key);

    let indexed = [];
    let indexError = null;

    try {
        indexed = await warmSearchIndex();
    } catch (error) {
        indexError = error;
    }

    // With the full index, AniList is not needed at all.
    const needsRemote = normalized.length >= 3 && !searchIndexComplete;

    let remote = [];
    let remoteError = null;

    if (needsRemote) {
        try {
            const data = await anilistRequest(ANIME_SEARCH_QUERY, {
                search,
                page: 1,
                perPage: SEARCH_CANDIDATES
            });

            remote = data.Page?.media || [];
        } catch (error) {
            remoteError = error;
        }
    }

    // Fail only when nothing at all could be loaded.
    if (indexError && (!needsRemote || remoteError)) {
        throw indexError;
    }

    const animeList = rankSearchResults([indexed, remote], normalized)
        .slice(0, limit)
        .map(item => item.alias ? { ...item.anime, alias: item.alias } : item.anime);

    // Do not remember incomplete answers.
    if (!indexError && !remoteError) {
        animeSearchCache.set(key, animeList);

        if (animeSearchCache.size > SEARCH_CACHE_LIMIT) {
            animeSearchCache.delete(animeSearchCache.keys().next().value);
        }
    }

    return animeList;
}


/* ---------- Deep search (View all + results page) ---------- */

/*
 * The last deep search is kept in sessionStorage, so when the user
 * clicks "View all" the results page shows instantly instead of
 * searching again. Only ids and aliases are stored, so it is small.
 */
function readSavedSearch(normalized) {
    try {
        const saved = JSON.parse(sessionStorage.getItem(SEARCH_LAST_KEY));

        if (
            saved?.term === normalized &&
            Date.now() - saved.time < SEARCH_LAST_MAX_AGE &&
            Array.isArray(saved.matches)
        ) {
            return saved.matches;
        }
    } catch {
        // Nothing saved, or it could not be read.
    }

    return null;
}

function saveSearch(normalized, matches) {
    try {
        sessionStorage.setItem(SEARCH_LAST_KEY, JSON.stringify({
            term: normalized,
            time: Date.now(),
            matches
        }));
    } catch {
        // Storage full or blocked. The results page will search again.
    }
}

async function runDeepSearch(search, normalized) {
    let indexed = [];
    let indexLoaded = true;

    try {
        indexed = await warmSearchIndex();
    } catch {
        indexLoaded = false;
    }

    const remote = [];
    let remoteFailed = false;

    // Only the live fallback needs AniList's own search, and only
    // from 3 characters (it is useless below that).
    if (normalized.length >= 3 && !searchIndexComplete) {
        for (
            let firstPage = 1;
            firstPage <= SEARCH_DEEP_MAX_PAGES;
            firstPage += SEARCH_DEEP_BATCH
        ) {
            const pages = Array.from(
                { length: SEARCH_DEEP_BATCH },
                (_, i) => firstPage + i
            ).filter(page => page <= SEARCH_DEEP_MAX_PAGES);

            const batch = await Promise.allSettled(
                pages.map(page =>
                    anilistRequest(ANIME_SEARCH_QUERY, { search, page, perPage: 50 })
                )
            );

            let relevant = 0;
            let hasNextPage = false;

            batch.forEach(result => {
                if (result.status !== "fulfilled") {
                    remoteFailed = true;
                    return;
                }

                const media = result.value.Page?.media || [];

                remote.push(...media);
                relevant += media.filter(
                    anime => searchMatch(anime, normalized).score > 0
                ).length;

                // The last page of the batch decides whether more exist.
                hasNextPage = Boolean(result.value.Page?.pageInfo?.hasNextPage);
            });

            // Stop when a request failed (do not hammer AniList), when no
            // pages are left, or when this batch had nothing relevant:
            // results are sorted by relevance, so later pages are worse.
            if (remoteFailed || !hasNextPage || relevant === 0) break;
        }
    }

    if (!indexLoaded && !remote.length) {
        throw new Error("Search is unavailable right now.");
    }

    const matches = rankSearchResults([indexed, remote], normalized)
        .map(item => ({ id: item.anime.id, alias: item.alias }));

    // Do not remember incomplete answers.
    if (indexLoaded && !remoteFailed) saveSearch(normalized, matches);

    return matches;
}

/*
 * Returns EVERY match as [{ id, alias }, ...], best first.
 * Calls with the same term share one search, so the dropdown (which
 * uses it to count) and the results page never search twice.
 */
function searchAnimeAll(term) {
    const search = String(term ?? "").trim();
    const normalized = normalizeSearchText(search);

    if (!normalized) return Promise.resolve([]);

    const saved = readSavedSearch(normalized);

    if (saved) return Promise.resolve(saved);

    if (!deepSearches.has(normalized)) {
        const promise = runDeepSearch(search, normalized);

        deepSearches.set(normalized, promise);

        // A failed search can be retried.
        promise.catch(() => deepSearches.delete(normalized));
    }

    return deepSearches.get(normalized);
}


/* ---------- Full anime cards for a list of ids ---------- */

/*
 * Loads the SAME card data the rows use (poster, score, episodes,
 * genres, synopsis) for up to 50 anime ids, in the order given.
 * The results page passes these to createCard() from row.js.
 */
async function fetchAnimeCardsByIds(ids) {
    const unique = [...new Set(ids)].slice(0, 50);

    if (!unique.length) return [];

    const { animeList } = await fetchAnimeList(
        "POPULARITY_DESC",
        { id_in: unique, perPage: unique.length },
        1
    );

    const byId = new Map(animeList.map(anime => [anime.id, anime]));

    return unique.map(id => byId.get(id)).filter(Boolean);
}


/* =========================================================
   FILTER VOCABULARY (AniList's real genre and tag names)
   =========================================================
   AniList only accepts its own genre and tag names. They are loaded once
   and kept for a week. Used by the Apply button (filters-apply.js) and the
   Exclude filter (filters-extra.js).

   loadFilterVocabulary() -> Promise of
     { time, genres: [name], tags: [name], adultTags: [name] }
   (adultTags are the tags that only adult titles use; they are also in tags.)
*/

const FILTER_VOCABULARY_KEY = "animeShenronFilterVocabulary";
const FILTER_VOCABULARY_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

let filterVocabularyPromise = null;

function loadFilterVocabulary() {
    if (!filterVocabularyPromise) {
        filterVocabularyPromise = (async () => {
            try {
                const saved = JSON.parse(localStorage.getItem(FILTER_VOCABULARY_KEY));

                if (
                    saved &&
                    Date.now() - saved.time < FILTER_VOCABULARY_MAX_AGE &&
                    saved.genres?.length &&
                    saved.tags?.length &&
                    Array.isArray(saved.adultTags)
                ) {
                    return saved;
                }
            } catch {
                // Nothing saved, or it could not be read.
            }

            const data = await anilistRequest(`
                query {
                    GenreCollection
                    MediaTagCollection {
                        name
                        isAdult
                    }
                }
            `);

            const tags = data.MediaTagCollection || [];

            const vocabulary = {
                time: Date.now(),
                genres: data.GenreCollection || [],
                tags: tags.map(tag => tag.name),
                adultTags: tags.filter(tag => tag.isAdult).map(tag => tag.name)
            };

            try {
                localStorage.setItem(FILTER_VOCABULARY_KEY, JSON.stringify(vocabulary));
            } catch {
                // Storage full or blocked. It will be loaded again next time.
            }

            return vocabulary;
        })();

        // If it failed, allow another attempt next time.
        filterVocabularyPromise.catch(() => {
            filterVocabularyPromise = null;
        });
    }

    return filterVocabularyPromise;
}
