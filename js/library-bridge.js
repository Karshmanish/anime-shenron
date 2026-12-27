/* ==================================================
   ANIME-SHENRON LIBRARY BRIDGE
   ==================================================
   Connects the details dialog (details.js) to the saved list and
   history (library.js). Neither file knows about the other; this one
   listens to both and passes things along.

   What it does (nothing here talks to AniList: changes are saved by
   library.js, in the browser for guests and on the Anime-Shenron server for
   logged-in users. Syncing with AniList is done from the account menu, with
   a preview and an approval):
     - "Add to list" opens a small picker under the button with the
       statuses from library.js (Watching, Completed, Plan to watch,
       On hold, Dropped). Nothing is saved until one is chosen.
     - When the anime is already in the list, the button reads
       "In list: Watching" and opens the same picker. The current
       status is highlighted, another one moves the anime, and
       "Remove from list" takes it out. A saved rating is kept.
     - Every anime that opens in the dialog is added to History.
     - The button stays correct when the list changes, even from
       another browser tab.

   Load it on every page that has the details dialog, AFTER
   library.js and details.js:
     <script src="library.js"></script>
     <script src="details.js"></script>
     <script src="library-bridge.js"></script>
   The picker's look is in details.css (section 10).
*/

(() => {
    "use strict";

    if (!window.AnimeLibrary || !window.AnimeDetails) {
        console.error("library-bridge.js needs library.js and details.js loaded before it.");
        return;
    }

    const SAVE_ERROR = "Could not save. Your browser may be blocking storage.";

    // Why a change could not be made: the library knows (not logged in yet, server unreachable...).
    function failureText() {
        return AnimeLibrary.lastError()?.message || SAVE_ERROR;
    }

    /*
     * Logged-in lists are saved in the background. Shows "Saving..." now and the
     * real outcome when the server has answered. If the save failed, library.js
     * has already put the list back, so the button is already correct.
     */
    async function reportOutcome(id, doneText) {
        syncDialog("Saving...");

        const outcome = await AnimeLibrary.whenSaved(id);

        if (!shown || shown.id !== id) return;       // another anime is on screen now

        syncDialog(outcome.ok ? doneText : outcome.message);
    }

    let shown = null;     // { id, title, image } of the anime in the dialog
    let picker = null;    // the open picker, or null


    /* ==================================================
       1. HELPERS
    ================================================== */

    function statusLabel(status) {
        return AnimeLibrary.STATUSES.find(item => item.value === status)?.label || status;
    }

    function dialogIsOpen() {
        return Boolean(document.querySelector("dialog.anime-details[open]"));
    }

    function addButton() {
        return document.querySelector('.anime-details [data-ref="addButton"]');
    }

    /*
     * Makes the button match the saved data. Pass a message to show on the
     * line under it (otherwise that line is cleared).
     */
    function syncDialog(message = "") {
        const entry = shown ? AnimeLibrary.get(shown.id) : null;

        AnimeDetails.setAddLabel(entry ? `In list: ${statusLabel(entry.status)}` : "Add to list");
        AnimeDetails.setStatus(message);
    }


    /* ==================================================
       2. THE PICKER
    ================================================== */

    function closePicker({ restoreFocus = false } = {}) {
        if (!picker) return;

        picker.remove();
        picker = null;

        const button = addButton();

        button?.setAttribute("aria-expanded", "false");
        if (restoreFocus) button?.focus();
    }

    async function choose(status) {
        const before = AnimeLibrary.get(shown.id)?.status;

        closePicker({ restoreFocus: true });

        // Choosing what it already is changes nothing.
        if (status === before) {
            syncDialog();
            return;
        }

        const id = shown.id;
        const saved = AnimeLibrary.set(shown, status);

        if (!saved) {
            syncDialog(failureText());
            return;
        }

        const done = `${before ? "Moved to" : "Added to"} ${statusLabel(status)}.`;

        syncDialog(done);

        await reportOutcome(id, done);
    }


    function removeFromList() {
        closePicker({ restoreFocus: true });

        const id = shown.id;
        const removed = AnimeLibrary.remove(id);

        if (!removed) {
            syncDialog(failureText());
            return;
        }

        syncDialog("Removed from your list.");

        reportOutcome(id, "Removed from your list.");
    }

    function chip(text, className, onClick, pressed) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = className;
        button.textContent = text;

        if (pressed !== undefined) button.setAttribute("aria-pressed", String(pressed));

        button.addEventListener("click", onClick);

        return button;
    }

    function openPicker() {
        const button = addButton();
        const actions = button?.closest(".ad-actions");

        if (!actions || !shown) return;

        closePicker();

        const current = AnimeLibrary.get(shown.id)?.status ?? null;

        picker = document.createElement("div");
        picker.className = "ad-picker";
        picker.setAttribute("role", "group");
        picker.setAttribute("aria-label", "Choose a list");

        const title = document.createElement("p");

        title.className = "ad-picker-title";
        title.textContent = current ? "Move to another list" : "Add to which list?";

        picker.append(
            title,
            ...AnimeLibrary.STATUSES.map(item =>
                chip(item.label, "ad-chip", () => choose(item.value), item.value === current)
            )
        );

        if (current) picker.append(chip("Remove from list", "ad-chip ad-chip-remove", removeFromList));

        actions.after(picker);

        button.setAttribute("aria-haspopup", "true");
        button.setAttribute("aria-expanded", "true");

        // Keyboard users land on the current choice (or the first one).
        (picker.querySelector('[aria-pressed="true"]') || picker.querySelector(".ad-chip"))?.focus();
    }


    /* ==================================================
       3. EVENTS FROM THE DIALOG
    ================================================== */

    // The "Add to list" button was clicked: open or close the picker.
    document.addEventListener("animeshenron:add-to-list", event => {
        // Tells details.js that someone handled the click.
        event.preventDefault();

        shown = event.detail;

        if (picker) closePicker({ restoreFocus: true });
        else openPicker();
    });

    // A new anime is loading, so whatever the picker was about is gone.
    document.addEventListener("animeshenron:details-loading", () => {
        closePicker();
        shown = null;
    });

    // The anime is on screen: remember it, add it to History, show its state.
    document.addEventListener("animeshenron:details-opened", event => {
        closePicker();
        shown = event.detail;

        AnimeLibrary.recordView(shown);
        syncDialog();
    });


    /* ==================================================
       4. KEEP EVERYTHING CORRECT
    ================================================== */

    // The list changed (for example in another tab) while the dialog is open.
    document.addEventListener("animeshenron:library-changed", event => {
        if (event.detail?.type === "library" && shown && dialogIsOpen()) {
            closePicker();
            syncDialog();
        }
    });

    // A click anywhere else closes the picker.
    document.addEventListener("click", event => {
        if (picker && !picker.contains(event.target) && !event.target.closest('[data-ref="addButton"]')) {
            closePicker();
        }
    });

    // Escape closes the picker first; a second Escape closes the dialog.
    // (These two dialog events do not bubble, so listen on the way down.)
    document.addEventListener("cancel", event => {
        if (picker && event.target.matches?.("dialog.anime-details")) {
            event.preventDefault();
            closePicker({ restoreFocus: true });
        }
    }, true);

    document.addEventListener("close", event => {
        if (event.target.matches?.("dialog.anime-details")) {
            closePicker();
            shown = null;
        }
    }, true);
})();
