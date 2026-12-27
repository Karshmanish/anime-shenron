/* ==================================================
   ANIME-SHENRON "NOT INTERESTED"
   ==================================================
   Lets the user hide anime they do not want to see again.

     - A small x on every anime card (rows and result grids) hides that
       anime. A message appears with Undo.
     - The details dialog gets a "Not interested" button next to
       "Add to list".
     - Hidden anime stay out of the Underrated row, the Surprise button and
       the discover and filter results. Searching for one by name still finds
       it, because that is asking for it. The hidden list is on
       browse.html?view=hidden, where anime are brought back.
     - A second, optional choice: "Hide anime already in my list" (the
       checkbox on the recommendation page) keeps anime the user has
       already added out of the discover and filter results.

   Everything is saved in this browser (localStorage), like library.js.
   Load after library.js; the card buttons are drawn by row.js:
     <script src="hidden.js"></script>

   Use it from other scripts:
     AnimeHidden.has(id)              is it hidden?
     AnimeHidden.add({ id, title, image })
     AnimeHidden.remove(id)           one id, or an array of ids
     AnimeHidden.list()               newest first: { id, title, image, hiddenAt }
     AnimeHidden.count()
     AnimeHidden.clear()
     AnimeHidden.hideListed           true when anime in the user's list are hidden too
     AnimeHidden.setHideListed(true)
     AnimeHidden.shouldSkip(id, { listed })
                                      should a discovery view leave it out?
                                      (listed: true also applies "hide anime already
                                      in my list")
   "animeshenron:hidden-changed" is fired on the document when anything
   changes, also when another tab changes it.
*/

(() => {
    "use strict";

    const HIDDEN_KEY = "animeShenronHidden";
    const PREFERENCE_KEY = "animeShenronHideListed";
    const TOAST_SECONDS = 7;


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
                        hiddenAt: Number(entry.hiddenAt) || Date.now()
                    };
                }
            }
        }

        return items;
    }

    let items = cleanItems(readJSON(HIDDEN_KEY));
    let hideListed = localStorage.getItem(PREFERENCE_KEY) === "1";

    function save() {
        try {
            localStorage.setItem(HIDDEN_KEY, JSON.stringify({ version: 1, items }));
            return true;
        } catch {
            return false;        // storage full or blocked
        }
    }

    function emit() {
        document.dispatchEvent(new CustomEvent("animeshenron:hidden-changed"));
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
            hiddenAt: Date.now()
        };

        if (!save()) {
            if (before) items[id] = before;
            else delete items[id];

            return false;
        }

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
            .sort((a, b) => b.hiddenAt - a.hiddenAt)
            .map(entry => ({ ...entry }));
    }

    function clear() {
        if (!Object.keys(items).length) return;

        items = {};
        save();
        emit();
    }

    function setHideListed(value) {
        hideListed = Boolean(value);

        try {
            if (hideListed) localStorage.setItem(PREFERENCE_KEY, "1");
            else localStorage.removeItem(PREFERENCE_KEY);
        } catch {
            // The choice still holds until the page is closed.
        }

        emit();
    }

    function shouldSkip(id, { listed = false } = {}) {
        if (has(id)) return true;

        return Boolean(listed && hideListed && window.AnimeLibrary?.get(id));
    }

    // Another tab changed the list.
    window.addEventListener("storage", event => {
        if (event.key === HIDDEN_KEY) {
            items = cleanItems(readJSON(HIDDEN_KEY));
            emit();
        } else if (event.key === PREFERENCE_KEY) {
            hideListed = event.newValue === "1";
            emit();
        }
    });

    window.AnimeHidden = {
        has,
        add,
        remove,
        list,
        count: () => Object.keys(items).length,
        clear,
        get hideListed() { return hideListed; },
        setHideListed,
        shouldSkip
    };


    /* ==================================================
       2. CARDS ON THE PAGE
       A hidden anime's cards stay in the page (so Undo can bring them
       back) but are not shown.
    ================================================== */

    function cardsOf(id) {
        return document.querySelectorAll(`.anime-card[data-anime-id="${id}"]`);
    }

    function setCardHidden(card, hidden) {
        // In a result grid the card sits in a list item that must go with it.
        const target = card.parentElement?.tagName === "LI" ? card.parentElement : card;

        target.hidden = hidden;
    }

    /* Makes every card on the page match the saved list. */
    function syncCards() {
        document.querySelectorAll(".anime-card[data-anime-id]").forEach(card => {
            // Only cards that belong to a discovery view are ever hidden.
            if (card.closest(".no-hide")) return;

            setCardHidden(card, has(card.dataset.animeId));
        });
    }

    document.addEventListener("animeshenron:hidden-changed", syncCards);


    /* ==================================================
       3. THE MESSAGE WITH UNDO
    ================================================== */

    let toast = null;
    let toastTimer = null;

    function hideToast() {
        clearTimeout(toastTimer);
        toast?.remove();
        toast = null;
    }

    function showToast(text, onUndo) {
        hideToast();

        toast = document.createElement("div");
        toast.className = "hidden-toast";
        toast.setAttribute("role", "status");

        const message = document.createElement("span");
        message.className = "hidden-toast-text";
        message.textContent = text;

        const undo = document.createElement("button");
        undo.type = "button";
        undo.className = "hidden-toast-undo";
        undo.textContent = "Undo";

        undo.addEventListener("click", () => {
            onUndo();
            hideToast();
        });

        toast.append(message, undo);
        document.body.append(toast);

        toastTimer = setTimeout(hideToast, TOAST_SECONDS * 1000);
    }

    function hideWithUndo(anime) {
        if (!add(anime)) {
            showToast("Could not save. Your browser may be blocking storage.", () => {});
            return;
        }

        showToast(`Hidden: ${anime.title || "this anime"}`, () => remove(anime.id));
    }


    /* ==================================================
       4. THE x ON A CARD
    ================================================== */

    document.addEventListener("click", event => {
        const button = event.target.closest("[data-hide-anime]");

        if (!button) return;

        const card = button.closest(".anime-card");

        hideWithUndo({
            id: Number(button.dataset.hideAnime),
            title: card?.querySelector(".title")?.textContent.trim() || "",
            image: card?.querySelector(".poster-image")?.getAttribute("src") || ""
        });
    });


    /* ==================================================
       5. THE BUTTON IN THE DETAILS DIALOG
    ================================================== */

    let shown = null;      // { id, title, image } of the anime in the dialog

    function dialogButton() {
        return document.querySelector(".anime-details .ad-hide-button");
    }

    function syncDialogButton() {
        const button = dialogButton();

        if (!button || !shown) return;

        const hidden = has(shown.id);

        button.textContent = hidden ? "Hidden. Undo" : "Not interested";
        button.setAttribute("aria-pressed", String(hidden));
    }

    document.addEventListener("animeshenron:details-opened", event => {
        shown = event.detail;

        const actions = document.querySelector(".anime-details .ad-actions");

        if (!actions) return;

        if (!dialogButton()) {
            const button = document.createElement("button");

            button.type = "button";
            button.className = "ad-btn ad-hide-button";

            button.addEventListener("click", () => {
                if (!shown) return;

                if (has(shown.id)) remove(shown.id);
                else add(shown);
            });

            actions.append(button);
        }

        syncDialogButton();
    });

    document.addEventListener("animeshenron:details-loading", () => {
        shown = null;
    });

    document.addEventListener("animeshenron:hidden-changed", syncDialogButton);

    syncCards();
})();
