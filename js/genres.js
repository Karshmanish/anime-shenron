/* ==================================================
   ANIME-SHENRON GENRE ROW
   ==================================================
   The row of genre buttons under the hero on index.html. Each one is a
   real link to the recommendation page with that genre already chosen
   and applied (recommendation.html?genre=Ecchi, handled in
   filters-apply.js).

   Arrow buttons at the two ends scroll the row; an arrow only shows while
   there is more to scroll to, and the row fades out at an edge that has
   more behind it. On a touch screen the row is simply swiped.

   Needs the empty container on the page:
     <nav class="genre-strip" id="genreStrip" aria-label="Browse by genre"></nav>
   and genres.css. Nothing else.
*/

(() => {
    "use strict";

    const strip = document.getElementById("genreStrip");

    if (!strip) return;


    /* ==================================================
       1. SETTINGS
    ================================================== */

    // AniList's genres (the adult one is left out), in alphabetical order.
    const GENRES = [
        "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror",
        "Mahou Shoujo", "Mecha", "Music", "Mystery", "Psychological", "Romance",
        "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller"
    ];

    // Where a genre leads. To use another page, change only this line.
    const RESULTS_PAGE = "recommendation.html";

    // How much of the visible width one arrow press scrolls.
    const SCROLL_SHARE = 0.7;

    // Fading edges (pixels) and the distance from an end that counts as "at the end".
    const FADE_SIZE = 48;
    const EDGE_TOLERANCE = 2;


    /* ==================================================
       2. BUILD THE ROW
    ================================================== */

    const ARROW_ICONS = {
        previous: '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="15 5 8 12 15 19"/></svg>',
        next: '<svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="9 5 16 12 9 19"/></svg>'
    };

    function createArrow(direction) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = `genre-strip-arrow genre-strip-${direction}`;
        button.setAttribute("aria-label", direction === "previous" ? "Scroll genres left" : "Scroll genres right");
        button.innerHTML = ARROW_ICONS[direction];

        return button;
    }

    const previousButton = createArrow("previous");
    const nextButton = createArrow("next");

    const list = document.createElement("ul");

    list.className = "genre-strip-list";

    GENRES.forEach(genre => {
        const item = document.createElement("li");
        const link = document.createElement("a");

        link.className = "genre-pill";
        link.href = `${RESULTS_PAGE}?genre=${encodeURIComponent(genre)}`;
        link.textContent = genre;

        item.append(link);
        list.append(item);
    });

    strip.replaceChildren(previousButton, list, nextButton);


    /* ==================================================
       3. ARROWS AND FADING EDGES
    ================================================== */

    function updateEdges() {
        const hiddenOnLeft = list.scrollLeft;
        const hiddenOnRight = list.scrollWidth - list.clientWidth - list.scrollLeft;

        const moreOnLeft = hiddenOnLeft > EDGE_TOLERANCE;
        const moreOnRight = hiddenOnRight > EDGE_TOLERANCE;

        // A button that does nothing is taken out of the way (and out of Tab).
        previousButton.hidden = !moreOnLeft;
        nextButton.hidden = !moreOnRight;

        list.style.setProperty("--fade-left", moreOnLeft ? `${FADE_SIZE}px` : "0px");
        list.style.setProperty("--fade-right", moreOnRight ? `${FADE_SIZE}px` : "0px");
    }

    function scrollList(direction) {
        list.scrollBy({
            left: direction * list.clientWidth * SCROLL_SHARE,
            behavior: "smooth"
        });
    }

    previousButton.addEventListener("click", () => scrollList(-1));
    nextButton.addEventListener("click", () => scrollList(1));

    list.addEventListener("scroll", updateEdges, { passive: true });

    if ("ResizeObserver" in window) new ResizeObserver(updateEdges).observe(list);
    else window.addEventListener("resize", updateEdges);

    updateEdges();
})();
