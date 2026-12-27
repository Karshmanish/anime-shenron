/* ==================================================
   ANIME-SHENRON SEARCH BAR
   ==================================================
   Live search for the navbar. Start typing and a
   dropdown shows matching anime. Picking one opens the
   universal details dialog (details.js).

   Works on every page that has the shared navbar:
     <link rel="stylesheet" href="search.css">
     <script src="utils.js"></script>
     <script src="api.js"></script>      (needs searchAnime)
     <script src="details.js"></script>
     <script src="search.js"></script>

   Keyboard: Arrow Up/Down move through results, Enter opens the
   highlighted one. Enter with nothing highlighted, the search
   button, or the "View all results" row open the full results
   page (see RESULTS_PAGE and results.js). With nothing typed, the search
   button opens that page without a search. Escape closes the list.
*/

(() => {
    "use strict";

    /* ==================================================
       1. SETTINGS AND ELEMENTS
    ================================================== */

    const MIN_CHARACTERS = 1;
    const DEBOUNCE_MS = 300;

    // After the dropdown appears, wait this long before counting every
    // match for the "View all" row (so fast typing does not start a
    // count for every pause).
    const COUNT_DELAY_MS = 400;

    // The page that shows ALL results for a search. To use a dedicated
    // page later (for example "search.html"), change only this line.
    const RESULTS_PAGE = "recommendation.html";

    const form = document.querySelector(".search-box");
    const input = form?.querySelector("input");

    if (!form || !input) return;

    const panel = document.createElement("div");
    panel.className = "search-panel";
    panel.hidden = true;
    panel.innerHTML = `
        <p class="search-message" role="status"></p>
        <ul class="search-results" id="searchResults"
            role="listbox" aria-label="Search results"></ul>
    `;
    form.append(panel);

    const message = panel.querySelector(".search-message");
    const list = panel.querySelector(".search-results");

    // Accessibility: the input controls a list of options.
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-label", "Search anime");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-controls", "searchResults");
    input.setAttribute("aria-expanded", "false");
    input.setAttribute("autocomplete", "off");
    input.setAttribute("enterkeyhint", "search");


    /* ==================================================
       2. STATE
    ================================================== */

    let results = [];
    let resultsTerm = "";
    let activeIndex = -1;
    let requestNumber = 0;
    let debounceTimer = null;
    let ignoreNextFocus = false;
    let totalMatches = null;      // null until the full count is known
    let countTimer = null;


    /* ==================================================
       3. PANEL HELPERS
    ================================================== */

    function showPanel() {
        panel.hidden = false;
        input.setAttribute("aria-expanded", "true");
    }

    function hidePanel() {
        panel.hidden = true;
        activeIndex = -1;
        input.setAttribute("aria-expanded", "false");
        input.removeAttribute("aria-activedescendant");
    }

    function setMessage(text, { visible = true } = {}) {
        message.textContent = text;
        message.classList.toggle("visually-hidden", !visible);
    }

    function titleOf(anime) {
        return anime.title?.english || anime.title?.romaji || "Untitled anime";
    }

    function metaOf(anime) {
        return [
            formatLabel(anime.format),
            anime.seasonYear,
            anime.averageScore != null
                ? `Score ${(anime.averageScore / 10).toFixed(1)}`
                : ""
        ].filter(Boolean).join(", ");
    }


    /* ==================================================
       4. RENDER RESULTS
    ================================================== */

    function renderResults() {
        list.innerHTML = results.map((anime, index) => {
            const image = anime.coverImage?.medium;

            return `
                <li class="search-result" role="option"
                    id="searchOption-${index}" data-index="${index}"
                    aria-selected="false">
                    ${image
                        ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" width="40" height="56">`
                        : '<span class="search-result-placeholder" aria-hidden="true"></span>'}
                    <span class="search-result-text">
                        <span class="search-result-title">${escapeHTML(titleOf(anime))}</span>
                        ${anime.alias
                            ? `<span class="search-result-alias">Also known as ${escapeHTML(anime.alias)}</span>`
                            : ""}
                        <span class="search-result-meta">${escapeHTML(metaOf(anime))}</span>
                    </span>
                </li>
            `;
        }).join("");

        // Last row: opens the full results page.
        list.insertAdjacentHTML("beforeend", `
            <li class="search-result search-view-all" role="option"
                id="searchOption-all" data-index="${results.length}"
                aria-selected="false">${escapeHTML(viewAllLabel())}</li>
        `);
    }

    // "View all 47 results for “att”" once the count is known.
    function viewAllLabel() {
        const quoted = `\u201c${resultsTerm}\u201d`;

        if (totalMatches === null) return `View all results for ${quoted}`;

        const noun = totalMatches === 1 ? "result" : "results";

        return `View all ${formatNumber(totalMatches)} ${noun} for ${quoted}`;
    }

    function updateViewAllLabel() {
        const row = list.querySelector(".search-view-all");

        if (row) row.textContent = viewAllLabel();
    }

    /*
     * Counts every match in the background (searchAnimeAll). The results
     * page uses the same search, so opening it afterwards is instant.
     */
    function startCount(term) {
        clearTimeout(countTimer);

        countTimer = setTimeout(async () => {
            try {
                const matches = await searchAnimeAll(term);

                // The user searched for something else meanwhile.
                if (term !== resultsTerm) return;

                totalMatches = matches.length;
                updateViewAllLabel();
            } catch (error) {
                // The label simply stays "View all results".
                console.error("Counting results failed:", error);
            }
        }, COUNT_DELAY_MS);
    }

    function goToResults(term) {
        window.location.href =
            `${RESULTS_PAGE}?search=${encodeURIComponent(term)}`;
    }

    function setActive(index) {
        const options = list.querySelectorAll(".search-result");
        if (!options.length) return;

        activeIndex = (index + options.length) % options.length;

        options.forEach((option, optionIndex) => {
            const active = optionIndex === activeIndex;

            option.classList.toggle("is-active", active);
            option.setAttribute("aria-selected", String(active));
        });

        const activeOption = options[activeIndex];

        input.setAttribute("aria-activedescendant", activeOption.id);
        activeOption.scrollIntoView({ block: "nearest" });
    }


    /* ==================================================
       5. RUN A SEARCH
    ================================================== */

    async function runSearch(term) {
        const request = ++requestNumber;

        results = [];
        resultsTerm = "";
        activeIndex = -1;
        totalMatches = null;
        clearTimeout(countTimer);
        list.innerHTML = "";

        showPanel();
        setMessage("Searching...");

        try {
            const found = await searchAnime(term);

            // A newer search started, so ignore this answer.
            if (request !== requestNumber) return;

            results = found;
            resultsTerm = term;

            if (!found.length) {
                setMessage(`No anime found for \u201c${term}\u201d.`);
                return;
            }

            setMessage(`${found.length} results`, { visible: false });
            renderResults();
            startCount(term);
        } catch (error) {
            console.error("Search failed:", error);

            if (request !== requestNumber) return;

            setMessage("Search is unavailable right now. Try again in a moment.");
        }
    }

    function openResult(index) {
        // The last row is "View all results".
        if (index === results.length) {
            goToResults(resultsTerm);
            return;
        }

        const anime = results[index];

        if (!anime) return;

        if (!window.AnimeDetails) {
            console.error("Search needs details.js loaded first.");
            return;
        }

        hidePanel();

        // When the dialog closes, focus returns to the input.
        // This stops that focus from reopening the dropdown.
        ignoreNextFocus = true;

        AnimeDetails.open(anime.id, input);
    }


    /* ==================================================
       6. EVENTS
    ================================================== */

    input.addEventListener("input", () => {
        clearTimeout(debounceTimer);
        clearTimeout(countTimer);
        totalMatches = null;

        const term = input.value.trim();

        if (term.length < MIN_CHARACTERS) {
            requestNumber++;
            results = [];
            resultsTerm = "";
            hidePanel();
            return;
        }

        debounceTimer = setTimeout(() => runSearch(term), DEBOUNCE_MS);
    });

    input.addEventListener("keydown", event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            if (!results.length) return;

            event.preventDefault();

            if (panel.hidden) showPanel();

            setActive(
                activeIndex === -1
                    ? (event.key === "ArrowDown" ? 0 : results.length - 1)
                    : activeIndex + (event.key === "ArrowDown" ? 1 : -1)
            );
        } else if (event.key === "Escape" && !panel.hidden) {
            event.preventDefault();
            hidePanel();
        }
    });

    input.addEventListener("focus", () => {
        // Start loading the search index as soon as the box is clicked,
        // so it is ready by the time the user has typed a letter.
        if (typeof warmSearchIndex === "function") {
            warmSearchIndex().catch(() => {});
        }

        if (ignoreNextFocus) {
            ignoreNextFocus = false;
            return;
        }

        if (results.length && input.value.trim() === resultsTerm) showPanel();
    });

    // Enter in the input, or a click on the search button.
    form.addEventListener("submit", event => {
        event.preventDefault();
        clearTimeout(debounceTimer);

        const term = input.value.trim();

        if (term.length < MIN_CHARACTERS) {
            // Nothing typed: the search button still opens the recommendation page.
            if (!window.location.pathname.endsWith(RESULTS_PAGE)) window.location.href = RESULTS_PAGE;

            return;
        }

        // An arrow-key selection opens that row. Otherwise Enter (or the
        // search button) shows all results, like most search bars.
        if (activeIndex >= 0 && term === resultsTerm) {
            openResult(activeIndex);
        } else {
            goToResults(term);
        }
    });

    // Keep focus in the input while clicking a result.
    list.addEventListener("mousedown", event => event.preventDefault());

    list.addEventListener("click", event => {
        const option = event.target.closest("[data-index]");

        if (option) openResult(Number(option.dataset.index));
    });

    list.addEventListener("mouseover", event => {
        const option = event.target.closest("[data-index]");

        if (option) setActive(Number(option.dataset.index));
    });

    document.addEventListener("click", event => {
        if (!form.contains(event.target)) hidePanel();
    });
})();
