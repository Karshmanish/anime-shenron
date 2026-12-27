/* Site footer, added to every page. Put your public email or link in CONTACT to show a Contact link. */
(() => {
    const CONTACT = ""; // e.g. "mailto:you@example.com"
    const footer = document.createElement("footer");
    footer.className = "site-footer";
    footer.innerHTML = `
        <div class="site-footer-inner">
            <div><strong>Anime-Shenron</strong><p>Discover anime and keep your list in one place.</p></div>
            <nav aria-label="Explore"><strong>Explore</strong><a href="index.html">Home</a><a href="recommendation.html">Discover</a><a href="journey.html">Start here</a><a href="browse.html?view=library">My Library</a></nav>
            <nav aria-label="About"><strong>About</strong><a href="about.html">About</a><a href="about.html#privacy">Privacy</a><a href="about.html#terms">Terms</a></nav>
        </div>
        <p class="site-footer-note">Anime data from AniList, MyAnimeList and Jikan. Not affiliated with or endorsed by them. Titles and artwork belong to their owners.</p>`;
    if (CONTACT) {
        const link = document.createElement("a");
        link.href = CONTACT;
        link.textContent = "Contact";
        footer.querySelector('nav[aria-label="About"]').append(link);
    }
    document.body.append(footer);
})();
