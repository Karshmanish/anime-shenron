/* ==================================================
   ANIME-SHENRON RESULTS GRID
   ==================================================
   Fills the page's results section with the SAME anime card
   the rows use (createCard in row.js). It has four modes:

     discover   an endless feed of random anime (the default)
     search     every match for ?search=att in the address
     filter     the anime that match the recommendation filters
                (filters-apply.js calls ResultsGrid.showFiltered)
     list       any list a page hands over, such as the schedule, the
                library or the history (browse.js calls
                ResultsGrid.showSource)

   In every mode more cards load automatically as the user
   scrolls, so there is always something further down the page.
   Emptying the navbar search box while looking at search results,
   or pressing Reset while looking at filter results, goes back to
   the random feed without reloading the page.

   The page needs this section where the cards should appear:

     <section class="results-section" id="searchResultsSection" hidden
              aria-labelledby="resultsHeading">
         <h2 class="results-title" id="resultsHeading"></h2>
         <p class="results-count" role="status"></p>
         <ul class="results-grid"></ul>
         <button class="results-more" type="button" hidden>Show more</button>
     </section>

   and these files (in this order):
     <link rel="stylesheet" href="row.css">        card styles
     <link rel="stylesheet" href="results.css">
     <script src="utils.js"></script>
     <script src="api.js"></script>      searchAnimeAll, warmSearchIndex,
                                         fetchAnimeCardsByIds, fetchAnimeList
     <script src="row.js"></script>      createCard
     <script src="details.js"></script>  cards open the details dialog
     <script src="results.js"></script>

   A page that chooses what to show by itself (browse.html) puts
   data-start="none" on the section, so nothing loads until that
   page's own script asks for it.

   Other scripts can use:
     ResultsGrid.showFiltered({ sort, options, summary, notes,
                                title, scroll, series })
         title   the heading (default "Matching anime")
         scroll  false = do not scroll the page down to the results
         series  "STANDALONE", "FIRST", "LATER" or "ENTRY": keep only anime
                 with no other season, the first of a longer series, later
                 seasons, or any that has no earlier season (standalone or
                 first). AniList cannot filter this, so the grid fetches
                 each page with its relations and checks them itself.
         anyOf   { field: "genre_in" | "tag_in", values: [...] }. AniList reads
                 a list of genres or tags as "has ALL of them", so to get
                 anime that have ANY of several, the grid runs one search per
                 value and merges the answers, best score first, no repeats.
         franchiseLimit  a number of users. Drops an anime when a related
                 anime (a season, movie, recap, side story...) has MORE users
                 than this, so the movies and OVAs of famous series stay
                 out of "hidden" results. Checked the same way as series.
     ResultsGrid.showSource(source, { title, emptyText, scroll })
         source  see "WHERE THE ANIME COME FROM" below
         scroll  true = scroll down to the results (default: no)
     ResultsGrid.showDiscover()
     ResultsGrid.mode()          "discover", "search", "filter" or "list"
*/

(() => {
    "use strict";

    const PAGE_SIZE = 24;

    // The Series filter asks AniList for big pages and throws most of each away,
    // so it is kept gentle: at most this many pages per call, and a pause
    // between requests so AniList's limit (about 90 a minute) is not reached.
    const SERIES_PAGE_SIZE = 50;
    const SERIES_PAGES_PER_CALL = 3;
    const SERIES_REQUEST_GAP_MS = 700;

    const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

    // AniList never reports more than this many matches, however many
    // there really are, so a total at the limit is shown as "5,000+".
    const TOTAL_CAP = 5000;

    /*
     * Which anime the random feed may show. The full list also holds
     * music videos, trailers and anime nobody has rated, which make
     * poor random picks. Change these three lines to widen or narrow it.
     */
    const FEED_FORMATS = ["TV", "MOVIE", "OVA", "ONA"];
    const FEED_MIN_POPULARITY = 2000;      // how many people have it on their list
    const FEED_MIN_SCORE = 60;             // average score out of 100

    const section = document.getElementById("searchResultsSection");

    if (!section) return;


    /* ==================================================
       1. ELEMENTS AND STATE
    ================================================== */

    const heading = section.querySelector(".results-title");
    const count = section.querySelector(".results-count");
    const grid = section.querySelector(".results-grid");
    const moreButton = section.querySelector(".results-more");
    const navInput = document.querySelector(".search-box input");

    let mode = "discover";  // "discover", "search", "filter" or "list"
    let term = "";          // the search text (search mode only)
    let source = null;      // where the next anime come from (see below)
    let shown = 0;          // anime used so far
    let loading = false;
    let failed = false;     // stops automatic retries after an error
    let run = 0;            // changes whenever the mode changes, so late answers are ignored
    let emptyText = "";     // what to say when a list has nothing in it
    let held = false;       // a batch found nothing: wait for the user (Show more)

    if (typeof createCard !== "function") {
        section.hidden = false;
        console.error("results.js needs row.js loaded before it (createCard).");
        count.textContent = "Anime could not be displayed.";
        return;
    }


    /* ==================================================
       2. WHERE THE ANIME COME FROM
       Every source has the same three parts:
         done()         true when there is nothing more to load
         total          how many exist (or null when unknown)
         loadMore(n)    resolves to { items: [{ anime, alias, note }], used }
       and, if it likes, a fourth:
         countText()    the line under the heading (otherwise the grid
                        writes "Showing 24 of 120 results" itself)
       alias = a hidden name that matched a search ("Also known as ...")
       note  = a short line under the title (for example "Episode 5, 8:00 PM")
    ================================================== */

    function shuffle(list) {
        const copy = list.slice();

        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));

            [copy[i], copy[j]] = [copy[j], copy[i]];
        }

        return copy;
    }

    /* Turns a batch of { id, alias } into full cards. */
    async function cardsForIds(batch) {
        const cards = await fetchAnimeCardsByIds(batch.map(item => item.id));
        const aliasById = new Map(batch.map(item => [item.id, item.alias]));

        return {
            items: cards.map(anime => ({ anime, alias: aliasById.get(anime.id) })),
            used: batch.length
        };
    }

    /* A fixed list (search results): hands out ids in order, then ends. */
    function listSource(matches) {
        let position = 0;

        return {
            total: matches.length,
            done: () => position >= matches.length,
            async loadMore(amount) {
                const batch = matches.slice(position, position + amount);

                position += batch.length;

                return cardsForIds(batch);
            }
        };
    }

    /* The random feed: a shuffled pool that reshuffles when used up, so it never ends. */
    function randomSource(pool) {
        let order = shuffle(pool);
        let position = 0;

        return {
            total: null,
            done: () => false,
            async loadMore(amount) {
                const batch = [];

                while (batch.length < amount) {
                    if (position >= order.length) {
                        order = shuffle(pool);
                        position = 0;
                    }

                    batch.push({ id: order[position++].id, alias: "" });
                }

                return cardsForIds(batch);
            }
        };
    }

    /*
     * The recommendation filters: asks AniList for one page at a time.
     * descriptor.sort and descriptor.options are the words AniList expects
     * (made by filters-apply.js). The cards come back ready to show.
     */
    /* Does this anime fit the Series choice? (needs { relations: true }) */
    function fitsSeries(anime, choice) {
        if (choice === "STANDALONE") return !anime.hasPrequel && !anime.hasSequel;
        if (choice === "FIRST") return !anime.hasPrequel && anime.hasSequel;
        if (choice === "LATER") return anime.hasPrequel;
        if (choice === "ENTRY") return !anime.hasPrequel;

        return true;
    }

    /* The Series choice and the franchise limit, together. */
    function fitsDescriptor(anime, descriptor) {
        if (!fitsSeries(anime, descriptor.series)) return false;

        return !(descriptor.franchiseLimit && anime.franchisePopularity > descriptor.franchiseLimit);
    }

    /*
     * The filter results when a Series choice is set. AniList has no filter
     * for "has no sequel", so each page comes with its relations and the
     * anime that do not fit are dropped here. A call keeps reading pages
     * (a few at most) until it has enough, and keeps what it found if a
     * later page fails.
     */
    function seriesSource(descriptor) {
        let page = 0;
        let hasNext = true;
        let kept = 0;
        let lastRequest = 0;

        return {
            get total() { return null; },
            done: () => !hasNext,
            countText() {
                if (!hasNext) return `${formatNumber(kept)} ${kept === 1 ? "result" : "results"}`;

                return kept
                    ? `Showing ${formatNumber(kept)} so far. Keep scrolling for more.`
                    : "Nothing found yet. Press Show more to keep looking.";
            },
            async loadMore(amount = PAGE_SIZE) {
                const items = [];
                let used = 0;

                for (let tries = 0; tries < SERIES_PAGES_PER_CALL && hasNext && items.length < amount; tries++) {
                    const wait = SERIES_REQUEST_GAP_MS - (Date.now() - lastRequest);

                    if (wait > 0) await sleep(wait);

                    lastRequest = Date.now();

                    let result;

                    try {
                        result = await fetchAnimeList(
                            descriptor.sort,
                            { ...descriptor.options, perPage: SERIES_PAGE_SIZE },
                            page + 1,
                            { relations: true }
                        );
                    } catch (error) {
                        // Keep what was found; the error returns on the next call.
                        if (items.length) break;
                        throw error;
                    }

                    // Only move on once the page really arrived.
                    page++;
                    hasNext = result.hasNextPage;
                    used += result.animeList.length;

                    result.animeList
                        .filter(anime => fitsDescriptor(anime, descriptor))
                        .forEach(anime => items.push({ anime, alias: "" }));
                }

                kept += items.length;

                return { items, used };
            }
        };
    }

    /*
     * "Any of these genres (or tags)": one search per value, merged. Every
     * search is sorted by score, so the best of all of them is always at the
     * front of one of the searches; the merge takes the best front each time.
     */
    function mergedSource(descriptor) {
        const { field, values } = descriptor.anyOf;

        const searches = values.map(value => filterSource({
            ...descriptor,
            anyOf: null,
            options: { ...descriptor.options, [field]: [value] }
        }));

        const fronts = searches.map(() => []);     // what each search has ready
        const seen = new Set();
        let kept = 0;

        const scoreOf = anime => Number(anime.averageScore ?? (anime.score != null ? anime.score * 10 : 0)) || 0;

        // Each search gets a share of the batch, so the first cards come quickly.
        const share = Math.max(8, Math.ceil(PAGE_SIZE / searches.length));

        async function refill() {
            await Promise.all(searches.map(async (search, index) => {
                if (fronts[index].length || search.done()) return;

                const { items } = await search.loadMore(share);

                fronts[index].push(...items);
            }));
        }

        const finished = () => searches.every(search => search.done()) && fronts.every(front => !front.length);

        return {
            get total() { return null; },
            done: finished,
            countText() {
                if (finished()) return `${formatNumber(kept)} ${kept === 1 ? "result" : "results"}`;

                return kept
                    ? `Showing ${formatNumber(kept)} so far. Keep scrolling for more.`
                    : "Nothing found yet. Press Show more to keep looking.";
            },
            async loadMore(amount = PAGE_SIZE) {
                const items = [];

                for (let guard = 0; items.length < amount && guard < 80 && !finished(); guard++) {
                    await refill();

                    let best = -1;

                    fronts.forEach((front, index) => {
                        if (front.length && (best === -1 || scoreOf(front[0].anime) > scoreOf(fronts[best][0].anime))) best = index;
                    });

                    // Nothing ready: every search is finished, or the ones left found nothing yet.
                    if (best === -1) continue;

                    const item = fronts[best].shift();

                    if (seen.has(item.anime.id)) continue;

                    seen.add(item.anime.id);
                    items.push(item);
                }

                kept += items.length;

                return { items, used: items.length };
            }
        };
    }

    function filterSource(descriptor) {
        if (descriptor.anyOf?.values?.length) return mergedSource(descriptor);

        if (descriptor.series || descriptor.franchiseLimit) return seriesSource(descriptor);

        let page = 0;
        let hasNext = true;
        let total = null;

        return {
            get total() { return total; },
            done: () => !hasNext,
            async loadMore() {
                const result = await fetchAnimeList(
                    descriptor.sort,
                    { ...descriptor.options, perPage: PAGE_SIZE },
                    page + 1
                );

                // Only move on once the page really arrived, so a retry
                // after an error asks for the same page again.
                page++;
                hasNext = result.hasNextPage;
                total = result.total ?? total;

                return {
                    items: result.animeList.map(anime => ({ anime, alias: "" })),
                    used: result.animeList.length
                };
            }
        };
    }

    function isFeedAnime(anime) {
        return FEED_FORMATS.includes(anime.format) &&
            (anime.popularity || 0) >= FEED_MIN_POPULARITY &&
            (anime.averageScore ?? 0) >= FEED_MIN_SCORE;
    }


    /* ==================================================
       3. RENDER
    ================================================== */

    /* The row card, plus one extra line under the title: "Also known as ..."
       when a hidden name matched, or a note the page supplied. */
    function cardItem(anime, { alias, note } = {}) {
        const template = document.createElement("template");
        template.innerHTML = createCard(anime).trim();

        const card = template.content.firstElementChild;
        // A note is a string, or { text, tone } to get a coloured chip (library status, liked...)
        const line = alias ? `Also known as ${alias}` : (note && typeof note === "object" ? note.text : note);
        const tone = !alias && note && typeof note === "object" ? note.tone : "";

        if (line) {
            card.querySelector(".title")?.insertAdjacentHTML(
                "afterend",
                `<p class="anime-alias"${tone ? ` data-tone="${escapeHTML(tone)}"` : ""}>${escapeHTML(line)}</p>`
            );
        }

        const item = document.createElement("li");
        item.append(card);

        return item;
    }

    /* Grey placeholder cards, so the page looks alive while the first batch loads. */
    function showSkeletons() {
        grid.replaceChildren(...Array.from({ length: PAGE_SIZE }, () => {
            const item = document.createElement("li");

            item.className = "results-skeleton";
            item.setAttribute("aria-hidden", "true");

            return item;
        }));
    }

    function clearSkeletons() {
        grid.querySelectorAll(".results-skeleton").forEach(item => item.remove());
    }

    /* The line under the heading that lists the chosen filters (filter mode only). */
    function setSummary(descriptor) {
        let box = section.querySelector(".results-filters");

        if (!descriptor) {
            box?.remove();
            return;
        }

        if (!box) {
            box = document.createElement("p");
            box.className = "results-filters";
            count.after(box);
        }

        box.replaceChildren();

        if (descriptor.summary?.length) {
            const line = document.createElement("span");

            line.textContent = descriptor.summary.join("; ");
            box.append(line);
        }

        (descriptor.notes || []).forEach(note => {
            const item = document.createElement("span");

            item.className = "results-note";
            item.textContent = note;
            box.append(item);
        });
    }

    function updateCount() {
        if (source.countText) {
            count.textContent = source.countText();
        } else if (mode === "discover") {
            count.textContent = "Random picks from across web. Keep scrolling for more.";
        } else if (source.total !== null) {
            const total = source.total >= TOTAL_CAP
                ? `${formatNumber(TOTAL_CAP)}+`
                : formatNumber(source.total);

            count.textContent =
                `Showing ${formatNumber(Math.min(shown, source.total))} of ${total} results`;
        } else {
            count.textContent = `Showing ${formatNumber(shown)} results`;
        }

        moreButton.hidden = source.done();
    }

    /* Loads the next batch of cards (one request per batch). */
    async function showMore() {
        if (loading || !source || source.done()) return;

        const myRun = run;

        loading = true;
        failed = false;
        moreButton.disabled = true;

        let added = 0;

        try {
            // Some anime come back without a card (hidden or no poster), so
            // keep asking until a full batch is on screen.
            for (
                let attempt = 0;
                attempt < 4 && added < PAGE_SIZE && !source.done();
                attempt++
            ) {
                const { items, used } = await source.loadMore(PAGE_SIZE - added);

                // The mode changed while this was loading (for example the
                // search box was emptied), so these cards are no longer wanted.
                if (myRun !== run) return;

                clearSkeletons();

                // In the random feed and in filter results, anime the user marked
                // "Not interested" (and, if chosen, those already in their list)
                // are left out. Searches and lists show everything they were asked for.
                const wanted = mode === "discover" || mode === "filter"
                    ? items.filter(item => !window.AnimeHidden?.shouldSkip(item.anime.id, { listed: true }))
                    : items;

                grid.append(...wanted.map(item => cardItem(item.anime, item)));

                added += wanted.length;
                shown += used;
            }

            updateCount();
        } catch (error) {
            if (myRun !== run) return;

            console.error("Could not load result cards:", error);

            failed = true;
            clearSkeletons();

            // Filter results come from a custom query, so show AniList's reason.
            count.textContent = mode === "filter" || mode === "list"
                ? `Could not load results (${error.message}). Press Show more to try again.`
                : `Could not load more anime (${error.message}). Press Show more to try again.`;

            moreButton.hidden = false;
        } finally {
            if (myRun === run) {
                loading = false;
                moreButton.disabled = false;

                // Check again whether the button is still in view, so one scroll
                // keeps loading batches until the page is full. After an error we
                // wait for the user instead of retrying in a loop.
                // A batch that found nothing waits for the user (Show more), so a
                // rare filter cannot keep asking AniList by itself. (Scrolling
                // alone does not lift this; the observer below also checks it.)
                held = !failed && added === 0;

                if (!failed && !held && observer && !moreButton.hidden) {
                    observer.unobserve(moreButton);
                    observer.observe(moreButton);
                }
            }
        }
    }

    moreButton.addEventListener("click", () => {
        held = false;
        showMore();
    });

    // Load the next batch automatically as the "Show more" button scrolls
    // into view, so there is always more further down the page.
    const observer = "IntersectionObserver" in window
        ? new IntersectionObserver(entries => {
            if (!failed && !held && entries.some(entry => entry.isIntersecting)) showMore();
        }, { rootMargin: "1200px 0px" })
        : null;

    observer?.observe(moreButton);


    /* ==================================================
       4. START (OR RESTART) IN A MODE
    ================================================== */

    async function begin(newMode, payload) {
        const myRun = ++run;

        mode = newMode;
        term = newMode === "search" ? payload : "";
        source = null;
        shown = 0;
        loading = false;
        failed = false;

        emptyText = newMode === "list" ? payload.emptyText || "" : "";
        held = false;

        section.hidden = false;
        moreButton.hidden = true;
        showSkeletons();
        setSummary(newMode === "filter" ? payload : null);

        // ?search=... only belongs in the address while showing a search.
        // Other parts of the address (browse.html?view=library) stay.
        if (newMode !== "search") {
            const url = new URL(window.location.href);

            if (url.searchParams.has("search")) {
                url.searchParams.delete("search");
                history.replaceState(null, "", url.pathname + url.search + url.hash);
            }
        }

        if (mode === "search") {
            heading.textContent = `Search results for \u201c${term}\u201d`;
            document.title = `${term} - Search | Anime-Shenron`;
            count.textContent = "Searching...";

            // Keep the navbar search box filled in with what was searched.
            if (navInput) navInput.value = term;
        } else if (mode === "filter") {
            heading.textContent = payload.title || "Matching anime";
            document.title = payload.title
                ? `${payload.title} | Anime-Shenron`
                : "Results | Anime-Shenron";
            count.textContent = "Finding anime...";

            // The old search text no longer describes what is shown.
            if (navInput) navInput.value = "";
        } else if (mode === "list") {
            heading.textContent = payload.title || "Anime";
            document.title = `${payload.title || "Anime"} | Anime-Shenron`;
            count.textContent = "Loading...";
        } else {
            heading.textContent = "Discover anime";
            document.title = "Discover | Anime-Shenron";
            count.textContent = "Finding anime...";
        }

        try {
            let newSource;

            if (mode === "search") {
                const matches = await searchAnimeAll(term);

                if (myRun !== run) return;

                if (!matches.length) {
                    grid.replaceChildren();
                    count.textContent =
                        `No anime found for \u201c${term}\u201d. Try the start of a title or a different spelling.`;
                    return;
                }

                newSource = listSource(matches);
            } else if (mode === "filter") {
                newSource = filterSource(payload);
            } else if (mode === "list") {
                newSource = payload.source;
            } else {
                const everything = await warmSearchIndex();
                const pool = everything.filter(isFeedAnime);

                if (myRun !== run) return;

                if (!pool.length) {
                    grid.replaceChildren();
                    count.textContent = "No anime are available right now.";
                    return;
                }

                newSource = randomSource(pool);
            }

            source = newSource;
            await showMore();

            if (myRun !== run) return;

            // A list that is empty from the start never loads anything,
            // so its grey placeholders are still on screen.
            clearSkeletons();

            if ((mode === "filter" || mode === "list") && !failed && !grid.children.length && source.done()) {
                count.textContent = emptyText || (mode === "list"
                    ? "Nothing to show here yet."
                    : "No anime match these filters. Try removing one.");
                moreButton.hidden = true;
            }
        } catch (error) {
            if (myRun !== run) return;

            console.error("Results failed to load:", error);

            grid.replaceChildren();
            count.textContent = "Anime could not be loaded right now. Refresh the page to try again.";
        }
    }

    // Emptying the search box while looking at search results goes back
    // to the random feed (and removes ?search=... from the address).
    navInput?.addEventListener("input", () => {
        if (mode === "search" && navInput.value.trim() === "") begin("discover");
    });

    window.ResultsGrid = {
        mode: () => mode,

        showDiscover() {
            begin("discover");
        },

        showFiltered(descriptor) {
            begin("filter", descriptor);

            // On the recommendation page the results start just under the
            // filters, so bring them into view (unless the page says not to).
            if (descriptor.scroll !== false) {
                section.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        },

        showSource(newSource, options = {}) {
            begin("list", { ...options, source: newSource });

            if (options.scroll === true) {
                section.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        }
    };

    const startTerm = (new URLSearchParams(window.location.search).get("search") || "").trim();

    // data-start="none": the page starts the grid itself (see the header).
    if (section.dataset.start !== "none") {
        begin(startTerm ? "search" : "discover", startTerm);
    }
})();
