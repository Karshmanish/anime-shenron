/* ==================================================
   ANIME-SHENRON LIKES
   ==================================================
   The thumbs-up that goes with "Not interested" (hidden.js):

     thumbs-up    "I like this. Suggest more like it."
     thumbs-down  "Not interested." Hides it and suggests fewer like it.

   Both are on every anime card and in the details dialog. What the user
   picks is saved in this browser and teaches the recommendations: the
   genres of liked anime are favoured and the genres of anime marked "Not
   interested" are held back (see loadProfile in underrated.js, which the
   Underrated row and the Outside Your Taste card use).

   An anime is either liked or hidden, never both: liking a hidden anime
   brings it back, and hiding a liked one removes the like.

   Load after hidden.js (and before row.js draws any cards, so a liked
   anime is drawn as liked):
     <script src="likes.js"></script>

   Use it from other scripts:
     AnimeLikes.has(id)
     AnimeLikes.add({ id, title, image })
     AnimeLikes.remove(id)              one id, or an array of ids
     AnimeLikes.list()                  newest first: { id, title, image, likedAt }
     AnimeLikes.count()
     AnimeLikes.clear()
   "animeshenron:likes-changed" is fired on the document when anything
   changes, also when another tab changes it.
*/

(() => {
    "use strict";

    const LIKES_KEY = "animeShenronLiked";


    /* ==================================================
       1. THE SAVED LIST (never throws)
    ================================================== */

    function readJSON(key) {
        try {
            return JSON.parse(localStorage.getItem(key));
        } catch {
            return null;
        }
    }

    function cleanItems(raw) {
        const items = {};

        if (raw && typeof raw === "object" && raw.items && typeof raw.items === "object") {
            for (const entry of Object.values(raw.items)) {
                if (entry && Number.isInteger(entry.id)) {
                    items[entry.id] = {
                        id: entry.id,
                        title: String(entry.title || ""),
                        image: String(entry.image || ""),
                        likedAt: Number(entry.likedAt) || Date.now()
                    };
                }
            }
        }

        return items;
    }

    let items = cleanItems(readJSON(LIKES_KEY));

    function save() {
        try {
            localStorage.setItem(LIKES_KEY, JSON.stringify({ version: 1, items }));
            return true;
        } catch {
            return false;        // storage full or blocked
        }
    }

    function emit() {
        document.dispatchEvent(new CustomEvent("animeshenron:likes-changed"));
    }

    const idOf = value => Number(value);

    function has(id) {
        return Object.prototype.hasOwnProperty.call(items, idOf(id));
    }

    function add(anime) {
        const id = idOf(anime?.id);

        if (!Number.isInteger(id)) return false;

        const before = items[id];

        items[id] = {
            id,
            title: String(anime.title || before?.title || ""),
            image: String(anime.image || before?.image || ""),
            likedAt: Date.now()
        };

        if (!save()) {
            if (before) items[id] = before;
            else delete items[id];

            return false;
        }

        // Liked and hidden cannot both be true.
        window.AnimeHidden?.remove(id);

        emit();

        return true;
    }

    function remove(ids) {
        const keys = (Array.isArray(ids) ? ids : [ids]).map(idOf).filter(id => has(id));

        if (!keys.length) return 0;

        const before = items;

        items = { ...items };
        keys.forEach(id => { delete items[id]; });

        if (!save()) {
            items = before;
            return 0;
        }

        emit();

        return keys.length;
    }

    function list() {
        return Object.values(items)
            .sort((a, b) => b.likedAt - a.likedAt)
            .map(entry => ({ ...entry }));
    }

    function clear() {
        if (!Object.keys(items).length) return;

        items = {};
        save();
        emit();
    }

    // Another tab changed the list.
    window.addEventListener("storage", event => {
        if (event.key === LIKES_KEY) {
            items = cleanItems(readJSON(LIKES_KEY));
            emit();
        }
    });

    // Hiding an anime takes its like away.
    document.addEventListener("animeshenron:hidden-changed", () => {
        if (!window.AnimeHidden) return;

        const dropped = Object.keys(items).filter(id => window.AnimeHidden.has(id));

        if (dropped.length) remove(dropped);
    });

    window.AnimeLikes = {
        has,
        add,
        remove,
        list,
        count: () => Object.keys(items).length,
        clear
    };


    /* ==================================================
       2. THE THUMBS-UP ON CARDS
       row.js draws the button (data-like-anime). Cards drawn later already
       carry the right state; this keeps all of them right when it changes.
    ================================================== */

    function syncCards() {
        document.querySelectorAll("[data-like-anime]").forEach(button => {
            const liked = has(button.dataset.likeAnime);

            button.setAttribute("aria-pressed", String(liked));
            button.title = liked ? "Liked. Press to undo" : "Like: suggest more like this";
        });
    }

    document.addEventListener("animeshenron:likes-changed", syncCards);

    document.addEventListener("click", event => {
        const button = event.target.closest("[data-like-anime]");

        if (!button) return;

        const id = Number(button.dataset.likeAnime);

        if (has(id)) {
            remove(id);
            return;
        }

        const card = button.closest(".anime-card");

        add({
            id,
            title: card?.querySelector(".title")?.textContent.trim() || "",
            image: card?.querySelector(".poster-image")?.getAttribute("src") || ""
        });
    });


    /* ==================================================
       3. THE BUTTON IN THE DETAILS DIALOG
    ================================================== */

    let shown = null;      // { id, title, image } of the anime in the dialog

    function dialogButton() {
        return document.querySelector(".anime-details .ad-like-button");
    }

    function syncDialogButton() {
        const button = dialogButton();

        if (!button || !shown) return;

        const liked = has(shown.id);

        button.textContent = liked ? "Liked \u2713" : "Like";
        button.setAttribute("aria-pressed", String(liked));
    }

    document.addEventListener("animeshenron:details-opened", event => {
        shown = event.detail;

        const actions = document.querySelector(".anime-details .ad-actions");

        if (!actions) return;

        if (!dialogButton()) {
            const button = document.createElement("button");

            button.type = "button";
            button.className = "ad-btn ad-like-button";

            button.addEventListener("click", () => {
                if (!shown) return;

                if (has(shown.id)) remove(shown.id);
                else add(shown);
            });

            // Like comes before Not interested.
            const hide = actions.querySelector(".ad-hide-button");

            if (hide) hide.before(button);
            else actions.append(button);
        }

        syncDialogButton();
    });

    document.addEventListener("animeshenron:details-loading", () => {
        shown = null;
    });

    document.addEventListener("animeshenron:likes-changed", syncDialogButton);
})();
