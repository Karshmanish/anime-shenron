/* ==================================================
   SCROLL HINT FOR TAB BARS
   ==================================================
   A tab bar with more tabs than fit scrolls sideways, but nothing showed that.
   This fades the edge that still has more to scroll to, and keeps the selected tab
   in view. Works for bars added later (the pop-up builds its own) and needs no
   changes to the pages. Add a selector to BARS to cover another bar.

   Self-contained: it also adds its small stylesheet.
*/
(() => {
    "use strict";

    const BARS = ".ap-tabs, .discover-tabs, .ad-tabs, .library-nav";
    const TABS = ".ap-tabs a, .discover-tab, .ad-tab, .library-nav-link";
    const ACTIVE = '[aria-selected="true"], [aria-current="page"], .is-on';
    const FADE = 36;                                           // px

    const style = document.createElement("style");

    /* The fade is two soft overlays in the bar's own background colour, stuck to its left and
       right edges. They take no room (negative margins) and keep the bar opaque, so nothing
       scrolling underneath a sticky bar shows through. */
    style.textContent = `
        .scroll-hint { --hint-bg: var(--bg); --hint-gap: 0px; }
        .discover-tabs.scroll-hint, .library-nav.scroll-hint, .ad-tabs.scroll-hint { --hint-bg: var(--surface); }
        .scroll-hint::before, .scroll-hint::after {
            content: "";
            position: sticky;
            z-index: 2;
            flex: none;
            align-self: stretch;
            width: ${FADE}px;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.2s ease;
        }
        .scroll-hint::before { left: 0; margin-right: calc(-${FADE}px - var(--hint-gap)); background: linear-gradient(90deg, var(--hint-bg), transparent); }
        .scroll-hint::after { right: 0; margin-left: calc(-${FADE}px - var(--hint-gap)); background: linear-gradient(270deg, var(--hint-bg), transparent); }
        .scroll-hint.has-more-left::before, .scroll-hint.has-more-right::after { opacity: 1; }
    `;
    document.head.appendChild(style);

    function update(bar) {
        const room = bar.scrollWidth - bar.clientWidth;

        bar.classList.toggle("has-more-left", bar.scrollLeft > 4);
        bar.classList.toggle("has-more-right", room - bar.scrollLeft > 4);
    }

    /* Scrolls only the bar (never the page) so the tab is in the middle. */
    function center(bar, tab, smooth) {
        if (!tab || bar.scrollWidth <= bar.clientWidth) return;

        const left = tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2;

        bar.scrollTo({ left: Math.max(0, left), behavior: smooth ? "smooth" : "auto" });
    }

    function setup(bar) {
        if (bar.dataset.scrollHint) return;

        bar.dataset.scrollHint = "1";
        bar.classList.add("scroll-hint");
        bar.style.setProperty("--hint-gap", (parseFloat(getComputedStyle(bar).columnGap) || 0) + "px");

        bar.addEventListener("scroll", () => update(bar), { passive: true });
        new ResizeObserver(() => update(bar)).observe(bar);

        // tabs added or the selected one changing (the full page highlights as you scroll)
        let waiting = false;

        new MutationObserver(() => {
            update(bar);

            if (waiting) return;

            waiting = true;
            requestAnimationFrame(() => {
                waiting = false;
                center(bar, bar.querySelector(ACTIVE), true);
            });
        }).observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-selected", "aria-current"] });

        requestAnimationFrame(() => { update(bar); center(bar, bar.querySelector(ACTIVE), false); });
    }

    document.querySelectorAll(BARS).forEach(setup);

    new MutationObserver(mutations => {
        for (const mutation of mutations) {
            mutation.addedNodes.forEach(node => {
                if (node.nodeType !== 1) return;
                if (node.matches(BARS)) setup(node);
                node.querySelectorAll(BARS).forEach(setup);
            });
        }
    }).observe(document.body, { childList: true, subtree: true });

    // a tapped tab moves to the middle, so the next one is visible
    document.addEventListener("click", event => {
        const tab = event.target.closest(TABS);

        if (tab) center(tab.closest(BARS), tab, true);
    });
})();
