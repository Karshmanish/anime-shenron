# Anime-Shenron v2 (restructured copy)

Same website, same JavaScript logic. What changed is the folder layout and the CSS.

## Open it
Use a local server (Live Server in VS Code, or `python3 -m http.server`) and open `index.html`.

## Structure
```
index.html  recommendation.html  browse.html  journey.html  anime.html
search-index.json           (stays next to index.html - api.js loads it from here)
css/
  base/tokens.css           ALL colours, fonts, spacing, radii, z-index layers
  base/base.css             reset, body, focus ring, scrollbars, utilities
  layout/navbar.css         navbar, search box, profile button, mobile navbar
  layout/sidebar.css        slide-out menu (rewritten, no !important)
  layout/page-nav.css       Home / Discover tabs + page transitions
  components/               row, details, search, hidden, account, results, modes
  pages/                    hero, genres, journey, anime-page, browse,
                            recommendation, filters-extra
js/                         all scripts (same files, same load order)
tools/build-search-index.html
```

## What was fixed
1. **One source of truth for colour.** `recommendation.css` had 117 hardcoded colours and
   zero theme variables (so that page looked different from the rest). Hardcoded colours
   across all CSS dropped from ~250 to 0 outside `tokens.css`.
2. **Sidebar !important hack removed.** `.sidebar button {...}` also hit the close button,
   so `.close-button` needed `!important` on six properties. Menu items are now scoped to
   `.sidebar li > a / button`.
3. **Genre selector !important removed** (specificity already wins).
4. **`style.css` (694 lines doing 8 jobs) split** into base / navbar / sidebar / page-nav.
5. **Sidebar styles were defined twice** (`style.css` + `sidebar.css`) - merged into one file.
6. **z-index numbers named** (`--z-nav`, `--z-header`, `--z-overlay`, `--z-sidebar`).
7. **Dead file removed:** `api-search-section.js` was never loaded by any page and
   duplicated code that already lives in `api.js`.
8. Line endings normalised (CRLF -> LF).

## Left as is on purpose
- `!important` on `[hidden] { display: none }` rules and in the reduced-motion block (legitimate).
- Component-local variables like `--card-width`, `--filter-gap-x` (defined in their own files).
- JS logic is untouched. Only file locations changed.

## Next ideas (when you want them)
- `index.html`, `recommendation.html`, `browse.html`, `journey.html` all repeat the same
  header/sidebar/tabs markup. It could be injected once from JS.
- `api.js` is 1,670 lines and could be split (graphql queries / cache / search index).
- Move to ES modules + Vite when you are ready for a build step.

## My Library area
My Library, Watchlist, Liked and Not interested are one section:
- Sidebar: "My Library" is a collapsible group (js/sidebar.js, `LINKS` entry with `group`). It opens by itself on those pages.
- Pages (browse.html?view=library|watchlist|liked|hidden): shared tab bar with counts (`drawLibraryNav` in js/browse.js),
  stats strip + coloured status filters on My Library, coloured status chips on cards (`note: { text, tone }` in js/results.js).
- Status colours are tokens (`--status-*` in css/base/tokens.css), the same in every theme.

## Touch screens
`js/touch-cards.js`: on a phone (CSS `hover: none`) the first tap on an anime card previews it (`.is-peek`, same overlay as a
mouse hover), the second tap opens the details. Tapping elsewhere or scrolling closes the preview.

## Details dialog / anime page
- `css/components/details.css` includes the dialog header z-index fix and the phone grid layout (poster + title side by side).
- Anime page: genres sit under the poster (`.ap-poster-col` in js/anime-page.js and css/pages/anime-page.css).

## Gotcha: never select `header` broadly
The details dialog contains its own `<header class="ad-header">`. A rule like `.page-home header` also hit it and broke the
dialog on the home page only. Target the site header explicitly: `body.page-home > header` (see css/layout/mobile.css).

## Cache busting
HTML links carry `?v=YYYYMMDDx`. Change it (find/replace in the HTML files) whenever you ship CSS/JS, so browsers
(and Live Server) never serve a stale file.

## Details dialog structure
Header (poster, title, badges, buttons) -> tabs -> Overview content (Synopsis, genres + tags, Where to watch) -> tab panel.
Overview content lives in `.ad-overview` and is hidden by `selectTab()` whenever another tab is selected (js/details.js),
the same way the full anime page keeps those sections inside its Overview tab.

## "Because you liked" row (js/because.js, css/components/because.css)
- Reason = random pick from ALL liked anime (weighted by how much they were liked); the last 4 reasons are skipped next time.
- Recommended cards are shuffled, so even the same reason shows different cards each visit. Shuffle button = another reason now.
- Search box: type any anime -> "More like <anime>". "My picks" returns to the automatic row.
- A user with nothing liked sees the row with just the search box (it used to be hidden).
- Recent reasons are stored in localStorage (`animeShenronBecauseRecent`).

## Clickable genres, tab-bar scroll hints
- Genres in the pop-up and on the full page are links: `recommendation.html?genre=<Genre>` (same format the hero genre row uses).
- `js/scroll-hint.js` fades the edge of any tab bar that scrolls sideways (`.ap-tabs, .discover-tabs, .ad-tabs, .library-nav`) and keeps
  the selected tab in view. Add a selector to `BARS` at the top of the file to cover another bar.

## Cleanup pass (2026-11-17)
- Fixed: `poster.jpg` did not exist, so every missing cover (and the whole Start-here page) showed broken images. Fallback is now `img/poster-fallback.svg`.
- Fixed: the details pop-up said "No overview information is available yet" under a filled synopsis for shows without characters/relations/stats.
- Fixed: `Esc` now closes the slide-out menu (keyboard users were stuck); menu buttons have `aria-label` / `aria-expanded`.
- Fixed: the anime page "Back" link used a `javascript:` URL; it is now a normal link with a click handler.
- Added: `<meta name="description">` and a favicon on every page (no more favicon 404).
- Removed: `package.json` / `package-lock.json` (nothing used `better-sqlite3`; this is a static site and the native module needed Node 22+).
- Cache-bust version bumped to `?v=20261117a`.

## Card + related-poster polish (2026-11-18)
- Anime cards: removed `min-height: 2.8em` on `.anime-card .title`, so one-line titles no longer leave an empty gap before Rating/Episodes.
- Related anime (pop-up + full page): covers are now requested as `coverImage.large` (about 230px, was `medium` at about 100px) with a `medium` fallback, shown at a true 2:3 ratio with a soft shadow; titles clamp to 2 lines.
- Anime cards: genres no longer pinned to the card bottom (`margin-top: auto` removed from `.anime-genres`), so there is no gap between Rating/Episodes and the genres. Cards in a row still share one height.
- Cards are only as tall as their own content: `.anime-row` and `.results-grid > li` use `align-items: flex-start` (was `stretch`), so short cards no longer carry an empty strip under the genres.
- One card size everywhere: title and genres are limited to one line (`-webkit-line-clamp: 1`), the full title is in the tooltip, and rows/grids stretch cards to a shared height. Replaces the earlier fit-to-content experiment.

## Start here: Stage 5 "What's next?" (2026-11-18)
After the 4 stages the page ends with a new stage (js/journey.js, css/pages/journey.css section 3b):
- **Locked** while steps are left: shows how many are to go, plus a small "Discover on your own" link for people who want to skip ahead.
- **Unlocked** when every step is Watched (or Dropped): the "You finished the path" card at the top now has a "See what's next" button that scrolls here, and two choices appear:
  1. **A path made for you** ("Build my path"): takes up to 5 finished/liked anime (highest rated first), asks AniList what people recommend after each (same query as the "Because you liked" row), adds up the votes, drops anything already in the library, hidden or on the path, and shows the best 6 as numbered steps (16, 17, ...) with "Because you watched X". They have the same Details / Mark as watched buttons. "Show different ones" builds a new set. The result is saved (`animeShenronJourneyNext`), so it is there on the next visit.
  2. **Discover by yourself**: a normal link to `recommendation.html`.
- Failure states: no finished anime / no new matches ("empty") and no connection ("error") show a message and a Try again button.
- Also fixed: `header { view-transition-name: ... }` matched every `<header>` (the Start here intro too), which made the browser cancel the page-transition animation. It is now `body > header`.


## Accounts, the server and AniList (2026-11-19)

The list and the account now live on the Anime-Shenron server (the Express backend in the `server` folder).
The site itself only draws screens. **The browser never talks to AniList's login or writes to AniList.**

### Run it

1. Start the server (see its README): `npm install`, copy `.env.example` to `.env`, fill it in, `npm start`.
   (Use `npm install` the first time, not `npm ci`: the server's `package-lock.json` has to be regenerated once.)
2. Open this folder with a static server (VS Code Live Server, port 5500).
3. **Use the same host name for both** (`http://localhost:5500` and `http://localhost:3000`, or `127.0.0.1` for both).
   Login cookies belong to one host name. The site finds the server at *this page's host name, port 3000*.
   Elsewhere (for example online) set it before `js/backend.js` loads:
   `<script>window.ANIME_SHENRON = { apiBase: "https://api.example.com" };</script>`
4. In the server's `.env`: `FRONTEND_ORIGINS` (or `CORS_ORIGINS`) = the site's address, `FRONTEND_REDIRECT_URL` (or `OAUTH_RESULT_URL`) = a page of this site
   (it is where the providers' logins return), the AniList app's redirect URL = the **server's**
   `/api/providers/anilist/callback`, and the MyAnimeList app's redirect URL = the **server's** `/api/providers/mal/callback`.
   Registered **character for character** the same as `ANILIST_REDIRECT_URI` / `MAL_REDIRECT_URI` in `.env`, with the same host name as the site
   (`.env.example` uses `127.0.0.1` for all of them; open the site at `http://127.0.0.1:5500`).

### Which file does what

| File | Role |
|---|---|
| `js/backend.js` (new) | The only code that talks to the server. Login state, cookies (`credentials: "include"`), errors, retries for safe requests. No screens. Loaded before `library.js` on the 5 pages that load it. |
| `js/library.js` | Same public interface. Guests: browser storage as before. Logged in: the list is on the server; changes show at once and are saved in the background, **undone if the save fails**. |
| `js/account.js` | The profile menu: log in / create account / log out; connect, reconnect and disconnect **AniList and MyAnimeList**; the Synchronisation page (health, last success, Sync now); review and approve changes for **Anime-Shenron, AniList and MyAnimeList**; per-platform results; three-value conflicts; matching issues with a manual link form; history and recent operations; AniList import; password; delete account; MyAnimeList file/username import. |
| `js/library-bridge.js` | "Add to list" picker. No longer writes to AniList. Shows "Saving..." and then the real result. |
| `js/journey.js` | The direct AniList write after marking a step done was removed. |

### Safety rules that are built in

- The session token is an HTTP-only cookie. It is not in `localStorage`, `sessionStorage` or any script variable. The user id comes from the server and is re-checked by it on every request.
- A failed or unreachable save is **never** shown as saved: the change is put back, `animeshenron:library-error` is fired, and `AnimeLibrary.whenSaved(id)` says how it ended.
- A slow answer from the server never overwrites a newer edit made here (changes are queued per anime; a list read that started earlier skips anything changed since).
- The server's list answer is checked strictly before anything is applied: `success: true`, `library` an array, `count` a whole number equal to the number of rows, and for every row a positive whole-number `anilist_id`, and (for the five known statuses) a `score` that is null or from 0 to 10, a whole-number `progress` of 0 or more, and `created_at` / `updated_at`. One bad field refuses the whole answer: the list, the tab's copy and the loaded state stay as they were, and the failure is reported. A malformed answer is never read as an empty list. A status this page does not know (from a newer server) is left alone: not shown from the server, and not deleted because of it. (Only a row changed outside the app, for example by hand in the database with a missing `progress` or timestamp, would make a list refuse to load, and it is reported rather than silently shown as empty.)
- Logging out, an expired login, or switching account clears the account's list from the page and the tab's cache. A late answer for the old account is dropped. History is kept per account.
- The server's list is only changed by the account's own session. Synchronising with AniList is always a **preview, then approval** on the server; a preview runs once.
- While the server is unreachable a logged-in user can read their list but not change it. A guest keeps a working local list.

### What the server stores, and what the site keeps

| Server (`library_entries`) | Site entry | Note |
|---|---|---|
| `anilist_id` | `id` | |
| `status` | `status` | same five words |
| `score` (0 to 10, may have a decimal) | `rating` (whole number 1 to 10, or null) | a decimal such as 8.5 is **kept** and only replaced when the user picks a different whole number |
| `progress` | `progress` | kept on every save; the server replaces the whole row, so a save always sends every field |
| `started_at`, `completed_at` | (kept, sent back unchanged) | |
| `created_at`, `updated_at` | `addedAt`, `updatedAt` | |
| not stored | `title`, `image` | public AniList information, looked up read-only (`fetchAnimeCardsByIds`) and cached for all accounts together |
| not stored | viewing history | stays in this browser, one history per account |

### Statuses and AniList's REPEATING

The site's statuses are `WATCHING`, `COMPLETED`, `PLAN_TO_WATCH`, `ON_HOLD`, `DROPPED`. The server maps AniList's
`REPEATING` to `WATCHING`, and the server's list can only hold those five. The import screen says so for each such
anime ("Repeating on AniList. It is saved here as Watching."), so it is not hidden, but the **original status is not stored**:
changing that anime's status here later sends `CURRENT` to AniList. Keeping it would need a new column (a small additive
migration); it was not added without a decision.

### The list this browser saved before accounts

It stays under `animeShenronLibrary` (and `animeShenronHistory`). It is a guest's list while nobody is logged in.
After logging in, the menu offers to add it to the account. Nothing is uploaded unless the person agrees, and only to
the account that is logged in. Anime the account already has are left as they are (the server also refuses to overwrite).
Running it twice cannot create duplicates. It does not delete the browser copy; "Remove the copy from this browser"
is a separate button that only works after a successful import. If it fails halfway nothing is marked done and it can be run again.

The old browser-held AniList login (`animeShenronAccount`) is removed at start; the server holds the token now.
(To cancel it on AniList's side: anilist.co/settings/apps.)

### Tests

Run it from this folder, with `SHENRON_SERVER_DIR` pointing at the server project (it must have its dependencies installed).
Name the test files. (Checked on Node 22. Explicit file names are the long-supported way to call `node --test`, so this is also the form to use on Node 20, but Node 20 itself was not available to run it.)

```
Mac/Linux:   SHENRON_SERVER_DIR=../server node --test tests/library-backend.test.js tests/account-ui.test.js
PowerShell:  $env:SHENRON_SERVER_DIR = "../server"; node --test tests/library-backend.test.js tests/account-ui.test.js
cmd.exe:     set SHENRON_SERVER_DIR=../server && node --test tests/library-backend.test.js tests/account-ui.test.js
```

Do **not** use `node --test tests/`: on Node 22 it stops with "Cannot find module .../tests" (it was tried).
A quoted pattern (`node --test "tests/*.test.js"`) also works on Node 22, but Node only expands such patterns itself from version 21,
so on Node 20 (and on Windows shells that do not expand them) name the files as above. Without `SHENRON_SERVER_DIR` (and a server
at `../server`) the tests print "SKIPPED" and exit.

They run the real server over real HTTP with a mocked AniList and a small fake browser (`tests/helpers`).
They do not run a real browser: layout, real focus and the real `storage`/`fetch` engines are not covered.


## Three-platform synchronisation screens (2026-12-19)

Everything below runs through the server's existing endpoints; nothing here talks to AniList or MyAnimeList, and the page never receives a provider token.

- **Connections.** Profile menu → **AniList** / **MyAnimeList**: connect, reconnect (when the server says the login ended), disconnect (asks first), the account name, the last successful synchronisation and the provider's own last error. A provider the server has no credentials for says so instead of offering a button that cannot work.
- **Synchronisation page.** Both connections, the last run, whether one is running, how many conflicts, held-back removals and matching issues wait, **Sync now**, **Review changes**, history and recent operations. Automatic synchronisation is a server schedule: the page shows when it last ran, it does not switch it on or off.
- **First connection of either provider.** The provider's page offers **Review first synchronisation**, which uses the same review as every later one and says which provider is being connected. If that provider cannot be read completely there is no Approve button, the error is the provider's own, and **Try again** is safe.
- **Review changes.** Grouped by the platform that will change (Anime-Shenron, AniList, MyAnimeList): add / update / remove, the title, the value it has now and the value it will get, warnings, held-back removals (off unless ticked), and conflicts with each platform's value. A preview is for the login that made it, expires, and can be approved once; a second click sends nothing.
- **Results.** Per platform: added, updated, removed, failed, skipped and the provider's error. A MyAnimeList failure is reported exactly like an AniList one; anything that failed or was skipped is never shown as "Synchronisation completed."
- **Conflicts.** One button per platform that holds a value ("Keep MyAnimeList: 11 episodes"). For an anime removed in one place: keep a version that still exists, or delete it everywhere. An already-settled conflict is refused with an explanation.
- **Matching issues.** Unmatched, ambiguous and contradicting AniList/MyAnimeList matches; pick a candidate or type both numbers to link them by hand; hide an issue for now. Nothing is guessed, and a link that contradicts a saved one is refused.

### Not built (no server behind it)

Public user profiles, comments and replies, community chat and taste-based matching. `js/anime-page.js` keeps its honest "will appear here once accounts are connected" panel. They need new tables, routes and services on the server first.

### Tests

```bash
SHENRON_SERVER_DIR="../anime-shenron-server-logic-and-sync/server" node --test tests/*.test.js
```

`tests/three-way-ui.test.js` drives `account.js` through a fake DOM against the real server with **mocked** AniList and MyAnimeList (`startBackend({ threeWay: true })`). No real provider account has been used. Use the `tests/*.test.js` pattern: on Node 22 a bare `tests/` argument fails.
