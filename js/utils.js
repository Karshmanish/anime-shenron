/* ==================================================
   ANIME-SHENRON SHARED HELPERS
   ==================================================
   Small, dependency-free helpers used by several files.
   Load this before row.js and details.js.
*/

/* Escapes text so it is safe inside HTML or an attribute. */
function escapeHTML(value) {
    const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    };

    return String(value ?? "").replace(/[&<>"']/g, character => entities[character]);
}

/*
 * Converts AniList's HTML description into plain text.
 * DOMParser creates an inert document, so nothing inside the
 * text (images, scripts, handlers) is ever loaded or run.
 * keepBreaks: true keeps paragraph breaks (for the full synopsis).
 */
function htmlToText(value, { keepBreaks = false } = {}) {
    const html = String(value ?? "")
        .replace(/~!.*?!~/gs, "")            // remove spoiler blocks
        .replace(/<br\s*\/?>/gi, "\n");

    const text = new DOMParser()
        .parseFromString(html, "text/html")
        .body.textContent || "";

    return keepBreaks
        ? text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
        : text.replace(/\s+/g, " ").trim();
}

function stripHTML(value) {
    return htmlToText(value);
}

/* "NOT_YET_RELEASED" -> "Not Yet Released", "TV_SHORT" -> "TV Short" */
function formatLabel(value) {
    if (!value || value === "UNKNOWN") return "";

    return String(value)
        .replace(/_/g, " ")
        .toLowerCase()
        .replace(/\b\w/g, character => character.toUpperCase())
        .replace(/\b(Tv|Ova|Ona)\b/g, match => match.toUpperCase());
}

/* AniList date object {year, month, day} -> "Oct 5, 2026" */
function formatDate(date) {
    if (!date?.year) return "";

    const { year, month, day } = date;

    if (!month) return String(year);

    return new Date(Date.UTC(year, month - 1, day || 1))
        .toLocaleDateString("en-US", {
            month: "short",
            ...(day ? { day: "numeric" } : {}),
            year: "numeric",
            timeZone: "UTC"
        });
}

function formatNumber(value) {
    if (value == null || value === "") return "";

    const number = Number(value);

    return Number.isFinite(number) ? number.toLocaleString("en-US") : "";
}

/* Makes a URL safe to place inside CSS url("...") */
function cssUrl(url) {
    return String(url ?? "").replace(/["\\\r\n]/g, "");
}
