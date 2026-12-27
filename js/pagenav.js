/* ==================================================
   ANIME-SHENRON PAGE TABS
   ==================================================
   Works with the two tabs under the navbar (Home and
   Discover, markup in each page, look in style.css section 6).

   What it does:
     1. Makes sure the tab for the page you are on is the marked one, even
        if a page's markup forgot (aria-current on the link, data-current on
        the bar). The markup already says it, so this is only a safety net.
     2. Loads the OTHER page ahead of the click, so the switch feels
        instant: when the pointer reaches its tab, when it is focused or
        touched, and once the browser is idle after this page has loaded.
        Only the page's HTML is fetched ahead, a few kilobytes.

   Needs nothing else:
     <script src="pagenav.js"></script>
*/

(() => {
    "use strict";

    const bar = document.querySelector(".page-navigation");

    if (!bar) return;

    const tabs = [...bar.querySelectorAll("a.page-option")];

    if (!tabs.length) return;


    /* ==================================================
       1. WHICH TAB IS THE CURRENT PAGE
    ================================================== */

    const fileOf = url => new URL(url, window.location.href).pathname.split("/").pop() || "index.html";

    const here = fileOf(window.location.href);
    const current = tabs.find(tab => fileOf(tab.href) === here) || null;

    tabs.forEach(tab => {
        if (tab === current) tab.setAttribute("aria-current", "page");
        else tab.removeAttribute("aria-current");
    });

    bar.dataset.current = current?.dataset.page || "none";


    /* ==================================================
       2. LOAD THE OTHER PAGE AHEAD OF THE CLICK
    ================================================== */

    const others = tabs.filter(tab => tab !== current);
    const asked = new Set();

    function prefetch(url) {
        if (asked.has(url)) return;

        asked.add(url);

        const link = document.createElement("link");

        link.rel = "prefetch";
        link.as = "document";
        link.href = url;

        document.head.append(link);
    }

    others.forEach(tab => {
        ["pointerenter", "focus", "touchstart"].forEach(type => {
            tab.addEventListener(type, () => prefetch(tab.href), { once: true, passive: true });
        });
    });

    // Once this page has settled, the browser is idle: fetch the other tab's page.
    function whenIdle(task) {
        if ("requestIdleCallback" in window) window.requestIdleCallback(task, { timeout: 4000 });
        else setTimeout(task, 1500);
    }

    function prefetchOthersWhenSettled() {
        whenIdle(() => others.forEach(tab => prefetch(tab.href)));
    }

    if (document.readyState === "complete") prefetchOthersWhenSettled();
    else window.addEventListener("load", prefetchOthersWhenSettled, { once: true });
})();
