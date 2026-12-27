
/* ==================================================
   SHARED FILTER DROPDOWN COORDINATION
   ==================================================
   Keeps only one filter dropdown open at a time.
   Clicking or focusing another filter closes the others.
*/

const filterDropdowns = [
    {
        name: "genre",
        root: ".genre-selector",
        menu: "#genreMenu",
        button: "#genreButton",
        activeClass: "genre-active"
    },
    {
        name: "tags",
        root: ".tag-selector",
        menu: "#tagMenu",
        button: "#tagButton",
        activeClass: "tag-active"
    },
    {
        name: "year",
        root: ".year-selector",
        menu: "#yearMenu",
        button: "#yearButton",
        activeClass: "year-active"
    },
    {
        name: "status",
        root: ".status-selector",
        menu: "#statusMenu",
        button: "#statusButton",
        activeClass: "status-active"
    },

    {
    name: "format",
    root: ".format-selector",
    menu: "#formatMenu",
    button: "#formatButton",
    activeClass: "format-active"
    }
];

/*
   Close every dropdown except the one passed to this function.
   This is the single coordination point for all four selectors.
*/

function closeOtherFilterDropdowns(activeName) {
    filterDropdowns.forEach(filter => {
        if (filter.name === activeName) return;

        document.querySelector(filter.menu)?.classList.remove("show");
        document.querySelector(filter.button)?.classList.remove(
            filter.activeClass
        );
    });
}

/*
   Also coordinate immediately when the user interacts with another
   selector, including clicks on its input or dropdown options.
*/

document.addEventListener("pointerdown", event => {
    const target = event.target;

    if (!(target instanceof Element)) return;

    const activeFilter = filterDropdowns.find(filter =>
        target.closest(filter.root)
    );

    if (activeFilter) {
        closeOtherFilterDropdowns(activeFilter.name);
    } else {
        closeOtherFilterDropdowns(null);
    }
});


/* ==================================================
   1. GENRE SELECTOR: ELEMENTS AND STATE
   ==================================================
   Stores the Genre HTML elements and selected genres.
*/

const genreButton = document.getElementById("genreButton");
const genreMenu = document.getElementById("genreMenu");
const selectedGenresContainer = document.getElementById("selectedGenres");
const clearGenres = document.getElementById("clearGenres");
const genreInput = document.getElementById("genreInput");

// Other files (filters-apply.js) read the chosen filters through window.RecommendationFilters.
let selectedGenres = [];
window.RecommendationFilters = Object.assign(window.RecommendationFilters || {}, { genres: () => [...selectedGenres], addGenre: genre => addGenre(genre) });
const genreOptions = Array.from(
    genreMenu.querySelectorAll("[data-genre]")
);

/* ==================================================
   2. GENRE SELECTOR: SEARCH AND MATCHING
   ==================================================
   Finds a genre by exact name or a unique prefix.
   Example: "action" -> "Action".
*/

function findMatchingGenre(value) {
    const input = value.trim().toLowerCase();

    if (!input) return null;

    const exactMatch = genreOptions.find(
        option => option.dataset.genre?.toLowerCase() === input
    );

    if (exactMatch) return exactMatch.dataset.genre;

    const matches = genreOptions.filter(option =>
        option.dataset.genre?.toLowerCase().startsWith(input)
    );

    return matches.length === 1
        ? matches[0].dataset.genre
        : null;
}


/* ==================================================
   3. GENRE SELECTOR: ADD AND DISPLAY GENRES
   ==================================================
   Adds selected genres and renders removable chips.
*/

function addGenre(genre) {
    if (!genre || selectedGenres.includes(genre)) return;

    selectedGenres.push(genre);
    updateSelectedGenres();
}


function updateSelectedGenres() {
    if (!selectedGenresContainer) return;

    // Remove old chips but preserve the search input.
    selectedGenresContainer
        .querySelectorAll(".genre-tag")
        .forEach(tag => tag.remove());

    selectedGenres.forEach(genre => {
        const tag = document.createElement("span");
        tag.className = "genre-tag";

        const label = document.createElement("span");
        label.textContent = genre;

        const removeButton = document.createElement("button");
        removeButton.type = "button";
        removeButton.className = "genre-tag-remove";
        removeButton.textContent = "×";
        removeButton.setAttribute("aria-label", `Remove ${genre}`);

        // Remove just this genre.
        removeButton.addEventListener("click", event => {
            event.stopPropagation();

            selectedGenres = selectedGenres.filter(
                item => item !== genre
            );

            updateSelectedGenres();
            genreInput?.focus();
        });

        tag.append(label, removeButton);
        selectedGenresContainer.insertBefore(tag, genreInput);
    });

    if (genreInput) {
        genreInput.placeholder = selectedGenres.length
            ? "Selected Genres..."
            : "Any Genre";
    }

    updateGenreOptions();
}

// Update which options appear in the dropdown.
function updateGenreOptions() {
    const query = genreInput?.value.trim().toLowerCase() || "";

    genreOptions.forEach(option => {
        const genre = option.dataset.genre;

        if (!genre) return;

        const alreadySelected = selectedGenres.includes(genre);
        const matchesQuery = genre.toLowerCase().includes(query);

        option.hidden = alreadySelected || !matchesQuery;
    });
}
function openGenreMenu() {
    closeOtherFilterDropdowns("genre");

    genreMenu?.classList.add("show");
    genreButton?.classList.add("genre-active");
}


/* ==================================================
   4. GENRE SELECTOR: OPEN/CLOSE AND COORDINATION
   ==================================================
   Opening Genre closes Tags, Year, and Status.
   Clicking the input keeps Genre open while typing.
*/

if (genreButton && genreMenu) {
    genreButton.addEventListener("click", event => {
        // Let the remove and clear buttons handle their own clicks.
        if (
            event.target.closest(".genre-tag-remove") ||
            event.target.closest(".clear-genres")
        ) {
            return;
        }

        event.stopPropagation();

        // Clicking the input should keep the dropdown open.
        const shouldOpen = event.target === genreInput
            ? true
            : !genreMenu.classList.contains("show");

        if (shouldOpen) {
            openGenreMenu();
            genreInput?.focus();
        } else {
            genreMenu.classList.remove("show");
            genreButton.classList.remove("genre-active");
        }
    });
}


/* ==================================================
   5. GENRE SELECTOR: TYPING AND KEYBOARD
   ==================================================
   Typing filters the list.
   Enter selects a matching genre.
   Escape closes the dropdown.
*/

if (genreInput) {
    genreInput.addEventListener("input", () => {
        updateSelectedGenres();
        openGenreMenu();
    });

    genreInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();

            const genre = findMatchingGenre(genreInput.value);

            if (genre && !selectedGenres.includes(genre)) {
                addGenre(genre);
                genreInput.value = "";
                updateSelectedGenres();
                openGenreMenu();
            }
        }

        if (event.key === "Escape") {
            genreMenu?.classList.remove("show");
            genreButton?.classList.remove("genre-active");
        }
    });
}


/* ==================================================
   6. GENRE SELECTOR: CLICK AN OPTION
   ==================================================
   Clicking a dropdown option selects that genre.
*/

genreOptions.forEach(option => {
    option.addEventListener("click", event => {
        event.stopPropagation();

        addGenre(option.dataset.genre);

        if (genreInput) {
            genreInput.value = "";
        }

        updateSelectedGenres();
        openGenreMenu();
        genreInput?.focus();
    });
});


/* ==================================================
   7. GENRE SELECTOR: CLEAR ALL
   ==================================================
   Removes every selected genre.
*/

if (clearGenres) {
    clearGenres.addEventListener("click", event => {
        event.stopPropagation();

        selectedGenres = [];

        if (genreInput) {
            genreInput.value = "";
        }

        updateSelectedGenres();
        genreInput?.focus();
    });
}


/* ==================================================
   8. GENRE SELECTOR: CLICK OUTSIDE
   ==================================================
   Closes Genre when clicking somewhere else.
*/

document.addEventListener("click", event => {
    if (
        genreMenu &&
        genreButton &&
        !genreButton.contains(event.target) &&
        !genreMenu.contains(event.target)
    ) {
        genreMenu.classList.remove("show");
        genreButton.classList.remove("genre-active");
    }
});

// Render the initial Genre state.
updateSelectedGenres();


/* ==================================================
   9. TAG SELECTOR: ELEMENTS AND INITIALIZATION
   ==================================================
   Everything inside this IIFE belongs to Tags.
   Keeping it separate prevents its variables from
   colliding with the Genre selector's variables.
*/

(() => {
    const tagButton = document.getElementById("tagButton");
    const tagMenu = document.getElementById("tagMenu");
    const tagInput = document.getElementById("tagInput");
    const selectedTagsContainer = document.getElementById("selectedTags");
    const clearTags = document.getElementById("clearTags");

    if (
        !tagButton ||
        !tagMenu ||
        !tagInput ||
        !selectedTagsContainer ||
        !clearTags
    ) return;


    /* ==================================================
       10. TAG SELECTOR: TAG CATALOGUE
       ==================================================
       The available tags are listed here.
       Add or remove tag names in this array.
    */

    const allTags = [
        "A Cappella", "Abandoned Places", "Abilities",
        "Abuse", "Academy", "Acting", "Acrobatics",
        "Adult Cast", "Adventure", "Aerial Combat",
        "Afterlife", "Agriculture", "Alchemy",
        "Aliens", "Alternate Universe", "Amnesia",
        "Animals", "Anthropomorphic", "Apocalypse",
        "Archery", "Artificial Intelligence", "Artists",
        "Assassins", "Astronomy", "Athletics",
        "Audio Drama", "Autumn",

        "Band", "Battle Royale", "Beastkin", "Betrayal",
        "Bicycles", "Biological Weapons", "Body Swapping",
        "Bullying", "Butlers",

        "Calligraphy", "Camping", "Card Games",
        "Caregiving", "Cars", "Celebrities", "Childcare",
        "Childhood Friends", "Classical Music", "Clones",
        "Coastal Life", "College Life", "Comedy",
        "Coming of Age", "Conspiracy", "Cooking",
        "Cosplay", "Crime", "Crossdressing", "Curses",
        "Cyberpunk",

        "Dance", "Delinquents", "Demons", "Desert",
        "Detectives", "Disability", "Dragons", "Drama",
        "Dreams", "Dungeon Crawling",

        "Economics", "Educational", "Espionage",
        "Espers", "Ethics", "Exorcism",

        "Fairies", "Family", "Fantasy", "Fashion",
        "Female Protagonist", "Fencing", "Firefighters",
        "Fishing", "Food", "Football", "Foreign Worlds",
        "Found Family", "Friendship", "Full Moon",

        "Gambling", "Game Development", "Gaming",
        "Ghosts", "Giant Robots", "Gladiators",
        "Goblins", "Gods", "Gourmet", "Government",
        "Guns", "Gyaru",

        "Hackers", "Healing", "High Stakes",
        "Historical", "Holidays", "Horror",
        "Horse Racing", "Hospital", "Human Experimentation",
        "Hunting",

        "Idols", "Immortality", "Insects", "Inventions",
        "Investigations", "Isekai",

        "Journalism", "Judges", "Justice",

        "Kaiju", "Kendo", "Kidnapping", "Kingdoms",
        "Knights", "Kunoichi",

        "Laboratory", "Language Learning", "Law",
        "LGBTQ+ Themes", "Loneliness", "Lost Civilizations",

        "Magic", "Magical Girls", "Martial Arts",
        "Mafia", "Medicine", "Medieval", "Memory Loss",
        "Mermaids", "Mecha", "Military", "Monster Girls",
        "Monsters", "Motorcycles", "Music", "Musicians",
        "Mystery", "Mythology",

        "Nature", "Necromancy", "Ninja", "Nobility",
        "Noir", "Nurses",

        "Office Life", "Oiran", "Online Games",
        "Orphans", "Outdoor Activities",

        "Parody", "Parenthood", "Performing Arts",
        "Pets", "Philosophy", "Pirates", "Police",
        "Political Intrigue", "Post-Apocalyptic",
        "Pregnancy", "Prison", "Psychological",
        "Puppets",

        "Racing", "Reincarnation", "Revenge", "Robots",
        "Romance", "Royalty", "Rural Life",

        "Samurai", "School Clubs", "School Life",
        "Science", "Science Fiction", "Scientists",
        "Sculpture", "Sea Life", "Seinen Themes",
        "Shapeshifting", "Ships", "Shogi", "Showbiz",
        "Siblings", "Skateboarding", "Skiing",
        "Slapstick", "Soccer", "Social Issues",
        "Space", "Space Travel", "Spirits", "Sports",
        "Steampunk", "Strategy Games", "Street Racing",
        "Student Council", "Superpowers", "Supernatural",
        "Survival", "Suspense", "Swordplay",

        "Tactics", "Teaching", "Technology",
        "Tennis", "Time Loop", "Time Travel",
        "Tokusatsu", "Tournaments", "Tragedy",
        "Training", "Treasure Hunting", "Tsundere",

        "Underwater", "Urban Fantasy", "Urban Legends",

        "Vampires", "Video Games", "Virtual Reality",
        "Visual Arts", "Volleyball",

        "War", "Werewolves", "Wilderness",
        "Witchcraft", "Witches", "Workplace",
        "World Building", "Wrestling",

        "Yakuza", "Youkai", "Zombies"
    ];

    // Sort alphabetically and remove duplicates.
    const tags = [...new Set(allTags)].sort((a, b) =>
        a.localeCompare(b)
    );

    const selectedTags = new Set();
    window.RecommendationFilters = Object.assign(window.RecommendationFilters || {}, { tags: () => [...selectedTags] });


    /* ==================================================
       11. TAG SELECTOR: BUILD DROPDOWN OPTIONS
       ==================================================
       Creates the tag buttons from the catalogue above.
    */

    tagMenu.replaceChildren();

    tags.forEach(tag => {
        const option = document.createElement("button");
        option.type = "button";
        option.dataset.tag = tag;
        option.textContent = tag;

        option.addEventListener("click", event => {
            event.stopPropagation();
            addTag(tag);
        });

        tagMenu.appendChild(option);
    });

    const tagOptions = Array.from(tagMenu.querySelectorAll("button"));


    /* ==================================================
       12. TAG SELECTOR: ADD AND REMOVE TAGS
       ==================================================
       Stores selected tags and refreshes the selected chips.
    */

    function openTagMenu() {
        closeOtherFilterDropdowns("tags");

        tagMenu.classList.add("show");
        tagButton.classList.add("tag-active");
    }

    function addTag(tag) {
        if (!tags.includes(tag) || selectedTags.has(tag)) return;

        selectedTags.add(tag);
        tagInput.value = "";

        renderSelectedTags();
        filterTagOptions();
        openTagMenu();
        tagInput.focus();
    }

    function removeTag(tag) {
        selectedTags.delete(tag);
        renderSelectedTags();
        filterTagOptions();
        tagInput.focus();
    }


    /* ==================================================
       13. TAG SELECTOR: DISPLAY SELECTED TAG CHIPS
       ==================================================
       Each selected tag gets its own remove button.
    */

    function renderSelectedTags() {
        selectedTagsContainer
            .querySelectorAll(".tag-chip")
            .forEach(chip => chip.remove());

        selectedTags.forEach(tag => {
            const chip = document.createElement("span");
            chip.className = "tag-chip";

            const label = document.createElement("span");
            label.textContent = tag;

            const removeButton = document.createElement("button");
            removeButton.type = "button";
            removeButton.className = "tag-chip-remove";
            removeButton.textContent = "×";
            removeButton.setAttribute("aria-label", `Remove ${tag}`);

            removeButton.addEventListener("click", event => {
                event.stopPropagation();
                removeTag(tag);
            });

            chip.append(label, removeButton);
            selectedTagsContainer.insertBefore(chip, tagInput);
        });

        tagInput.placeholder = selectedTags.size
            ? "Selected Tags..."
            : "Any Tag";
    }


    /* ==================================================
       14. TAG SELECTOR: SEARCH AND FILTER
       ==================================================
       Hides tags that don't match the query or are
       already selected.
    */

    function filterTagOptions() {
        const query = tagInput.value.trim().toLowerCase();

        tagOptions.forEach(option => {
            const tag = option.dataset.tag;
            const matchesSearch = tag.toLowerCase().includes(query);
            const notSelected = !selectedTags.has(tag);

            option.hidden = !matchesSearch || !notSelected;
        });
    }

    function findMatchingTag(value) {
        const query = value.trim().toLowerCase();

        if (!query) return null;

        const exactMatch = tags.find(
            tag => tag.toLowerCase() === query
        );

        if (exactMatch) return exactMatch;

        const prefixMatches = tags.filter(
            tag => tag.toLowerCase().startsWith(query)
        );

        return prefixMatches.length === 1
            ? prefixMatches[0]
            : null;
    }


    /* ==================================================
       15. TAG SELECTOR: TYPING AND KEYBOARD
       ==================================================
       Typing filters tags.
       Enter selects a match.
       Escape closes Tags.
    */

    tagInput.addEventListener("input", () => {
        filterTagOptions();
        openTagMenu();
    });

    tagInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();

            const match = findMatchingTag(tagInput.value);

            if (match) {
                addTag(match);
            }
        }

        if (event.key === "Escape") {
            tagMenu.classList.remove("show");
            tagButton.classList.remove("tag-active");
        }
    });


    /* ==================================================
       16. TAG SELECTOR: OPEN/CLOSE AND COORDINATION
       ==================================================
       Opening Tags closes Genre, Year, and Status.
       Clicking the input keeps Tags open while typing.
    */

    tagButton.addEventListener("click", event => {
        // Let remove and clear buttons handle their own clicks.
        if (
            event.target.closest(".tag-chip-remove") ||
            event.target.closest(".clear-tags")
        ) {
            return;
        }

        event.stopPropagation();

        const shouldOpen = event.target === tagInput
            ? true
            : !tagMenu.classList.contains("show");

        if (shouldOpen) {
            openTagMenu();
            tagInput.focus();
        } else {
            tagMenu.classList.remove("show");
            tagButton.classList.remove("tag-active");
        }
    });


    /* ==================================================
       17. TAG SELECTOR: CLEAR ALL
       ==================================================
       Removes every selected tag without closing Tags.
    */

    clearTags.addEventListener("click", event => {
        event.stopPropagation();

        selectedTags.clear();
        tagInput.value = "";

        renderSelectedTags();
        filterTagOptions();

        tagInput.focus();
    });


    /* ==================================================
       18. TAG SELECTOR: CLICK OUTSIDE
       ==================================================
       Closes Tags when clicking outside both selectors.
    */

    document.addEventListener("click", event => {
        if (
            !tagButton.contains(event.target) &&
            !tagMenu.contains(event.target)
        ) {
            tagMenu.classList.remove("show");
            tagButton.classList.remove("tag-active");
        }
    });


    /* ==================================================
       19. TAG SELECTOR: INITIAL STATE
       ==================================================
       Renders selected chips and prepares the dropdown.
    */

    renderSelectedTags();
    filterTagOptions();
})();


/* ==================================================
   20. YEAR SELECTOR: ELEMENTS AND STATE
   ==================================================
   Only one year can be selected at a time.
*/

(() => {
    const yearButton = document.getElementById("yearButton");
    const yearMenu = document.getElementById("yearMenu");
    const yearInput = document.getElementById("yearInput");
    const selectedYearsContainer = document.getElementById("selectedYears");
    const clearYears = document.getElementById("clearYears");

    if (
        !yearButton ||
        !yearMenu ||
        !yearInput ||
        !selectedYearsContainer ||
        !clearYears
    ) return;

    let selectedYear = null;
    window.RecommendationFilters = Object.assign(window.RecommendationFilters || {}, { year: () => selectedYear });

    // Build years from 1940 through 2027, newest first.
    const years = Array.from(
        { length: 2027 - 1940 + 1 },
        (_, index) => String(2027 - index)
    );


    /* ==================================================
       21. YEAR SELECTOR: BUILD DROPDOWN
       ================================================== */

    yearMenu.replaceChildren();

    years.forEach(year => {
        const option = document.createElement("button");
        option.type = "button";
        option.dataset.year = year;
        option.textContent = year;

        option.addEventListener("click", event => {
            event.stopPropagation();
            selectYear(year);
        });

        yearMenu.appendChild(option);
    });

    const yearOptions = Array.from(yearMenu.querySelectorAll("button"));


    /* ==================================================
       22. YEAR SELECTOR: SEARCH AND MATCHING
       ================================================== */

    function findMatchingYear(value) {
        const query = value.trim();

        if (!/^\d{1,4}$/.test(query)) return null;

        // Exact year match.
        if (years.includes(query)) return query;

        // Allow a partial year only if it has one match.
        const matches = years.filter(year =>
            year.startsWith(query)
        );

        return matches.length === 1 ? matches[0] : null;
    }


    /* ==================================================
       23. YEAR SELECTOR: SELECT A YEAR
       ==================================================
       Selecting a new year replaces the previous year.
    */

    function selectYear(year) {
        selectedYear = year;

        renderSelectedYear();
        filterYearOptions();

        // A single-select dropdown closes after a selection.
        yearMenu.classList.remove("show");
        yearButton.classList.remove("year-active");
    }


    /* ==================================================
       24. YEAR SELECTOR: DISPLAY SELECTED YEAR
       ================================================== */

    function renderSelectedYear() {
        // Remove any old chip; Year is displayed directly in the input.
        selectedYearsContainer
            .querySelectorAll(".year-chip")
            .forEach(chip => chip.remove());

        yearInput.value = selectedYear === null ? "" : String(selectedYear);

        yearInput.placeholder = selectedYear !== null
            ? "Selected Year..."
            : "Any Year";

        // Show the clear button only when a year is selected.
        clearYears.style.display =
            selectedYear !== null ? "inline-flex" : "none";
    }


    /* ==================================================
       25. YEAR SELECTOR: FILTER OPTIONS
       ================================================== */

    function filterYearOptions() {
        // Do not use the displayed selection as a search query.
        const query =
            selectedYear !== null &&
            yearInput.value === String(selectedYear)
                ? ""
                : yearInput.value.toLowerCase().trim();

        yearOptions.forEach(option => {
            const year = option.dataset.year;

            // Hide the selected year and non-matching results.
            option.hidden =
                year === selectedYear ||
                !year.includes(query);
        });
    }

    function openYearMenu() {
        closeOtherFilterDropdowns("year");

        yearMenu.classList.add("show");
        yearButton.classList.add("year-active");

        filterYearOptions();
    }


    /* ==================================================
       26. YEAR SELECTOR: CLEAR SELECTION
       ================================================== */

    function clearSelectedYear() {
        selectedYear = null;
        yearInput.value = "";

        renderSelectedYear();
        filterYearOptions();
    }

    clearYears.addEventListener("click", event => {
        event.stopPropagation();

        clearSelectedYear();
        yearInput.focus();
    });


    /* ==================================================
       27. YEAR SELECTOR: TYPING AND KEYBOARD
       ================================================== */

    yearInput.addEventListener("input", () => {
        // Typing a replacement removes the previous selection.
        if (
            selectedYear !== null &&
            yearInput.value !== String(selectedYear)
        ) {
            selectedYear = null;
            renderSelectedYear();
        }

        filterYearOptions();
        openYearMenu();
    });

    yearInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();

            const match = findMatchingYear(yearInput.value);

            if (match) {
                selectYear(match);
            }
        }

        if (event.key === "Escape") {
            yearMenu.classList.remove("show");
            yearButton.classList.remove("year-active");
        }
    });


    /* ==================================================
       28. YEAR SELECTOR: OPEN/CLOSE AND COORDINATION
       ==================================================
       Opening Year closes Genre, Tags, and Status.
    */

    yearButton.addEventListener("click", event => {
        if (event.target.closest(".clear-years")) {
            return;
        }

        event.stopPropagation();

        const shouldOpen = event.target === yearInput
            ? true
            : !yearMenu.classList.contains("show");

        if (shouldOpen) {
            openYearMenu();
            yearInput.focus();

            // Select the current value so it can be replaced easily.
            if (selectedYear !== null) {
                yearInput.select();
            }
        } else {
            yearMenu.classList.remove("show");
            yearButton.classList.remove("year-active");
        }
    });


    /* ==================================================
       29. YEAR SELECTOR: CLICK OUTSIDE
       ================================================== */

    document.addEventListener("click", event => {
        if (
            !yearButton.contains(event.target) &&
            !yearMenu.contains(event.target)
        ) {
            yearMenu.classList.remove("show");
            yearButton.classList.remove("year-active");
        }
    });


    /* ==================================================
       30. YEAR SELECTOR: INITIAL STATE
       ================================================== */

    renderSelectedYear();
    filterYearOptions();
})();


// =========================================
// 31. STATUS SELECTOR ELEMENTS
// =========================================

(() => {
    const statusButton = document.getElementById("statusButton");
    const selectedStatusContainer = document.getElementById("selectedStatus");
    const clearStatusButton = document.getElementById("clearStatus");
    const statusMenu = document.getElementById("statusMenu");
    const statusInput = document.getElementById("statusInput");

    // Stop if the Status HTML is not present.
    if (
        !statusButton ||
        !selectedStatusContainer ||
        !clearStatusButton ||
        !statusMenu ||
        !statusInput
    ) {
        return;
    }

    // =========================================
    // 32. STATUS OPTIONS
    // =========================================

    const statusOptions = [
        "Finished",
        "Releasing",
        "Not Yet Released",
        "Cancelled"
    ];

    let selectedStatus = null;
    window.RecommendationFilters = Object.assign(window.RecommendationFilters || {}, { status: () => selectedStatus });


    // =========================================
    // 33. CREATE DROPDOWN OPTIONS
    // =========================================

    statusMenu.replaceChildren();

    statusOptions.forEach(status => {
        const option = document.createElement("button");

        option.type = "button";
        option.textContent = status;
        option.dataset.status = status;

        // Selecting an option sets the single selected status.
        option.addEventListener("click", event => {
            event.stopPropagation();
            selectStatus(status);
        });

        statusMenu.appendChild(option);
    });

    const statusOptionButtons = Array.from(
        statusMenu.querySelectorAll("button")
    );


    // =========================================
    // 34. OPEN STATUS DROPDOWN
    // =========================================

    function openStatusMenu() {
        closeOtherFilterDropdowns("status");

        statusMenu.classList.add("show");
        statusButton.classList.add("status-active");

        filterStatusOptions();
    }

    function closeStatusMenu() {
        statusMenu.classList.remove("show");
        statusButton.classList.remove("status-active");
    }


    // =========================================
    // 35. OPEN/CLOSE STATUS DROPDOWN
    // =========================================

    statusButton.addEventListener("click", event => {
        // Keep clicks on the clear button separate.
        if (event.target.closest("#clearStatus")) {
            return;
        }

        // Clicking the input opens the dropdown.
        if (event.target === statusInput) {
            openStatusMenu();
            statusInput.focus();

            // Select the current status so it can be replaced.
            if (
                selectedStatus !== null &&
                statusInput.value === selectedStatus
            ) {
                statusInput.select();
            }

            return;
        }

        if (statusMenu.classList.contains("show")) {
            closeStatusMenu();
        } else {
            openStatusMenu();
            statusInput.focus();
        }
    });


    // =========================================
    // 36. FILTER STATUS OPTIONS
    // =========================================

    function filterStatusOptions() {
        // Ignore the displayed selection when opening the menu.
        const query =
            selectedStatus !== null &&
            statusInput.value === selectedStatus
                ? ""
                : statusInput.value.trim().toLowerCase();

        statusOptionButtons.forEach(option => {
            const status = option.dataset.status.toLowerCase();

            option.hidden = !status.includes(query);
        });
    }

    statusInput.addEventListener("input", () => {
        // Typing a replacement removes the previous selection.
        if (
            selectedStatus !== null &&
            statusInput.value !== selectedStatus
        ) {
            selectedStatus = null;
            renderSelectedStatus();
        }

        openStatusMenu();
        filterStatusOptions();
    });


    // =========================================
    // 37. SELECT A STATUS
    // =========================================

    function selectStatus(status) {
        selectedStatus = status;

        renderSelectedStatus();
        filterStatusOptions();

        // A single-select dropdown closes after a selection.
        closeStatusMenu();
    }


    // =========================================
    // 38. RENDER SELECTED STATUS
    // =========================================

    function renderSelectedStatus() {
        // Display the selected status directly in the input.
        // No separate chip is needed for a single selection.
        statusInput.value = selectedStatus || "";

        // Show the clear button only when a status is selected.
        clearStatusButton.style.display =
            selectedStatus ? "inline-flex" : "none";

        // Update the placeholder.
        statusInput.placeholder = selectedStatus
            ? "Selected status..."
            : "Any Status";
    }


    // =========================================
    // 39. CLEAR SELECTED STATUS
    // =========================================

    function clearSelectedStatus() {
        selectedStatus = null;

        renderSelectedStatus();
        filterStatusOptions();
        closeStatusMenu();
    }

    clearStatusButton.addEventListener("click", event => {
        event.stopPropagation();
        clearSelectedStatus();
    });


    // =========================================
    // 40. KEYBOARD CONTROLS
    // =========================================

    statusInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();

            const visibleOptions = statusOptionButtons.filter(
                option => !option.hidden
            );

            if (visibleOptions.length === 1) {
                selectStatus(visibleOptions[0].dataset.status);
            }
        }

        if (event.key === "Escape") {
            closeStatusMenu();
            statusInput.blur();
        }
    });


    // =========================================
    // 41. CLOSE WHEN CLICKING OUTSIDE
    // =========================================

    document.addEventListener("click", event => {
        if (!event.target.closest(".status-selector")) {
            closeStatusMenu();
        }
    });


    // =========================================
    // 42. INITIAL STATE
    // =========================================

    renderSelectedStatus();
    filterStatusOptions();
})();

/* =========================
   FORMAT FILTER
========================= */

(() => {
    const formatButton = document.getElementById("formatButton");
    const formatInput = document.getElementById("formatInput");
    const clearFormatButton = document.getElementById("clearFormat");
    const formatMenu = document.getElementById("formatMenu");

    if (!formatButton || !formatInput || !clearFormatButton || !formatMenu) {
        console.error("Format filter elements are missing from recommendation.html");
        return;
    }

    const formats = ["TV", "Movie", "Special", "OVA", "ONA", "Music"];
    let selectedFormat = null;
    window.RecommendationFilters = Object.assign(window.RecommendationFilters || {}, { format: () => selectedFormat });

    // Build dropdown options.
    formatMenu.replaceChildren();

    formats.forEach(format => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "format-option";
        option.dataset.value = format;
        option.textContent = format;

        option.addEventListener("click", event => {
            event.stopPropagation();
            selectFormat(format);
        });

        formatMenu.appendChild(option);
    });

    const formatOptions = Array.from(formatMenu.querySelectorAll("button"));

    function openFormatMenu() {
        closeOtherFilterDropdowns("format");

        formatMenu.classList.add("show");
        formatButton.classList.add("format-active");
        formatButton.setAttribute("aria-expanded", "true");

        filterFormatOptions();
    }

    function closeFormatMenu() {
        formatMenu.classList.remove("show");
        formatButton.classList.remove("format-active");
        formatButton.setAttribute("aria-expanded", "false");
    }

    function renderSelectedFormat() {
        formatInput.value = selectedFormat || "";

        formatInput.placeholder = selectedFormat
            ? "Selected Format..."
            : "Any Format";

        clearFormatButton.style.display = selectedFormat
            ? "inline-flex"
            : "none";
    }

    function filterFormatOptions() {
        const query =
            selectedFormat !== null && formatInput.value === selectedFormat
                ? ""
                : formatInput.value.trim().toLowerCase();

        formatOptions.forEach(option => {
            const format = option.dataset.value;

            option.hidden =
                format === selectedFormat ||
                !format.toLowerCase().includes(query);
        });
    }

    function selectFormat(format) {
        selectedFormat = format;

        renderSelectedFormat();
        filterFormatOptions();
        closeFormatMenu();
    }

    function clearSelectedFormat() {
        selectedFormat = null;

        renderSelectedFormat();
        filterFormatOptions();
        closeFormatMenu();
    }

    formatButton.addEventListener("click", event => {
        if (event.target.closest("#clearFormat")) return;

        event.stopPropagation();

        if (event.target === formatInput) {
            openFormatMenu();

            if (selectedFormat !== null) {
                formatInput.select();
            }

            return;
        }

        if (formatMenu.classList.contains("show")) {
            closeFormatMenu();
        } else {
            openFormatMenu();
            formatInput.focus();
        }
    });

    formatInput.addEventListener("focus", openFormatMenu);

    formatInput.addEventListener("input", () => {
        if (selectedFormat !== null && formatInput.value !== selectedFormat) {
            selectedFormat = null;
            clearFormatButton.style.display = "none";
        }

        filterFormatOptions();
        openFormatMenu();
    });

    formatInput.addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();

            const query = formatInput.value.trim().toLowerCase();

            const match = formats.find(format =>
                format.toLowerCase() === query
            );

            if (match) {
                selectFormat(match);
            }
        }

        if (event.key === "Escape") {
            closeFormatMenu();
            formatInput.blur();
        }
    });

    clearFormatButton.addEventListener("click", event => {
        event.stopPropagation();
        clearSelectedFormat();
        formatInput.focus();
    });

    // Close Format when clicking outside its selector.
    document.addEventListener("click", event => {
        const formatSelector = formatButton.closest(".format-selector");

        if (formatSelector && !formatSelector.contains(event.target)) {
            closeFormatMenu();
        }
    });

    renderSelectedFormat();
    filterFormatOptions();
})();
/* =========================================
   GLOBAL FILTER ACTIONS
   ========================================= */
const resetFiltersBtn = document.getElementById("resetFilters");

if (resetFiltersBtn) {
    resetFiltersBtn.addEventListener("click", () => {
        // Trigger all existing clear functions at once
        document.getElementById("clearGenres")?.click();
        document.getElementById("clearTags")?.click();
        document.getElementById("clearYears")?.click();
        document.getElementById("clearStatus")?.click();
        document.getElementById("clearFormat")?.click();
    });
}

// Apply lives in filters-apply.js, which reads all the filters and shows the results.