/**
 * @module
 *
 * The `native` authority of the keyring on the desktop. For each ticket, a window of the main
 * process shows the text of the change, without the client and with scripts off, and a dialog of
 * the operating system over that window asks for the decision. It needs no password.
 */
import { escapeHtml } from "@triliumnext/commons/src/lib/utils.js";
import { KeyringError } from "@triliumnext/core/src/services/keyring/keyring.js";
import type {
    ConfirmationAuthority,
    Decision,
    Ticket
} from "@triliumnext/server/src/services/keyring/confirmations.js";
import electron from "electron";
import { t } from "i18next";

/** Chromium loads no URL over 2 MiB, so a longer page is refused before a window opens. */
export const MAX_PAGE_URL_LENGTH = 2 * 1024 * 1024;
/** An in-memory session that shares no cookie or storage with the app's windows. */
export const CONFIRMATION_PARTITION = "keyring-confirmation";

interface OpenTicket {
    window: Electron.BrowserWindow;
    abort: AbortController;
    decision: Promise<Decision>;
}

/**
 * The authority of the desktop app. A ticket's dialog opens when it is published, and `decide()`
 * waits for its answer until the ticket expires.
 *
 * @param now the clock that the expiry of a ticket is measured on.
 */
export function createNativeAuthority(now: () => number = () => Date.now()): ConfirmationAuthority {
    const openTickets = new Map<string, OpenTicket>();
    return {
        name: "native",
        async publish(ticket) {
            const page = Buffer.from(renderPage(ticket), "utf-8").toString("base64");
            const url = `data:text/html;charset=utf-8;base64,${page}`;
            if (url.length > MAX_PAGE_URL_LENGTH) {
                throw new KeyringError("too-large");
            }
            await electron.app.whenReady();
            const window = new electron.BrowserWindow({
                width: 820,
                height: 680,
                title: t("keyring.native-title"),
                show: false,
                autoHideMenuBar: true,
                webPreferences: {
                    javascript: false,
                    sandbox: true,
                    contextIsolation: true,
                    nodeIntegration: false,
                    spellcheck: false,
                    partition: CONFIRMATION_PARTITION
                }
            });
            const abort = new AbortController();
            window.once("closed", () => abort.abort());
            await window.loadURL(url);
            window.show();
            const decision = ask(window, ticket, abort.signal);
            openTickets.set(ticket.id, { window, abort, decision });
        },
        withdraw(ticket) {
            const open = openTickets.get(ticket.id);
            openTickets.delete(ticket.id);
            if (open) {
                close(open);
            }
        },
        async decide(ticket) {
            const open = openTickets.get(ticket.id);
            if (!open) {
                return "refused";
            }
            const timer = setTimeout(() => close(open), Math.max(0, ticket.expiresAtMs - now()));
            try {
                return await open.decision;
            } finally {
                clearTimeout(timer);
            }
        }
    };
}

/** Asks in a dialog over the window, which closes once the dialog is answered. */
async function ask(window: Electron.BrowserWindow, ticket: Ticket, signal: AbortSignal)
    : Promise<Decision> {
    const kind = ticket.operation.kind;
    const { response } = await electron.dialog.showMessageBox(window, {
        type: "warning",
        buttons: [ t("keyring.native-cancel"), t(`keyring.native-${kind}`) ],
        defaultId: 0,
        cancelId: 0,
        title: t("keyring.native-title"),
        message: t(`keyring.native-${kind}-message`),
        detail: t("keyring.native-detail", { ticketId: ticket.id }),
        signal
    });
    const isConfirmed = response === 1 && !signal.aborted;
    if (!window.isDestroyed()) {
        window.destroy();
    }
    return isConfirmed ? "confirmed" : "refused";
}

/** Closes the dialog as cancelled, and the window with it. */
function close({ window, abort }: OpenTicket) {
    abort.abort();
    if (!window.isDestroyed()) {
        window.destroy();
    }
}

/** The page of the window: the ticket ID and the whole text, escaped, under a policy of none. */
function renderPage(ticket: Ticket) {
    return [
        "<!doctype html>",
        "<html>",
        "<head>",
        "<meta charset=\"utf-8\">",
        "<meta http-equiv=\"Content-Security-Policy\" "
            + "content=\"default-src 'none'; style-src 'unsafe-inline'\">",
        `<title>${escapeHtml(t("keyring.native-title"))}</title>`,
        "<style>",
        ":root { color-scheme: light dark; }",
        "body { margin: 0; padding: 16px 20px; font: 13px system-ui, sans-serif; }",
        "pre { white-space: pre-wrap; overflow-wrap: anywhere;",
        "    font: 12px ui-monospace, monospace; }",
        "</style>",
        "</head>",
        "<body>",
        `<p>${escapeHtml(t("keyring.confirm-ticket", { ticketId: ticket.id }))}</p>`,
        `<pre>${escapeHtml(ticket.operation.text)}</pre>`,
        "</body>",
        "</html>"
    ].join("\n");
}
