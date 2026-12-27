/* ==================================================
   ANIME-SHENRON SIDEBAR LINKS
   ==================================================
   Fills the slide-out menu with real links and marks the page you are on.
   One list here serves every page, so adding a menu item later is a
   one-line change (add it to LINKS).

   Needs the sidebar markup the pages already have:
     <aside class="sidebar" id="sidebar"> ... <ul></ul> ... </aside>
   and, after app.js (which opens and closes the menu):
     <link rel="stylesheet" href="sidebar.css">
     <script src="sidebar.js"></script>
*/

(() => {
    "use strict";

    const list = document.querySelector("#sidebar ul");

    if (!list) return;

    // browse.html shows Trending, Schedule, History, My Library and
    // Watchlist, chosen by ?view=...
    const LINKS = [
        { label: "Home", href: "index.html" },
        { label: "Start here", href: "journey.html" },
        { label: "Trending", href: "browse.html?view=trending", view: "trending" },
        { label: "Schedule", href: "browse.html?view=schedule", view: "schedule" },
        { label: "History", href: "browse.html?view=history", view: "history" },
        {
            label: "My Library",
            group: [
                { label: "All saved", href: "browse.html?view=library", view: "library" },
                { label: "Watchlist", href: "browse.html?view=watchlist", view: "watchlist" },
                { label: "Liked", href: "browse.html?view=liked", view: "liked" },
                { label: "Not interested", href: "browse.html?view=hidden", view: "hidden" }
            ]
        }
    ];

    const page = window.location.pathname.split("/").pop() || "index.html";
    const view = new URLSearchParams(window.location.search).get("view") || "trending";

    function isCurrent(link) {
        return link.view
            ? page === "browse.html" && link.view === view
            : page === link.href;
    }

    function linkItem(link) {
        const item = document.createElement("li");
        const anchor = document.createElement("a");

        anchor.href = link.href;
        anchor.textContent = link.label;

        if (isCurrent(link)) anchor.setAttribute("aria-current", "page");

        item.append(anchor);

        return item;
    }

    /* A group is a button that opens and closes a short sub-list.
       It starts open when you are on one of its pages. */
    function groupItem(link, index) {
        const item = document.createElement("li");
        const toggle = document.createElement("button");
        const sub = document.createElement("ul");
        const open = link.group.some(isCurrent);

        item.className = "sidebar-group";
        sub.className = "sidebar-sub";
        sub.id = `sidebar-sub-${index}`;
        sub.append(...link.group.map(linkItem));

        toggle.type = "button";
        toggle.className = "sidebar-group-toggle";
        toggle.textContent = link.label;
        toggle.setAttribute("aria-controls", sub.id);
        toggle.setAttribute("aria-expanded", String(open));

        item.classList.toggle("is-open", open);
        item.classList.toggle("has-current", open);

        toggle.addEventListener("click", () => {
            const nowOpen = item.classList.toggle("is-open");

            toggle.setAttribute("aria-expanded", String(nowOpen));
        });

        item.append(toggle, sub);

        return item;
    }

    list.replaceChildren(...LINKS.map((link, index) => link.group ? groupItem(link, index) : linkItem(link)));
})();
