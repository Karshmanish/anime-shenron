/* ==================================================
   ANIME-SHENRON SURPRISE BUTTON
   ==================================================
   The shuffle button beside the search bar. One press opens the details
   of a random anime from the Underrated list (underrated.js), chosen
   from the LEAST popular part of that list, so it is a real find.

   How it chooses:
     1. Takes the Underrated list (the same one the Underrated row shows:
        good scores, few users, first seasons only, nothing already in the
        user's library or history).
     2. Keeps the least popular quarter of it (at least MIN_CHOICES anime,
        measured by how many AniList users have it on a list).
     3. Picks one of those at random, and not one that was already shown
        since this page opened. Anything opened also goes to History, so
        it stays out of later surprises.

   Needs on the page, loaded before a press (the order does not matter):
     utils.js, api.js, underrated.js, details.js
   The button is <button class="surprise-button" id="surpriseButton">
   inside the search bar; its look is in style.css section 4.
*/

(() => {
    "use strict";

    const button = document.getElementById("surpriseButton");

    if (!button) return;


    /* ==================================================
       1. SETTINGS
    ================================================== */

    // The part of the list to draw from, least popular first.
    const LEAST_POPULAR_SHARE = 0.25;
    const MIN_CHOICES = 8;

    const ERROR_TEXT = "Could not find a surprise. Try again in a moment.";
    const ERROR_SHOWN_MS = 2500;

    const DEFAULT_TITLE = button.title || "Surprise me";

    // Shown already since this page opened (so a press never repeats).
    const shown = new Set();

    let busy = false;
    let errorTimer = null;


    /* ==================================================
       2. THE CHOICE
    ================================================== */

    /* One random anime from the least popular part of the list, or null. */
    function choose(list) {
        if (!list.length) return null;

        // The least popular part is fixed from the whole list, so it does
        // not drift toward popular anime as the surprises get used up.
        const leastPopular = [...list]
            .sort((a, b) => (a.popularity ?? Infinity) - (b.popularity ?? Infinity))
            .slice(0, Math.min(list.length, Math.max(MIN_CHOICES, Math.ceil(list.length * LEAST_POPULAR_SHARE))));

        let fresh = leastPopular.filter(anime => !shown.has(anime.id));

        // All of them were shown once: start over.
        if (!fresh.length) {
            leastPopular.forEach(anime => shown.delete(anime.id));
            fresh = leastPopular;
        }

        return fresh[Math.floor(Math.random() * fresh.length)];
    }


    /* ==================================================
       3. THE BUTTON
    ================================================== */

    function setBusy(value) {
        busy = value;
        button.classList.toggle("is-loading", value);

        if (value) button.setAttribute("aria-busy", "true");
        else button.removeAttribute("aria-busy");
    }

    function showError() {
        clearTimeout(errorTimer);

        button.classList.add("is-error");
        button.title = ERROR_TEXT;
        button.setAttribute("aria-label", ERROR_TEXT);

        errorTimer = setTimeout(() => {
            button.classList.remove("is-error");
            button.title = DEFAULT_TITLE;
            button.setAttribute("aria-label", "Surprise me: open a random underrated anime");
        }, ERROR_SHOWN_MS);
    }

    async function surprise() {
        if (busy) return;

        setBusy(true);

        try {
            if (typeof window.fetchUnderratedAnime !== "function") {
                throw new Error("surprise.js needs underrated.js loaded on this page.");
            }

            if (!window.AnimeDetails) {
                throw new Error("surprise.js needs details.js loaded on this page.");
            }

            // The first press on a visit may take a few seconds (the list is
            // fetched); afterwards it is kept for a day and instant.
            const pick = choose(await window.fetchUnderratedAnime());

            if (!pick) throw new Error("The Underrated list is empty.");

            shown.add(pick.id);

            window.AnimeDetails.open(pick.id, button);
        } catch (error) {
            console.error("Surprise failed:", error);
            showError();
        } finally {
            setBusy(false);
        }
    }

    button.addEventListener("click", surprise);

    window.AnimeSurprise = { choose };
})();
