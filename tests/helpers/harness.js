// A small, honest browser simulation for testing the website's scripts against
// the REAL Anime-Shenron backend over real HTTP.
//
//   - every "tab" is its own vm context (own window, document, sessionStorage)
//   - tabs of one "browser" share localStorage (with "storage" events sent to
//     the OTHER tabs, like a real browser) and one cookie jar
//   - the cookie jar honours HttpOnly (scripts cannot read it), Max-Age and Expires
//   - requests can be held, failed or counted, to reproduce races and outages
//
// It is not a real browser (no layout, no real fetch/CORS engine). Page markup
// is faked only as far as the scripts under test need.
//
// The backend is the hardened server project. Point SHENRON_SERVER_DIR at it
// (default: ../server next to this website folder).

const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const SITE_DIR = path.resolve(__dirname, "..", "..");
const SERVER_DIR = path.resolve(process.env.SHENRON_SERVER_DIR || path.join(SITE_DIR, "..", "server"));
const ORIGIN = "http://127.0.0.1:5500";           // a website the backend allows by default

function serverAvailable() {
    return fs.existsSync(path.join(SERVER_DIR, "server.js"));
}

/* ---------- the backend ---------- */

/*
 * threeWay: true  installs the backend's combined fake (AniList AND MyAnimeList,
 *                 test/helpers/fake-providers.js) instead of the AniList-only fake,
 *                 and gives the server MyAnimeList credentials. The default is
 *                 unchanged: AniList only.
 */
async function startBackend({ threeWay = false } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shenron-site-"));

    process.env.DATABASE_PATH = path.join(dir, "test.db");
    process.env.TOKEN_ENCRYPTION_KEY = "ab".repeat(32);
    process.env.ANILIST_RETRY_WAIT_MS = "0";
    process.env.ANILIST_MAX_PER_MINUTE = "100000";
    process.env.ANILIST_REQUEST_DELAY_MS = "0";
    process.env.ANILIST_CLIENT_ID = "12345";
    process.env.ANILIST_CLIENT_SECRET = "secret";
    process.env.ANILIST_REDIRECT_URI = "http://127.0.0.1:3000/api/providers/anilist/callback";
    process.env.CORS_ORIGINS = ORIGIN;
    process.env.AUTH_RATE_LIMIT_MAX = "100000";
    process.env.API_RATE_LIMIT_MAX = "100000";

    if (threeWay) {
        process.env.MAL_CLIENT_ID = "test-mal-id";
        process.env.MAL_REDIRECT_URI = "http://127.0.0.1:3000/api/providers/mal/callback";
        process.env.MAL_REQUEST_DELAY_MS = "0";
        process.env.PROVIDER_RETRY_BASE_MS = "0";
        process.env.PROVIDER_MAX_INLINE_WAIT_MS = "0";
    }

    const db = require(path.join(SERVER_DIR, "config", "database"));
    const app = require(path.join(SERVER_DIR, "server.js"));
    const anilist = require(path.join(SERVER_DIR, "test", "helpers", "fake-anilist"));

    let world = null;
    let uninstallWorld = null;

    if (threeWay) {
        const { FakeWorld } = require(path.join(SERVER_DIR, "test", "helpers", "fake-providers"));

        world = new FakeWorld();                    // AniList and MyAnimeList are mocks
        uninstallWorld = world.install();
    } else {
        anilist.install();                          // AniList is always a mock
    }

    const server = app.listen(0);

    await new Promise(resolve => server.once("listening", resolve));

    return {
        db,
        fake: anilist.fake,
        world,
        server,
        base: `http://127.0.0.1:${server.address().port}`,
        services: name => require(path.join(SERVER_DIR, "services", name)),
        async stop() {
            if (uninstallWorld) uninstallWorld(); else anilist.uninstall();
            server.close();
            db.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    };
}

/* ---------- storage ---------- */

class MemoryStorage {
    constructor(onChange) { this.map = new Map(); this.onChange = onChange || (() => {}); }
    get length() { return this.map.size; }
    key(i) { return [...this.map.keys()][i] ?? null; }
    getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
    // Like a real browser: other tabs hear about a change only when the value really changed.
    setItem(k, v) { const old = this.getItem(k); this.map.set(k, String(v)); if (old !== String(v)) this.onChange(k, old, String(v)); }
    removeItem(k) { const old = this.getItem(k); this.map.delete(k); if (old !== null) this.onChange(k, old, null); }
    clear() { this.map.clear(); }
    dump() { return Object.fromEntries(this.map); }
}

/* ---------- the browser ---------- */

function newBrowser(backend) {
    const tabs = new Set();
    const jar = new Map();                          // name -> { value, httpOnly, expires }

    const net = {
        log: [],                                    // { method, path, status }
        external: [],                               // requests the PAGE made to anything but the backend
        down: false,                                // every request fails like a dead connection
        failNext: 0,                                // the next N requests fail like a dead connection
        holds: [],                                  // { test(req), promise }  (held BEFORE the request is sent)
        afterHolds: [],                             // { test(req), promise }  (the server answers, the answer is held back)
        rewrite: null                               // (req) => Response-like to answer instead of the server
    };

    // localStorage is shared; other tabs hear about changes
    const local = new MemoryStorage((key, oldValue, newValue) => {
        for (const tab of tabs) {
            if (tab.writing) continue;               // not the tab that wrote
            tab.fire("storage", { key, oldValue, newValue });
        }
    });

    const origin = backend ? new URL(backend.base).origin : null;

    function cookieHeader() {
        const now = Date.now();
        const pairs = [];

        for (const [name, c] of jar) {
            if (c.expires && c.expires <= now) { jar.delete(name); continue; }
            pairs.push(`${name}=${encodeURIComponent(c.value)}`);
        }

        return pairs.join("; ");
    }

    function storeCookies(response) {
        for (const line of response.headers.getSetCookie?.() || []) {
            const [pair, ...attrs] = line.split(";").map(part => part.trim());
            const eq = pair.indexOf("=");
            const name = pair.slice(0, eq);
            const value = decodeURIComponent(pair.slice(eq + 1));
            const cookie = { value, httpOnly: false, expires: null, raw: line };

            for (const attr of attrs) {
                const [k, v] = attr.split("=");
                if (/^httponly$/i.test(k)) cookie.httpOnly = true;
                if (/^max-age$/i.test(k)) cookie.expires = Date.now() + Number(v) * 1000;
                if (/^expires$/i.test(k) && cookie.expires === null) cookie.expires = Date.parse(v);
            }

            if (!value || (cookie.expires && cookie.expires <= Date.now())) jar.delete(name);
            else jar.set(name, cookie);
        }
    }

    /* The fetch a page gets: cookies + Origin like a browser, plus the test switches. */
    async function pageFetch(url, options = {}) {
        const address = String(url);

        // Anything that is not the backend (for example AniList) goes straight out (and is noted).
        if (!origin || !address.startsWith(origin)) {
            net.external.push({ url: address, method: options.method || "GET", body: options.body });
            return globalThis.fetch(url, options);
        }

        const parsed = new URL(address);
        const request = { method: options.method || "GET", path: parsed.pathname + parsed.search, body: options.body };

        for (const hold of [...net.holds]) if (hold.test(request)) await hold.promise;

        if (net.down || net.failNext > 0) {
            if (net.failNext > 0) net.failNext -= 1;
            net.log.push({ ...request, status: "network-error" });
            throw new TypeError("fetch failed");
        }

        if (net.rewrite) {
            const answer = net.rewrite(request);
            if (answer) { net.log.push({ ...request, status: answer.status }); return answer; }
        }

        const headers = { ...(options.headers || {}), Origin: ORIGIN };
        const cookies = cookieHeader();

        if (cookies) headers.Cookie = cookies;

        const response = await globalThis.fetch(url, { ...options, headers, redirect: "manual" });

        storeCookies(response);
        net.log.push({ ...request, status: response.status });

        // An answer the server already produced, delivered late.
        const late = net.afterHolds.filter(hold => hold.test(request));

        if (late.length) {
            const copy = response.clone();

            await copy.arrayBuffer();                // the content is fixed now
            for (const hold of late) await hold.promise;
        }

        return response;
    }

    function openTab({ scripts = [], sessionStorage = null, setup = null, titles = null } = {}) {
        const session = sessionStorage || new MemoryStorage();
        const listeners = {};

        const tab = {
            writing: false,
            sessionStorage: session,
            events: [],
            titleCalls: [],
            fire(type, init) {
                const event = Object.assign(new Event(type), init || {});
                (listeners[type] || []).slice().forEach(fn => fn(event));
            }
        };

        const localView = {
            getItem: k => local.getItem(k),
            key: i => local.key(i),
            get length() { return local.length; },
            setItem: (k, v) => { tab.writing = true; try { local.setItem(k, v); } finally { tab.writing = false; } },
            removeItem: k => { tab.writing = true; try { local.removeItem(k); } finally { tab.writing = false; } }
        };

        const docTarget = new EventTarget();
        const winTarget = new EventTarget();

        const document = {
            addEventListener: (...a) => docTarget.addEventListener(...a),
            removeEventListener: (...a) => docTarget.removeEventListener(...a),
            dispatchEvent: e => docTarget.dispatchEvent(e),
            visibilityState: "visible",
            querySelector: () => null,
            querySelectorAll: () => []
        };

        // Timers of the simulated page must not keep the test process alive (a real tab
        // has no such problem; a finished test run does).
        const pageSetTimeout = (fn, ms, ...rest) => { const t = setTimeout(fn, ms, ...rest); t.unref?.(); return t; };
        const pageSetInterval = (fn, ms, ...rest) => { const t = setInterval(fn, ms, ...rest); t.unref?.(); return t; };

        const sandbox = {
            console, setTimeout: pageSetTimeout, clearTimeout, setInterval: pageSetInterval, clearInterval, URL, URLSearchParams,
            AbortController, CustomEvent, Event, EventTarget, Promise, JSON, Date, Math, Object, Array, Map, Set,
            Number, String, Boolean, Error, TypeError, TextEncoder, TextDecoder,
            document,
            localStorage: localView,
            sessionStorage: session,
            location: { protocol: "http:", hostname: "127.0.0.1", href: `${ORIGIN}/index.html`, search: "", hash: "", pathname: "/index.html" },
            history: { replaceState() {} },
            navigator: { onLine: true },
            fetch: pageFetch
        };

        // Where the site is told the server is (a real deployment sets this the same way).
        if (backend) sandbox.ANIME_SHENRON = { apiBase: backend.base };

        sandbox.window = sandbox;
        sandbox.globalThis = sandbox;
        sandbox.addEventListener = (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); };
        sandbox.removeEventListener = (type, fn) => { listeners[type] = (listeners[type] || []).filter(f => f !== fn); };
        sandbox.dispatchEvent = e => { fire(e); return true; };

        function fire(e) { (listeners[e.type] || []).slice().forEach(fn => fn(e)); }

        // The pages' own title lookup (api.js) is replaced by a recorder.
        sandbox.fetchAnimeCardsByIds = async ids => {
            tab.titleCalls.push([...ids]);
            return (titles ? titles(ids) : ids.map(id => ({ id, title: `Anime ${id}`, image: `https://img.example/${id}.jpg` })));
        };

        const ctx = vm.createContext(sandbox);

        for (const type of ["animeshenron:library-changed", "animeshenron:library-error", "animeshenron:session-changed", "animeshenron:account-changed"]) {
            docTarget.addEventListener(type, e => tab.events.push({ type, detail: e.detail }));
        }

        if (setup) setup(sandbox);

        for (const file of scripts) {
            vm.runInContext(fs.readFileSync(path.join(SITE_DIR, "js", file), "utf8"), ctx, { filename: file });
        }

        Object.assign(tab, {
            ctx,
            window: sandbox,
            document,
            docTarget,
            get Library() { return sandbox.AnimeLibrary; },
            get Backend() { return sandbox.AnimeBackend; },
            eventsOf: type => tab.events.filter(e => e.type === type).map(e => e.detail),
            reload: opts => { tabs.delete(tab); return openTab({ scripts, sessionStorage: session, setup, titles, ...(opts || {}) }); },
            close: () => tabs.delete(tab)
        });

        tabs.add(tab);

        // storage events are delivered to the window
        const origFire = tab.fire;
        tab.fire = (type, init) => { const event = Object.assign(new Event(type), init || {}); fire(event); };

        return tab;
    }

    return {
        tabs, jar, net, local, openTab,
        cookie: name => jar.get(name),
        hold(test) { let release; const promise = new Promise(r => { release = r; }); const entry = { test, promise }; net.holds.push(entry); return () => { net.holds = net.holds.filter(h => h !== entry); release(); }; },
        holdResponse(test) { let release; const promise = new Promise(r => { release = r; }); const entry = { test, promise }; net.afterHolds.push(entry); return () => { net.afterHolds = net.afterHolds.filter(h => h !== entry); release(); }; },
        clearNet() { net.log.length = 0; net.external.length = 0; net.down = false; net.failNext = 0; net.holds = []; net.afterHolds = []; net.rewrite = null; }
    };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(test, { timeout = 3000, label = "condition" } = {}) {
    const start = Date.now();

    while (Date.now() - start < timeout) {
        const value = await test();
        if (value) return value;
        await sleep(10);
    }

    throw new Error(`Timed out waiting for ${label}`);
}

module.exports = { startBackend, newBrowser, MemoryStorage, until, sleep, serverAvailable, SERVER_DIR, ORIGIN };
