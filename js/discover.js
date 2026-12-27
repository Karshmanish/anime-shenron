/* ==================================================
   ANIME-SHENRON DISCOVER BUTTONS
   ==================================================
   The home page shows one "Discover" section instead of five stacked rows.
   The buttons above it (Underrated, Seasonal, Popular, Fan Favorites,
   Top Rated) choose which list is shown; the other lists stay closed.

   - A list is only fetched from AniList when its button is first pressed.
     row.js starts the open list itself, and leaves the closed ones waiting
     (it stores a start function on the row as row.startRow).
   - The button the user pressed last is remembered, and opens first next time.
   - Arrow keys move between the buttons.

   Load before row.js:
     <script src="discover.js"></script>
   The order of the five lists in index.html must match the order of
   animeSections in row.js.
*/

(() => {
    "use strict";

    const tabs = [...document.querySelectorAll("[data-discover]")];
    const panels = tabs.map((tab, index) => document.getElementById(`discoverPanel${index}`));

    if (!tabs.length || panels.some(panel => !panel)) return;

    const STORAGE_KEY = "animeShenronDiscoverTab";

    function savedIndex() {
        try {
            const index = Number(localStorage.getItem(STORAGE_KEY));

            return Number.isInteger(index) && index >= 0 && index < tabs.length ? index : 0;
        } catch (error) {
            return 0;     // storage blocked: start with the first list
        }
    }

    function show(index, { save = true, focus = false } = {}) {
        tabs.forEach((tab, i) => {
            const open = i === index;

            tab.setAttribute("aria-selected", String(open));
            tab.tabIndex = open ? 0 : -1;
            panels[i].hidden = !open;
        });

        // First time this list is opened: start loading it.
        const row = panels[index].querySelector(".anime-row");

        if (row && row.startRow) {
            const start = row.startRow;

            row.startRow = null;
            start();
        }

        if (save) {
            try {
                localStorage.setItem(STORAGE_KEY, String(index));
            } catch (error) {
                // Not remembered, nothing else is affected.
            }
        }

        if (focus) tabs[index].focus();
    }

    tabs.forEach((tab, index) => tab.addEventListener("click", () => show(index)));

    tabs[0].parentElement.addEventListener("keydown", event => {
        const current = tabs.findIndex(tab => tab.getAttribute("aria-selected") === "true");
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];

        if (!step) return;

        event.preventDefault();
        show((current + step + tabs.length) % tabs.length, { focus: true });
    });

    // Before row.js runs, so it starts the right list and leaves the rest waiting.
    show(savedIndex(), { save: false });
})();
