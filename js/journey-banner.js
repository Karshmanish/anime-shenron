/* ==================================================
   ANIME-SHENRON START HERE BANNER
   ==================================================
   A slim bar on the home page, above the hero, that always points to the
   Start here path, whatever is in the user's list. What it says follows
   how far along the user is:
     - nothing watched yet: "New to anime? Follow the Start here path"
     - part way:            "Continue your journey: 4 of 15 watched. Up next: ..."
     - finished:            "You finished the Start here path" (and a link to
                            the discovery modes)
   The user can close it (remembered in this browser); the "Start here"
   link in the sidebar is always there.

   Needs: library.js and journey-data.js loaded first, and journey.css.
   Load on index.html:
     <script src="journey-banner.js"></script>
*/

(() => {
    "use strict";

    const DISMISSED_KEY = "animeShenronJourneyBannerClosed";
    const TRACK_KEY = "animeShenronJourneyTrack";   // the direction chosen on the Start here page
    const JOURNEY_PAGE = "journey.html";
    const AFTER_PAGE = "recommendation.html";

    const hero = document.querySelector(".hero-carousel");

    if (!hero || !window.AnimeLibrary) return;

    let banner = null;


    /* ==================================================
       1. WHERE THE USER IS ON THE PATH
    ================================================== */

    /* The steps in order, for the direction the user chose (the first one by default). */
    function pathSteps() {
        const data = window.AnimeJourney;

        if (!data) return [];

        let saved = null;

        try {
            saved = localStorage.getItem(TRACK_KEY);
        } catch {
            // The first direction is used.
        }

        return data.stages.flatMap(stage => {
            if (!stage.tracks) return stage.steps;

            return (stage.tracks.find(track => track.id === saved) || stage.tracks[0])?.steps || [];
        });
    }

    function progress() {
        const steps = pathSteps();
        const status = step => AnimeLibrary.get(step.id)?.status;

        return {
            total: steps.length,
            done: steps.filter(step => status(step) === "COMPLETED").length,
            next: steps.find(step => status(step) !== "COMPLETED" && status(step) !== "DROPPED") || null
        };
    }

    /* The words and the button for where the user is. */
    function messageFor({ total, done, next }) {
        if (!total || done === 0) {
            return {
                html: "New to anime? Follow the <strong>Start here</strong> path: the best ones to watch, in the best order.",
                label: "Start here",
                href: JOURNEY_PAGE
            };
        }

        if (!next) {
            return {
                html: "You finished the <strong>Start here</strong> path. Ready for more?",
                label: "Discovery modes",
                href: AFTER_PAGE
            };
        }

        return {
            html: `<strong>Continue your journey:</strong> ${done} of ${total} watched. Up next: <strong></strong>`,
            title: next.title,
            label: "Continue",
            href: JOURNEY_PAGE
        };
    }


    /* ==================================================
       2. THE BAR
    ================================================== */

    function dismissed() {
        try {
            return localStorage.getItem(DISMISSED_KEY) === "1";
        } catch {
            return false;
        }
    }

    function build() {
        const element = document.createElement("div");

        element.className = "journey-banner";
        element.setAttribute("role", "region");
        element.setAttribute("aria-label", "Start here");

        element.innerHTML = `
            <p class="journey-banner-text"></p>
            <a class="journey-banner-link" href="${JOURNEY_PAGE}"></a>
            <button class="journey-banner-close" type="button" aria-label="Close this message">
                <svg viewBox="0 0 24 24" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
            </button>
        `;

        element.querySelector(".journey-banner-close").addEventListener("click", () => {
            try {
                localStorage.setItem(DISMISSED_KEY, "1");
            } catch {
                // It is closed until the page is reloaded.
            }

            update();
        });

        return element;
    }

    /* Shows, words and hides the bar to match the user's progress and choice. */
    function update() {
        if (dismissed()) {
            banner?.remove();
            banner = null;

            return;
        }

        if (!banner) {
            banner = build();
            hero.before(banner);
        }

        const message = messageFor(progress());
        const text = banner.querySelector(".journey-banner-text");
        const link = banner.querySelector(".journey-banner-link");

        text.innerHTML = message.html;

        // The anime's name is put in as text, never as markup.
        if (message.title) text.querySelector("strong:last-of-type").textContent = message.title;

        link.textContent = message.label;
        link.href = message.href;
    }

    document.addEventListener("animeshenron:library-changed", update);

    // The direction was changed on the Start here page in another tab.
    window.addEventListener("storage", event => {
        if (event.key === TRACK_KEY) update();
    });

    update();
})();
