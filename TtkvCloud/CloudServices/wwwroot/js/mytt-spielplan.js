// "Spielplan übernehmen" and "Begegnungen als CSV" on the myTT page (Pages/MyTt/Index.cshtml): both
// read the Begegnungen of the click-TT Staffel open in the iframe (its page "Begegnungen", every page
// of the list). The first posts them to the Staffelleitung's "Neuer Spielplan", which shows them
// filled in to check and create; the second downloads them as CSV for the Spielplan import
// (Nr;Heim;Gast). The iframe is same-origin through the /click-tt proxy, so its document can be read.
(() => {
    const planButton = document.getElementById("clickTtSpielplan");
    const csvButton = document.getElementById("clickTtCsv");
    const form = document.getElementById("clickTtSpielplanForm");
    const status = document.getElementById("iframeActionStatus");
    const iframe = document.getElementById("clickTtFrame");
    const payload = form ? form.elements.namedItem("ClickTtPlan") : null;
    if (!planButton || !csvButton || !form || !status || !iframe || !payload) {
        return;
    }

    const buttons = [planButton, csvButton];
    const readyTitles = new Map(buttons.map((button) => [button, button.title]));
    const notReadyText = "Öffnen Sie in click-TT die Seite „Begegnungen“ einer Staffel.";
    // Per page of the list; click-TT through the proxy can be slow. Nothing is used before all pages are read.
    const pageTimeoutMs = 60000;
    let busy = false;

    const setStatus = (text, kind) => {
        status.textContent = text;
        if (kind) {
            status.dataset.kind = kind;
        } else {
            delete status.dataset.kind;
        }
    };

    const clean = (text) => (text || "").replace(/ /g, " ").replace(/\s+/g, " ").trim();
    const lower = (text) => clean(text).toLowerCase();

    const frameDocument = () => {
        try {
            return iframe.contentDocument;
        } catch {
            return null; // the iframe left the proxy (another origin)
        }
    };

    const span = (cell) => Math.max(1, cell.colSpan || 1);

    const isHeaderRow = (row) =>
        row.cells.length > 0 && Array.from(row.cells).every((cell) => cell.tagName === "TH");

    // Header names by column position; "Datum, Uhrzeit" spans two cells.
    const headerColumns = (row) => {
        const columns = new Map();
        let position = 0;
        for (const cell of row.cells) {
            columns.set(lower(cell.textContent), position);
            position += span(cell);
        }
        return columns;
    };

    const cellAt = (row, position) => {
        let start = 0;
        for (const cell of row.cells) {
            if (position < start + span(cell)) {
                return cell;
            }
            start += span(cell);
        }
        return null;
    };

    // The Begegnungen of one Staffel: heading "Begegnungen" and a table with the columns
    // Heimmannschaft and Gastmannschaft. Any other click-TT page gives null.
    const findMeetings = (doc) => {
        if (!doc || !doc.body) {
            return null;
        }

        const heading = Array.from(doc.querySelectorAll("h1")).some((h1) => lower(h1.textContent) === "begegnungen");
        if (!heading) {
            return null;
        }

        for (const table of doc.querySelectorAll("table")) {
            for (const row of table.rows) {
                if (!isHeaderRow(row)) {
                    continue;
                }

                const columns = headerColumns(row);
                if (columns.has("heimmannschaft") && columns.has("gastmannschaft")) {
                    return { doc, table, header: row, columns };
                }
            }
        }

        return null;
    };

    // A saved Begegnung shows the team as text; one just added with "neue Begegnung einfügen" has a select.
    const teamName = (cell) => {
        if (!cell) {
            return "";
        }

        const select = cell.querySelector("select");
        if (select) {
            const option = select.options[select.selectedIndex];
            return option && option.value && option.value !== "WONoSelectionString" ? clean(option.text) : "";
        }

        return clean(cell.textContent);
    };

    const lokalNr = (cell) => {
        if (!cell) {
            return "";
        }

        const input = cell.querySelector("input");
        return clean(input ? input.value : cell.textContent);
    };

    const readRows = (meetings) => {
        const home = meetings.columns.get("heimmannschaft");
        const guest = meetings.columns.get("gastmannschaft");
        const lokal = meetings.columns.get("spiellokal");
        return Array.from(meetings.table.rows)
            .filter((row) => row.rowIndex > meetings.header.rowIndex && !isHeaderRow(row))
            .map((row) => ({
                home: teamName(cellAt(row, home)),
                guest: teamName(cellAt(row, guest)),
                nr: lokal === undefined ? "" : lokalNr(cellAt(row, lokal))
            }))
            .filter((match) => match.home || match.guest);
    };

    // "45 gefunden | Seite 1 / 3" above the list; missing when all Begegnungen fit on one page.
    const pagingOf = (meetings) => {
        const scope = meetings.table.closest("fieldset, form") || meetings.doc.body;
        const navigator = Array.from(scope.querySelectorAll("table")).find((table) =>
            table !== meetings.table && /\d+ gefunden/i.test(clean(table.textContent)));
        if (!navigator) {
            return { page: 1, pages: 1, total: null, navigator: null };
        }

        const text = clean(navigator.textContent);
        const total = text.match(/(\d+) gefunden/i);
        const page = text.match(/Seite (\d+) ?\/ ?(\d+)/i);
        return {
            page: page ? Number(page[1]) : 1,
            pages: page ? Number(page[2]) : 1,
            total: total ? Number(total[1]) : null,
            navigator
        };
    };

    const pageLink = (paging, target) => {
        const anchors = Array.from(paging.navigator.querySelectorAll("a[href]"));
        const numbered = anchors.find((anchor) => clean(anchor.textContent) === String(target));
        if (numbered) {
            return numbered;
        }

        const byTitle = (title) => anchors.find((anchor) =>
            anchor.title === title || anchor.querySelector('img[title="' + title + '"]'));
        if (target > paging.page) {
            return byTitle("Nächste Seite");
        }

        return (target === 1 && byTitle("Erste Seite")) || byTitle("Vorherige Seite");
    };

    // Resolves with the Begegnungen page once the iframe shows one that `accept`s (a page link is a
    // full navigation; polling also covers an Ajax update of the list). No fixed delay: it waits as
    // long as click-TT needs, up to pageTimeoutMs. The document only has to be parsed, not complete,
    // so slow images or scripts of click-TT do not hold it up.
    const waitForMeetings = (accept) => new Promise((resolve, reject) => {
        const started = Date.now();
        const tick = () => {
            let meetings = null;
            try {
                const doc = frameDocument();
                meetings = doc && doc.readyState !== "loading" ? findMeetings(doc) : null;
            } catch {
                meetings = null;
            }

            if (meetings && accept(meetings)) {
                resolve(meetings);
            } else if (Date.now() - started > pageTimeoutMs) {
                reject(new Error("timeout"));
            } else {
                window.setTimeout(tick, 150);
            }
        };
        window.setTimeout(tick, 150);
    });

    const goToPage = async (meetings, target) => {
        let current = meetings;
        for (let step = 0; step < 100; step++) {
            const paging = pagingOf(current);
            if (paging.page === target) {
                return current;
            }

            const link = paging.navigator && pageLink(paging, target);
            if (!link) {
                throw new Error("paging");
            }

            const from = paging.page;
            link.click();
            current = await waitForMeetings((next) => pagingOf(next).page !== from);
        }

        throw new Error("paging");
    };

    const readAllPages = async (start) => {
        let meetings = pagingOf(start).pages > 1 ? await goToPage(start, 1) : start;
        const rows = [];
        for (;;) {
            const paging = pagingOf(meetings);
            setStatus(paging.pages > 1
                ? "Lese Begegnungen, Seite " + paging.page + " von " + paging.pages + "…"
                : "Lese Begegnungen…");
            rows.push(...readRows(meetings));
            if (paging.page >= paging.pages) {
                return { rows, total: paging.total };
            }

            meetings = await goToPage(meetings, paging.page + 1);
        }
    };

    const iso = (year, month, day) => year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");

    // click-TT warns about a Termin outside "(01.01.2027 bis 30.06.2027)" in each date field's onblur.
    const dateRange = (doc) => {
        for (const input of doc.querySelectorAll('input[placeholder="TT.MM.JJJJ"]')) {
            const match = (input.getAttribute("onblur") || "")
                .match(/(\d{1,2})\.(\d{1,2})\.(\d{4})\s+bis\s+(\d{1,2})\.(\d{1,2})\.(\d{4})/);
            if (match) {
                return { from: iso(match[3], match[2], match[1]), to: iso(match[6], match[5], match[4]) };
            }
        }

        return null;
    };

    // Only when the range lies in one half of the year: Jan–Jun is the Rückrunde, Jul–Dec the Vorrunde.
    const halbserie = (range) => {
        if (!range) {
            return "";
        }

        const [fromYear, fromMonth] = range.from.split("-").map(Number);
        const [toYear, toMonth] = range.to.split("-").map(Number);
        if (fromYear !== toYear) {
            return "";
        }

        return fromMonth >= 7 ? "Vorrunde" : toMonth <= 6 ? "Rückrunde" : "";
    };

    // Breadcrumb "Home / Tischtennis-Bezirksverband Lüneburg 2026/27 / Bezirksklasse CE":
    // "Bezirksklasse CE – Rückrunde 2026/27".
    const planInfo = (doc) => {
        const crumbs = Array.from(doc.querySelectorAll("#breadcrumb a"))
            .map((anchor) => clean(anchor.textContent))
            .filter(Boolean);
        const staffel = crumbs.length > 1 ? crumbs[crumbs.length - 1] : "";
        const season = crumbs.map((crumb) => crumb.match(/\b\d{4}\/\d{2}(?:\d{2})?\b/)).find(Boolean);
        const range = dateRange(doc);
        const half = halbserie(range);
        const name = staffel && season
            ? staffel + " – " + (half ? half + " " : "") + season[0]
            : staffel;
        return { name, from: range ? range.from : null, to: range ? range.to : null };
    };

    // Typed but unsaved values in click-TT are lost once the iframe pages on or this page is left.
    const hasUnsavedInput = (meetings) =>
        Array.from(meetings.table.querySelectorAll("input, select")).some((element) => {
            if (element.tagName === "SELECT") {
                return Array.from(element.options).some((option) => option.selected !== option.defaultSelected);
            }

            return element.type === "text" && element.value !== element.defaultValue;
        });

    const errorText = (error) => {
        const message = (error && error.message) || "";
        if (message === "timeout") {
            return "click-TT hat die nächste Seite der Begegnungen nicht innerhalb von " + (pageTimeoutMs / 1000)
                + " Sekunden geladen. Es wurde nichts übernommen. Bitte erneut versuchen.";
        }
        if (message === "paging") {
            return "Die weiteren Seiten der Begegnungen wurden nicht gefunden.";
        }
        if (message === "empty") {
            return "Auf der click-TT-Seite stehen keine Begegnungen.";
        }
        if (message.startsWith("count:")) {
            const [, read, total] = message.split(":");
            return "Es wurden " + read + " von " + total + " Begegnungen gelesen. Bitte Änderungen in click-TT erst speichern, dann erneut versuchen.";
        }
        return "Lesen der Begegnungen fehlgeschlagen.";
    };

    const setReady = (ready) => {
        for (const button of buttons) {
            button.setAttribute("aria-disabled", ready ? "false" : "true");
            button.title = ready ? readyTitles.get(button) : notReadyText;
        }
    };

    const setBusy = (value) => {
        busy = value;
        for (const button of buttons) {
            button.disabled = value;
        }
    };

    // The Begegnungen page in the iframe, once its HTML is fully parsed (never a half-loaded table).
    const currentMeetings = () => {
        const doc = frameDocument();
        return doc && doc.readyState !== "loading" ? findMeetings(doc) : null;
    };

    const refresh = () => {
        if (!busy) {
            setReady(Boolean(currentMeetings()));
        }
    };

    // Follow the iframe. Not only on its load event: that waits for every image and script of
    // click-TT, so on a slow page the buttons would stay off long after the list is there. The
    // list also changes by Ajax. A check twice a second covers all of it.
    iframe.addEventListener("load", refresh);
    window.setInterval(refresh, 500);
    refresh();

    // Back to this page from the new Spielplan (back/forward cache): usable again.
    window.addEventListener("pageshow", (event) => {
        if (event.persisted) {
            setBusy(false);
            setStatus("");
            refresh();
        }
    });

    // All Begegnungen of the Staffel, checked against click-TT's "… gefunden".
    const collect = async (start) => {
        const info = planInfo(start.doc);
        const { rows, total } = await readAllPages(start);
        if (rows.length === 0) {
            throw new Error("empty");
        }
        if (total !== null && rows.length !== total) {
            throw new Error("count:" + rows.length + ":" + total);
        }

        return { info, rows };
    };

    // `leavesPage`: the action leaves this page, so unsaved click-TT input is lost even without paging.
    const run = (button, leavesPage, action) => {
        button.addEventListener("click", async () => {
            if (busy) {
                return;
            }

            const start = currentMeetings();
            if (!start) {
                setStatus(notReadyText, "error");
                return;
            }

            if ((leavesPage || pagingOf(start).pages > 1) && hasUnsavedInput(start)
                && !window.confirm("Ungespeicherte Eingaben auf der click-TT-Seite gehen dabei verloren. Trotzdem fortfahren?")) {
                return;
            }

            setBusy(true);
            try {
                if (await action(start) !== "leaving") {
                    setBusy(false);
                    refresh();
                }
            } catch (error) {
                setBusy(false);
                refresh();
                setStatus(errorText(error), "error");
            }
        });
    };

    run(planButton, true, async (start) => {
        const { info, rows } = await collect(start);
        setStatus(rows.length + " Begegnungen gelesen. Der neue Spielplan wird geöffnet…");
        payload.value = JSON.stringify({ name: info.name, from: info.from, to: info.to, matches: rows });
        form.submit();
        return "leaving";
    });

    const csvCell = (value) => /[;"\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;

    const fileName = (name) => (name.replace(/[\\/:*?"<>|]+/g, "_").trim() || "Begegnungen") + ".csv";

    // Same columns the Spielplan import of the Staffelleitung reads (BegegnungenCsv).
    run(csvButton, false, async (start) => {
        const startPage = pagingOf(start).page;
        const { info, rows } = await collect(start);
        const lines = ["Nr;Heim;Gast"].concat(rows.map((row) =>
            [row.nr, row.home, row.guest].map(csvCell).join(";")));
        const blob = new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName(info.name);
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 10000);
        setStatus(rows.length + " Begegnungen als CSV gespeichert.");

        // Back to the page of the list that was open (best effort; the CSV is already saved).
        try {
            const current = currentMeetings();
            if (current && pagingOf(current).page !== startPage) {
                await goToPage(current, startPage);
            }
        } catch {
            // stays on the last page
        }
    });
})();
