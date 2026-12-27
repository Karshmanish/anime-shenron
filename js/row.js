/* ==================================================
   ANIME-SHENRON ANIME ROWS
   ==================================================
   Builds the horizontal anime rows and their cards.
   The details dialog now lives in details.js, so a card
   only needs data-open-details="<id>" to open it.

   Needs (loaded first): utils.js, api.js, details.js
*/


/* ==================================================
   1. ROW SCROLLING
================================================== */

/* direction: -1 = left, 1 = right */
function scrollAnimeRow(button, direction) {
    const row = button.closest(".row-wrapper")?.querySelector(".anime-row");
    if (!row) return;

    row.scrollBy({
        left: direction * 600,
        behavior: "smooth"
    });
}


/* ==================================================
   2. ANIME CARD
================================================== */

/*
 * The card is an <article>. A real <button> stretched over it
 * (.anime-card-hit) opens the details, so the card works with
 * mouse, touch, keyboard and screen readers without ARIA tricks.
 */
function createCard(anime) {
    const title = escapeHTML(anime.title || "Untitled anime");
    const image = escapeHTML(anime.image || "img/poster-fallback.svg");

    const rawDescription = stripHTML(anime.description);
    const description = escapeHTML(
        rawDescription.slice(0, 160) + (rawDescription.length > 160 ? "…" : "")
            || "Synopsis unavailable."
    );

    const score = Number(anime.score);
    const scoreInfo = anime.score != null && Number.isFinite(score)
        ? `${score.toFixed(1)}/10`
        : `N/A (${escapeHTML(anime.ratingLabel || "TBA")})`;

    const episodeInfo = anime.episodesAired != null
        ? `${escapeHTML(anime.episodesAired)} (${escapeHTML(anime.episodeLabel || "Ongoing")})`
        : `N/A (${escapeHTML(anime.episodeLabel || "TBA")})`;

    const genres = Array.isArray(anime.genres)
        ? anime.genres.map(escapeHTML).join(", ")
        : "";

    // Rows that rank their anime (Underrated) say why each one is there.
    const reason = anime.note
        ? `<p class="anime-reason">${escapeHTML(anime.note)}</p>`
        : "";

    return `
        <article class="anime-card" data-anime-id="${escapeHTML(anime.id)}">
            <button class="anime-card-hit" type="button"
                data-open-details="${escapeHTML(anime.id)}"
                aria-label="View details for ${title}"></button>

            <div class="anime-feedback">
                <button class="anime-like" type="button"
                    data-like-anime="${escapeHTML(anime.id)}"
                    aria-pressed="${Boolean(window.AnimeLikes?.has(anime.id))}"
                    aria-label="Like ${title}" title="Like: suggest more like this">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"/></svg>
                </button>
                <button class="anime-hide" type="button"
                    data-hide-anime="${escapeHTML(anime.id)}"
                    aria-label="Not interested in ${title}" title="Not interested: hide it and suggest fewer like it">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h2.67A2.31 2.31 0 0 1 22 4v7a2.31 2.31 0 0 1-2.33 2H17"/></svg>
                </button>
            </div>

            <div class="anime-poster-wrap">
                <img class="poster-image" src="${image}" alt="" loading="lazy"
                    onerror="this.onerror=null; this.src='img/poster-fallback.svg';">
                <div class="anime-hover-overlay" aria-hidden="true">
                    <p class="anime-card-description">${description}</p>
                    <span class="overlay-hint">View details</span>
                </div>
            </div>

            <div class="card-details">
                <h3 class="title" title="${title}">${title}</h3>

                <dl class="card-stats">
                    <div class="card-stat">
                        <dt class="stat-label">Rating</dt>
                        <dd class="stat-value">${scoreInfo}</dd>
                    </div>
                    <div class="card-stat">
                        <dt class="stat-label">Episodes</dt>
                        <dd class="stat-value">${episodeInfo}</dd>
                    </div>
                </dl>

                ${reason}

                ${genres ? `<p class="anime-genres">${genres}</p>` : ""}
            </div>
        </article>
    `;
}


/* ==================================================
   3. INFINITE ROW LOADING
================================================== */

// The order here must match the order of the rows in index.html: the first
// entry fills the first .anime-row, and so on.
//
// Most rows page through AniList (endless scrolling). A row with
// ranked: true gets its whole, already ordered list from fetchAnime() (the
// Underrated row: see underrated.js) and shows it chunk cards at a time as
// the user scrolls, so it feels endless without asking AniList for more.
const animeSections = [
    {
        name: "Underrated Anime",
        ranked: true,
        loadingText: "Finding hidden gems...",
        chunk: 20,

        // Looked up only when the row loads: this file is also used by pages
        // that have no such row and do not load underrated.js.
        fetchAnime: () => fetchUnderratedAnime()
    },
    { name: "Seasonal Anime", fetchAnime: fetchSeasonalAnime },
    { name: "Popular Anime", fetchAnime: fetchPopularAnime },
    { name: "Fan Favorites", fetchAnime: fetchFanFavoritesAnime },
    { name: "Top Rated Anime", fetchAnime: fetchTopRatedAnime }
];

/* ==================================================
   KEEPING THE ROWS FRESH
   ==================================================
   The rows are fetched from AniList each time the page opens. A page that
   stays open (a tab left in the background, a phone brought back) would
   show the same order for hours, though ranks keep moving. So every row
   asks again, quietly:
     - when the user comes back to the tab, or every few minutes while it
       is open, and only if the row's data is older than ROW_REFRESH_AFTER_MS
     - and only if the user is at the start of the row. Someone scrolling
       through it is never interrupted.
   A row is redrawn only when its first cards really changed.
*/

const ROW_REFRESH_AFTER_MS = 15 * 60 * 1000;     // data older than this is asked for again
const ROW_REFRESH_CHECK_MS = 5 * 60 * 1000;      // how often an open tab checks
const ROW_REFRESH_MAX_SCROLL = 60;               // pixels; further along than this, the row is left alone

// One entry per row: { loadedAt(), refresh() }.
const rowRefreshers = [];

function refreshStaleRows() {
    rowRefreshers.forEach(entry => {
        if (Date.now() - entry.loadedAt() >= ROW_REFRESH_AFTER_MS) entry.refresh();
    });
}

function startRowRefresh() {
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) refreshStaleRows();
    });

    // A page restored from the back/forward cache is as old as when it was left.
    window.addEventListener("pageshow", event => {
        if (event.persisted) refreshStaleRows();
    });

    setInterval(() => {
        if (!document.hidden) refreshStaleRows();
    }, ROW_REFRESH_CHECK_MS);
}

/* The ids of the cards the user can see in a row, in order. */
function visibleCardIds(row, count) {
    return [...row.querySelectorAll(".anime-card")]
        .filter(card => !card.hidden)
        .slice(0, count)
        .map(card => card.dataset.animeId);
}

/*
 * A row that has its whole ranked list up front. It shows the best cards
 * first and adds the next section.chunk cards whenever the user scrolls
 * near the end. Nothing more is fetched while scrolling.
 */
async function setupRankedRow(row, section) {
    row.innerHTML = `<p class="row-message">${escapeHTML(section.loadingText || "Loading anime...")}</p>`;

    let animeList = [];

    try {
        animeList = await section.fetchAnime();
    } catch (error) {
        console.error(`Failed to load ${section.name}:`, error);

        row.innerHTML = `
            <p class="row-message">
                Could not load ${escapeHTML(section.name)}.
                Refresh the page to try again.
            </p>
        `;

        return;
    }

    if (!animeList.length) {
        row.innerHTML = '<p class="row-message">No anime available.</p>';
        return;
    }

    const chunk = section.chunk || 20;
    let shown = 0;

    function showMore() {
        if (shown >= animeList.length) return;

        const next = animeList.slice(shown, shown + chunk);

        if (shown === 0) row.innerHTML = "";

        row.insertAdjacentHTML("beforeend", next.map(createCard).join(""));
        shown += next.length;
    }

    showMore();

    // A very wide screen: keep adding until the row can scroll.
    while (row.scrollWidth <= row.clientWidth && shown < animeList.length) showMore();

    row.addEventListener("scroll", () => {
        const distanceFromEnd = row.scrollWidth - row.scrollLeft - row.clientWidth;

        if (distanceFromEnd < 500) showMore();
    });

    // Asks for the ranking again (the data behind it is kept for hours, the
    // user's own choices count at once) and redraws the row if it changed.
    let loadedAt = Date.now();

    rowRefreshers.push({
        loadedAt: () => loadedAt,

        async refresh() {
            if (row.scrollLeft > ROW_REFRESH_MAX_SCROLL) return;

            let fresh;

            try {
                fresh = await section.fetchAnime();
            } catch {
                return;     // keep what is on screen
            }

            loadedAt = Date.now();

            if (!fresh.length) return;

            const onScreen = visibleCardIds(row, chunk);
            const wanted = fresh.slice(0, onScreen.length).map(anime => String(anime.id));

            if (wanted.join() === onScreen.join()) return;

            animeList = fresh;
            shown = 0;
            row.innerHTML = "";
            showMore();

            while (row.scrollWidth <= row.clientWidth && shown < animeList.length) showMore();

            row.scrollLeft = 0;
        }
    });
}

function setupInfiniteRow(row, section) {
    const state = {
        page: 0,
        loading: false,
        hasNextPage: true,
        animeIds: new Set()
    };

    row.innerHTML = '<p class="row-message">Loading anime...</p>';

    let loadedAt = Date.now();

    async function loadNextPage() {
        if (state.loading || !state.hasNextPage) return;

        state.loading = true;

        try {
            const result = await section.fetchAnime(state.page + 1);
            const animeList = result?.animeList || [];

            state.page++;
            state.hasNextPage = Boolean(result?.hasNextPage);

            // Skip anime this row already shows.
            const newAnime = animeList.filter(anime => {
                if (anime.id == null || state.animeIds.has(anime.id)) return false;
                state.animeIds.add(anime.id);

                // Anime the user marked "Not interested" (hidden.js) stay out.
                return !window.AnimeHidden?.has(anime.id);
            });

            if (state.page === 1) {
                row.innerHTML = "";
                loadedAt = Date.now();
            }

            if (newAnime.length) {
                row.insertAdjacentHTML("beforeend", newAnime.map(createCard).join(""));
            }

            if (!row.children.length) {
                row.innerHTML = '<p class="row-message">No anime available.</p>';
            }
        } catch (error) {
            console.error(`Failed to load ${section.name}:`, error);

            if (state.page === 0) {
                row.innerHTML = `
                    <p class="row-message">
                        Could not load ${escapeHTML(section.name)}.
                        Refresh the page to try again.
                    </p>
                `;
            }
        } finally {
            state.loading = false;
        }
    }

    loadNextPage();

    // Asks for the first page again and redraws the row if the ranking moved.
    rowRefreshers.push({
        loadedAt: () => loadedAt,

        async refresh() {
            if (state.loading || state.page === 0) return;
            if (row.scrollLeft > ROW_REFRESH_MAX_SCROLL) return;

            state.loading = true;

            try {
                const result = await section.fetchAnime(1);
                const fresh = (result?.animeList || [])
                    .filter(anime => anime.id != null && !window.AnimeHidden?.has(anime.id));

                loadedAt = Date.now();

                if (!fresh.length) return;

                const onScreen = visibleCardIds(row, fresh.length);

                if (fresh.map(anime => String(anime.id)).join() === onScreen.join()) return;

                // The ranking moved: start the row again from its first page.
                state.page = 1;
                state.hasNextPage = Boolean(result?.hasNextPage);
                state.animeIds = new Set(fresh.map(anime => anime.id));

                row.innerHTML = fresh.map(createCard).join("");
                row.scrollLeft = 0;
            } catch (error) {
                console.warn(`Could not refresh ${section.name}:`, error);
            } finally {
                state.loading = false;
            }
        }
    });

    // Load the next page when the user scrolls near the end.
    row.addEventListener("scroll", () => {
        const distanceFromEnd = row.scrollWidth - row.scrollLeft - row.clientWidth;

        if (distanceFromEnd < 500) loadNextPage();
    });

    // Wide screens: keep loading until the row is scrollable.
    if ("ResizeObserver" in window) {
        new ResizeObserver(() => {
            if (!row.clientWidth) return;     // closed Discover list: nothing to fill

            const rowIsScrollable = row.scrollWidth > row.clientWidth;

            if (!rowIsScrollable && state.hasNextPage && !state.loading) {
                loadNextPage();
            }
        }).observe(row);
    }
}


/* ==================================================
   4. INITIALIZE THE ROW SYSTEM
================================================== */

function loadAnimeRows() {
    // Rows marked data-own-row (Continue Watching) are filled by their own script.
    document.querySelectorAll(".anime-row:not([data-own-row])").forEach((row, index) => {
        const section = animeSections[index];
        if (!section) return;

        const start = () => (section.ranked ? setupRankedRow : setupInfiniteRow)(row, section);

        // A row inside a closed Discover button waits until it is opened (discover.js).
        if (row.closest("[hidden]")) row.startRow = start;
        else start();
    });

    if (rowRefreshers.length || document.querySelector(".anime-row")) startRowRefresh();
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", loadAnimeRows, { once: true });
} else {
    loadAnimeRows();
}
