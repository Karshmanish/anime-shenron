/* Phones: the search field is collapsed into its icon. Tap the icon to open the
   field over the top bar; tap outside (with nothing typed) or press Esc to close. */
(() => {
    "use strict";
    const form = document.querySelector(".search-box");
    if (!form) return;
    const input = form.querySelector("input");
    const button = form.querySelector(".search-icon");
    const phone = window.matchMedia("(max-width: 700px)");

    button.addEventListener("click", event => {
        if (!phone.matches || form.classList.contains("is-open")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        form.classList.add("is-open");
        input.focus();
    }, true);

    document.addEventListener("click", event => {
        if (!form.contains(event.target) && !input.value) form.classList.remove("is-open");
    });
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") form.classList.remove("is-open");
    });
})();
