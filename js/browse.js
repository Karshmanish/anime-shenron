/* ==================================================
   ANIME-SHENRON BROWSE PAGE
   ==================================================
   One page, five views, chosen by the address (browse.html?view=...):

     trending    what is trending on AniList right now
     schedule    which episodes air each day of the coming week
     library     everything the user saved, with a tab per status
     watchlist   the "Plan to watch" part of the library
     history     the anime the user opened recently (with a Select mode
                 to remove some of them)

   The cards and the endless scrolling come from results.js (the same grid
   the recommendation page uses). This file only decides WHAT to show.

   Load these on browse.html, in this order:
     utils.js, api.js, library.js, row.js, details.js, search.js,
     results.js, sidebar.js, browse.js
   The results section must have data-start="none" so it waits for this file.
*/

(() => {
    "use strict";

    const section = document.getElementById("searchResultsSection");
    const controls = document.getElementById("browseControls");

    if (!section || !controls || !window.ResultsGrid) {
        console.error("browse.js needs the results section, #browseControls and results.js.");
        return;
    }

    const params = new URLSearchParams(window.location.search);
    const requested = params.get("view");

    const SCHEDULE_DAYS = 7;
    const SCHEDULE_MAX_PAGES = 8;         // up to 400 episodes in one day

    let render = null;                    // re-draws the current view when the saved data changes


    /* ==================================================
       1. SHARED HELPERS
    ================================================== */

    /* Cards are remembered for the visit, so switching tabs does not ask AniList again. */
    const cardCache = new Map();

    async function cardsByIds(ids) {
        const missing = ids.filter(id => !cardCache.has(id));

        if (missing.length) {
            const cards = await fetchAnimeCardsByIds(missing);

            cards.forEach(card => cardCache.set(card.id, card));
        }

        return new Map(ids.filter(id => cardCache.has(id)).map(id => [id, cardCache.get(id)]));
    }

    /* A plain card for a saved anime AniList could not give us (for example an adult title). */
    function fallbackCard(entry) {
        return {
            id: entry.id,
            title: entry.title || "Untitled anime",
            image: entry.image || "",
            description: "",
            score: null,
            ratingLabel: "TBA",
            episodes: null,
            episodesAired: null,
            episodeLabel: "TBA",
            genres: []
        };
    }

    function statusLabel(status) {
        return window.AnimeLibrary?.STATUSES.find(item => item.value === status)?.label || status;
    }

    function relativeTime(milliseconds) {
        const seconds = Math.round((milliseconds - Date.now()) / 1000);
        const absolute = Math.abs(seconds);
        const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

        if (absolute < 60) return "just now";
        if (absolute < 3600) return formatter.format(Math.round(seconds / 60), "minute");
        if (absolute < 86400) return formatter.format(Math.round(seconds / 3600), "hour");
        if (absolute < 86400 * 30) return formatter.format(Math.round(seconds / 86400), "day");

        return new Date(milliseconds).toLocaleDateString();
    }

    /* A button in the row under the heading. */
    function controlButton(className, text, onClick, pressed) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = className;
        button.textContent = text;

        if (pressed !== undefined) button.setAttribute("aria-pressed", String(pressed));

        button.addEventListener("click", onClick);

        return button;
    }

    /* A list of saved anime (library or history) shown as cards. */
    function savedSource(entries, noteFor) {
        let position = 0;

        return {
            total: entries.length,
            done: () => position >= entries.length,
            countText: () => `${entries.length} anime`,
            async loadMore(amount) {
                const batch = entries.slice(position, position + amount);

                position += batch.length;

                const cards = await cardsByIds(batch.map(entry => entry.id));

                return {
                    items: batch.map(entry => ({
                        anime: cards.get(entry.id) || fallbackCard(entry),
                        note: noteFor(entry)
                    })),
                    used: batch.length
                };
            }
        };
    }

    function needLibrary(title) {
        controls.replaceChildren();

        ResultsGrid.showSource(
            { total: 0, done: () => true, loadMore: async () => ({ items: [], used: 0 }) },
            { title, emptyText: "This page needs library.js, which is not loaded.", scroll: false }
        );
    }


    /* ==================================================
       2. THE VIEWS
    ================================================== */

    /* ---------- Trending ---------- */

    function showTrending() {
        controls.replaceChildren();

        ResultsGrid.showFiltered({
            title: "Trending now",
            sort: "TRENDING_DESC",
            options: {},
            summary: [],
            notes: [],
            scroll: false
        });
    }


    /* ---------- Schedule ---------- */

    const AIRING_QUERY = `
        query ($from: Int, $to: Int, $page: Int) {
            Page(page: $page, perPage: 50) {
                pageInfo {
                    hasNextPage
                }
                airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: [TIME]) {
                    airingAt
                    episode
                    mediaId
                }
            }
        }
    `;

    const scheduleCache = new Map();      // day number -> promise of that day's episodes

    /* One calendar day in the visitor's own time zone. */
    function dayRange(offset) {
        const start = new Date();

        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() + offset);

        const end = new Date(start);

        end.setDate(end.getDate() + 1);

        return {
            start,
            from: Math.floor(start.getTime() / 1000) - 1,   // AniList's "greater" leaves the number itself out
            to: Math.floor(end.getTime() / 1000)
        };
    }

    function dayName(offset) {
        if (offset === 0) return "Today";
        if (offset === 1) return "Tomorrow";

        return dayRange(offset).start.toLocaleDateString(undefined, {
            weekday: "short",
            day: "numeric",
            month: "short"
        });
    }

    function loadDay(offset) {
        if (!scheduleCache.has(offset)) {
            const { from, to } = dayRange(offset);

            const promise = (async () => {
                const episodes = [];
                const seen = new Set();

                for (let page = 1; page <= SCHEDULE_MAX_PAGES; page++) {
                    const data = await anilistRequest(AIRING_QUERY, { from, to, page });

                    (data.Page?.airingSchedules || []).forEach(item => {
                        const key = `${item.mediaId}:${item.episode}`;

                        if (!seen.has(key)) {
                            seen.add(key);
                            episodes.push(item);
                        }
                    });

                    if (!data.Page?.pageInfo?.hasNextPage) break;
                }

                return episodes;
            })();

            scheduleCache.set(offset, promise);

            // A failed day can be tried again.
            promise.catch(() => scheduleCache.delete(offset));
        }

        return scheduleCache.get(offset);
    }

    function scheduleSource(offset) {
        const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

        let episodes = null;
        let position = 0;

        return {
            get total() { return episodes ? episodes.length : null; },
            done: () => episodes !== null && position >= episodes.length,
            countText: () => episodes
                ? `${episodes.length} episodes airing ${offset === 0 ? "today" : dayName(offset)}. Times are in your local time.`
                : "Loading...",
            async loadMore(amount) {
                if (!episodes) episodes = await loadDay(offset);

                const batch = episodes.slice(position, position + amount);

                position += batch.length;

                const cards = await cardsByIds(batch.map(item => item.mediaId));

                return {
                    // Episodes of titles AniList gives no card for (for example adult ones) are left out.
                    items: batch
                        .filter(item => cards.has(item.mediaId))
                        .map(item => ({
                            anime: cards.get(item.mediaId),
                            note: `Episode ${item.episode}, ${timeFormat.format(new Date(item.airingAt * 1000))}`
                        })),
                    used: batch.length
                };
            }
        };
    }

    function showSchedule() {
        let day = 0;

        function draw() {
            controls.replaceChildren(
                ...Array.from({ length: SCHEDULE_DAYS }, (_, offset) =>
                    controlButton("browse-tab", dayName(offset), () => {
                        day = offset;
                        draw();
                    }, offset === day)
                )
            );

            ResultsGrid.showSource(scheduleSource(day), {
                title: "Airing schedule",
                emptyText: "No episodes are scheduled for this day.",
                scroll: false
            });
        }

        draw();
    }


    /* ---------- My Library section bar ----------
       My Library, Watchlist, Liked and Not interested are one area, so all four
       pages show the same tab bar (with counts) above their own controls. */

    const libraryNav = document.createElement("nav");

    libraryNav.className = "library-nav";
    libraryNav.setAttribute("aria-label", "My Library sections");

    if (["library", "watchlist", "liked", "hidden"].includes(requested)) controls.before(libraryNav);

    function drawLibraryNav(active) {
        if (!libraryNav.isConnected) return;

        const counts = window.AnimeLibrary ? AnimeLibrary.counts() : {};
        const tabs = [
            { view: "library", label: "All saved", count: counts.ALL },
            { view: "watchlist", label: "Watchlist", count: counts.PLAN_TO_WATCH },
            { view: "liked", label: "Liked", count: window.AnimeLikes ? AnimeLikes.list().length : undefined },
            { view: "hidden", label: "Not interested", count: window.AnimeHidden ? AnimeHidden.count() : undefined }
        ];

        libraryNav.replaceChildren(...tabs.map(tab => {
            const link = document.createElement("a");

            link.className = "library-nav-link";
            link.href = `browse.html?view=${tab.view}`;
            link.append(tab.label);

            if (tab.view === active) link.setAttribute("aria-current", "page");

            if (tab.count !== undefined) {
                const badge = document.createElement("span");

                badge.className = "library-nav-count";
                badge.textContent = tab.count;
                link.append(badge);
            }

            return link;
        }));
    }

    /* The four numbers at the top of My Library. */
    function libraryStats() {
        const counts = AnimeLibrary.counts();
        const rated = AnimeLibrary.list(null).filter(entry => entry.rating);
        const average = rated.length
            ? (rated.reduce((sum, entry) => sum + entry.rating, 0) / rated.length).toFixed(1)
            : "\u2013";
        const box = document.createElement("div");

        box.className = "library-stats";

        [["Saved", counts.ALL], ["Watching", counts.WATCHING], ["Completed", counts.COMPLETED], ["Avg. rating", average]]
            .forEach(([label, value]) => {
                const tile = document.createElement("div");
                const number = document.createElement("strong");
                const caption = document.createElement("span");

                tile.className = "library-stat";
                number.textContent = value ?? 0;
                caption.textContent = label;
                tile.append(number, caption);
                box.append(tile);
            });

        return box;
    }


    /* ---------- My Library ---------- */

    function showLibrary() {
        if (!window.AnimeLibrary) return needLibrary("My Library");

        let status = params.get("status") || "ALL";

        render = () => {
            const counts = AnimeLibrary.counts();

            drawLibraryNav("library");

            controls.replaceChildren(
                ...(counts.ALL ? [libraryStats()] : []),
                ...[{ value: "ALL", label: "All" }, ...AnimeLibrary.STATUSES].map(item => {
                    const tab = controlButton("browse-tab", `${item.label} (${counts[item.value] ?? 0})`, () => {
                        status = item.value;
                        render();
                    }, item.value === status);

                    tab.dataset.status = item.value;

                    return tab;
                })
            );

            const entries = AnimeLibrary.list(status === "ALL" ? null : status);

            ResultsGrid.showSource(
                savedSource(entries, entry => ({
                    text: `${statusLabel(entry.status)}${entry.rating ? ` \u00b7 ${entry.rating}/10` : ""}`,
                    tone: entry.status
                })),
                {
                    title: "My Library",
                    emptyText: counts.ALL
                        ? "Nothing here with that status."
                        : "Your library is empty. Open any anime and use Add to list.",
                    scroll: false
                }
            );
        };

        render();
    }


    /* ---------- Watchlist ---------- */

    function showWatchlist() {
        if (!window.AnimeLibrary) return needLibrary("Watchlist");

        render = () => {
            drawLibraryNav("watchlist");

            const hint = document.createElement("p");

            hint.className = "browse-hint";
            hint.append("Anime you plan to watch. See everything you saved in ");

            const link = document.createElement("a");

            link.href = "browse.html?view=library";
            link.textContent = "My Library";
            hint.append(link, ".");

            controls.replaceChildren(hint);

            ResultsGrid.showSource(
                savedSource(AnimeLibrary.list("PLAN_TO_WATCH"), entry => ({
                    text: entry.rating ? `Plan to watch \u00b7 ${entry.rating}/10` : "Plan to watch",
                    tone: "PLAN_TO_WATCH"
                })),
                {
                    title: "Watchlist",
                    emptyText: "Nothing on your watchlist yet. Open any anime, choose Add to list, then Plan to watch.",
                    scroll: false
                }
            );
        };

        render();
    }


    /* ---------- History ---------- */

    /*
     * Two ways to remove things: "Clear history" empties it, and "Select"
     * turns the page into a picker. While selecting, a click on a card
     * selects it (it does not open the details) and "Remove selected"
     * deletes those. The choice is kept by anime id, so it also covers
     * cards that have not been scrolled into view yet.
     */
    function showHistory() {
        if (!window.AnimeLibrary) return needLibrary("History");

        const grid = section.querySelector(".results-grid");
        const selected = new Set();

        let selecting = false;
        let selectAllButton = null;
        let removeButton = null;


        /* ----- the cards ----- */

        function decorate(card) {
            const id = Number(card.dataset.animeId);
            const hit = card.querySelector(".anime-card-hit");
            const isSelected = selecting && selected.has(id);

            card.classList.toggle("is-selected", isSelected);

            if (!hit) return;

            if (selecting) {
                // Screen readers hear "Select ..." instead of "View details for ...".
                if (hit.dataset.viewLabel === undefined) hit.dataset.viewLabel = hit.getAttribute("aria-label") || "";

                hit.setAttribute("aria-label", `Select ${card.querySelector(".title")?.textContent || "anime"}`);
                hit.setAttribute("aria-pressed", String(isSelected));
            } else if (hit.dataset.viewLabel !== undefined) {
                hit.setAttribute("aria-label", hit.dataset.viewLabel);
                hit.removeAttribute("aria-pressed");
                delete hit.dataset.viewLabel;
            }
        }

        function decorateAll() {
            grid.classList.toggle("is-selecting", selecting);
            grid.querySelectorAll(".anime-card").forEach(decorate);
        }

        // Cards that arrive later (scrolling, or a redraw) get the same treatment.
        new MutationObserver(() => {
            if (selecting) decorateAll();
        }).observe(grid, { childList: true });

        // While selecting, a click selects the card. This listener runs before
        // the one that opens the details dialog, and stops it.
        grid.addEventListener("click", event => {
            const card = selecting ? event.target.closest(".anime-card") : null;

            if (!card) return;

            event.preventDefault();
            event.stopPropagation();

            const id = Number(card.dataset.animeId);

            if (!selected.delete(id)) selected.add(id);

            decorate(card);
            updateButtons();
        }, true);

        document.addEventListener("keydown", event => {
            if (
                event.key === "Escape" &&
                selecting &&
                !event.target.matches?.("input, textarea, select") &&
                !document.querySelector("dialog.anime-details[open]")
            ) {
                stopSelecting();
            }
        });


        /* ----- the buttons ----- */

        function updateButtons() {
            if (!removeButton) return;

            removeButton.textContent = `Remove selected (${selected.size})`;
            removeButton.disabled = selected.size === 0;

            selectAllButton.textContent =
                selected.size && selected.size === AnimeLibrary.getHistory().length ? "Select none" : "Select all";
        }

        function stopSelecting() {
            selecting = false;
            selected.clear();
            drawControls();
        }

        function removeSelected() {
            const ids = [...selected];

            selecting = false;
            selected.clear();

            // Removing fires the library event, which redraws the page. If
            // nothing was removed there is no event, so redraw here.
            if (!AnimeLibrary.removeFromHistory(ids)) render();
        }

        function drawControls() {
            const entries = AnimeLibrary.getHistory();

            if (!entries.length) {
                selecting = false;
                selected.clear();
                controls.replaceChildren();
            } else if (!selecting) {
                controls.replaceChildren(
                    controlButton("browse-action", "Select", () => {
                        selecting = true;
                        drawControls();
                    }),
                    controlButton("browse-action", "Clear history", () => {
                        if (window.confirm("Clear your whole viewing history?")) AnimeLibrary.clearHistory();
                    })
                );
            } else {
                selectAllButton = controlButton("browse-action", "Select all", () => {
                    const all = AnimeLibrary.getHistory();

                    if (selected.size === all.length) selected.clear();
                    else all.forEach(entry => selected.add(entry.id));

                    decorateAll();
                    updateButtons();
                });

                removeButton = controlButton("browse-action browse-action-danger", "Remove selected (0)", removeSelected);

                const hint = document.createElement("p");

                hint.className = "browse-hint";
                hint.textContent = "Click the anime you want to remove from your history.";

                controls.replaceChildren(
                    selectAllButton,
                    removeButton,
                    controlButton("browse-action", "Cancel", stopSelecting),
                    hint
                );
            }

            decorateAll();
            updateButtons();
        }


        /* ----- the page ----- */

        render = () => {
            const entries = AnimeLibrary.getHistory();
            const present = new Set(entries.map(entry => entry.id));

            // Anime removed elsewhere (for example in another tab) are no
            // longer selected.
            selected.forEach(id => {
                if (!present.has(id)) selected.delete(id);
            });

            drawControls();

            ResultsGrid.showSource(
                savedSource(entries, entry => `Viewed ${relativeTime(entry.viewedAt)}`),
                {
                    title: "History",
                    emptyText: "You have not opened any anime yet. The ones you open appear here.",
                    scroll: false
                }
            );
        };

        render();
    }


    /* ---------- Not interested (the hidden list) ---------- */

    /*
     * The anime hidden with the x on a card or "Not interested" in the
     * details dialog. Opening one shows "Hidden. Undo", which brings it back;
     * "Restore all" brings all of them back.
     */
    function showHidden() {
        if (!window.AnimeHidden) {
            controls.replaceChildren();

            ResultsGrid.showSource(
                { total: 0, done: () => true, loadMore: async () => ({ items: [], used: 0 }) },
                { title: "Not interested", emptyText: "This page needs hidden.js, which is not loaded.", scroll: false }
            );

            return;
        }

        render = () => {
            drawLibraryNav("hidden");

            const entries = AnimeHidden.list();

            if (entries.length) {
                const hint = document.createElement("p");

                hint.className = "browse-hint";
                hint.textContent = "Open an anime and press \u201cHidden. Undo\u201d to bring it back.";

                controls.replaceChildren(
                    controlButton("browse-action", "Restore all", () => {
                        if (window.confirm("Show all hidden anime again?")) AnimeHidden.clear();
                    }),
                    hint
                );
            } else {
                controls.replaceChildren();
            }

            ResultsGrid.showSource(
                savedSource(entries, entry => ({ text: `Hidden ${relativeTime(entry.hiddenAt)}`, tone: "HIDDEN" })),
                {
                    title: "Not interested",
                    emptyText: "Nothing is hidden. Use the x on an anime card, or \u201cNot interested\u201d in its details, to hide one.",
                    scroll: false
                }
            );
        };

        render();
    }


    /* ---------- Liked ---------- */

    /*
     * The anime liked with the thumbs-up on a card or "Like" in the details
     * dialog. Opening one shows "Liked \u2713", which takes the like away;
     * "Clear all" takes all of them away.
     */
    function showLiked() {
        if (!window.AnimeLikes) {
            controls.replaceChildren();

            ResultsGrid.showSource(
                { total: 0, done: () => true, loadMore: async () => ({ items: [], used: 0 }) },
                { title: "Liked", emptyText: "This page needs likes.js, which is not loaded.", scroll: false }
            );

            return;
        }

        render = () => {
            drawLibraryNav("liked");

            const entries = AnimeLikes.list();

            if (entries.length) {
                const hint = document.createElement("p");

                hint.className = "browse-hint";
                hint.textContent = "What you like here teaches the recommendations. Open an anime and press \u201cLiked \u2713\u201d to take it back.";

                controls.replaceChildren(
                    controlButton("browse-action", "Clear all", () => {
                        if (window.confirm("Remove all your likes?")) AnimeLikes.clear();
                    }),
                    hint
                );
            } else {
                controls.replaceChildren();
            }

            ResultsGrid.showSource(
                savedSource(entries, entry => ({ text: `Liked ${relativeTime(entry.likedAt)}`, tone: "LIKED" })),
                {
                    title: "Liked",
                    emptyText: "Nothing liked yet. Use the thumbs-up on an anime card, or \u201cLike\u201d in its details.",
                    scroll: false
                }
            );
        };

        render();
    }


    /* ==================================================
       3. PICK THE VIEW
    ================================================== */

    const VIEWS = {
        trending: showTrending,
        schedule: showSchedule,
        library: showLibrary,
        watchlist: showWatchlist,
        history: showHistory,
        hidden: showHidden,
        liked: showLiked
    };

    const view = VIEWS[requested] ? requested : "trending";

    // Lists the user keeps on purpose never offer the "x" that hides an anime
    // (hidden.js and hidden.css look for this class).
    section.querySelector(".results-grid")
        ?.classList.toggle("no-hide", ["library", "watchlist", "history", "hidden", "liked"].includes(view));

    VIEWS[view]();


    /* ==================================================
       4. KEEP THE LIST UP TO DATE
       When the saved data changes (for example a status is changed in the
       details dialog), the page redraws. While the dialog is open it waits
       until the dialog closes, so the page behind it does not jump.
    ================================================== */

    let redrawWhenClosed = false;

    document.addEventListener("animeshenron:library-changed", event => {
        if (!render) return;

        const type = event.detail?.type;
        const matters =
            (view === "history" && type === "history") ||
            ((view === "library" || view === "watchlist") && type === "library");

        if (!matters) return;

        if (document.querySelector("dialog.anime-details[open]")) redrawWhenClosed = true;
        else render();
    });

    // The hidden or liked list changed (for example "Hidden. Undo" in the dialog).
    function redrawFor(name) {
        return () => {
            if (view !== name || !render) return;

            if (document.querySelector("dialog.anime-details[open]")) redrawWhenClosed = true;
            else render();
        };
    }

    document.addEventListener("animeshenron:hidden-changed", redrawFor("hidden"));
    document.addEventListener("animeshenron:likes-changed", redrawFor("liked"));

    // A dialog's "close" event does not bubble, so listen on the way down.
    document.addEventListener("close", event => {
        if (redrawWhenClosed && event.target.matches?.("dialog.anime-details")) {
            redrawWhenClosed = false;
            render?.();
        }
    }, true);
})();
