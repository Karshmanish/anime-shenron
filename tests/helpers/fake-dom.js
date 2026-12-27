// A tiny fake DOM, just big enough to drive account.js and library-bridge.js:
// elements with children, classes, attributes, events, simple selectors.
// It is a test aid, not a browser: no layout, no real focus, no CSS.

class FakeElement {
    constructor(tag, doc) {
        this.tag = String(tag).toUpperCase();
        this.doc = doc;
        this.children = [];
        this.parent = null;
        this.attrs = {};
        this.listeners = {};
        this.className = "";
        this._text = "";
        this.hidden = false;
        this.value = "";
        this.checked = false;
        this.disabled = false;
        this.files = [];
        this.type = "";
        this.id = "";
        this.focused = false;
    }

    get classList() {
        const self = this;
        const names = () => self.className.split(/\s+/).filter(Boolean);
        return {
            add: n => { if (!names().includes(n)) self.className = [...names(), n].join(" "); },
            remove: n => { self.className = names().filter(x => x !== n).join(" "); },
            contains: n => names().includes(n)
        };
    }

    set textContent(value) { this.children = []; this._text = String(value); }
    get textContent() { return this._text + this.children.map(c => c.textContent).join(" "); }
    get parentElement() { return this.parent; }

    append(...nodes) {
        for (const node of nodes) {
            if (node === null || node === undefined) continue;
            const child = typeof node === "string" ? Object.assign(new FakeElement("#text", this.doc), { _text: node }) : node;
            if (child.parent) child.parent.children = child.parent.children.filter(c => c !== child);
            child.parent = this;
            this.children.push(child);
        }
    }

    after(node) {
        const siblings = this.parent.children;
        siblings.splice(siblings.indexOf(this) + 1, 0, node);
        node.parent = this.parent;
    }

    replaceChildren(...nodes) {
        this.children.forEach(c => { c.parent = null; });
        this.children = [];
        this._text = "";
        this.append(...nodes);
    }

    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    focus() { this.focused = true; this.doc.activeElement = this; }

    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }

    matches(selector) {
        return selector.split(",").map(s => s.trim()).some(part => {
            if (part.startsWith(".")) return this.classList.contains(part.slice(1));
            if (part.startsWith("[")) { const m = /\[([\w-]+)="([^"]*)"\]/.exec(part); return m && this.attrs[m[1]] === m[2]; }
            return this.tag === part.toUpperCase();
        });
    }

    closest(selector) {
        for (let node = this; node; node = node.parent) if (node.matches(selector)) return node;
        return null;
    }

    findAll(predicate, out = []) {
        for (const child of this.children) { if (predicate(child)) out.push(child); child.findAll(predicate, out); }
        return out;
    }

    querySelectorAll(selector) { return this.findAll(node => node.matches(selector)); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

    /* Fires an event on this element, then up the tree, then on the document (as a browser does). */
    dispatch(type, extra = {}) {
        const path = [];
        for (let node = this; node; node = node.parent) path.push(node);

        const event = new Event(type, { bubbles: true, cancelable: true });

        // Event.target (and friends) are read-only: define them on this instance.
        const own = { target: this, key: undefined, ...extra, composedPath: () => [...path, this.doc.window.document] };

        for (const [name, value] of Object.entries(own)) Object.defineProperty(event, name, { value, configurable: true });

        for (const node of path) (node.listeners[type] || []).slice().forEach(fn => fn(event));

        this.doc.window.document.dispatchEvent(event);

        return event;
    }

    click() { if (!this.disabled) return this.dispatch("click"); }
}

/* Installs the fake page pieces into a harness sandbox. Returns helpers for tests. */
function installPage(sandbox, { search = "", pathname = "/index.html", sessionHint = null } = {}) {
    const doc = { window: sandbox, activeElement: null };
    const document = sandbox.document;

    const navButton = new FakeElement("button", doc);
    navButton.className = "profile-button";

    const navRight = new FakeElement("div", doc);
    navRight.className = "nav-right";
    navRight.append(navButton);

    const body = new FakeElement("body", doc);
    body.append(navRight);

    document.createElement = tag => new FakeElement(tag, doc);
    document.body = body;
    document.querySelector = selector => (selector === ".profile-button" ? navButton : body.querySelector(selector));
    document.querySelectorAll = selector => body.querySelectorAll(selector);

    // Navigation
    const navigations = [];
    const loc = {
        protocol: "http:", hostname: "127.0.0.1", pathname, search, hash: "",
        get href() { return `http://127.0.0.1:5500${loc.pathname}${loc.search}${loc.hash}`; },
        set href(url) { navigations.push(String(url)); },
        replace(url) { navigations.push(String(url)); }
    };

    sandbox.location = loc;
    sandbox.history = {
        replaceState(state, title, url) {
            const parsed = new URL(url, "http://127.0.0.1:5500");
            loc.pathname = parsed.pathname; loc.search = parsed.search; loc.hash = parsed.hash;
        }
    };

    const menu = () => navRight.querySelector(".account-menu");
    const text = () => (menu() ? menu().textContent.replace(/\s+/g, " ").trim() : "");

    return {
        navButton, navRight, body, navigations, doc,
        menu, text,
        open() { navButton.click(); },
        isOpen: () => Boolean(menu()) && !menu().hidden,
        /* A button, link or label in the open menu, by the text it starts with. */
        control(label) {
            const found = menu()?.findAll(n => ["BUTTON", "A", "LABEL"].includes(n.tag) && n.textContent.trim().startsWith(label));
            return found && found[0] || null;
        },
        press(label) {
            const control = this.control(label);
            if (!control) throw new Error(`No "${label}" in the menu. The menu says: ${text()}`);
            control.click();
        },
        inputs: () => menu().querySelectorAll("input"),
        fill(values) { const inputs = this.inputs().filter(i => i.type !== "checkbox"); values.forEach((v, i) => { inputs[i].value = v; }); },
        submit() { const form = menu().querySelector("form"); return form.dispatch("submit"); },
        checkboxes: () => menu().querySelectorAll("input").filter(i => i.type === "checkbox"),
        toggle(box) { box.checked = !box.checked; box.dispatch("change"); }
    };
}

module.exports = { FakeElement, installPage };
