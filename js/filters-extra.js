/* ==================================================
   ANIME-SHENRON EXTRA FILTERS
   ==================================================
   Adds eleven more filters to the recommendation page. Exclude (genres
   and tags to HIDE, shown as red chips) sits right under the main
   filters, always visible. The other nine are in a second row that
   the Expand button shows and hides:
   Average Score (a min/max slider), Popularity (how many people have it
   on a list: Hidden, Niche, Less known, Well known, Mainstream), Episodes (a min/max box with
   presets such as Short or Very long), Series (one season only, the
   first of a longer series, or later seasons), Season, Source Material,
   Studio, Country of Origin, Sort By and Adult Content.

   The dropdown filters are all built from the same small piece of
   code (createSelectFilter), so adding or changing one is just
   editing the FILTERS list below.

   Needs in recommendation.html:
     <div class="filter-container filter-container-extra"
          id="extraFilters" hidden></div>
   and these files after recommendation.css / recommendation.js:
     <link rel="stylesheet" href="filters-extra.css">
     <script src="filters-extra.js"></script>

   Reading the chosen values (for the Apply button, later):
     ExtraFilters.get()
       -> { exclude: { genres: ["Romance"], tags: ["Love Triangle"] },
            score: { min: 60, max: 100 }, popularity: "NICHE", episodes: { min: 13, max: 26 },
            series: "STANDALONE", season: "SPRING", source: "MANGA", studio: "MAPPA", country: "JP",
            sort: "POPULARITY_DESC", adult: null }
     (exclude holds AniList's real names, genres and tags apart, and is
      null when nothing is hidden; any filter the user has not chosen is null; a score slider left at
      0 to 100 counts as not chosen; for episodes either end can be null,
      meaning "no limit": { min: 151, max: null } is "151 or more")
     adult: null   = non-adult only (the default)   -> isAdult: false
            "ONLY" = adult titles only              -> isAdult: true
            "BOTH" = adult and non-adult together   -> leave isAdult out
     ExtraFilters.reset()    clears all of them
     ExtraFilters.describe() the chosen ones as words, for a summary line
   The values are the words AniList's API expects.
*/

(() => {
    "use strict";

    const container = document.getElementById("extraFilters");
    const expandButton = document.getElementById("expandFilters");
    const resetButton = document.getElementById("resetFilters");

    if (!container) {
        console.error('filters-extra.js needs <div id="extraFilters"> in recommendation.html');
        return;
    }


    /* ==================================================
       1. THE FILTERS (edit this list to change them)
       label = what the user sees, value = what AniList expects
    ================================================== */

    const FILTERS = [
        {
            id: "exclude",
            type: "exclude",            // several choices, shown as red chips
            main: true,                 // sits with the main filters, not under Expand
            title: "Exclude",
            placeholder: "Genres or tags to hide"
        },
        {
            id: "score",
            type: "range",              // a slider with two handles
            title: "Average Score",
            min: 0,
            max: 100,
            step: 1
        },
        {
            id: "popularity",
            title: "Popularity",
            placeholder: "Any popularity",
            // How many AniList users have the anime on a list. The numbers each
            // choice stands for are in POPULARITY in filters-apply.js.
            options: [
                { label: "Hidden (under 10,000 users)", value: "HIDDEN" },
                { label: "Niche (under 30,000 users)", value: "NICHE" },
                { label: "Less known (under 100,000 users)", value: "LESS_KNOWN" },
                { label: "Well known (100,000+ users)", value: "WELL_KNOWN" },
                { label: "Mainstream (300,000+ users)", value: "MAINSTREAM" }
            ]
        },
        {
            id: "episodes",
            type: "episodes",          // a min/max box plus a list of presets
            title: "Episodes",
            presets: [
                { label: "Short (1 to 12)", min: 1, max: 12 },
                { label: "Medium (13 to 26)", min: 13, max: 26 },
                { label: "Long (27 to 50)", min: 27, max: 50 },
                { label: "Very long (51 to 150)", min: 51, max: 150 },
                { label: "Epic (151 or more)", min: 151, max: null }
            ]
        },
        {
            id: "series",
            title: "Series",
            placeholder: "Any series",
            // AniList lists every season as its own entry. These are worked
            // out from each entry's prequel and sequel links (see results.js).
            options: [
                { label: "One season only", value: "STANDALONE" },
                { label: "First of a longer series", value: "FIRST" },
                { label: "Later seasons", value: "LATER" }
            ]
        },
        {
            id: "season",
            title: "Season",
            placeholder: "Any season",
            options: [
                { label: "Winter", value: "WINTER" },
                { label: "Spring", value: "SPRING" },
                { label: "Summer", value: "SUMMER" },
                { label: "Fall", value: "FALL" }
            ]
        },
        {
            id: "source",
            title: "Source Material",
            placeholder: "Any source",
            options: [
                { label: "Original", value: "ORIGINAL" },
                { label: "Manga", value: "MANGA" },
                { label: "Light Novel", value: "LIGHT_NOVEL" },
                { label: "Web Novel", value: "WEB_NOVEL" },
                { label: "Novel", value: "NOVEL" },
                { label: "Visual Novel", value: "VISUAL_NOVEL" },
                { label: "Video Game", value: "VIDEO_GAME" },
                { label: "Game", value: "GAME" },
                { label: "Doujinshi", value: "DOUJINSHI" },
                { label: "Comic", value: "COMIC" },
                { label: "Anime", value: "ANIME" },
                { label: "Live Action", value: "LIVE_ACTION" },
                { label: "Multimedia Project", value: "MULTIMEDIA_PROJECT" },
                { label: "Picture Book", value: "PICTURE_BOOK" },
                { label: "Other", value: "OTHER" }
            ]
        },
        {
            id: "studio",
            title: "Studio",
            placeholder: "Any studio",
            // The studios offered here. The value must be the name AniList uses
            // (filters-apply.js looks the studio up by it). To offer another
            // studio, add a line to this list.
            options: [
                { label: "8bit", value: "8bit" },
                { label: "A-1 Pictures", value: "A-1 Pictures" },
                { label: "Actas", value: "Actas" },
                { label: "Bandai Namco Pictures", value: "Bandai Namco Pictures" },
                { label: "Bones", value: "Bones" },
                { label: "Brain's Base", value: "Brain's Base" },
                { label: "CloverWorks", value: "CloverWorks" },
                { label: "CoMix Wave Films", value: "CoMix Wave Films" },
                { label: "David Production", value: "David Production" },
                { label: "Diomedea", value: "Diomedea" },
                { label: "Doga Kobo", value: "Doga Kobo" },
                { label: "Encourage Films", value: "Encourage Films" },
                { label: "feel.", value: "feel." },
                { label: "Gainax", value: "Gainax" },
                { label: "J.C.STAFF", value: "J.C.STAFF" },
                { label: "Khara", value: "Khara" },
                { label: "Kinema Citrus", value: "Kinema Citrus" },
                { label: "Kyoto Animation", value: "Kyoto Animation" },
                { label: "Lerche", value: "Lerche" },
                { label: "LIDEN FILMS", value: "LIDEN FILMS" },
                { label: "Madhouse", value: "Madhouse" },
                { label: "Manglobe", value: "Manglobe" },
                { label: "MAPPA", value: "MAPPA" },
                { label: "Nippon Animation", value: "Nippon Animation" },
                { label: "OLM", value: "OLM" },
                { label: "Orange", value: "Orange" },
                { label: "P.A.WORKS", value: "P.A.WORKS" },
                { label: "Passione", value: "Passione" },
                { label: "Pierrot", value: "Pierrot" },
                { label: "Polygon Pictures", value: "Polygon Pictures" },
                { label: "Production I.G", value: "Production I.G" },
                { label: "Satelight", value: "Satelight" },
                { label: "Science SARU", value: "Science SARU" },
                { label: "Seven Arcs", value: "Seven Arcs" },
                { label: "Shaft", value: "Shaft" },
                { label: "Silver Link.", value: "Silver Link." },
                { label: "Studio 3Hz", value: "Studio 3Hz" },
                { label: "Studio Colorido", value: "Studio Colorido" },
                { label: "Studio Deen", value: "Studio Deen" },
                { label: "Studio Ghibli", value: "Studio Ghibli" },
                { label: "Sunrise", value: "Sunrise" },
                { label: "Tatsunoko Production", value: "Tatsunoko Production" },
                { label: "Telecom Animation Film", value: "Telecom Animation Film" },
                { label: "TMS Entertainment", value: "TMS Entertainment" },
                { label: "Toei Animation", value: "Toei Animation" },
                { label: "Trigger", value: "Trigger" },
                { label: "ufotable", value: "ufotable" },
                { label: "White Fox", value: "White Fox" },
                { label: "Wit Studio", value: "Wit Studio" },
                { label: "Xebec", value: "Xebec" }
            ]
        },
        {
            id: "country",
            title: "Country of Origin",
            placeholder: "Any country",
            options: [
                { label: "Japan", value: "JP" },
                { label: "South Korea", value: "KR" },
                { label: "China", value: "CN" },
                { label: "Taiwan", value: "TW" }
            ]
        },
        {
            id: "sort",
            title: "Sort By",
            placeholder: "Most popular (default)",
            options: [
                { label: "Most popular", value: "POPULARITY_DESC" },
                { label: "Least popular", value: "POPULARITY" },
                { label: "Highest score", value: "SCORE_DESC" },
                { label: "Lowest score", value: "SCORE" },
                { label: "Title (A to Z)", value: "TITLE_ROMAJI" },
                { label: "Title (Z to A)", value: "TITLE_ROMAJI_DESC" },
                { label: "Newest first", value: "START_DATE_DESC" },
                { label: "Oldest first", value: "START_DATE" },
                { label: "Trending now", value: "TRENDING_DESC" },
                { label: "Most favorited", value: "FAVOURITES_DESC" }
            ]
        },
        {
            id: "adult",
            title: "Adult Content",
            placeholder: "Non-adult only (default)",
            // Asked once per visit before an adult option is accepted.
            confirm: "This option can show titles with explicit content. Are you 18 or older?",
            options: [
                { label: "Adult only", value: "ONLY" },
                { label: "Include adult", value: "BOTH" }
            ]
        }
    ];


    /* ==================================================
       2. ONE FILTER (same behavior as Year, Status and Format)
    ================================================== */

    function createSelectFilter(config, onChange) {
        const { id, title, placeholder, options, confirm: confirmText } = config;
        const capital = id.charAt(0).toUpperCase() + id.slice(1);

        let selected = null;       // the chosen option, or null
        let activeIndex = -1;      // option highlighted with the arrow keys

        // ----- markup -----
        const group = document.createElement("div");
        group.className = "filter-group";
        group.innerHTML = `
            <h2 id="${id}Label"></h2>
            <div class="sf-selector" data-filter="${id}">
                <div class="sf-button" id="${id}Button">
                    <span class="sf-selected">
                        <input type="text" class="sf-input" id="${id}Input"
                            autocomplete="off" role="combobox"
                            aria-labelledby="${id}Label" aria-autocomplete="list"
                            aria-expanded="false" aria-controls="${id}Menu">
                    </span>
                    <button type="button" class="sf-clear" id="clear${capital}"></button>
                    <span class="sf-arrow" aria-hidden="true">&#9660;</span>
                </div>
                <div class="sf-menu" id="${id}Menu" role="listbox" aria-labelledby="${id}Label"></div>
            </div>
        `;

        const heading = group.querySelector("h2");
        const selector = group.querySelector(".sf-selector");
        const button = group.querySelector(".sf-button");
        const input = group.querySelector(".sf-input");
        const clearButton = group.querySelector(".sf-clear");
        const menu = group.querySelector(".sf-menu");

        // Text goes in with textContent, never as HTML.
        heading.textContent = title;
        input.placeholder = placeholder;
        clearButton.textContent = "\u00d7";
        clearButton.setAttribute("aria-label", `Clear ${title}`);

        // ----- options -----
        const optionElements = options.map((option, index) => {
            const element = document.createElement("button");

            element.type = "button";
            element.className = "sf-option";
            element.id = `${id}Option-${index}`;
            element.setAttribute("role", "option");
            element.textContent = option.label;
            element.addEventListener("click", event => {
                event.stopPropagation();
                select(option);
            });

            return element;
        });

        const empty = document.createElement("p");
        empty.className = "sf-empty";
        empty.textContent = "No matches";
        empty.hidden = true;

        menu.append(...optionElements, empty);

        function visibleOptions() {
            return optionElements.filter(element => !element.hidden);
        }

        function selectedElement() {
            return selected ? optionElements[options.indexOf(selected)] : null;
        }

        function clearActive() {
            activeIndex = -1;
            optionElements.forEach(element => element.classList.remove("is-active"));
            input.removeAttribute("aria-activedescendant");
        }

        /* Highlights the visible option at this position (wraps around). */
        function setActive(index) {
            const visible = visibleOptions();

            clearActive();

            if (!visible.length) return;

            activeIndex = (index + visible.length) % visible.length;

            const element = visible[activeIndex];

            element.classList.add("is-active");
            input.setAttribute("aria-activedescendant", element.id);
            element.scrollIntoView({ block: "nearest" });
        }

        // ----- show and hide the menu -----
        function open() {
            // Keeps only one dropdown open across all ten filters.
            if (typeof closeOtherFilterDropdowns === "function") {
                closeOtherFilterDropdowns(id);
            }

            menu.classList.add("show");
            button.classList.add("sf-active");
            filterOptions();
        }

        function close() {
            menu.classList.remove("show");
            button.classList.remove("sf-active");
            clearActive();
        }

        // Keep aria-expanded right even when another filter closes this menu.
        new MutationObserver(() => {
            input.setAttribute("aria-expanded", String(menu.classList.contains("show")));
        }).observe(menu, { attributes: true, attributeFilter: ["class"] });

        // ----- typing filters the list -----
        function filterOptions() {
            // While the box shows the chosen label, show every other option.
            const query = selected && input.value === selected.label
                ? ""
                : input.value.trim().toLowerCase();

            const chosen = selectedElement();

            optionElements.forEach(element => {
                element.hidden =
                    element === chosen ||
                    !element.textContent.toLowerCase().includes(query);
            });

            empty.hidden = visibleOptions().length > 0;
            clearActive();
        }

        function renderSelection() {
            input.value = selected ? selected.label : "";
            input.placeholder = selected ? `Change ${title}...` : placeholder;
            clearButton.style.display = selected ? "inline-flex" : "none";
        }

        // Some filters (Adult Content) ask the user to confirm once per visit.
        function confirmed() {
            const key = `animeShenronConfirmed:${id}`;

            try {
                if (sessionStorage.getItem(key) === "yes") return true;
            } catch {
                // Storage blocked: just ask every time.
            }

            if (!window.confirm(confirmText)) return false;

            try {
                sessionStorage.setItem(key, "yes");
            } catch {
                // Nothing to save.
            }

            return true;
        }

        function select(option) {
            if (confirmText && !confirmed()) {
                // Declined: put the box back to what it showed before.
                renderSelection();
                filterOptions();
                close();
                return;
            }

            selected = option;
            renderSelection();
            filterOptions();
            close();
            onChange();
        }

        function clear() {
            const hadValue = selected !== null;

            selected = null;
            renderSelection();
            filterOptions();
            close();

            if (hadValue) onChange();
        }

        // ----- events -----
        button.addEventListener("click", event => {
            if (event.target.closest(".sf-clear")) return;

            event.stopPropagation();

            if (event.target === input) {
                open();
                if (selected) input.select();
                return;
            }

            if (menu.classList.contains("show")) {
                close();
            } else {
                open();
                input.focus();
            }
        });

        input.addEventListener("focus", open);

        input.addEventListener("input", () => {
            if (selected && input.value !== selected.label) {
                selected = null;
                clearButton.style.display = "none";
                onChange();
            }

            filterOptions();
            open();
        });

        input.addEventListener("keydown", event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();

                if (!menu.classList.contains("show")) open();

                // From nothing: Down goes to the first option, Up to the last.
                setActive(activeIndex === -1
                    ? (event.key === "ArrowDown" ? 0 : -1)
                    : activeIndex + (event.key === "ArrowDown" ? 1 : -1));
            } else if (event.key === "Enter") {
                event.preventDefault();

                const visible = visibleOptions();
                const typed = input.value.trim().toLowerCase();

                // Highlighted option, else an exact match, else the only one left.
                const element =
                    (activeIndex !== -1 && visible[activeIndex]) ||
                    optionElements.find(item => item.textContent.toLowerCase() === typed) ||
                    (visible.length === 1 && typed ? visible[0] : null);

                if (element) select(options[optionElements.indexOf(element)]);
            } else if (event.key === "Escape") {
                close();
                input.blur();
            }
        });

        clearButton.addEventListener("click", event => {
            event.stopPropagation();
            clear();
            input.focus();
        });

        // Close when clicking anywhere outside this filter.
        document.addEventListener("click", event => {
            if (!selector.contains(event.target)) close();
        });

        // Join the shared "only one open at a time" list.
        if (typeof filterDropdowns !== "undefined") {
            filterDropdowns.push({
                name: id,
                root: `.sf-selector[data-filter="${id}"]`,
                menu: `#${id}Menu`,
                button: `#${id}Button`,
                activeClass: "sf-active"
            });
        }

        renderSelection();
        filterOptions();

        return {
            id,
            title,
            element: group,
            get: () => selected ? selected.value : null,
            label: () => selected ? selected.label : null,
            clear,
            closeMenu: close
        };
    }


    /* ==================================================
       2a. EXCLUDE: GENRES AND TAGS TO HIDE
       Type in the box or pick from the list; every choice becomes a red
       chip. Genres and tags are in one list (a small label says which is
       which). Anime that have any of them are left out of the results.
       The names are AniList's own, so they can go to AniList unchanged.
    ================================================== */

    // Used only when AniList's list cannot be loaded (no tags then).
    const FALLBACK_GENRES = [
        "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror",
        "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological", "Romance",
        "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller"
    ];

    function createExcludeFilter(config, onChange) {
        const { id, title, placeholder } = config;
        const capital = id.charAt(0).toUpperCase() + id.slice(1);

        let chosen = [];            // [{ kind: "genre" | "tag", name }] in the order picked
        let choices = [];           // everything that can be picked, same shape
        let optionElements = [];    // one button per choice
        let activeIndex = -1;       // option highlighted with the arrow keys
        let loading = true;
        let tagsMissing = false;

        const keyOf = item => `${item.kind}:${item.name}`;

        // ----- markup -----
        const group = document.createElement("div");
        group.className = "filter-group";
        group.innerHTML = `
            <h2 id="${id}Label"></h2>
            <div class="sf-selector sf-multi" data-filter="${id}">
                <div class="sf-button" id="${id}Button">
                    <span class="sf-selected">
                        <input type="text" class="sf-input" id="${id}Input"
                            autocomplete="off" role="combobox"
                            aria-labelledby="${id}Label" aria-autocomplete="list"
                            aria-expanded="false" aria-controls="${id}Menu">
                    </span>
                    <button type="button" class="sf-clear" id="clear${capital}"></button>
                    <span class="sf-arrow" aria-hidden="true">&#9660;</span>
                </div>
                <div class="sf-menu" id="${id}Menu" role="listbox" aria-multiselectable="true"
                    aria-labelledby="${id}Label"></div>
            </div>
        `;

        const heading = group.querySelector("h2");
        const selector = group.querySelector(".sf-selector");
        const button = group.querySelector(".sf-button");
        const selectedBox = group.querySelector(".sf-selected");
        const input = group.querySelector(".sf-input");
        const clearButton = group.querySelector(".sf-clear");
        const menu = group.querySelector(".sf-menu");

        heading.textContent = title;
        input.placeholder = placeholder;
        clearButton.textContent = "\u00d7";
        clearButton.setAttribute("aria-label", `Clear ${title}`);

        const empty = document.createElement("p");
        empty.className = "sf-empty";
        menu.append(empty);

        // ----- the list of choices -----
        function buildOptions() {
            optionElements.forEach(element => element.remove());

            optionElements = choices.map((item, index) => {
                const element = document.createElement("button");
                const name = document.createElement("span");
                const kind = document.createElement("span");

                element.type = "button";
                element.className = "sf-option";
                element.id = `${id}Option-${index}`;
                element.setAttribute("role", "option");

                name.textContent = item.name;
                kind.className = "sf-option-kind";
                kind.textContent = item.kind === "genre" ? "Genre" : "Tag";

                element.append(name, kind);
                element.addEventListener("click", event => {
                    event.stopPropagation();
                    add(item);
                });

                return element;
            });

            empty.before(...optionElements);
        }

        function setChoices(genres, tags) {
            const byName = (a, b) => a.localeCompare(b, "en");

            choices = [
                ...[...genres].sort(byName).map(name => ({ kind: "genre", name })),
                ...[...tags].sort(byName).map(name => ({ kind: "tag", name }))
            ];

            buildOptions();
            filterOptions();
        }

        // AniList's real names; the plain genre list if they cannot be loaded.
        async function loadChoices() {
            try {
                if (typeof loadFilterVocabulary !== "function") throw new Error("api.js is not loaded");

                const vocabulary = await loadFilterVocabulary();
                const adult = new Set(vocabulary.adultTags || []);

                setChoices(
                    vocabulary.genres.filter(name => name !== "Hentai"),
                    vocabulary.tags.filter(name => !adult.has(name))
                );
            } catch (error) {
                console.warn("Exclude: could not load AniList's genres and tags:", error.message);

                tagsMissing = true;
                setChoices(FALLBACK_GENRES, []);
            } finally {
                loading = false;
                filterOptions();
            }
        }

        // ----- show and hide the menu -----
        function visibleOptions() {
            return optionElements.filter(element => !element.hidden);
        }

        function clearActive() {
            activeIndex = -1;
            optionElements.forEach(element => element.classList.remove("is-active"));
            input.removeAttribute("aria-activedescendant");
        }

        function setActive(index) {
            const visible = visibleOptions();

            clearActive();

            if (!visible.length) return;

            activeIndex = (index + visible.length) % visible.length;

            const element = visible[activeIndex];

            element.classList.add("is-active");
            input.setAttribute("aria-activedescendant", element.id);
            element.scrollIntoView({ block: "nearest" });
        }

        function open() {
            // Keeps only one dropdown open across all the filters.
            if (typeof closeOtherFilterDropdowns === "function") {
                closeOtherFilterDropdowns(id);
            }

            menu.classList.add("show");
            button.classList.add("sf-active");
            filterOptions();
        }

        function close() {
            menu.classList.remove("show");
            button.classList.remove("sf-active");
            clearActive();
        }

        // Keep aria-expanded right even when another filter closes this menu.
        new MutationObserver(() => {
            input.setAttribute("aria-expanded", String(menu.classList.contains("show")));
        }).observe(menu, { attributes: true, attributeFilter: ["class"] });

        // Typing narrows the list; what is already chosen is not offered again.
        function filterOptions() {
            const query = input.value.trim().toLowerCase();
            const taken = new Set(chosen.map(keyOf));

            optionElements.forEach((element, index) => {
                const item = choices[index];

                element.hidden = taken.has(keyOf(item)) || !item.name.toLowerCase().includes(query);
            });

            if (loading) empty.textContent = "Loading...";
            else if (tagsMissing && !visibleOptions().length) empty.textContent = "No matches (tags could not be loaded)";
            else empty.textContent = "No matches";

            empty.hidden = !loading && visibleOptions().length > 0;
            clearActive();
        }

        // ----- the chips -----
        function renderChips() {
            selectedBox.querySelectorAll(".sf-chip").forEach(chip => chip.remove());

            chosen.forEach(item => {
                const chip = document.createElement("span");
                const text = document.createElement("span");
                const remove = document.createElement("button");

                chip.className = "sf-chip";
                chip.title = item.kind === "genre" ? "Genre" : "Tag";

                text.textContent = item.name;

                remove.type = "button";
                remove.className = "sf-chip-remove";
                remove.textContent = "\u00d7";
                remove.setAttribute("aria-label", `Stop hiding ${item.name}`);

                remove.addEventListener("click", event => {
                    event.stopPropagation();
                    drop(item);
                    input.focus();
                });

                chip.append(text, remove);
                selectedBox.insertBefore(chip, input);
            });

            input.placeholder = chosen.length ? "Hide more..." : placeholder;
            clearButton.style.display = chosen.length ? "inline-flex" : "none";
        }

        function add(item) {
            if (chosen.some(other => keyOf(other) === keyOf(item))) return;

            chosen.push(item);
            input.value = "";
            renderChips();
            filterOptions();
            open();
            input.focus();
            onChange();
        }

        function drop(item) {
            chosen = chosen.filter(other => keyOf(other) !== keyOf(item));
            renderChips();
            filterOptions();
            onChange();
        }

        function clear() {
            const hadValue = chosen.length > 0;

            chosen = [];
            input.value = "";
            renderChips();
            filterOptions();
            close();

            if (hadValue) onChange();
        }

        // ----- events -----
        button.addEventListener("click", event => {
            if (event.target.closest(".sf-clear")) return;

            event.stopPropagation();

            if (event.target === input) {
                open();
                return;
            }

            if (menu.classList.contains("show")) {
                close();
            } else {
                open();
                input.focus();
            }
        });

        input.addEventListener("focus", open);

        input.addEventListener("input", () => {
            filterOptions();
            open();
        });

        input.addEventListener("keydown", event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();

                if (!menu.classList.contains("show")) open();

                setActive(activeIndex === -1
                    ? (event.key === "ArrowDown" ? 0 : -1)
                    : activeIndex + (event.key === "ArrowDown" ? 1 : -1));
            } else if (event.key === "Enter") {
                event.preventDefault();

                const visible = visibleOptions();
                const typed = input.value.trim().toLowerCase();

                // Highlighted option, else an exact match, else the only one left.
                const element =
                    (activeIndex !== -1 && visible[activeIndex]) ||
                    visible.find(item => choices[optionElements.indexOf(item)].name.toLowerCase() === typed) ||
                    (visible.length === 1 && typed ? visible[0] : null);

                if (element) add(choices[optionElements.indexOf(element)]);
            } else if (event.key === "Backspace" && !input.value && chosen.length) {
                // Backspace in an empty box takes the last chip back.
                drop(chosen[chosen.length - 1]);
            } else if (event.key === "Escape") {
                close();
                input.blur();
            }
        });

        clearButton.addEventListener("click", event => {
            event.stopPropagation();
            clear();
            input.focus();
        });

        // Close when clicking anywhere outside this filter.
        document.addEventListener("click", event => {
            if (!selector.contains(event.target)) close();
        });

        // Join the shared "only one open at a time" list.
        if (typeof filterDropdowns !== "undefined") {
            filterDropdowns.push({
                name: id,
                root: `.sf-selector[data-filter="${id}"]`,
                menu: `#${id}Menu`,
                button: `#${id}Button`,
                activeClass: "sf-active"
            });
        }

        renderChips();
        filterOptions();
        loadChoices();

        return {
            id,
            title,
            main: Boolean(config.main),
            element: group,
            get: () => chosen.length
                ? {
                    genres: chosen.filter(item => item.kind === "genre").map(item => item.name),
                    tags: chosen.filter(item => item.kind === "tag").map(item => item.name)
                }
                : null,
            label: () => chosen.length ? chosen.map(item => item.name).join(", ") : null,
            clear,
            closeMenu: close
        };
    }


    /* ==================================================
       2b. A MIN / MAX SLIDER (Average Score)
       Two range inputs sit on top of each other. Value 0 to 100 is
       AniList's own score scale (the cards show it divided by 10).
       For the API: minimum -> averageScore_greater: min - 1,
                    maximum -> averageScore_lesser:  max + 1
    ================================================== */

    function createRangeFilter(config, onChange) {
        const { id, title, min, max, step } = config;

        const group = document.createElement("div");
        group.className = "filter-group";
        group.innerHTML = `
            <h2 id="${id}Label"></h2>
            <div class="sf-range" data-filter="${id}" role="group" aria-labelledby="${id}Label">
                <div class="sf-range-track">
                    <div class="sf-range-fill"></div>
                    <input type="range" class="sf-range-input" id="${id}Min">
                    <input type="range" class="sf-range-input" id="${id}Max">
                </div>
                <div class="sf-range-labels">
                    <span>Min: <strong class="sf-range-low"></strong></span>
                    <span>Max: <strong class="sf-range-high"></strong></span>
                </div>
            </div>
        `;

        const range = group.querySelector(".sf-range");
        const lowInput = group.querySelector(`#${id}Min`);
        const highInput = group.querySelector(`#${id}Max`);
        const lowLabel = group.querySelector(".sf-range-low");
        const highLabel = group.querySelector(".sf-range-high");

        group.querySelector("h2").textContent = title;

        [lowInput, highInput].forEach(input => {
            input.min = min;
            input.max = max;
            input.step = step;
        });

        lowInput.value = min;
        highInput.value = max;
        lowInput.setAttribute("aria-label", `Minimum ${title.toLowerCase()}`);
        highInput.setAttribute("aria-label", `Maximum ${title.toLowerCase()}`);

        // The handles can never cross: the one being dragged stops at the other.
        function update(changedInput) {
            let low = Number(lowInput.value);
            let high = Number(highInput.value);

            if (low > high) {
                if (changedInput === lowInput) low = high;
                else high = low;

                lowInput.value = low;
                highInput.value = high;
            }

            range.style.setProperty("--lo", ((low - min) / (max - min)) * 100);
            range.style.setProperty("--hi", ((high - min) / (max - min)) * 100);

            lowLabel.textContent = low;
            highLabel.textContent = high;

            // When both handles sit at the far right the top one would hide
            // the other, so the lower handle is lifted above it there.
            lowInput.style.zIndex = low > min + (max - min) / 2 ? "3" : "1";
            highInput.style.zIndex = "2";
        }

        [lowInput, highInput].forEach(input => {
            input.addEventListener("input", () => {
                update(input);
                onChange();
            });
        });

        function get() {
            const low = Number(lowInput.value);
            const high = Number(highInput.value);

            return low === min && high === max ? null : { min: low, max: high };
        }

        function clear() {
            const hadValue = get() !== null;

            lowInput.value = min;
            highInput.value = max;
            update(null);

            if (hadValue) onChange();
        }

        update(null);

        return {
            id,
            title,
            element: group,
            get,
            label: () => {
                const value = get();
                return value ? `${value.min} to ${value.max}` : null;
            },
            clear,
            closeMenu() {}
        };
    }


    /* ==================================================
       2c. EPISODES (a min/max box with presets)
       Two number boxes, so any range works ("20 to 40"), plus an arrow
       that opens presets (Short, Medium, Long ...) which fill the boxes.
       Leaving one box empty means "no limit" on that side.
       For the API: minimum -> episodes_greater: min - 1,
                    maximum -> episodes_lesser:  max + 1
    ================================================== */

    function createEpisodesFilter(config, onChange) {
        const { id, title, presets } = config;
        const capital = id.charAt(0).toUpperCase() + id.slice(1);
        const MOST = 9999;

        let activeIndex = -1;      // preset highlighted with the arrow keys

        // ----- markup -----
        const group = document.createElement("div");
        group.className = "filter-group";
        group.innerHTML = `
            <h2 id="${id}Label"></h2>
            <div class="sf-selector" data-filter="${id}">
                <div class="sf-button sf-episodes" id="${id}Button" role="group" aria-labelledby="${id}Label">
                    <input type="number" class="sf-number" id="${id}Min"
                        inputmode="numeric" min="1" max="${MOST}" step="1" placeholder="Min">
                    <span class="sf-number-to" aria-hidden="true">to</span>
                    <input type="number" class="sf-number" id="${id}Max"
                        inputmode="numeric" min="1" max="${MOST}" step="1" placeholder="Max">
                    <button type="button" class="sf-clear" id="clear${capital}"></button>
                    <button type="button" class="sf-toggle" id="${id}Toggle"
                        aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}Menu">
                        <span class="sf-arrow" aria-hidden="true">&#9660;</span>
                    </button>
                </div>
                <div class="sf-menu" id="${id}Menu" role="listbox" aria-labelledby="${id}Label"></div>
            </div>
        `;

        const selector = group.querySelector(".sf-selector");
        const button = group.querySelector(".sf-button");
        const minInput = group.querySelector(`#${id}Min`);
        const maxInput = group.querySelector(`#${id}Max`);
        const clearButton = group.querySelector(".sf-clear");
        const toggle = group.querySelector(".sf-toggle");
        const menu = group.querySelector(".sf-menu");

        // Text goes in with textContent, never as HTML.
        group.querySelector("h2").textContent = title;
        clearButton.textContent = "\u00d7";
        clearButton.setAttribute("aria-label", `Clear ${title}`);
        minInput.setAttribute("aria-label", `Minimum ${title.toLowerCase()}`);
        maxInput.setAttribute("aria-label", `Maximum ${title.toLowerCase()}`);
        toggle.setAttribute("aria-label", `Choose a ${title.toLowerCase()} preset`);

        const optionElements = presets.map((preset, index) => {
            const element = document.createElement("button");

            element.type = "button";
            element.className = "sf-option";
            element.id = `${id}Option-${index}`;
            element.setAttribute("role", "option");
            element.setAttribute("aria-selected", "false");
            element.textContent = preset.label;
            element.addEventListener("click", event => {
                event.stopPropagation();
                choose(preset);
            });

            return element;
        });

        menu.append(...optionElements);

        // ----- reading the boxes -----
        // Only whole numbers from 1 up count; anything else is "no limit".
        function whole(text) {
            const number = Math.floor(Number(text));

            return text !== "" && Number.isFinite(number) && number >= 1 ? Math.min(number, MOST) : null;
        }

        /* { min, max } with null for an empty side, or null when both are empty. */
        function get() {
            let min = whole(minInput.value);
            let max = whole(maxInput.value);

            if (min === null && max === null) return null;

            // Boxes filled the wrong way round still mean the range between them.
            if (min !== null && max !== null && min > max) [min, max] = [max, min];

            return { min, max };
        }

        function label() {
            const value = get();

            if (!value) return null;
            if (value.min !== null && value.max !== null) {
                return value.min === value.max ? `Exactly ${value.min}` : `${value.min} to ${value.max}`;
            }

            return value.min !== null ? `${value.min} or more` : `Up to ${value.max}`;
        }

        // ----- showing the state -----
        function render() {
            const value = get();

            clearButton.style.display = minInput.value !== "" || maxInput.value !== "" ? "inline-flex" : "none";

            // The preset that matches the boxes is marked.
            presets.forEach((preset, index) => {
                const same = value && value.min === preset.min && value.max === preset.max;

                optionElements[index].setAttribute("aria-selected", String(Boolean(same)));
            });
        }

        // When the user leaves the control: tidy the boxes (a wrong order is
        // swapped, zero, negative and decimal values are removed).
        function tidy() {
            const value = get();

            minInput.value = value && value.min !== null ? value.min : "";
            maxInput.value = value && value.max !== null ? value.max : "";
            render();
        }

        // ----- the presets menu -----
        function clearActive() {
            activeIndex = -1;
            optionElements.forEach(element => element.classList.remove("is-active"));
            toggle.removeAttribute("aria-activedescendant");
        }

        function setActive(index) {
            clearActive();

            activeIndex = (index + optionElements.length) % optionElements.length;

            const element = optionElements[activeIndex];

            element.classList.add("is-active");
            toggle.setAttribute("aria-activedescendant", element.id);
            element.scrollIntoView({ block: "nearest" });
        }

        function open() {
            // Keeps only one dropdown open across all the filters.
            if (typeof closeOtherFilterDropdowns === "function") closeOtherFilterDropdowns(id);

            menu.classList.add("show");
            button.classList.add("sf-active");
        }

        function close() {
            menu.classList.remove("show");
            button.classList.remove("sf-active");
            clearActive();
        }

        // Keep aria-expanded right even when another filter closes this menu.
        new MutationObserver(() => {
            toggle.setAttribute("aria-expanded", String(menu.classList.contains("show")));
        }).observe(menu, { attributes: true, attributeFilter: ["class"] });

        function choose(preset) {
            minInput.value = preset.min ?? "";
            maxInput.value = preset.max ?? "";
            render();
            close();
            onChange();
            toggle.focus();
        }

        function clear() {
            const hadValue = get() !== null;

            minInput.value = "";
            maxInput.value = "";
            render();
            close();

            if (hadValue) onChange();
        }

        // ----- events -----
        [minInput, maxInput].forEach(input => {
            input.addEventListener("input", () => {
                render();
                onChange();
            });
            input.addEventListener("focus", close);
        });

        // Tidy up when focus leaves the whole control, not box by box: moving
        // from Min to Max must not "fix" a range that is only half typed
        // (the old Max can still be smaller than the new Min).
        button.addEventListener("focusout", event => {
            if (!button.contains(event.relatedTarget)) tidy();
        });

        toggle.addEventListener("click", event => {
            event.stopPropagation();

            if (menu.classList.contains("show")) close();
            else open();
        });

        toggle.addEventListener("keydown", event => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();

                if (!menu.classList.contains("show")) open();

                setActive(activeIndex === -1
                    ? (event.key === "ArrowDown" ? 0 : -1)
                    : activeIndex + (event.key === "ArrowDown" ? 1 : -1));
            } else if ((event.key === "Enter" || event.key === " ") && activeIndex !== -1) {
                event.preventDefault();
                choose(presets[activeIndex]);
            } else if (event.key === "Escape" && menu.classList.contains("show")) {
                event.preventDefault();
                close();
            }
        });

        clearButton.addEventListener("click", event => {
            event.stopPropagation();
            clear();
            minInput.focus();
        });

        // Close when clicking anywhere outside this filter.
        document.addEventListener("click", event => {
            if (!selector.contains(event.target)) close();
        });

        // Join the shared "only one open at a time" list.
        if (typeof filterDropdowns !== "undefined") {
            filterDropdowns.push({
                name: id,
                root: `.sf-selector[data-filter="${id}"]`,
                menu: `#${id}Menu`,
                button: `#${id}Button`,
                activeClass: "sf-active"
            });
        }

        render();

        return {
            id,
            title,
            element: group,
            get,
            label,
            clear,
            closeMenu: close
        };
    }


    /* ==================================================
       3. BUILD THE FILTERS
    ================================================== */

    const BUILDERS = {
        range: createRangeFilter,
        episodes: createEpisodesFilter,
        exclude: createExcludeFilter
    };

    const filters = FILTERS.map(config =>
        (BUILDERS[config.type] || createSelectFilter)(config, updateBadge)
    );

    // Filters marked main go right under the main filters and stay visible;
    // the rest wait in the row that Expand shows.
    container.replaceChildren(...filters.filter(filter => !filter.main).map(filter => filter.element));
    container.before(...filters.filter(filter => filter.main).map(filter => filter.element));

    window.ExtraFilters = {
        get: () => Object.fromEntries(filters.map(filter => [filter.id, filter.get()])),
        reset: () => filters.forEach(filter => filter.clear()),

        // The chosen filters in words, for example
        // [{ id: "season", title: "Season", text: "Spring" }, ...]
        describe: () => filters
            .filter(filter => filter.get() !== null)
            .map(filter => ({ id: filter.id, title: filter.title, text: filter.label() }))
    };

    // The page's Reset button also clears these.
    resetButton?.addEventListener("click", () => window.ExtraFilters.reset());


    /* ==================================================
       4. EXPAND / COLLAPSE
    ================================================== */

    const expandLabel = document.querySelector(".action-labels span:last-child");

    const badge = document.createElement("span");
    badge.className = "action-badge";
    badge.hidden = true;
    badge.setAttribute("aria-hidden", "true");

    expandButton?.append(badge);

    // While collapsed, show how many hidden filters are set.
    function updateBadge() {
        const active = filters.filter(filter => !filter.main && filter.get() !== null).length;

        badge.textContent = active;
        badge.hidden = container.hidden === false || active === 0;

        expandButton?.setAttribute(
            "aria-label",
            container.hidden && active
                ? `Expand (${active} more filters set)`
                : (container.hidden ? "Expand" : "Collapse")
        );
    }

    if (expandButton) {
        expandButton.setAttribute("aria-controls", container.id);
        expandButton.setAttribute("aria-expanded", "false");

        expandButton.addEventListener("click", () => {
            const opening = container.hidden;

            container.hidden = !opening;

            expandButton.classList.toggle("is-expanded", opening);
            expandButton.setAttribute("aria-expanded", String(opening));

            if (expandLabel) expandLabel.textContent = opening ? "Collapse" : "Expand";
            if (!opening) filters.forEach(filter => filter.closeMenu());

            updateBadge();
        });
    }

    updateBadge();
})();
