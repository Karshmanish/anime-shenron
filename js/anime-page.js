/* ==================================================
   ANIME-SHENRON FULL ANIME PAGE (anime.html?id=ANILIST_ID)
   ==================================================
   The full detail page, opened from "View full details" in the preview
   dialog (details.js). Nothing here is specific to one anime.

   Data:    fetchAnimeDetails(id) from api.js (shared 10 minute cache), plus
            one paged request for the full character list.
   Library: AnimeLibrary (library.js) and AnimeLikes (likes.js), the same
            stores the dialog uses, so both always agree.
   Needs (loaded first): utils.js, api.js, library.js, likes.js.
   Not here yet because nothing supplies the data: episode progress,
   comments and activity, user reviews. See the notes in each panel.
*/

(() => {
    "use strict";

    const id = Number(new URLSearchParams(location.search).get("id"));
    const page = document.getElementById("page");
    const esc = escapeHTML;

    // "Back" goes to the previous page when there is one, else to the home page (the href).
    document.querySelector(".ap-back")?.addEventListener("click", event => {
        if (history.length > 1) {
            event.preventDefault();
            history.back();
        }
    });

    const TABS = [
        ["overview", "Overview"], ["characters", "Characters"], ["staff", "Staff"],
        ["episodes", "Episodes"], ["reviews", "Reviews"], ["stats", "Statistics"],
        ["recommendations", "Recommendations"], ["community", "Community"]
    ];

    const CHARACTERS_QUERY = `
        query ($id: Int, $page: Int) {
            Media(id: $id, type: ANIME) {
                characters(page: $page, perPage: 24, sort: [ROLE, RELEVANCE]) {
                    pageInfo { hasNextPage }
                    edges {
                        role
                        node { id name { full } image { large } }
                        voiceActors(language: JAPANESE) { id name { full } image { large } }
                    }
                }
            }
        }`;

    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    let anime = null;
    let tab = "overview";
    const chars = { edges: [], page: 1, done: false, loading: false, error: "" };


    /* ==================================================
       1. SMALL HELPERS
    ================================================== */

    const titleOf = a => a.title?.english || a.title?.romaji || "Untitled anime";
    const pct = v => (v != null ? `${v}%` : "");

    function fullDate(d) {
        if (!d?.year) return "";
        return [d.month ? MONTHS[d.month - 1] : "", d.day || "", d.year].filter(Boolean).join(" ");
    }

    function img(src, className, alt = "") {
        return src
            ? `<img class="${className}" src="${esc(src)}" alt="${esc(alt)}" loading="lazy">`
            : `<span class="${className} ap-noimg" aria-hidden="true"></span>`;
    }

    function section(title, body, extra = "", cls = "") {
        return `<section class="ap-sec${cls ? " " + cls : ""}"><div class="ap-sec-head"><h2>${esc(title)}</h2>${extra}</div>${body}</section>`;
    }

    /* One genre = one link to the Discover page ("More <genre> anime"). The link is the pill. */
    const genreLinks = (list, className = "ap-chips") =>
        `<ul class="${className}">${list.map(g => `<li><a class="genre-link" href="recommendation.html?genre=${encodeURIComponent(g)}" title="More ${esc(g)} anime">${esc(g)}</a></li>`).join("")}</ul>`;

    const empty = text => `<p class="ap-empty">${esc(text)}</p>`;
    const rankOf = type => (anime.rankings || []).find(r => r.allTime && r.type === type)?.rank;
    const asLink = url => (/^https?:\/\//i.test(url || "") ? url : "");
    const cardOf = () => ({ id: anime.id, title: titleOf(anime), image: anime.coverImage?.extraLarge || "" });


    /* ==================================================
       2. HERO (banner, poster, title, library actions)
    ================================================== */

    function renderHero() {
        const a = anime;
        const banner = a.bannerImage ? `style="background-image:url('${cssUrl(a.bannerImage)}')"` : "";
        const trailer = a.trailer?.site?.toLowerCase() === "youtube" && a.trailer.id
            ? `https://www.youtube.com/watch?v=${encodeURIComponent(a.trailer.id)}` : "";
        const alt = [a.title?.native, ...(a.synonyms || []).slice(0, 2)].filter(Boolean).join("  \u00b7  ");
        const badges = [
            a.averageScore != null && `<span class="ap-badge ap-badge-hot">Score ${(a.averageScore / 10).toFixed(1)}</span>`,
            a.format && formatLabel(a.format), a.status && formatLabel(a.status),
            a.season && a.seasonYear && `${formatLabel(a.season)} ${a.seasonYear}`,
            a.episodes && `${a.episodes} episodes`,
            a.duration && `${a.duration} min`
        ].filter(Boolean).map(b => (b.startsWith?.("<") ? b : `<span class="ap-badge">${esc(b)}</span>`)).join("");

        page.innerHTML = `
            <div class="ap-banner" ${banner}></div>
            <div class="ap-wrap">
                <div class="ap-hero">
                    <div class="ap-poster-col">
                        ${img(a.coverImage?.extraLarge || a.coverImage?.large, "ap-poster", titleOf(a))}
                    </div>
                    <div class="ap-hero-main">
                        <h1>${esc(titleOf(a))}</h1>
                        ${alt ? `<p class="ap-alt">${esc(alt)}</p>` : ""}
                        <div class="ap-badges">${badges}</div>
                        ${(a.genres || []).length ? genreLinks(a.genres.slice(0, 6), "ap-chips ap-genre-inline") : ""}
                        <div class="ap-actions">
                            <select id="ap-status" aria-label="Library status"></select>
                            <select id="ap-score" aria-label="Your score"></select>
                            <button class="ap-btn" id="ap-fav" type="button"></button>
                            ${trailer ? `<a class="ap-btn" href="${esc(trailer)}" target="_blank" rel="noopener noreferrer">Watch trailer</a>` : ""}
                            <button class="ap-btn" id="ap-share" type="button">Share</button>
                        </div>
                    </div>
                </div>
                <nav class="ap-tabs" aria-label="Anime sections">
                    ${TABS.map(([key, label]) => `<a href="#${key}" data-tab="${key}">${label}</a>`).join("")}
                </nav>
                <div class="ap-layout">
                    <aside class="ap-side" id="ap-side"></aside>
                    <div id="ap-panel" class="ap-panel"></div>
                </div>
            </div>`;

        renderSide();
        syncActions();
    }

    /* The status, score and favourite controls always mirror the stored library. */
    function syncActions() {
        const status = $("ap-status");
        if (!status || !anime) return;

        const entry = AnimeLibrary.get(anime.id);

        status.innerHTML = `<option value="">${entry ? "Remove from library" : "Add to library"}</option>` +
            AnimeLibrary.STATUSES.map(s => `<option value="${s.value}">${esc(s.label)}</option>`).join("");
        status.value = entry?.status || "";

        const score = $("ap-score");

        score.innerHTML = `<option value="">Your score</option>` +
            Array.from({ length: 10 }, (_, i) => `<option value="${10 - i}">${10 - i} / 10</option>`).join("");
        score.value = entry?.rating || "";
        score.disabled = !entry;
        score.title = entry ? "" : "Add the anime to your library to score it";

        const liked = AnimeLikes.has(anime.id);
        const fav = $("ap-fav");

        fav.textContent = liked ? "\u2665 Favourited" : "\u2661 Favourite";
        fav.classList.toggle("is-on", liked);
        fav.setAttribute("aria-pressed", String(liked));
    }

    function $(elementId) { return document.getElementById(elementId); }


    /* ==================================================
       3. SIDEBAR (rankings and grouped information)
    ================================================== */

    function group(title, rows) {
        const list = rows.filter(([, v]) => v !== "" && v != null && v !== false);
        if (!list.length) return "";

        return `<div class="ap-card"><h3>${esc(title)}</h3>${list.map(([k, v]) =>
            `<div class="ap-fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>`;
    }

    function renderSide() {
        const a = anime;
        const main = (a.studios?.nodes || []).map(s => s.name).filter(Boolean).join(", ");
        const producers = (a.allStudios?.edges || []).filter(e => !e.isMain).map(e => e.node?.name).filter(Boolean).slice(0, 6).join(", ");
        const t = a.title || {};

        const ranks = [
            rankOf("RATED") && `<div class="ap-rank"><span class="ap-star">\u2605</span>#${rankOf("RATED")} Highest rated all time</div>`,
            rankOf("POPULAR") && `<div class="ap-rank"><span class="ap-heart">\u2665</span>#${rankOf("POPULAR")} Most popular all time</div>`
        ].filter(Boolean).join("");

        $("ap-side").innerHTML = ranks +
            group("Alternative titles", [["Romaji", t.romaji], ["English", t.english], ["Native", t.native],
                ["Synonyms", (a.synonyms || []).slice(0, 4).join(", ")]]) +
            group("Information", [["Format", formatLabel(a.format)], ["Episodes", a.episodes], ["Duration", a.duration ? `${a.duration} min` : ""],
                ["Status", formatLabel(a.status)], ["Source", formatLabel(a.source)], ["Country", a.countryOfOrigin]]) +
            group("Release", [["Start date", fullDate(a.startDate)], ["End date", fullDate(a.endDate)],
                ["Season", a.season ? `${formatLabel(a.season)} ${a.seasonYear || ""}` : ""],
                ["Next episode", a.nextAiringEpisode ? `Ep ${a.nextAiringEpisode.episode}, ${new Date(a.nextAiringEpisode.airingAt * 1000).toLocaleDateString()}` : ""]]) +
            group("Production", [["Studio", main], ["Producers", producers], ["Hashtag", a.hashtag]]);
    }


    /* ==================================================
       4. PANELS (one function per tab)
    ================================================== */

    function relationCard(edge) {
        const n = edge.node;
        const body = `${img((n.coverImage?.large || n.coverImage?.medium), "ap-rel-img", "")}
            <span><em>${esc(formatLabel(edge.relationType))}</em><b>${esc(n.title?.english || n.title?.romaji || "Untitled")}</b>
            <small>${esc([formatLabel(n.format), formatLabel(n.status)].filter(Boolean).join(" \u00b7 "))}</small></span>`;

        return n.type === "ANIME"
            ? `<a class="ap-rel" href="anime.html?id=${esc(n.id)}">${body}</a>`
            : `<div class="ap-rel">${body}</div>`;
    }

    function personCard(edge) {
        const actor = edge.voiceActors?.[0];

        return `<div class="ap-person">
            ${img(edge.node?.image?.large, "ap-person-img", "")}
            <div class="ap-person-text"><b>${esc(edge.node?.name?.full || "")}</b><span>${esc(formatLabel(edge.role))}</span></div>
            ${actor ? `<div class="ap-person-va"><div class="ap-person-text r"><b>${esc(actor.name?.full || "")}</b><span>Japanese</span></div>
                ${img(actor.image?.large, "ap-person-img", "")}</div>` : ""}
        </div>`;
    }

    function showMore(text) {
        return `<button class="ap-btn ap-more" type="button" data-more>${esc(text)}</button>`;
    }

    function renderOverview() {
        const a = anime;
        const text = htmlToText(a.description || "", { keepBreaks: true });
        const tags = [...(a.tags || [])].filter(t => !t.isMediaSpoiler).sort((x, y) => (y.rank || 0) - (x.rank || 0)).slice(0, 12);
        const relations = (a.relations?.edges || []).slice(0, 8);
        const mains = (a.characters?.edges || []).filter(e => e.node?.name?.full && e.role !== "BACKGROUND").slice(0, 6);
        const watch = (a.streamingEpisodes || []).filter(e => e.title && e.thumbnail && asLink(e.url)).slice(0, 4);
        const where = (a.externalLinks || []).filter(l => l.type === "STREAMING" && asLink(l.url));

        return section("Synopsis", text
            ? `<p class="ap-synopsis is-clamped" id="ap-syn">${esc(text)}</p><button class="ap-link" type="button" data-expand>Read more</button>`
            : empty("No synopsis is available."))
            + ((a.genres || []).length ? section("Genres", genreLinks(a.genres), "", "ap-sec-genres") : "")
            + (tags.length ? section("Tags", `<ul class="ap-tags">${tags.map(t =>
                `<li>${esc(t.name)}<b>${t.rank ? `${t.rank}%` : ""}</b></li>`).join("")}</ul>`) : "")
            + (where.length ? section("Where to watch", `<ul class="ap-chips ap-where">${where.map(l =>
                `<li><a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.site)}</a></li>`).join("")}</ul>
                <p class="ap-note">Availability depends on your country.</p>`) : "")
            + (relations.length ? section("Relations", `<div class="ap-grid2">${relations.map(relationCard).join("")}</div>`) : "")
            + (mains.length ? section("Characters", `<div class="ap-grid2">${mains.map(personCard).join("")}</div>`,
                `<a class="ap-link" href="#characters" data-tab="characters">View all</a>`) : "")
            + (watch.length ? section("Watch", episodeGrid(watch)) : "");
    }

    function episodeGrid(list) {
        return `<div class="ap-eps">${list.map(e => `
            <a class="ap-ep" href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">
                ${img(e.thumbnail, "ap-ep-img", "")}<span>${esc(e.title)}</span></a>`).join("")}</div>`;
    }

    function renderCharacters() {
        const list = chars.edges;
        let html = list.length ? `<div class="ap-grid2">${list.map(personCard).join("")}</div>` : "";

        if (chars.loading) html += `<p class="ap-msg" role="status">Loading characters...</p>`;
        else if (chars.error) html += `<p class="ap-empty">Could not load characters. ${showMore("Try again")}</p>`;
        else if (!chars.done) html += showMore("Load more characters");
        else if (!list.length) html = empty("No character information is available.");

        return section(`Characters${list.length ? ` (${list.length})` : ""}`, html);
    }

    function renderStaff() {
        const edges = (anime.staff?.edges || []).filter(e => e.node?.name?.full);

        // AniList lists a person once per job; one card per person, jobs together.
        const people = new Map();

        edges.forEach(edge => {
            const person = people.get(edge.node.id) || { node: edge.node, roles: [] };

            if (edge.role && !person.roles.includes(edge.role)) person.roles.push(edge.role);
            people.set(edge.node.id, person);
        });

        const cards = [...people.values()].map(({ node, roles }) => {
            const more = roles.length > 3 ? ` +${roles.length - 3} more` : "";

            return `<div class="ap-person">${img(node.image?.large, "ap-person-img", "")}
                <div class="ap-person-text"><b>${esc(node.name.full)}</b><span>${esc(roles.slice(0, 3).join(" \u00b7 ") + more)}</span></div></div>`;
        });

        return section("Staff", cards.length
            ? `<div class="ap-grid2">${cards.join("")}</div>`
            : empty("No staff information is available."));
    }

    function renderEpisodes() {
        const list = (anime.streamingEpisodes || []).filter(e => e.title && asLink(e.url));
        const next = anime.nextAiringEpisode;
        const info = [anime.episodes && `${anime.episodes} episodes`, anime.duration && `${anime.duration} min each`,
            next && `Episode ${next.episode} airs ${new Date(next.airingAt * 1000).toLocaleString()}`].filter(Boolean);

        return section("Episodes", (info.length ? `<p class="ap-note">${esc(info.join("  \u00b7  "))}</p>` : "")
            + (list.length ? episodeGrid(list.map(e => ({ ...e, thumbnail: e.thumbnail || "" })))
                : empty("AniList has no episode list for this anime. Episode titles, dates and your own progress need extra data sources.")));
    }

    function renderReviews() {
        const list = (anime.reviews?.nodes || []).filter(r => r.summary);

        return section("Top reviews", list.length ? list.map(r => `
            <article class="ap-review">
                <header>${img(r.user?.avatar?.medium, "ap-avatar", "")}<b>${esc(r.user?.name || "Anonymous")}</b>
                    ${r.score != null ? `<em>${esc(r.score)}/100</em>` : ""}</header>
                <p>${esc(r.summary)}</p>
                <footer><span>${r.ratingAmount ? `${esc(r.rating || 0)} of ${esc(r.ratingAmount)} found this helpful` : ""}</span>
                ${asLink(r.siteUrl) ? `<a href="${esc(r.siteUrl)}" target="_blank" rel="noopener noreferrer">Read the full review</a>` : ""}</footer>
            </article>`).join("") : empty("No reviews have been written for this anime yet."))
            + `<p class="ap-note">Reviews written on Anime-Shenron need accounts on the server and will appear here.</p>`;
    }

    function renderStats() {
        const a = anime;
        const scores = [...(a.stats?.scoreDistribution || [])].sort((x, y) => x.score - y.score);
        const statuses = a.stats?.statusDistribution || [];
        const maxScore = Math.max(...scores.map(s => s.amount), 1);
        const total = statuses.reduce((sum, s) => sum + s.amount, 0) || 1;

        const figures = [["Average score", pct(a.averageScore)], ["Mean score", pct(a.meanScore)],
            ["Popularity", formatNumber(a.popularity)], ["Favourites", formatNumber(a.favourites)],
            ["Rated rank", rankOf("RATED") ? `#${rankOf("RATED")}` : ""], ["Popular rank", rankOf("POPULAR") ? `#${rankOf("POPULAR")}` : ""]]
            .filter(([, v]) => v);

        return section("Statistics",
            `<div class="ap-figures">${figures.map(([k, v]) => `<div><b>${esc(v)}</b><span>${esc(k)}</span></div>`).join("")}</div>
             <p class="ap-note">These are community figures from AniList, separate from your own score.</p>`)
            + (scores.length ? section("Score distribution", `<div class="ap-bars">${scores.map(s =>
                `<div><i style="height:${Math.max(4, (s.amount / maxScore) * 100)}%" title="${formatNumber(s.amount)} users"></i><span>${s.score / 10}</span></div>`).join("")}</div>`) : "")
            + (statuses.length ? section("How people are watching it", `<div class="ap-stack">${statuses.map(s =>
                `<i class="st-${s.status}" style="width:${(s.amount / total) * 100}%"></i>`).join("")}</div>
                <ul class="ap-legend">${statuses.map(s => `<li><i class="st-${s.status}"></i>${esc(formatLabel(s.status))} <b>${formatNumber(s.amount)}</b></li>`).join("")}</ul>`) : "");
    }

    function renderRecommendations() {
        const list = (anime.recommendations?.nodes || []).map(n => n.mediaRecommendation).filter(n => n?.id);

        return section("Fans also recommend", list.length
            ? `<div class="ap-recs">${list.map(n => `<a class="ap-rec" href="anime.html?id=${esc(n.id)}">
                ${img((n.coverImage?.large || n.coverImage?.medium), "ap-rec-img", "")}<b>${esc(n.title?.english || n.title?.romaji || "Untitled")}</b>
                <span>${n.averageScore != null ? `Score ${(n.averageScore / 10).toFixed(1)}` : "Recommended"}</span></a>`).join("")}</div>`
            : empty("No recommendations have been made for this anime yet."))
            + `<p class="ap-note">Personalised rows (Hidden gems, If you liked this, and so on) will use the Anime-Shenron recommendation system.</p>`;
    }

    function renderCommunity() {
        return section("Community", empty("Discussion, comments, replies and user activity will appear here once Anime-Shenron accounts are connected to the server."));
    }

    const PANELS = {
        overview: renderOverview, characters: renderCharacters, staff: renderStaff, episodes: renderEpisodes,
        reviews: renderReviews, stats: renderStats, recommendations: renderRecommendations, community: renderCommunity
    };


    /* ==================================================
       5. TABS AND CHARACTER LOADING
    ================================================== */

    function showTab(key) {
        tab = PANELS[key] ? key : "overview";
        $("ap-panel").innerHTML = PANELS[tab]();

        document.querySelectorAll(".ap-tabs a").forEach(link => {
            const on = link.dataset.tab === tab;
            link.classList.toggle("is-on", on);
            if (on) link.setAttribute("aria-current", "true"); else link.removeAttribute("aria-current");
        });

        if (tab === "characters" && !chars.edges.length && !chars.done && !chars.loading) loadCharacters();
    }

    async function loadCharacters() {
        if (chars.loading || chars.done) return;
        chars.loading = true;
        chars.error = "";
        if (tab === "characters") showTab("characters");

        try {
            const data = await anilistRequest(CHARACTERS_QUERY, { id, page: chars.page });
            const connection = data.Media?.characters;
            const known = new Set(chars.edges.map(e => e.node.id));

            for (const edge of connection?.edges || []) {
                if (edge.role === "BACKGROUND") { chars.done = true; break; }
                if (edge.node?.name?.full && !known.has(edge.node.id)) chars.edges.push(edge);
            }

            chars.page++;
            if (!connection?.pageInfo?.hasNextPage) chars.done = true;
        } catch (error) {
            console.error("Characters failed to load:", error);
            chars.error = error.message || "Something went wrong.";
        } finally {
            chars.loading = false;
            if (tab === "characters") showTab("characters");
        }
    }


    /* ==================================================
       6. EVENTS (added once)
    ================================================== */

    document.addEventListener("click", event => {
        const link = event.target.closest("[data-tab]");

        if (link) {
            event.preventDefault();
            history.replaceState(null, "", `#${link.dataset.tab}`);
            showTab(link.dataset.tab);
            return;
        }

        if (event.target.closest("[data-more]")) loadCharacters();

        if (event.target.closest("[data-expand]")) {
            const text = $("ap-syn");
            const open = text.classList.toggle("is-clamped");
            event.target.textContent = open ? "Read more" : "Show less";
        }

        if (event.target.id === "ap-fav") {
            if (AnimeLikes.has(anime.id)) AnimeLikes.remove(anime.id); else AnimeLikes.add(cardOf());
        }

        if (event.target.id === "ap-share") {
            const url = location.href.split("#")[0];

            if (navigator.share) navigator.share({ title: titleOf(anime), url }).catch(() => {});
            else navigator.clipboard?.writeText(url).then(() => {
                event.target.textContent = "Link copied";
                setTimeout(() => { event.target.textContent = "Share"; }, 1800);
            });
        }
    });

    document.addEventListener("change", event => {
        if (event.target.id === "ap-status") {
            if (event.target.value) AnimeLibrary.set(cardOf(), event.target.value);
            else AnimeLibrary.remove(anime.id);
        }

        if (event.target.id === "ap-score") {
            AnimeLibrary.setRating(anime.id, event.target.value ? Number(event.target.value) : null);
        }
    });

    // A cover that fails to load simply disappears.
    document.addEventListener("error", event => {
        if (event.target.tagName === "IMG") event.target.classList.add("is-broken");
    }, true);

    document.addEventListener("animeshenron:library-changed", syncActions);
    document.addEventListener("animeshenron:likes-changed", syncActions);
    window.addEventListener("hashchange", () => anime && showTab(location.hash.slice(1)));


    /* ==================================================
       7. START
    ================================================== */

    function fail(message) {
        page.innerHTML = `<div class="ap-wrap"><p class="ap-empty">${esc(message)}
            <a class="ap-link" href="index.html">Back to Anime-Shenron</a></p></div>`;
    }

    if (!Number.isInteger(id) || id < 1) {
        fail("This page needs an anime. Open one from Anime-Shenron.");
    } else {
        fetchAnimeDetails(id).then(data => {
            anime = data;
            document.title = `${titleOf(anime)} \u2013 Anime-Shenron`;
            renderHero();
            showTab(location.hash.slice(1));
        }).catch(error => {
            console.error("Anime could not be loaded:", error);
            fail("This anime could not be loaded. Check your connection and try again.");
        });
    }
})();
