/* ==================================================
   THEME PICKER
   ==================================================
   <html data-theme="..."> decides the look (css/base/tokens.css + css/themes/*.css).
   The head of every page sets it before first paint (no flash); this file
   builds the picker in the sidebar and saves the choice in localStorage.
   To add a theme: add it to THEMES below, add a token block in tokens.css,
   and (optionally) a file in css/themes/.
*/
(() => {
    "use strict";
    const KEY = "shenron-theme";
    const THEMES = [
        { id: "classic",    name: "Classic",    desc: "Orange and black, the default", colors: ["#0c0d11", "#f28c28", "#f3f4f7"] },
        { id: "mechanical", name: "Mechanical", desc: "HUD panels, cut corners",       colors: ["#07090c", "#ff7a1a", "#3ee6ff"] },
        { id: "manga",      name: "Manga",      desc: "Paper, ink and hard shadows",   colors: ["#f3ead7", "#e8362b", "#14100c"] },
        { id: "neon",       name: "Neon Night", desc: "Tokyo night signs, tube glow",  colors: ["#070a10", "#ff3d8f", "#22e5ff"] },
        { id: "sakura",     name: "Sakura",     desc: "Soft and light, rounded",       colors: ["#fff5f8", "#ec5b8f", "#9b7bff"] }
    ];
    const root = document.documentElement;
    const valid = id => THEMES.some(t => t.id === id);

    function current() {
        try { const id = localStorage.getItem(KEY); if (valid(id)) return id; } catch (e) { /* private mode */ }
        return "classic";
    }

    function apply(id) {
        root.dataset.theme = id;
        let meta = document.querySelector('meta[name="theme-color"]');
        if (!meta) { meta = document.createElement("meta"); meta.name = "theme-color"; document.head.appendChild(meta); }
        meta.content = THEMES.find(t => t.id === id).colors[0];
        document.querySelectorAll(".theme-option").forEach(b => b.setAttribute("aria-checked", String(b.dataset.theme === id)));
    }

    function choose(id) {
        apply(id);
        try { localStorage.setItem(KEY, id); } catch (e) { /* ignore */ }
    }

    function build() {
        const sidebar = document.getElementById("sidebar");
        let box = null;
        if (sidebar) {
            box = document.createElement("div");
            box.className = "theme-picker";
            box.setAttribute("role", "radiogroup");
            box.setAttribute("aria-label", "Theme");
            box.innerHTML = '<p class="theme-picker-title">Theme</p>' + THEMES.map(t =>
                `<button type="button" class="theme-option" role="radio" data-theme="${t.id}" aria-checked="false">
                    <span class="theme-swatch" aria-hidden="true">${t.colors.map(c => `<i style="background:${c}"></i>`).join("")}</span>
                    <span><span class="theme-name">${t.name}</span><span class="theme-desc">${t.desc}</span></span>
                </button>`).join("");
            box.addEventListener("click", e => {
                const b = e.target.closest(".theme-option");
                if (b) choose(b.dataset.theme);
            });
            sidebar.appendChild(box);
        }
        // quick access: palette button in the top bar (hidden on phones by CSS)
        const navRight = document.querySelector(".nav-right");
        const menuButton = document.getElementById("menuButton");
        if (navRight && menuButton && sidebar) {
            const quick = document.createElement("button");
            quick.type = "button";
            quick.className = "surprise-button theme-button";
            quick.setAttribute("aria-label", "Change theme");
            quick.title = "Change theme";
            quick.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13.5" cy="6.5" r="1" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1" fill="currentColor"/><circle cx="8.5" cy="7.5" r="1" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1" fill="currentColor"/><path d="M12 2a10 10 0 1 0 0 20c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.3-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4c3 0 5.6-2.5 5.6-5.6C23 6 18 2 12 2z"/></svg>';
            quick.addEventListener("click", event => {
                event.stopPropagation();   // app.js closes the sidebar on outside clicks
                if (!sidebar.classList.contains("open")) menuButton.click();
                setTimeout(() => box.scrollIntoView({ behavior: "smooth", block: "end" }), 320);
            });
            navRight.prepend(quick);
        }
        apply(current());
    }

    // keep other open tabs in sync
    window.addEventListener("storage", e => { if (e.key === KEY && valid(e.newValue)) apply(e.newValue); });

    build();
})();
