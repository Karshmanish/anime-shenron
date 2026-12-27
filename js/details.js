/* ==================================================
   ANIME-SHENRON UNIVERSAL DETAILS DIALOG
   ==================================================
   Works on ANY page. The dialog builds itself, so pages
   do not need any modal HTML.

   Setup on a page:
     <link rel="stylesheet" href="details.css">
     <script src="utils.js"></script>
     <script src="api.js"></script>
     <script src="details.js"></script>

   Open it either way:
     1. Add data-open-details="<AniList ID>" to any button
        or element (cards, hero buttons, library items...).
     2. Call AnimeDetails.open(animeId) from JavaScript.

   Add to List:
     The button fires a cancelable "animeshenron:add-to-list"
     event. library-bridge.js listens for it, saves the anime,
     calls event.preventDefault() and then AnimeDetails.setStatus(...).
     If nothing handles the event, the dialog says the library is
     not connected.

   Events and helpers for other scripts:
     "animeshenron:details-loading"  fired when the dialog starts loading an
                                     anime (the previous one is going away)
     "animeshenron:details-opened"   fired each time an anime has
                                     finished loading in the dialog.
                                     event.detail = { id, title, image }
     AnimeDetails.setStatus(text)    the line under the button
     AnimeDetails.setAddLabel(text)  the text on the button
                                     (empty text = "Add to list")
*/

(() => {
    "use strict";

    /* ==================================================
       1. SETTINGS
    ================================================== */

    /* WHAT THE POP-UP SHOWS
       The pop-up is the quick look; the full anime page (anime.html) has everything.
       Change a value here to bring something back, nothing else needs editing. */
    const POPUP = {
        // tabs, in order. Also available: "recommendations", "reviews", "stats", "social"
        tabs: ["overview", "characters", "staff"],

        seasonBadge: false,          // the "Fall 2026" badge
        nextEpisodeBadge: false,     // the "Ep 8 in 6d 0h" badge
        informationSidebar: false,   // the long "Information" table + external links

        // blocks inside the Overview tab (under Synopsis, tags and Where to watch)
        trailer: true,
        episodeStrip: false,         // the "Watch" row of episode thumbnails
        mainCharacters: true,
        relatedAnime: true,
        communityStats: false
    };

    const ALL_TABS = [
        { id: "overview", label: "Overview" },
        { id: "characters", label: "Characters" },
        { id: "staff", label: "Staff" },
        { id: "recommendations", label: "Recommendations" },
        { id: "reviews", label: "Reviews" },
        { id: "stats", label: "Stats" },
        { id: "social", label: "Social" }
    ];

    const TABS = ALL_TABS.filter(tab => POPUP.tabs.includes(tab.id));

    const STATUS_LABELS = {
        RELEASING: "Airing",
        FINISHED: "Finished",
        NOT_YET_RELEASED: "Not yet aired",
        CANCELLED: "Cancelled",
        HIATUS: "On hiatus"
    };

    const LIST_STATUS_LABELS = {
        CURRENT: "Watching",
        PLANNING: "Plan to watch",
        COMPLETED: "Completed",
        DROPPED: "Dropped",
        PAUSED: "On hold",
        REPEATING: "Rewatching"
    };

    // The Characters tab loads every character that has a role, 25 at a time.
    // It loads this many pages by itself, then offers a "Load more" button.
    const CHARACTER_PAGE_SIZE = 25;
    const CHARACTER_AUTO_PAGES = 4;

    const CHARACTERS_QUERY = `
        query ($id: Int, $page: Int) {
            Media(id: $id, type: ANIME) {
                characters(page: $page, perPage: ${CHARACTER_PAGE_SIZE}, sort: [ROLE, RELEVANCE]) {
                    pageInfo {
                        hasNextPage
                    }
                    edges {
                        role
                        voiceActors(language: JAPANESE) {
                            id
                            name {
                                full
                            }
                            image {
                                large
                            }
                        }
                        node {
                            id
                            name {
                                full
                            }
                            image {
                                large
                            }
                        }
                    }
                }
            }
        }
    `;

    const RELATION_ORDER = [
        "PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY",
        "SPIN_OFF", "ALTERNATIVE", "SUMMARY", "OTHER"
    ];


    /* ==================================================
       2. STATE
    ================================================== */

    let dialog = null;
    const refs = {};

    let currentId = null;
    let currentAnime = null;
    let activeTab = "overview";
    let requestNumber = 0;
    let lastTrigger = null;

    // Characters loaded so far, kept per anime: id -> { edges, nextPage, done, loading, error }
    const characterStore = new Map();


    /* ==================================================
       3. SMALL HELPERS
    ================================================== */

    function titleOf(anime) {
        return anime.title?.english ||
            anime.title?.romaji ||
            anime.title?.native ||
            "Untitled anime";
    }

    function statusLabel(status) {
        return STATUS_LABELS[status] || formatLabel(status);
    }

    function emptyMessage(text) {
        return `<p class="ad-message">${escapeHTML(text)}</p>`;
    }

    function block(title, html) {
        return `
            <section class="ad-block">
                <h4 class="ad-block-title">${escapeHTML(title)}</h4>
                ${html}
            </section>
        `;
    }

    function airedRange(anime) {
        const start = formatDate(anime.startDate);
        const end = formatDate(anime.endDate);

        if (!start) return "";
        if (end) return start === end ? start : `${start} to ${end}`;

        return anime.status === "RELEASING" ? `${start} to present` : start;
    }

    function nextEpisode(anime) {
        const next = anime.nextAiringEpisode;
        if (!next?.episode || !next?.airingAt) return "";

        const date = new Date(next.airingAt * 1000)
            .toLocaleDateString("en-US", { month: "short", day: "numeric" });

        return `Ep ${next.episode}, ${date}`;
    }

    /* "3d 4h", "5h 20m", "12m": how long until a moment (seconds since 1970). */
    function timeUntil(airingAt) {
        const minutes = Math.max(0, Math.round((airingAt * 1000 - Date.now()) / 60000));
        const days = Math.floor(minutes / 1440);
        const hours = Math.floor((minutes % 1440) / 60);

        if (days) return `${days}d ${hours}h`;
        if (hours) return `${hours}h ${minutes % 60}m`;

        return `${minutes}m`;
    }


    /* ==================================================
       4. DIALOG MARKUP (built once, on first use)
    ================================================== */

    function buildDialog() {
        if (dialog) return;

        dialog = document.createElement("dialog");
        dialog.className = "anime-details" + (POPUP.informationSidebar ? "" : " is-compact");
        dialog.setAttribute("aria-labelledby", "adTitle");

        dialog.innerHTML = `
            <article class="ad-panel">
                <div class="ad-scroll" data-ref="scroll">

                    <header class="ad-header">
                        <div class="ad-banner" data-ref="banner" aria-hidden="true"></div>

                        <div class="ad-identity">
                            <img class="ad-poster" data-ref="poster" alt="" hidden>

                            <div class="ad-titles">
                                <h2 class="ad-title" id="adTitle" data-ref="title">Loading...</h2>
                                <p class="ad-native" data-ref="native"></p>
                                <ul class="ad-badges" data-ref="badges" aria-label="Quick facts"></ul>
                                <a class="ad-full-link" data-ref="fullLink" href="#" hidden>View full details</a>

                                <div class="ad-actions">
                                    <button class="ad-btn ad-btn-primary" type="button"
                                        data-ref="addButton" disabled>Add to list</button>
                                </div>
                                <p class="ad-status" data-ref="status" role="status"></p>

                            </div>
                        </div>
                    </header>

                    <div class="ad-layout">
                        <div class="ad-main">
                            <section aria-label="More about this anime">
                                <div class="ad-tabs" role="tablist"
                                    aria-label="Anime information" data-ref="tabs"></div>

                                <!-- The Overview tab: shown only while Overview is selected -->
                                <div class="ad-overview" data-ref="overview">
                                    <section aria-labelledby="adSynopsisHeading">
                                        <h3 class="ad-label" id="adSynopsisHeading">Synopsis</h3>
                                        <p class="ad-synopsis" data-ref="synopsis"></p>
                                        <button class="ad-more" type="button" data-ref="synopsisToggle"
                                            aria-expanded="false" hidden>Read more</button>
                                        <ul class="ad-genres" data-ref="genres" aria-label="Genres"></ul>
                                        <ul class="ad-genres ad-tags" data-ref="tags" aria-label="Tags"></ul>
                                    </section>

                                    <section class="ad-watch" data-ref="watch" aria-labelledby="adWatchHeading" hidden>
                                        <h3 class="ad-label ad-watch-heading" id="adWatchHeading">Where to watch</h3>
                                        <ul class="ad-watch-list" data-ref="watchList"></ul>
                                        <p class="ad-watch-note" data-ref="watchNote"></p>
                                    </section>
                                </div>

                                <div class="ad-tabpanel" role="tabpanel" id="adPanel"
                                    tabindex="0" data-ref="panel" aria-live="polite"></div>
                            </section>
                        </div>

                        <aside class="ad-facts" aria-labelledby="adFactsHeading"${POPUP.informationSidebar ? "" : " hidden"}>
                            <h3 class="ad-label" id="adFactsHeading">Information</h3>
                            <dl class="ad-fact-list" data-ref="facts"></dl>

                            <nav class="ad-links" data-ref="links"
                                aria-labelledby="adLinksHeading" hidden>
                                <h3 class="ad-label" id="adLinksHeading">External links</h3>
                                <ul data-ref="linksList"></ul>
                            </nav>
                        </aside>
                    </div>
                </div>

                <!-- Last in the panel, so it always sits on top of the scrolling content -->
                <button class="ad-close" type="button"
                    data-ref="close" aria-label="Close anime details">&times;</button>
            </article>
        `;

        document.body.append(dialog);

        dialog.querySelectorAll("[data-ref]").forEach(element => {
            refs[element.dataset.ref] = element;
        });

        refs.tabs.innerHTML = TABS.map(tab => `
            <button type="button" role="tab" class="ad-tab"
                id="adTab-${tab.id}" data-tab="${tab.id}"
                aria-controls="adPanel"
                aria-selected="${tab.id === "overview"}"
                tabindex="${tab.id === "overview" ? 0 : -1}"
            >${tab.label}</button>
        `).join("");

        attachDialogEvents();
    }


    /* ==================================================
       5. DIALOG EVENTS
    ================================================== */

    /* A long synopsis is cut after a few lines. "Read more" opens all of it. */
    function collapseSynopsis() {
        refs.synopsis.classList.add("is-clamped");
        refs.synopsisToggle.textContent = "Read more";
        refs.synopsisToggle.setAttribute("aria-expanded", "false");

        // Only offer the button when some text is really cut off.
        refs.synopsisToggle.hidden = refs.synopsis.scrollHeight <= refs.synopsis.clientHeight + 1;
    }

    function attachDialogEvents() {
        refs.close.addEventListener("click", () => dialog.close());

        refs.synopsisToggle.addEventListener("click", () => {
            const cut = refs.synopsis.classList.toggle("is-clamped");

            refs.synopsisToggle.textContent = cut ? "Read more" : "Show less";
            refs.synopsisToggle.setAttribute("aria-expanded", String(!cut));
        });

        // Clicking the dark backdrop closes the dialog.
        // (The backdrop counts as a click on the dialog itself.)
        dialog.addEventListener("click", event => {
            if (event.target === dialog) dialog.close();

            if (event.target.closest("[data-retry]") && currentId) {
                load(currentId);
            }

            if (event.target.closest("[data-load-characters]") && currentId) {
                loadCharacterPages(currentId, CHARACTER_AUTO_PAGES);
            }

            const tabLink = event.target.closest("[data-tab-link]");

            if (tabLink) selectTab(tabLink.dataset.tabLink, { focus: true });
        });

        // Runs for the close button, backdrop, and the Escape key.
        dialog.addEventListener("close", () => {
            requestNumber++;
            currentId = null;
            currentAnime = null;
            document.body.classList.remove("ad-locked");

            if (lastTrigger?.isConnected) lastTrigger.focus();
        });

        refs.tabs.addEventListener("click", event => {
            const button = event.target.closest("[data-tab]");
            if (button) selectTab(button.dataset.tab);
        });

        // Arrow keys, Home and End move between tabs.
        refs.tabs.addEventListener("keydown", event => {
            const tabs = [...refs.tabs.querySelectorAll('[role="tab"]')];
            const index = tabs.findIndex(tab => tab.dataset.tab === activeTab);
            let next = null;

            if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
            else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
            else if (event.key === "Home") next = 0;
            else if (event.key === "End") next = tabs.length - 1;

            if (next === null) return;

            event.preventDefault();
            selectTab(tabs[next].dataset.tab, { focus: true });
        });

        refs.addButton.addEventListener("click", () => {
            if (!currentAnime) return;

            const addEvent = new CustomEvent("animeshenron:add-to-list", {
                cancelable: true,
                detail: {
                    id: currentAnime.id,
                    title: titleOf(currentAnime),
                    image: currentAnime.coverImage?.extraLarge || ""
                }
            });

            document.dispatchEvent(addEvent);

            // Nothing handled it yet, so the library is not built.
            if (!addEvent.defaultPrevented) {
                setStatus("Your library is not connected yet.");
            }
        });
    }


    /* ==================================================
       6. OPEN, LOAD AND CLOSE
    ================================================== */

    function open(animeId, trigger) {
        const id = Number(animeId);

        if (!Number.isInteger(id) || id <= 0) return;

        if (typeof fetchAnimeDetails !== "function") {
            console.error("AnimeDetails needs api.js (fetchAnimeDetails) loaded first.");
            return;
        }

        buildDialog();

        // Opening from inside the dialog (a related anime) keeps the
        // original trigger so focus returns to the right place on close.
        if (!dialog.open) {
            lastTrigger = trigger || document.activeElement;
            document.body.classList.add("ad-locked");
            dialog.showModal();
        }

        load(id);
    }

    function close() {
        if (dialog?.open) dialog.close();
    }

    function load(id) {
        const request = ++requestNumber;

        currentId = id;
        currentAnime = null;
        activeTab = "overview";
        refs.overview.hidden = false;

        renderLoading();

        fetchAnimeDetails(id)
            .then(anime => {
                // Ignore answers for an older request or a closed dialog.
                if (request !== requestNumber || !dialog.open) return;

                currentAnime = anime;
                renderAnime(anime);
            })
            .catch(error => {
                console.error("Anime details failed to load:", error);

                if (request !== requestNumber || !dialog.open) return;

                renderError(error);
            });
    }

    function setStatus(message) {
        if (refs.status) refs.status.textContent = message || "";
    }

    function setAddLabel(label) {
        if (refs.addButton) refs.addButton.textContent = label || "Add to list";
    }


    /* ==================================================
       7. RENDER: LOADING AND ERROR STATES
    ================================================== */

    function renderLoading() {
        refs.scroll.scrollTop = 0;

        refs.title.textContent = "Loading...";
        refs.native.textContent = "";
        refs.badges.innerHTML = "";
        refs.synopsis.textContent = "";
        refs.synopsis.classList.remove("is-clamped");
        refs.synopsisToggle.hidden = true;
        refs.genres.innerHTML = "";
        refs.tags.innerHTML = "";
        refs.facts.innerHTML = "";
        refs.linksList.innerHTML = "";
        refs.watchList.innerHTML = "";

        refs.links.hidden = true;
        refs.watch.hidden = true;
        refs.addButton.disabled = true;
        setAddLabel("");

        document.dispatchEvent(new CustomEvent("animeshenron:details-loading"));
        refs.poster.hidden = true;
        refs.poster.removeAttribute("src");
        refs.banner.style.backgroundImage = "none";
        refs.banner.style.backgroundColor = "";

        setStatus("");
        markActiveTab();

        refs.panel.innerHTML =
            '<p class="ad-message" role="status">Loading anime information...</p>';
    }

    function renderError(error) {
        refs.title.textContent = "Could not load details";
        refs.synopsis.textContent =
            "Check your connection and try again. If it keeps happening, AniList may be busy.";
        refs.synopsis.classList.remove("is-clamped");
        refs.synopsisToggle.hidden = true;

        refs.panel.innerHTML = `
            <p class="ad-message ad-message-error">
                ${escapeHTML(error?.message || "Something went wrong.")}
            </p>
            <button class="ad-btn" type="button" data-retry>Try again</button>
        `;
    }


    /* ==================================================
       8. RENDER: HEADER, SYNOPSIS AND SIDEBAR
    ================================================== */

    function renderAnime(anime) {
        const title = titleOf(anime);
        const native = anime.title?.native || "";
        const poster = anime.coverImage?.extraLarge || "";
        const banner = anime.bannerImage || "";

        refs.title.textContent = title;
        refs.native.textContent = native && native !== title ? native : "";

        refs.poster.alt = `${title} poster`;
        refs.poster.hidden = !poster;
        if (poster) refs.poster.src = poster;

        refs.banner.style.backgroundColor = anime.coverImage?.color || "";
        refs.banner.style.backgroundImage = banner
            ? `url("${cssUrl(banner)}")`
            : "none";

        renderBadges(anime);
        refs.fullLink.href = `anime.html?id=${encodeURIComponent(anime.id)}`;
        refs.fullLink.hidden = false;

        refs.synopsis.textContent =
            htmlToText(anime.description, { keepBreaks: true }) ||
            "No synopsis is available.";
        collapseSynopsis();

        refs.genres.innerHTML = (anime.genres || [])
            .map(genre => `<li class="ad-genre"><a class="genre-link" href="recommendation.html?genre=${encodeURIComponent(genre)}" title="More ${escapeHTML(genre)} anime">${escapeHTML(genre)}</a></li>`)
            .join("");

        // Tags (without spoilers), most relevant first.
        refs.tags.innerHTML = [...(anime.tags || [])]
            .filter(tag => tag.name && !tag.isMediaSpoiler)
            .sort((a, b) => (b.rank || 0) - (a.rank || 0))
            .slice(0, 10)
            .map(tag => `<li class="ad-genre ad-tag">${escapeHTML(tag.name)}${tag.rank ? ` <small>${tag.rank}%</small>` : ""}</li>`)
            .join("");

        renderFacts(anime);
        renderLinks(anime);

        refs.addButton.disabled = false;

        document.dispatchEvent(new CustomEvent("animeshenron:details-opened", {
            detail: { id: anime.id, title, image: poster }
        }));

        selectTab(activeTab);
    }

    function renderBadges(anime) {
        const items = [
            anime.averageScore != null && {
                text: `Score ${(anime.averageScore / 10).toFixed(1)}`,
                highlight: true
            },
            formatLabel(anime.format) && { text: formatLabel(anime.format) },
            statusLabel(anime.status) && { text: statusLabel(anime.status) },
            POPUP.seasonBadge && anime.season && anime.seasonYear && {
                text: `${formatLabel(anime.season)} ${anime.seasonYear}`
            },
            POPUP.nextEpisodeBadge && anime.nextAiringEpisode?.episode && anime.nextAiringEpisode?.airingAt && {
                text: `Ep ${anime.nextAiringEpisode.episode} in ${timeUntil(anime.nextAiringEpisode.airingAt)}`,
                title: new Date(anime.nextAiringEpisode.airingAt * 1000).toLocaleString("en-US", {
                    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
                }),
                next: true
            }
        ].filter(Boolean);

        refs.badges.innerHTML = items.map(item => `
            <li class="ad-badge${item.highlight ? " ad-badge-score" : ""}${item.next ? " ad-badge-next" : ""}"
                ${item.title ? `title="${escapeHTML(item.title)}"` : ""}>
                ${escapeHTML(item.text)}
            </li>
        `).join("");
    }

    function renderFacts(anime) {
        const studios = (anime.studios?.nodes || [])
            .map(studio => studio.name)
            .filter(Boolean)
            .join(", ");

        const rankOf = type =>
            (anime.rankings || []).find(item => item.allTime && item.type === type)?.rank;

        const rows = [
            ["Ranked (rating)", rankOf("RATED") ? `#${rankOf("RATED")}` : ""],
            ["Ranked (popularity)", rankOf("POPULAR") ? `#${rankOf("POPULAR")}` : ""],
            ["Romaji", anime.title?.romaji],
            ["English", anime.title?.english],
            ["Native", anime.title?.native],
            ["Hashtag", anime.hashtag],
            ["Format", formatLabel(anime.format)],
            ["Status", statusLabel(anime.status)],
            ["Episodes", anime.episodes],
            ["Duration", anime.duration ? `${anime.duration} min` : ""],
            ["Aired", airedRange(anime)],
            ["Next episode", nextEpisode(anime)],
            ["Studio", studios],
            ["Producers", (anime.allStudios?.edges || []).filter(edge => !edge.isMain).map(edge => edge.node?.name).filter(Boolean).slice(0, 6).join(", ")],
            ["Season", anime.season && anime.seasonYear ? `${formatLabel(anime.season)} ${anime.seasonYear}` : ""],
            ["Synonyms", (anime.synonyms || []).filter(Boolean).slice(0, 4).join(", ")],
            ["Source", formatLabel(anime.source)],
            ["Average score", anime.averageScore != null ? `${anime.averageScore}%` : ""],
            ["Mean score", anime.meanScore != null ? `${anime.meanScore}%` : ""],
            ["Popularity", formatNumber(anime.popularity)],
            ["Favorites", formatNumber(anime.favourites)]
        ].filter(([, value]) => value !== "" && value != null);

        refs.facts.innerHTML = rows.map(([label, value]) => `
            <div class="ad-fact">
                <dt>${escapeHTML(label)}</dt>
                <dd>${escapeHTML(value)}</dd>
            </div>
        `).join("");
    }

    /* Only web addresses are ever turned into links. */
    function safeLinks(list) {
        const seen = new Set();

        return (list || []).filter(link => {
            if (!link?.url || seen.has(link.url)) return false;

            try {
                const { protocol } = new URL(link.url);
                if (protocol !== "http:" && protocol !== "https:") return false;
            } catch {
                return false;
            }

            seen.add(link.url);
            return true;
        });
    }

    function renderLinks(anime) {
        const all = safeLinks(anime.externalLinks);

        // AniList marks a link as STREAMING, INFO or SOCIAL.
        const streaming = [];
        const sites = new Set();

        all.filter(link => link.type === "STREAMING").forEach(link => {
            const site = (link.site || "").toLowerCase();

            // One button per service, even when AniList lists several languages.
            if (site && sites.has(site)) return;

            sites.add(site);
            streaming.push(link);
        });

        const others = all.filter(link => link.type !== "STREAMING").slice(0, 8);

        // ----- where to watch -----
        refs.watchList.innerHTML = streaming.slice(0, 8).map(link => `
            <li>
                <a class="ad-watch-link" href="${escapeHTML(link.url)}"
                    target="_blank" rel="noopener noreferrer"
                    ${link.language ? `title="${escapeHTML(link.language)}"` : ""}>
                    ${escapeHTML(link.site || "Watch")}
                </a>
            </li>
        `).join("");

        refs.watchNote.textContent = streaming.length
            ? "Availability depends on your country."
            : "No streaming links are listed for this anime.";

        // Not worth a block for a title nobody has released yet.
        refs.watch.hidden = !streaming.length && anime.status === "NOT_YET_RELEASED";

        // ----- the other links -----
        refs.linksList.innerHTML = others.map(link => `
            <li>
                <a class="ad-link" href="${escapeHTML(link.url)}"
                    target="_blank" rel="noopener noreferrer">
                    ${escapeHTML(link.site || "Website")}
                </a>
            </li>
        `).join("");

        refs.links.hidden = !others.length;
    }


    /* ==================================================
       9. TABS
    ================================================== */

    function markActiveTab() {
        refs.tabs.querySelectorAll('[role="tab"]').forEach(tab => {
            const selected = tab.dataset.tab === activeTab;

            tab.setAttribute("aria-selected", String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });

        refs.panel.setAttribute("aria-labelledby", `adTab-${activeTab}`);
    }

    function selectTab(tabId, { focus = false } = {}) {
        activeTab = TABS.some(tab => tab.id === tabId) ? tabId : "overview";

        markActiveTab();

        // Synopsis, genres, tags and "Where to watch" belong to the Overview tab only
        refs.overview.hidden = activeTab !== "overview";

        if (focus) refs.tabs.querySelector(`[data-tab="${activeTab}"]`)?.focus();

        if (currentAnime) {
            refs.panel.innerHTML = PANELS[activeTab](currentAnime);

            // Opening the Characters tab starts loading the full cast.
            if (activeTab === "characters") loadCharacterPages(currentId, CHARACTER_AUTO_PAGES);
        }
    }


    /* ==================================================
       9b. LOADING EVERY CHARACTER WITH A ROLE
       AniList lists a show's characters as Main, then Supporting, then
       Background (extras such as passers-by). The list is read page by
       page and stops at the first Background character.
    ================================================== */

    function characterState(id) {
        if (!characterStore.has(id)) {
            characterStore.set(id, { edges: [], nextPage: 1, done: false, loading: false, error: "" });
        }

        return characterStore.get(id);
    }

    function showCharactersPanel(id) {
        if (id === currentId && activeTab === "characters" && currentAnime) {
            refs.panel.innerHTML = renderCharacters(currentAnime);
        }
    }

    async function loadCharacterPages(id, pages) {
        const state = characterState(id);

        if (state.loading || state.done) return;

        state.loading = true;
        state.error = "";
        showCharactersPanel(id);

        try {
            for (let loaded = 0; loaded < pages && !state.done; loaded++) {
                const data = await anilistRequest(CHARACTERS_QUERY, { id, page: state.nextPage });
                const connection = data.Media?.characters;
                const known = new Set(state.edges.map(edge => edge.node.id));

                for (const edge of connection?.edges || []) {
                    // Everything after this point is a Background character.
                    if (edge.role === "BACKGROUND") {
                        state.done = true;
                        break;
                    }

                    if (edge.node?.name?.full && !known.has(edge.node.id)) {
                        state.edges.push(edge);
                        known.add(edge.node.id);
                    }
                }

                state.nextPage++;

                if (!connection?.pageInfo?.hasNextPage) state.done = true;

                // Show each page as it arrives.
                showCharactersPanel(id);
            }
        } catch (error) {
            console.error("Characters failed to load:", error);
            state.error = error.message || "Something went wrong.";
        } finally {
            state.loading = false;
            showCharactersPanel(id);
        }
    }

    /* ==================================================
       10. TAB PANELS
    ================================================== */

    /* The Japanese voice actor of a character, when AniList lists one. */
    function voiceActorLine(edge) {
        const actor = edge.voiceActors?.[0];

        if (!actor?.name?.full) return "";

        const image = actor.image?.large;

        return `
            <span class="ad-person-va">
                <span class="ad-person-va-text">${escapeHTML(actor.name.full)}<small>Japanese</small></span>
                ${image ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" width="56" height="76">` : ""}
            </span>`;
    }

    function characterCard(edge) {
        const name = edge.node?.name?.full;
        if (!name) return "";

        const image = edge.node.image?.large;

        return `
            <li class="ad-person-card">
                ${image
                    ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" width="56" height="76">`
                    : '<span class="ad-person-placeholder" aria-hidden="true">?</span>'}
                <span class="ad-person-text">
                    <span class="ad-person-name">${escapeHTML(name)}</span>
                    ${edge.role
                        ? `<span class="ad-person-role">${escapeHTML(formatLabel(edge.role))}</span>`
                        : ""}
                </span>
                ${voiceActorLine(edge)}
            </li>
        `;
    }

    function staffItem(edge) {
        const name = edge.node?.name?.full;
        if (!name) return "";

        const image = edge.node.image?.large;

        return `
            <li class="ad-staff-item">
                ${image
                    ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" width="48" height="64">`
                    : '<span class="ad-person-placeholder" aria-hidden="true">?</span>'}
                <span class="ad-person-text">
                    <span class="ad-person-name">${escapeHTML(name)}</span>
                    ${edge.role
                        ? `<span class="ad-person-role">${escapeHTML(edge.role)}</span>`
                        : ""}
                </span>
            </li>
        `;
    }

    function relatedCard(edge) {
        const node = edge.node;
        const image = (node.coverImage?.large || node.coverImage?.medium);
        const title = node.title?.english || node.title?.romaji || "Untitled anime";

        return `
            <li>
                <button class="ad-related-card" type="button" data-open-details="${escapeHTML(node.id)}">
                    ${image
                        ? `<img src="${escapeHTML(image)}" alt="" loading="lazy" width="56" height="84">`
                        : '<span class="ad-person-placeholder" aria-hidden="true">?</span>'}
                    <span>
                        <span class="ad-related-type">${escapeHTML(formatLabel(edge.relationType))}</span>
                        <span class="ad-related-title">${escapeHTML(title)}</span>
                        <span class="ad-related-meta">${escapeHTML([formatLabel(node.format), statusLabel(node.status)].filter(Boolean).join(" \u00b7 "))}</span>
                    </span>
                </button>
            </li>
        `;
    }

    function trailerBlock(anime) {
        const trailer = anime.trailer;

        if (trailer?.site?.toLowerCase() !== "youtube" || !trailer.id) return "";

        const id = encodeURIComponent(trailer.id);

        return block("Official trailer", `
            <a class="ad-trailer" href="https://www.youtube.com/watch?v=${id}"
                target="_blank" rel="noopener noreferrer"
                aria-label="Watch the official trailer on YouTube">
                <img src="https://img.youtube.com/vi/${id}/hqdefault.jpg"
                    alt="" loading="lazy">
                <span class="ad-trailer-play" aria-hidden="true">
                    <svg viewBox="0 0 68 48" focusable="false">
                        <path d="M66.5 7.5a8 8 0 0 0-5.6-5.6C56 .5 34 .5 34 .5S12 .5 7.1 1.9a8 8 0 0 0-5.6 5.6C0 12.4 0 24 0 24s0 11.6 1.5 16.5a8 8 0 0 0 5.6 5.6C12 47.5 34 47.5 34 47.5s22 0 26.9-1.4a8 8 0 0 0 5.6-5.6C68 35.6 68 24 68 24s0-11.6-1.5-16.5Z" fill="#f00"/>
                        <path d="m27 34 18-10-18-10z" fill="#fff"/>
                    </svg>
                </span>
                <span class="ad-trailer-caption">Watch on YouTube</span>
            </a>
        `);
    }

    function renderOverview(anime) {
        const blocks = [POPUP.trailer && trailerBlock(anime), POPUP.episodeStrip && watchBlock(anime)];

        const withRole = (anime.characters?.edges || [])
            .filter(edge => edge.node?.name?.full && edge.role !== "BACKGROUND");

        // The main characters (or, if a show has none listed, whoever is listed first).
        const mains = withRole.filter(edge => edge.role === "MAIN");
        const characters = (mains.length ? mains : withRole).slice(0, 6);

        if (POPUP.mainCharacters && characters.length) {
            blocks.push(block(
                mains.length ? "Main characters" : "Characters",
                `<ul class="ad-people">${characters.map(characterCard).join("")}</ul>
                 <button class="ad-more" type="button" data-tab-link="characters">See all characters</button>`
            ));
        }

        const related = (anime.relations?.edges || [])
            .filter(edge => edge.node?.type === "ANIME")
            .sort((a, b) => {
                const rank = type => {
                    const index = RELATION_ORDER.indexOf(type);
                    return index === -1 ? RELATION_ORDER.length : index;
                };

                return rank(a.relationType) - rank(b.relationType);
            })
            .slice(0, 8);

        if (POPUP.relatedAnime && related.length) {
            blocks.push(block(
                "Related anime",
                `<ul class="ad-related">${related.map(relatedCard).join("")}</ul>`
            ));
        }

        // Where the community stands, the same figures as the Stats tab.
        if (POPUP.communityStats && (anime.stats?.statusDistribution?.length || anime.stats?.scoreDistribution?.length)) {
            blocks.push(renderStats(anime));
        }

        // The synopsis is drawn above this panel, so only say "nothing here"
        // when the anime has no synopsis either.
        return blocks.filter(Boolean).join("") ||
            (anime.description ? "" : emptyMessage("No overview information is available yet."));
    }

    function renderCharacters(anime) {
        const state = characterState(anime.id);

        // Until the first full page arrives, show the few characters that came
        // with the anime, so the tab is never empty.
        const edges = state.edges.length
            ? state.edges
            : (anime.characters?.edges || [])
                .filter(edge => edge.node?.name?.full && edge.role !== "BACKGROUND");

        const mains = edges.filter(edge => edge.role === "MAIN");
        const supporting = edges.filter(edge => edge.role !== "MAIN");

        const groups = [
            mains.length && block(
                `Main characters (${mains.length})`,
                `<ul class="ad-people">${mains.map(characterCard).join("")}</ul>`
            ),
            supporting.length && block(
                `Supporting characters (${supporting.length})`,
                `<ul class="ad-people">${supporting.map(characterCard).join("")}</ul>`
            )
        ].filter(Boolean);

        let footer = "";

        if (state.loading) {
            footer = '<p class="ad-message" role="status">Loading characters...</p>';
        } else if (state.error) {
            footer = `
                <div class="ad-characters-footer">
                    <span class="ad-message-error">Could not load more characters.</span>
                    <button class="ad-btn" type="button" data-load-characters>Try again</button>
                </div>`;
        } else if (!state.done) {
            footer = `
                <div class="ad-characters-footer">
                    <button class="ad-btn" type="button" data-load-characters>Load more characters</button>
                </div>`;
        } else if (edges.length) {
            footer = `<p class="ad-message">${edges.length} characters with a role.</p>`;
        }

        if (!groups.length && !state.loading && !state.error) {
            return emptyMessage("No character information is available.");
        }

        return groups.join("") + footer;
    }

    function renderStaff(anime) {
        const edges = (anime.staff?.edges || [])
            .filter(edge => edge.node?.name?.full);

        return edges.length
            ? `<ul class="ad-staff">${edges.map(staffItem).join("")}</ul>`
            : emptyMessage("No staff information is available.");
    }

    function barsBlock(title, items, labelOf) {
        if (!items.length) return "";

        const maximum = Math.max(...items.map(item => Number(item.amount) || 0), 1);

        const rows = items.map(item => {
            const value = Number(item.amount) || 0;
            const width = Math.min(100, (value / maximum) * 100).toFixed(1);

            return `
                <li class="ad-bar-row">
                    <span>${escapeHTML(labelOf(item))}</span>
                    <span class="ad-bar-track" aria-hidden="true">
                        <span class="ad-bar" style="width:${width}%"></span>
                    </span>
                    <span class="ad-bar-value">${formatNumber(value)}</span>
                </li>
            `;
        }).join("");

        return block(title, `<ul class="ad-bars">${rows}</ul>`);
    }

    function renderStats(anime) {
        const scores = [...(anime.stats?.scoreDistribution || [])]
            .sort((a, b) => a.score - b.score);

        const statuses = anime.stats?.statusDistribution || [];

        const html =
            barsBlock("Score distribution", scores, item => `${item.score / 10} / 10`) +
            barsBlock(
                "How people are watching it",
                statuses,
                item => LIST_STATUS_LABELS[item.status] || formatLabel(item.status)
            );

        return html || emptyMessage("Statistics are not available.");
    }

    function renderSocial() {
        return emptyMessage(
            "Comments and replies will appear here once user accounts are connected."
        );
    }

    /* Episode thumbnails, only for anime whose streaming sites list them. */
    function watchBlock(anime) {
        const episodes = (anime.streamingEpisodes || [])
            .filter(item => item.title && item.thumbnail && /^https?:\/\//i.test(item.url || ""))
            .slice(0, 6);

        if (!episodes.length) return "";

        return block("Watch", `<ul class="ad-ep-strip">${episodes.map(item => `
            <li>
                <a class="ad-ep-card" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">
                    <img src="${escapeHTML(item.thumbnail)}" alt="" loading="lazy">
                    <span>${escapeHTML(item.title)}</span>
                </a>
            </li>`).join("")}</ul>`);
    }

    function reviewCard(review) {
        const user = review.user?.name || "Anonymous";
        const avatar = review.user?.avatar?.medium;
        const helpful = review.ratingAmount
            ? `${review.rating || 0} of ${review.ratingAmount} found this helpful`
            : "";
        const link = /^https?:\/\//i.test(review.siteUrl || "") ? review.siteUrl : "";

        return `
            <li class="ad-review">
                <div class="ad-review-head">
                    ${avatar ? `<img src="${escapeHTML(avatar)}" alt="" loading="lazy" width="36" height="36">` : ""}
                    <strong>${escapeHTML(user)}</strong>
                    ${review.score != null ? `<span class="ad-review-score">${escapeHTML(review.score)}/100</span>` : ""}
                </div>
                <p>${escapeHTML(review.summary || "")}</p>
                <div class="ad-review-foot">
                    <span>${escapeHTML(helpful)}</span>
                    ${link ? `<a href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer">Read the full review</a>` : ""}
                </div>
            </li>`;
    }

    function renderReviews(anime) {
        const reviews = (anime.reviews?.nodes || []).filter(item => item.summary);

        return reviews.length
            ? block("Top reviews", `<ul class="ad-reviews">${reviews.map(reviewCard).join("")}</ul>`)
            : emptyMessage("No reviews have been written for this anime yet.");
    }

    function renderRecommendations(anime) {
        const items = (anime.recommendations?.nodes || [])
            .map(item => item.mediaRecommendation)
            .filter(item => item?.id);

        if (!items.length) return emptyMessage("No recommendations have been made for this anime yet.");

        return block("Fans also recommend", `<ul class="ad-related">${items.map(node => `
            <li>
                <button class="ad-related-card" type="button" data-open-details="${escapeHTML(node.id)}">
                    ${(node.coverImage?.large || node.coverImage?.medium)
                        ? `<img src="${escapeHTML((node.coverImage.large || node.coverImage.medium))}" alt="" loading="lazy" width="56" height="84">`
                        : '<span class="ad-person-placeholder" aria-hidden="true">?</span>'}
                    <span>
                        <span class="ad-related-type">${node.averageScore != null ? `Score ${(node.averageScore / 10).toFixed(1)}` : "Recommended"}</span>
                        <span class="ad-related-title">${escapeHTML(node.title?.english || node.title?.romaji || "Untitled anime")}</span>
                    </span>
                </button>
            </li>`).join("")}</ul>`);
    }

    const PANELS = {
        overview: renderOverview,
        characters: renderCharacters,
        staff: renderStaff,
        recommendations: renderRecommendations,
        reviews: renderReviews,
        stats: renderStats,
        social: renderSocial
    };


    /* ==================================================
       11. OPEN FROM ANYWHERE: data-open-details="ID"
    ================================================== */

    document.addEventListener("click", event => {
        const trigger = event.target.closest("[data-open-details]");
        if (!trigger) return;

        event.preventDefault();
        open(trigger.dataset.openDetails, trigger);
    });

    // Buttons and links handle Enter/Space themselves. This covers
    // any other element (a div, a card) used as a trigger.
    document.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;

        const trigger = event.target.closest("[data-open-details]");
        if (!trigger || trigger.matches("button, a, input")) return;

        event.preventDefault();
        open(trigger.dataset.openDetails, trigger);
    });

    window.AnimeDetails = { open, close, setStatus, setAddLabel };
})();
