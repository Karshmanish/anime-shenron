/* ==================================================
   1. SIDEBAR & NAVIGATION
   ==================================================
   Handles the slide-out sidebar used across the website.
   This functionality is shared by all pages.
*/

document.addEventListener("DOMContentLoaded", function () {

    const menuButton = document.getElementById("menuButton");
    const sidebar = document.getElementById("sidebar");
    const sidebarOverlay = document.getElementById("sidebarOverlay");
    const closeButton = document.getElementById("closeButton");


    /* ==================================================
       OPEN / CLOSE SIDEBAR
       ==================================================
       Clicking the menu button toggles the sidebar
       and the dark overlay behind it.
    */

    if (menuButton && sidebar && sidebarOverlay) {

        menuButton.addEventListener("click", function () {

            sidebar.classList.toggle("open");
            sidebarOverlay.classList.toggle("active");
            menuButton.setAttribute("aria-expanded", String(sidebar.classList.contains("open")));

        });

    }


    /* ==================================================
       CLOSE SIDEBAR BUTTON
       ==================================================
       The X button inside the sidebar closes it.
    */

    if (closeButton && sidebar && sidebarOverlay) {

        closeButton.addEventListener("click", function () {

            sidebar.classList.remove("open");
            sidebarOverlay.classList.remove("active");
            if (menuButton) menuButton.setAttribute("aria-expanded", "false");

        });

    }


    /* ==================================================
       CLOSE SIDEBAR WHEN CLICKING OUTSIDE
       ==================================================
       If the sidebar is open and the user clicks
       somewhere outside it, close the sidebar.
    */

    document.addEventListener("click", function (event) {

        if (
            sidebar &&
            menuButton &&
            sidebar.classList.contains("open") &&
            !sidebar.contains(event.target) &&
            !menuButton.contains(event.target)
        ) {

            sidebar.classList.remove("open");
            sidebarOverlay.classList.remove("active");

        }

    });


    /* Escape closes the sidebar and returns focus to the menu button. */
    document.addEventListener("keydown", function (event) {

        if (event.key === "Escape" && sidebar && sidebar.classList.contains("open")) {

            sidebar.classList.remove("open");
            sidebarOverlay.classList.remove("active");
            menuButton.setAttribute("aria-expanded", "false");
            menuButton.focus();

        }

    });

});
