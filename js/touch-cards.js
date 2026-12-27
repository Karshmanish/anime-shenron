/* ==================================================
   CARD PREVIEW ON TOUCH
   ==================================================
   A finger cannot hover, so on touch the FIRST tap on an anime card previews it
   (adds .is-peek: the same slide-up overlay a mouse hover shows, styled in row.css)
   and the SECOND tap on the same card opens the details.
   Tapping anywhere else, or scrolling, closes the preview.

   The kind of input is read from the pointer events themselves (touch / pen / mouse),
   not from a media query, so it also works in browser device emulation.
   A mouse is never intercepted: it hovers, then clicks straight through.
*/
(() => {
    "use strict";

    let inputType = "mouse";   // "mouse" | "touch" | "pen" | "key"
    let peeked = null;

    function clear() {
        if (peeked) peeked.classList.remove("is-peek");
        peeked = null;
    }

    document.addEventListener("pointerdown", event => { inputType = event.pointerType || "mouse"; }, true);
    document.addEventListener("keydown", () => { inputType = "key"; }, true);

    // Capture phase: runs before the card's own click handling.
    document.addEventListener("click", event => {
        if (inputType !== "touch" && inputType !== "pen") return;

        const hit = event.target.closest(".anime-card-hit");

        if (!hit) {
            if (!event.target.closest(".anime-card")) clear();   // like / hide buttons keep the preview open
            return;
        }

        const card = hit.closest(".anime-card");

        if (card === peeked && card.isConnected) return;         // second tap: let the details open

        event.preventDefault();
        event.stopImmediatePropagation();

        clear();
        peeked = card;
        card.classList.add("is-peek");
    }, true);

    // swiping a row or scrolling the page hides the preview
    document.addEventListener("scroll", clear, { capture: true, passive: true });
})();
