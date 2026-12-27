/* ==================================================
   ANIME-SHENRON START HERE
   ==================================================
   Builds the "Start here" page for people new to anime: the path from
   journey-data.js, in order, with:
     - how far along the user is (anime marked Completed in their library
       count as watched),
     - an "Up next" card for the first anime not yet watched,
     - a choice of direction in the middle of the path (saved),
     - a "Hide anime already in my list" button, so someone who has watched
       part of the path sees only what is left,
     - a last stage, "What's next?": locked until the path is finished, then two
       choices: a recommended path built from the anime the user finished and
       rated highest, or Discover (recommendation.html) to explore alone.
   Each anime opens the usual details dialog. "Mark as watched" saves the
   anime as Completed in the library (and on AniList when logged in with it).

   Needs on the page, loaded first: utils.js, api.js (fetchAnimeCardsByIds),
   library.js, details.js and journey-data.js. The page holds an empty
     <main class="journey" id="journey"></main>
   and journey.css.
*/

(() => {
    "use strict";

    const root = document.getElementById("journey");
    const data = window.AnimeJourney;

    if (!root || !data) return;

    const TRACK_KEY = "animeShenronJourneyTrack";
    const HIDE_KEY = "animeShenronJourneyHideListed";
    const NEXT_KEY = "animeShenronJourneyNext";
    const NEXT_COUNT = 6;            // anime in the recommended path
    const NEXT_SEEDS = 5;            // finished anime the recommendations are built from
    const DONE = "COMPLETED";
    const SKIPPED = "DROPPED";

    const library = window.AnimeLibrary;

    let cards = new Map();           // id -> what AniList told us (poster, episodes, score...)
    let loadFailed = false;
    let trackId = null;

    // The recommended path: status is idle | loading | ready | empty | error.
    // ids and because (id -> title of the anime it came from) are saved, so the
    // same path is still there on the next visit.
    let nextPath = { status: "idle", ids: [], because: {} };

    // "Hide anime already in my list": which steps are hidden is decided
    // when the button is pressed (or the page opens), not live. An anime
    // marked as watched a moment ago stays in view, so it can still be undone.
    let hideListed = false;
    let hiddenIds = new Set();


    /* ==================================================
       1. THE PATH
    ================================================== */

    const trackStage = data.stages.find(stage => stage.tracks);

    function readTrack() {
        try {
            const saved = localStorage.getItem(TRACK_KEY);

            if (trackStage?.tracks.some(track => track.id === saved)) return saved;
        } catch {
            // Nothing saved.
        }

        return trackStage?.tracks[0]?.id ?? null;
    }

    function saveTrack(id) {
        trackId = id;

        try {
            localStorage.setItem(TRACK_KEY, id);
        } catch {
            // It holds until the page is closed.
        }
    }

    function stepsOf(stage) {
        if (!stage.tracks) return stage.steps;

        return stage.tracks.find(track => track.id === trackId)?.steps || [];
    }

    /* The whole path in order, with each step's number. */
    function pathSteps() {
        let number = 0;

        return data.stages.flatMap(stage =>
            stepsOf(stage).map(step => ({ step, stage, number: ++number }))
        );
    }

    function readHideListed() {
        try {
            return localStorage.getItem(HIDE_KEY) === "1";
        } catch {
            return false;
        }
    }

    function saveHideListed(value) {
        hideListed = value;

        try {
            if (value) localStorage.setItem(HIDE_KEY, "1");
            else localStorage.removeItem(HIDE_KEY);
        } catch {
            // It holds until the page is closed.
        }
    }

    /* Remembers which steps are in the user's list right now (every step of every direction). */
    function snapshotHidden() {
        hiddenIds = hideListed && library
            ? new Set(allIds().filter(id => library.get(id)))
            : new Set();
    }

    function allIds() {
        const ids = [];

        data.stages.forEach(stage => {
            const groups = stage.tracks ? stage.tracks.map(track => track.steps) : [stage.steps];

            groups.forEach(steps => steps.forEach(step => ids.push(step.id)));
        });

        return ids;
    }


    /* ==================================================
       2. WHAT THE USER HAS DONE (from the library)
    ================================================== */

    const entryOf = id => (library ? library.get(id) : null);
    const isDone = id => entryOf(id)?.status === DONE;
    const isSkipped = id => entryOf(id)?.status === SKIPPED;

    function statusLabel(status) {
        return library?.STATUSES.find(item => item.value === status)?.label || "";
    }

    function nextStep(steps) {
        return steps.find(item => !isDone(item.step.id) && !isSkipped(item.step.id)) || null;
    }


    /* ==================================================
       2b. THE RECOMMENDED PATH (after the path is finished)
       Seeds: the anime the user finished (rated highest and liked first).
       For each seed AniList lists what people recommend next; the votes
       are added up and the best ones the user has not seen are kept.
    ================================================== */

    const RECOMMENDATIONS_QUERY = `
        query ($id: Int) {
            Media(id: $id, type: ANIME) {
                recommendations(perPage: 30, sort: RATING_DESC) {
                    nodes {
                        rating
                        mediaRecommendation { id }
                    }
                }
            }
        }`;

    function readNext() {
        try {
            const saved = JSON.parse(localStorage.getItem(NEXT_KEY));

            if (saved && Array.isArray(saved.ids) && saved.ids.every(Number.isInteger) && saved.ids.length) {
                return { status: "ready", ids: saved.ids, because: saved.because && typeof saved.because === "object" ? saved.because : {} };
            }
        } catch {
            // Nothing saved.
        }

        return { status: "idle", ids: [], because: {} };
    }

    function saveNext() {
        try {
            if (nextPath.status === "ready") {
                localStorage.setItem(NEXT_KEY, JSON.stringify({ ids: nextPath.ids, because: nextPath.because }));
            } else {
                localStorage.removeItem(NEXT_KEY);
            }
        } catch {
            // It holds until the page is closed.
        }
    }

    function titleById(id) {
        const fromData = data.stages
            .flatMap(stage => (stage.tracks ? stage.tracks.flatMap(track => track.steps) : stage.steps))
            .find(step => step.id === id)?.title;

        return cards.get(id)?.title || fromData || library?.get(id)?.title
            || window.AnimeLikes?.list().find(item => item.id === id)?.title || "";
    }

    /* The finished (and liked) anime to build from: best rated first, a little shuffled. */
    function pickSeeds() {
        const ids = new Set(allIds().filter(isDone));

        window.AnimeLikes?.list().forEach(item => ids.add(item.id));

        return [...ids]
            .map(id => ({
                id,
                weight: (entryOf(id)?.rating || 0) + (window.AnimeLikes?.has(id) ? 3 : 0) + Math.random()
            }))
            .sort((a, b) => b.weight - a.weight)
            .slice(0, NEXT_SEEDS);
    }

    async function recommendedFor(seedId) {
        const result = await anilistRequest(RECOMMENDATIONS_QUERY, { id: Number(seedId) });

        return (result.Media?.recommendations?.nodes || [])
            .filter(node => node.rating > 0 && node.mediaRecommendation?.id);
    }

    async function buildNextPath({ different = false } = {}) {
        if (nextPath.status === "loading") return;

        const before = nextPath;

        nextPath = { status: "loading", ids: [], because: {} };
        redraw();

        try {
            const seeds = pickSeeds();

            if (!seeds.length) throw Object.assign(new Error("No finished anime"), { empty: true });

            const exclude = new Set([...allIds(), ...(different ? before.ids : [])]);
            const results = await Promise.allSettled(seeds.map(seed => recommendedFor(seed.id)));

            if (results.every(result => result.status === "rejected")) throw results[0].reason;

            const scores = new Map();

            results.forEach((result, index) => {
                if (result.status !== "fulfilled") return;

                result.value.forEach(node => {
                    const id = node.mediaRecommendation.id;

                    if (exclude.has(id) || library?.get(id)
                        || window.AnimeHidden?.shouldSkip(id, { listed: true })) return;

                    const item = scores.get(id) || { score: 0, best: 0, seed: seeds[index].id };

                    item.score += node.rating;

                    if (node.rating > item.best) {
                        item.best = node.rating;
                        item.seed = seeds[index].id;
                    }

                    scores.set(id, item);
                });
            });

            const ranked = [...scores.entries()]
                .sort((a, b) => b[1].score - a[1].score)
                .slice(0, NEXT_COUNT + 6);

            (await fetchAnimeCardsByIds(ranked.map(([id]) => id))).forEach(card => cards.set(card.id, card));

            const kept = ranked.filter(([id]) => cards.has(id)).slice(0, NEXT_COUNT);

            nextPath = {
                status: kept.length ? "ready" : "empty",
                ids: kept.map(([id]) => id),
                because: Object.fromEntries(kept.map(([id, item]) => [id, titleById(item.seed)]))
            };
        } catch (error) {
            console.warn("Start here: could not build the recommended path:", error);
            nextPath = { status: error.empty ? "empty" : "error", ids: [], because: {} };
        }

        saveNext();
        redraw();
    }

    /* The recommended anime as path steps (same shape as the data file's steps). */
    function recSteps() {
        return nextPath.ids.map(id => ({
            id,
            title: titleById(id),
            why: nextPath.because[id] ? `Because you watched ${nextPath.because[id]}.` : "Recommended from what you finished."
        }));
    }


    /* ==================================================
       3. DRAWING THE PAGE
    ================================================== */

    function posterOf(id) {
        return cards.get(id)?.image || "img/poster-fallback.svg";
    }

    function titleOf(step) {
        return cards.get(step.id)?.title || step.title;
    }

    function metaOf(id) {
        const card = cards.get(id);

        if (!card) return "";

        return [
            formatLabel(card.format),
            card.episodes ? `${card.episodes} ${card.episodes === 1 ? "episode" : "episodes"}` : "",
            card.seasonYear,
            card.score != null ? `\u2605 ${Number(card.score).toFixed(1)}` : ""
        ].filter(Boolean).join(" \u00b7 ");
    }

    function actionsOf(step) {
        const id = escapeHTML(step.id);
        const done = isDone(step.id);

        return `
            <div class="journey-actions">
                <button class="journey-btn" type="button" data-open-details="${id}">Details</button>
                <button class="journey-btn journey-btn-watch" type="button"
                    data-watched="${id}" aria-pressed="${done}">
                    ${done ? "Watched \u2713" : "Mark as watched"}
                </button>
            </div>
        `;
    }

    function stepHTML({ step, number }, next) {
        const done = isDone(step.id);
        const entry = entryOf(step.id);
        const inList = entry && !done ? statusLabel(entry.status) : "";
        const isNext = next?.step.id === step.id;
        const meta = metaOf(step.id);

        return `
            <li class="journey-step${done ? " is-done" : ""}${isNext ? " is-next" : ""}"
                ${isNext ? 'aria-current="step"' : ""}>
                <span class="journey-step-number" aria-hidden="true">${done ? "\u2713" : number}</span>

                <article class="journey-card">
                    <button class="journey-poster" type="button" data-open-details="${escapeHTML(step.id)}"
                        aria-label="Details for ${escapeHTML(titleOf(step))}">
                        <img src="${escapeHTML(posterOf(step.id))}" alt="" loading="lazy"
                            onerror="this.onerror=null; this.src='img/poster-fallback.svg';">
                    </button>

                    <div class="journey-body">
                        <h3 class="journey-title">
                            <button type="button" data-open-details="${escapeHTML(step.id)}">${escapeHTML(titleOf(step))}</button>
                            ${done ? '<span class="journey-chip journey-chip-done">Watched</span>' : ""}
                            ${inList ? `<span class="journey-chip">${escapeHTML(inList)}</span>` : ""}
                            ${isNext ? '<span class="journey-chip journey-chip-next">Up next</span>' : ""}
                        </h3>
                        ${meta ? `<p class="journey-meta">${escapeHTML(meta)}</p>` : ""}
                        <p class="journey-why">${escapeHTML(step.why)}</p>
                        ${step.note ? `<p class="journey-note">${escapeHTML(step.note)}</p>` : ""}
                        ${actionsOf(step)}
                    </div>
                </article>
            </li>
        `;
    }

    function tabsHTML(stage) {
        return `
            <div class="journey-tabs" role="group" aria-label="Pick your direction">
                ${stage.tracks.map(track => {
                    const done = track.steps.filter(step => isDone(step.id)).length;

                    return `
                        <button class="journey-tab" type="button" data-track="${escapeHTML(track.id)}"
                            aria-pressed="${track.id === trackId}">
                            ${escapeHTML(track.label)}
                            <span class="journey-tab-count">${done}/${track.steps.length}</span>
                        </button>
                    `;
                }).join("")}
            </div>
        `;
    }

    function upNextHTML(next, all) {
        if (!next) {
            return `
                <section class="journey-next journey-finished" aria-labelledby="journeyNextHeading">
                    <div>
                        <h2 id="journeyNextHeading">You finished the path</h2>
                        <p>Nicely done. You have seen the anime that people most often say they would
                        watch again. Now choose how to keep going: a path made from what you liked,
                        or discover on your own.</p>
                        <div class="journey-actions">
                            <button class="journey-btn journey-btn-primary" type="button" data-scroll-next>See what\u2019s next</button>
                        </div>
                    </div>
                </section>
            `;
        }

        const { step, number } = next;
        const meta = metaOf(step.id);

        return `
            <section class="journey-next" aria-labelledby="journeyNextHeading">
                <button class="journey-next-poster" type="button" data-open-details="${escapeHTML(step.id)}"
                    aria-label="Details for ${escapeHTML(titleOf(step))}">
                    <img src="${escapeHTML(posterOf(step.id))}" alt="" onerror="this.onerror=null; this.src='img/poster-fallback.svg';">
                </button>
                <div class="journey-next-body">
                    <h2 id="journeyNextHeading">Up next: step ${number} of ${all.length}</h2>
                    <p class="journey-next-title">${escapeHTML(titleOf(step))}</p>
                    ${meta ? `<p class="journey-meta">${escapeHTML(meta)}</p>` : ""}
                    <p class="journey-why">${escapeHTML(step.why)}</p>
                    ${step.note ? `<p class="journey-note">${escapeHTML(step.note)}</p>` : ""}
                    <div class="journey-actions">
                        <button class="journey-btn journey-btn-primary" type="button" data-open-details="${escapeHTML(step.id)}">See details and where to watch</button>
                        <button class="journey-btn journey-btn-watch" type="button" data-watched="${escapeHTML(step.id)}" aria-pressed="false">Mark as watched</button>
                    </div>
                </div>
            </section>
        `;
    }

    /* Stage after the path: locked while steps are left, two choices once it is finished. */
    function whatsNextHTML(all, next) {
        const finished = all.length > 0 && !next;
        const label = `Stage ${data.stages.length + 1}`;
        const head = `
            <h2 class="journey-stage-title" id="journeyStageNext">
                <span class="journey-stage-label">${label}</span>
                What\u2019s next?
            </h2>`;

        if (!finished) {
            const left = all.filter(item => !isDone(item.step.id) && !isSkipped(item.step.id)).length;

            return `
                <section class="journey-stage journey-whats-next is-locked" id="journeyWhatsNext" aria-labelledby="journeyStageNext">
                    ${head}
                    <div class="journey-lock">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
                        <p><strong>${left} ${left === 1 ? "step" : "steps"} to go.</strong>
                        Finish the path to unlock a recommended path made from what you liked, or a
                        way to discover on your own.</p>
                    </div>
                    <p class="journey-skip"><a href="recommendation.html">Already know what you like? Discover on your own &rarr;</a></p>
                </section>
            `;
        }

        const status = nextPath.status;
        let guided;

        if (status === "loading") {
            guided = `<p class="journey-choice-status" role="status">Building your path\u2026</p>
                      <div class="journey-actions"><button class="journey-btn journey-btn-primary" type="button" disabled>Building\u2026</button></div>`;
        } else if (status === "ready") {
            guided = `<p class="journey-choice-status">Your path is ready below.</p>
                      <div class="journey-actions"><button class="journey-btn" type="button" data-next-build="different">Show different ones</button></div>`;
        } else {
            const note = status === "error"
                ? "Could not reach AniList. Check your connection and try again."
                : status === "empty"
                    ? "No new recommendations were found this time. Try again, or discover on your own."
                    : "";

            guided = `${note ? `<p class="journey-choice-status" role="status">${note}</p>` : ""}
                      <div class="journey-actions"><button class="journey-btn journey-btn-primary" type="button" data-next-build>${status === "idle" ? "Build my path" : "Try again"}</button></div>`;
        }

        const steps = recSteps();
        const list = status === "ready" && steps.length ? `
            <div class="journey-recommended">
                <h3 class="journey-recommended-title">Your recommended path</h3>
                <p class="journey-stage-text">Picked from the anime you finished and rated highest.</p>
                <ol class="journey-steps" start="${all.length + 1}">
                    ${steps.map((step, index) => stepHTML({ step, number: all.length + index + 1 }, null)).join("")}
                </ol>
            </div>` : "";

        return `
            <section class="journey-stage journey-whats-next" id="journeyWhatsNext" aria-labelledby="journeyStageNext" tabindex="-1">
                ${head}
                <p class="journey-stage-text">You finished the whole path. Pick how you want to continue.</p>

                <div class="journey-choices">
                    <article class="journey-choice journey-choice-guided">
                        <span class="journey-choice-tag">Guided</span>
                        <h3>A path made for you</h3>
                        <p>We look at the anime you finished and rated highest, then line up ${NEXT_COUNT} more you are likely to love.</p>
                        ${guided}
                    </article>

                    <article class="journey-choice journey-choice-discover">
                        <span class="journey-choice-tag">On your own</span>
                        <h3>Discover by yourself</h3>
                        <p>Prefer to explore? Filter by genre, year, score and more, and find your own next favourite.</p>
                        <div class="journey-actions"><a class="journey-btn" href="recommendation.html">Open Discover</a></div>
                    </article>
                </div>

                ${list}
            </section>
        `;
    }

    function render() {
        const all = pathSteps();
        const next = nextStep(all);
        const done = all.filter(item => isDone(item.step.id)).length;
        const percent = all.length ? Math.round((done / all.length) * 100) : 0;

        // Numbers for the stages that sit before this one on the path.
        let first = 0;

        const stages = data.stages.map((stage, index) => {
            const steps = all.filter(item => item.stage === stage);
            const shown = steps.filter(item => !hiddenIds.has(item.step.id));
            const start = first + 1;

            first += steps.length;

            return `
                <section class="journey-stage" aria-labelledby="journeyStage${index}">
                    <h2 class="journey-stage-title" id="journeyStage${index}">
                        <span class="journey-stage-label">Stage ${index + 1}</span>
                        ${escapeHTML(stage.title)}
                    </h2>
                    <p class="journey-stage-text">${escapeHTML(stage.text)}</p>
                    ${stage.tracks ? tabsHTML(stage) : ""}
                    ${shown.length ? `
                        <ol class="journey-steps" start="${start}">
                            ${shown.map(item => stepHTML(item, next)).join("")}
                        </ol>
                    ` : '<p class="journey-empty">Everything in this stage is already in your list.</p>'}
                </section>
            `;
        }).join("");

        root.innerHTML = `
            <header class="journey-hero">
                <h1>Start here</h1>
                <p class="journey-lead">New to anime? These are the ones to watch, in this order. Each one
                is chosen to be easy to begin with, and to make the next one more fun.</p>

                <div class="journey-progress">
                    <div class="journey-progress-bar" role="progressbar" aria-valuemin="0"
                        aria-valuemax="${all.length}" aria-valuenow="${done}" aria-label="Path progress">
                        <span style="width: ${percent}%"></span>
                    </div>
                    <p class="journey-progress-text">${done} of ${all.length} watched${done === 0 ? ". Start with step 1." : ""}</p>
                </div>

                <div class="journey-options">
                    <button class="journey-toggle" type="button" data-hide-listed aria-pressed="${hideListed}">
                        Hide anime already in my list
                    </button>
                    ${hideListed ? `<span class="journey-options-note">${hiddenIds.size} hidden</span>` : ""}
                </div>
            </header>

            ${loadFailed ? '<p class="journey-warning" role="status">Posters and details could not be loaded from AniList. Check your connection and refresh the page.</p>' : ""}

            ${upNextHTML(next, all)}
            ${stages}
            ${whatsNextHTML(all, next)}
        `;
    }

    /* Draws the page again without losing the user's place on it. */
    function redraw() {
        const active = document.activeElement;
        const keep = active && root.contains(active)
            ? ["data-watched", "data-track", "data-hide-listed", "data-next-build"].map(name => [name, active.getAttribute(name)]).find(pair => pair[1])
            : null;

        render();

        if (keep) root.querySelector(`[${keep[0]}="${keep[1]}"]`)?.focus();
    }


    /* ==================================================
       4. ACTIONS
    ================================================== */

    function toggleWatched(id) {
        if (!library) return;

        const step = pathSteps().find(item => item.step.id === id)?.step
            || data.stages.flatMap(stage => (stage.tracks ? stage.tracks.flatMap(track => track.steps) : stage.steps))
                .find(item => item.id === id)
            || recSteps().find(item => item.id === id);

        if (!step) return;

        const entry = library.get(id);

        if (entry?.status === DONE) {
            // Undo. A rated anime stays in the list, as Plan to watch; otherwise it leaves.
            if (entry.rating != null) library.set({ id, title: entry.title, image: entry.image }, "PLAN_TO_WATCH");
            else library.remove(id);

            return;
        }

        const card = cards.get(id);

        // Saved by library.js (browser or account). AniList is synchronised from the
        // account menu, with a preview: this page never writes to AniList itself.
        library.set({ id, title: card?.title || step.title, image: card?.image || "" }, DONE);
    }

    root.addEventListener("click", event => {
        const watched = event.target.closest("[data-watched]");

        if (watched) {
            toggleWatched(Number(watched.dataset.watched));
            return;
        }

        const build = event.target.closest("[data-next-build]");

        if (build) {
            buildNextPath({ different: build.dataset.nextBuild === "different" });
            return;
        }

        if (event.target.closest("[data-scroll-next]")) {
            const target = document.getElementById("journeyWhatsNext");
            const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

            target?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
            target?.focus({ preventScroll: true });
            return;
        }

        const tab = event.target.closest("[data-track]");

        if (tab) {
            saveTrack(tab.dataset.track);
            snapshotHidden();
            redraw();
            return;
        }

        if (event.target.closest("[data-hide-listed]")) {
            saveHideListed(!hideListed);
            snapshotHidden();
            redraw();
        }
    });

    // The library changed: from this page, the details dialog, or another tab.
    document.addEventListener("animeshenron:library-changed", event => {
        if (event.detail?.type !== "library") return;

        // Wait while the dialog is open; its own button would lose focus otherwise.
        if (document.querySelector("dialog.anime-details[open]")) {
            pendingRedraw = true;
        } else {
            redraw();
        }
    });

    let pendingRedraw = false;

    document.addEventListener("close", event => {
        if (pendingRedraw && event.target.matches?.("dialog.anime-details")) {
            pendingRedraw = false;
            redraw();
        }
    }, true);


    /* ==================================================
       5. START
    ================================================== */

    async function start() {
        trackId = readTrack();
        hideListed = readHideListed();
        nextPath = readNext();
        snapshotHidden();

        // The path is readable at once; posters and details fill in after.
        render();

        try {
            const list = await fetchAnimeCardsByIds([...allIds(), ...nextPath.ids]);

            cards = new Map(list.map(card => [card.id, card]));
        } catch (error) {
            console.error("Start here: could not load the anime:", error);
            loadFailed = true;
        }

        render();
    }

    start();
})();
