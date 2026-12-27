/* ==================================================
   ANIME-SHENRON HERO CAROUSEL
   ==================================================
   The big featured-anime carousel at the top of index.html.

   Each slide shows, bottom left: rating, format and year, the anime's
   LOGO (its title written the way the anime writes it) or, when no logo is
   known, the title as plain text, a short synopsis, and two buttons.

   Needs (loaded first): utils.js, api.js. Load after them:
     <script src="hero.js"></script>

   --------------------------------------------------
   TITLE LOGOS
   --------------------------------------------------
   AniList has no title logos, so they come from TMDB (themoviedb.org),
   which has them for most anime. Without a key everything still works and
   the title is shown as text.
     1. Make a free account at https://www.themoviedb.org and open
        Settings > API to get an API key (or a "read access token").
     2. Paste it between the quotes of TMDB_KEY below, or set
        window.ANIME_SHENRON = { tmdbApiKey: "..." } before this file.
     3. TMDB asks that a site using its data says so, so put
        "This product uses the TMDB API but is not endorsed or certified
        by TMDB." in the footer.
   The key is visible to anyone who views the page source. That is the
   normal way TMDB is used from a browser; once the backend exists, ask
   it for logos instead and the key can stay on the server.

   A logo is only used when TMDB's entry is an animation whose name matches
   the anime's title. No logo is better than the wrong one.
   Logos are found once and kept with the hero data for 24 hours.
*/

(() => {
    "use strict";

    if (typeof anilistRequest !== "function" || typeof htmlToText !== "function") {
        console.error("hero.js needs utils.js and api.js loaded before it.");
        return;
    }


    /* ==================================================
       1. SETTINGS
    ================================================== */

    const HERO_SLIDE_COUNT = 8;
    const HERO_AUTO_SLIDE_DELAY = 10000;
    const HERO_CACHE_KEY = "animeShenronHero3";    // new name: the saved slides now carry a trailer
    const HERO_CACHE_DURATION = 3 * 60 * 60 * 1000;     // trending moves during the day
    const SWIPE_DISTANCE = 50;

    // Tapping the left or right part of the hero turns the slide. This is
    // how much of the width counts on each side (the middle does nothing).
    const TAP_ZONE = 0.3;

    const TMDB_KEY = "";    // paste your TMDB key here (see the top of this file)
    const TMDB_API_KEY = String((window.ANIME_SHENRON || {}).tmdbApiKey || TMDB_KEY).trim();
    const TMDB_API = "https://api.themoviedb.org/3";
    const TMDB_IMAGES = "https://image.tmdb.org/t/p/";
    const TMDB_ANIMATION_GENRE = 16;


    /* ==================================================
       2. ELEMENTS AND STATE
    ================================================== */

    const heroCarousel = document.querySelector(".hero-carousel");
    const leftArrow = document.querySelector(".left-arrow");
    const rightArrow = document.querySelector(".right-arrow");
    const pagination = document.querySelector(".pagination");

    if (!heroCarousel || !pagination) return;

    let heroAnime = [];                 // the anime on the slides, in order
    let currentSlideIndex = 0;
    let autoSlideTimer = null;

    heroCarousel.setAttribute("role", "region");
    heroCarousel.setAttribute("aria-roledescription", "carousel");
    heroCarousel.setAttribute("aria-label", "Trending anime");
    pagination.setAttribute("role", "group");
    pagination.setAttribute("aria-label", "Choose a slide");
    pagination.style.setProperty("--hero-delay", `${HERO_AUTO_SLIDE_DELAY}ms`);


    /* ==================================================
       3. FETCH TRENDING ANIME (kept for a day)
    ================================================== */

    const HERO_QUERY = `
        query {
            Page(page: 1, perPage: 24) {
                media(type: ANIME, sort: TRENDING_DESC, isAdult: false) {
                    id
                    title {
                        english
                        romaji
                        native
                    }
                    description
                    bannerImage
                    coverImage {
                        extraLarge
                        large
                    }
                    averageScore
                    format
                    trailer {
                        id
                        site
                    }
                    seasonYear
                    startDate {
                        year
                    }
                }
            }
        }
    `;

    function readHeroCache() {
        try {
            const cached = JSON.parse(localStorage.getItem(HERO_CACHE_KEY));

            if (
                cached &&
                Date.now() - cached.timestamp < HERO_CACHE_DURATION &&
                Array.isArray(cached.anime) &&
                cached.anime.length > 0
            ) {
                return cached.anime;
            }
        } catch (error) {
            console.warn("Hero cache could not be read:", error);
        }

        return null;
    }

    // The time stays the one of the first save, so logos found later do not
    // make the list live longer than a day.
    function saveHeroCache(list) {
        let timestamp = Date.now();

        try {
            const previous = JSON.parse(localStorage.getItem(HERO_CACHE_KEY));

            if (previous?.timestamp && Date.now() - previous.timestamp < HERO_CACHE_DURATION) {
                timestamp = previous.timestamp;
            }
        } catch {
            // No earlier save.
        }

        try {
            localStorage.setItem(HERO_CACHE_KEY, JSON.stringify({ timestamp, anime: list }));
        } catch (error) {
            console.warn("Hero results could not be cached:", error);
        }
    }

    async function fetchHeroAnime() {
        const cached = readHeroCache();

        if (cached) return cached;

        const data = await anilistRequest(HERO_QUERY);
        const media = data.Page?.media || [];

        // Slides with a wide banner look best; cover-only ones fill the gaps.
        const hasBanner = item => Boolean(item.bannerImage);
        const hasCover = item => Boolean(item.coverImage?.extraLarge || item.coverImage?.large);

        const chosen = [
            ...media.filter(hasBanner),
            ...media.filter(item => !hasBanner(item) && hasCover(item))
        ].slice(0, HERO_SLIDE_COUNT);

        const anime = chosen.map(item => {
            const poster = item.coverImage?.extraLarge || item.coverImage?.large || "";

            return {
                id: item.id,
                title: item.title?.english || item.title?.romaji || "Untitled Anime",
                english: item.title?.english || "",
                romaji: item.title?.romaji || "",
                native: item.title?.native || "",
                synopsis: htmlToText(item.description).slice(0, 420) || "Discover this trending anime.",
                image: item.bannerImage || poster,
                poster,
                trailerUrl: trailerUrl(item.trailer),
                rating: item.averageScore != null ? (item.averageScore / 10).toFixed(1) : "",
                format: formatLabel(item.format),
                year: item.startDate?.year || item.seasonYear || ""
            };
        });

        if (!anime.length) {
            throw new Error("AniList returned no usable hero images.");
        }

        saveHeroCache(anime);

        return anime;
    }


    /* ==================================================
       4. TITLE LOGOS (from TMDB)
    ================================================== */

    async function tmdbGet(path, params = {}) {
        const url = new URL(TMDB_API + path);
        const headers = { Accept: "application/json" };

        // A v3 key goes in the address; a long "read access token" is sent as a header.
        if (TMDB_API_KEY.length > 40) headers.Authorization = `Bearer ${TMDB_API_KEY}`;
        else url.searchParams.set("api_key", TMDB_API_KEY);

        Object.entries(params).forEach(([name, value]) => url.searchParams.set(name, value));

        const response = await fetch(url, { headers });

        if (!response.ok) {
            const error = new Error(`TMDB answered ${response.status}`);

            error.status = response.status;

            throw error;
        }

        return response.json();
    }

    /* "Jujutsu Kaisen Season 2" -> "Jujutsu Kaisen" */
    function withoutSeason(name) {
        return name.replace(
            /\s*(?:[:\-\u2013]\s*)?(?:the\s+)?(?:final\s+season|season\s*\d+|\d+(?:st|nd|rd|th)\s+season|part\s*\d+|cour\s*\d+).*$/i,
            ""
        ).trim();
    }

    /* The names TMDB might know this anime by. */
    function nameVariants(anime) {
        const names = [];

        [anime.english, anime.romaji].forEach(name => {
            if (!name) return;

            names.push(name);

            const short = withoutSeason(name);

            if (short.length >= 2) names.push(short);
        });

        return [...new Set(names)];
    }

    /* The first TMDB result that is an animation with one of our names. */
    function findTmdbMatch(results, anime, variants) {
        const known = new Set(
            [...variants, anime.native].map(normalizeSearchText).filter(Boolean)
        );

        return results.find(result => {
            if (!(result.genre_ids || []).includes(TMDB_ANIMATION_GENRE)) return false;

            return [result.name, result.title, result.original_name, result.original_title]
                .map(normalizeSearchText)
                .some(name => name && known.has(name));
        }) || null;
    }

    /* Best logo of a TMDB entry: English, then textless, then Japanese. */
    function pickLogo(logos) {
        const rank = logo => logo.iso_639_1 === "en" ? 3 : logo.iso_639_1 == null ? 2 : 1;

        const best = [...logos].sort((a, b) =>
            rank(b) - rank(a) || (b.vote_average || 0) - (a.vote_average || 0)
        )[0];

        if (!best?.file_path) return "";

        // A vector logo has no smaller sizes.
        return TMDB_IMAGES + (best.file_path.endsWith(".svg") ? "original" : "w500") + best.file_path;
    }

    /* The logo's address, "" when TMDB has none for this anime. */
    async function findLogo(anime) {
        const kind = anime.format === "Movie" ? "movie" : "tv";
        const variants = nameVariants(anime);

        let match = null;

        for (const query of variants.slice(0, 2)) {
            const found = await tmdbGet(`/search/${kind}`, { query, include_adult: "false" });

            match = findTmdbMatch(found.results || [], anime, variants);

            if (match) break;
        }

        if (!match) return "";

        const images = await tmdbGet(`/${kind}/${match.id}/images`, {
            include_image_language: "en,ja,null"
        });

        return pickLogo(images.logos || []);
    }

    /*
     * Finds the logos nobody has looked for yet, slide by slide (the first
     * slide first), and puts each one on its slide as soon as it is found.
     * A failure leaves that anime for the next visit; a refused key stops it.
     */
    async function resolveLogos() {
        if (!TMDB_API_KEY) return;

        let changed = false;

        for (const anime of heroAnime) {
            if (anime.logo !== undefined) continue;

            try {
                anime.logo = (await findLogo(anime)) || null;
                changed = true;

                const title = heroCarousel.querySelector(`.slide[data-anime-id="${anime.id}"] .hero-title`);

                if (title) fillTitle(title, anime);
            } catch (error) {
                console.warn(`Logo for "${anime.title}" could not be loaded:`, error.message);

                if (error.status === 401 || error.status === 403) {
                    console.warn("TMDB refused the key, so no more logos will be asked for.");
                    break;
                }
            }
        }

        if (changed) saveHeroCache(heroAnime);
    }


    /* ==================================================
       5. CREATE A HERO SLIDE
    ================================================== */

    /* The logo when there is one, otherwise the title as text. */
    function fillTitle(heading, anime) {
        heading.classList.remove("has-logo");
        heading.textContent = anime.title;

        if (!anime.logo) return;

        const image = new Image();

        image.alt = anime.title;
        image.decoding = "async";
        image.referrerPolicy = "no-referrer";

        // A logo that does not load leaves the text title in place.
        image.addEventListener("load", () => {
            heading.classList.add("has-logo");
            heading.replaceChildren(image);
        });

        image.src = anime.logo;
    }

    function metaItem(className, text) {
        const item = document.createElement("li");

        item.className = className;
        item.textContent = text;

        return item;
    }

    function createSlide(anime, index) {
        const slide = document.createElement("div");

        slide.className = `slide${index === 0 ? " active" : ""}`;
        slide.dataset.animeId = anime.id;
        slide.setAttribute("role", "group");
        slide.setAttribute("aria-roledescription", "slide");
        slide.setAttribute("aria-label", `${index + 1} of ${heroAnime.length}`);

        // The two pictures this slide can use. hero.css puts them under the dark
        // fades and picks one: the wide banner normally, and on phones the
        // tall cover, which fits a phone-shaped hero much better.
        slide.style.setProperty("--hero-banner", `url("${cssUrl(anime.image)}")`);
        slide.style.setProperty("--hero-poster", `url("${cssUrl(anime.poster || anime.image)}")`);

        const content = document.createElement("div");
        content.className = "slide-content";

        const meta = document.createElement("ul");
        meta.className = "hero-meta";
        meta.setAttribute("aria-label", "Quick facts");

        if (anime.rating) meta.append(metaItem("hero-rating", `\u2605 ${anime.rating}`));
        if (anime.format) meta.append(metaItem("hero-tag", anime.format));
        if (anime.year) meta.append(metaItem("hero-tag", String(anime.year)));

        const title = document.createElement("h1");
        title.className = "hero-title";
        fillTitle(title, anime);

        const synopsis = document.createElement("p");
        synopsis.textContent = anime.synopsis;

        const buttons = document.createElement("div");
        buttons.className = "hero-buttons";

        // A slide whose anime has no trailer shows only View Details.
        if (anime.trailerUrl) {
            const trailerButton = document.createElement("button");
            trailerButton.className = "trailer-button";
            trailerButton.textContent = "Watch Trailer";
            trailerButton.type = "button";
            trailerButton.dataset.trailerUrl = anime.trailerUrl;
            buttons.append(trailerButton);
        }

        const detailsButton = document.createElement("button");
        detailsButton.className = "details-button";
        detailsButton.textContent = "View Details";
        detailsButton.type = "button";
        detailsButton.dataset.openDetails = anime.id;

        buttons.append(detailsButton);
        content.append(...(meta.children.length ? [meta] : []), title, synopsis, buttons);
        slide.append(content);

        return slide;
    }


    /* ==================================================
       6. CREATE SLIDES AND PAGINATION
    ================================================== */

    function renderHero(animeList) {
        heroAnime = animeList;

        // Keep the existing arrow buttons and pagination container.
        heroCarousel.querySelectorAll(".slide").forEach(slide => slide.remove());
        pagination.replaceChildren();

        animeList.forEach((anime, index) => {
            heroCarousel.insertBefore(createSlide(anime, index), leftArrow || pagination);

            // A real button with a roomy hit area; the little bar is drawn by CSS.
            const indicator = document.createElement("button");

            indicator.className = `indicator${index === 0 ? " active" : ""}`;
            indicator.type = "button";
            indicator.setAttribute("aria-label", `Show slide ${index + 1}: ${anime.title}`);

            indicator.addEventListener("click", event => {
                event.stopPropagation();
                goToSlide(index);
                restartAutoSlide();
            });

            pagination.append(indicator);
        });

        currentSlideIndex = 0;
    }


    /* ==================================================
       7. UPDATE AND CHANGE SLIDES
    ================================================== */

    function updateCarousel() {
        const slides = heroCarousel.querySelectorAll(".slide");
        const indicators = pagination.querySelectorAll(".indicator");

        slides.forEach((slide, index) => {
            const active = index === currentSlideIndex;

            slide.classList.toggle("active", active);
            slide.setAttribute("aria-hidden", String(!active));

            // Hidden slides must not take Tab focus.
            slide.querySelectorAll("button").forEach(button => {
                button.tabIndex = active ? 0 : -1;
            });
        });

        indicators.forEach((indicator, index) => {
            const active = index === currentSlideIndex;

            indicator.classList.remove("active");

            if (active) {
                // Starts the little progress bar again from the left.
                void indicator.offsetWidth;
                indicator.classList.add("active");
            }

            if (active) indicator.setAttribute("aria-current", "true");
            else indicator.removeAttribute("aria-current");
        });
    }

    function changeSlide(direction) {
        const count = heroCarousel.querySelectorAll(".slide").length;

        if (!count) return;

        currentSlideIndex = (currentSlideIndex + direction + count) % count;
        updateCarousel();
    }

    function goToSlide(index) {
        const count = heroCarousel.querySelectorAll(".slide").length;

        if (index < 0 || index >= count) return;

        currentSlideIndex = index;
        updateCarousel();
    }


    /* ==================================================
       8. AUTO SLIDE
    ================================================== */

    function stopAutoSlide() {
        clearInterval(autoSlideTimer);
        autoSlideTimer = null;
    }

    function startAutoSlide() {
        stopAutoSlide();

        autoSlideTimer = setInterval(() => changeSlide(1), HERO_AUTO_SLIDE_DELAY);
    }

    function restartAutoSlide() {
        startAutoSlide();
    }

    // No point turning slides in a tab nobody is looking at.
    document.addEventListener("visibilitychange", () => {
        if (!heroAnime.length) return;

        if (document.hidden) stopAutoSlide();
        else startAutoSlide();
    });


    /* ==================================================
       9. ARROWS AND SWIPING
    ================================================== */

    leftArrow?.addEventListener("click", event => {
        event.stopPropagation();
        changeSlide(-1);
        restartAutoSlide();
    });

    rightArrow?.addEventListener("click", event => {
        event.stopPropagation();
        changeSlide(1);
        restartAutoSlide();
    });

    // A horizontal swipe on a touch screen turns the slide.
    let touchStartX = null;
    let touchStartY = null;

    heroCarousel.addEventListener("touchstart", event => {
        const touch = event.changedTouches[0];

        touchStartX = touch.clientX;
        touchStartY = touch.clientY;
    }, { passive: true });

    heroCarousel.addEventListener("touchend", event => {
        if (touchStartX === null) return;

        const touch = event.changedTouches[0];
        const dx = touch.clientX - touchStartX;
        const dy = touch.clientY - touchStartY;

        touchStartX = null;
        touchStartY = null;

        if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
            changeSlide(dx < 0 ? 1 : -1);
            restartAutoSlide();
        }
    }, { passive: true });


    /* ==================================================
       9b. TAPPING THE SIDES
       The left 30% of the hero goes to the previous slide and the right
       30% to the next one. Buttons, links and the pagination keep doing
       their own job, and the middle part does nothing.
    ================================================== */

    /* "left", "right" or "" for the part of the hero under this x position. */
    function tapZone(clientX) {
        const box = heroCarousel.getBoundingClientRect();

        if (!box.width) return "";

        const position = (clientX - box.left) / box.width;

        if (position < TAP_ZONE) return "left";
        if (position > 1 - TAP_ZONE) return "right";

        return "";
    }

    heroCarousel.addEventListener("click", event => {
        // Real controls (buttons, links, the pagination bar) are not taps on the sides.
        if (event.target.closest("button, a, .pagination")) return;

        // Selecting text with the mouse also ends in a click; leave that alone.
        if (window.getSelection?.().toString()) return;

        const zone = tapZone(event.clientX);

        if (!zone) return;

        changeSlide(zone === "left" ? -1 : 1);
        restartAutoSlide();
    });

    // The pointer shows which way a click would go.
    heroCarousel.addEventListener("mousemove", event => {
        const overControl = event.target.closest("button, a, .pagination");

        heroCarousel.dataset.zone = overControl ? "" : tapZone(event.clientX);
    });

    heroCarousel.addEventListener("mouseleave", () => {
        heroCarousel.dataset.zone = "";
    });


    /* ==================================================
       10. THE TRAILER BUTTON
       Opens the anime's trailer, on the site AniList lists it on (YouTube or
       Dailymotion), in a new tab. Adding an anime to the library is done in
       View Details.
    ================================================== */

    function trailerUrl(trailer) {
        const id = trailer?.id ? encodeURIComponent(trailer.id) : "";
        const site = String(trailer?.site || "").toLowerCase();

        if (!id) return "";
        if (site === "youtube") return `https://www.youtube.com/watch?v=${id}`;
        if (site === "dailymotion") return `https://www.dailymotion.com/video/${id}`;

        return "";
    }

    heroCarousel.addEventListener("click", event => {
        const button = event.target.closest(".trailer-button");

        if (button) window.open(button.dataset.trailerUrl, "_blank", "noopener,noreferrer");
    });


    /* ==================================================
       11. LOAD HERO DATA
    ================================================== */

    function showMessage(text) {
        heroCarousel.querySelector(".hero-loading")?.remove();

        const message = document.createElement("p");

        message.className = "row-message hero-loading";
        message.textContent = text;
        heroCarousel.prepend(message);
    }

    async function initializeHero() {
        showMessage("Loading trending anime...");

        try {
            const animeList = await fetchHeroAnime();

            heroCarousel.querySelector(".hero-loading")?.remove();

            renderHero(animeList);
            updateCarousel();
            startAutoSlide();

            // Logos arrive a moment later and replace the text titles.
            resolveLogos();
        } catch (error) {
            console.error("Hero carousel failed to load:", error);

            showMessage("Trending anime could not load. Please refresh the page.");
        }
    }

    initializeHero();
})();
