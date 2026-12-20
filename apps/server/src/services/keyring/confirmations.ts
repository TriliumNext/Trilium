/**
 * @module
 *
 * The confirmations of the device. An approval of a backend bundle and a reset of the keyring are
 * carried out only once the device's authority confirms them: the desktop app's own window, a
 * code on the server's output, or the sign-in data in the page. A pending operation keeps the
 * guard of the moment that it was asked for, and a ticket of one session names it.
 */
import type { KeyringAuthorityName, KeyringRouteErrorCode } from "@triliumnext/commons";
import {
    cls, events, getKeyring, getLog, protected_session as protectedSession
} from "@triliumnext/core";
import type { ApprovalSubject } from "@triliumnext/core/src/services/keyring/script_approvals.js";
import {
    markControlCharacters
} from "@triliumnext/core/src/services/notifications/channels/script_channels.js";
import crypto from "crypto";
import fs from "fs";
import { t } from "i18next";
import path from "path";

import dataDir from "../data_dir.js";

export const TICKET_LIFETIME_MS = 5 * 60_000;
/** 32 letters and digits, without I, O, 0 and 1, which read alike. */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const TICKET_ID_LENGTH = 12;
export const CODE_LENGTH = 10;
export const CONFIRMATION_VARIABLE = "TRILIUM_KEYRING_CONFIRMATION";
const CONFIRMATION_FILE = /^keyring-confirm-[A-Z2-9]{12}\.txt$/;
const WRONG_ANSWERS_PER_TICKET = 5;
const WRONG_ANSWERS_PER_DEVICE = 10;
const WRONG_ANSWERS_WINDOW_MS = 15 * 60_000;
const STOP_MS = 15 * 60_000;
const SESSION_PENDING = 3;
const SESSION_MADE = 10;
const SESSION_WINDOW_MS = 10 * 60_000;
const DEVICE_PENDING = 20;
const DEVICE_MADE = 60;
const DEVICE_WINDOW_MS = 60 * 60_000;
const ONE_LINE_MAX = 200;

export interface ResetOperation {
    kind: "reset";
    installation: string;
    /** What the authority shows. */
    text: string;
    /** The kind of the change in a line, for the output of the `console` authority. */
    summary: string;
}

export interface ApprovalOperation {
    kind: "approve";
    noteId: string;
    digest: string;
    approvalName: string;
    /** The revision of the approval's entry of device state when the approval was asked for. */
    revision: number;
    installation: string;
    text: string;
    summary: string;
    hasProtectedNote: boolean;
}

export type PendingOperation = ResetOperation | ApprovalOperation;

export interface Ticket {
    readonly id: string;
    readonly sessionId: string;
    readonly operation: PendingOperation;
    /** What the `console` authority prints beside the file. */
    readonly code: string;
    readonly expiresAtMs: number;
    /** The file of the `console` authority that holds the text. */
    fileName?: string;
    wrongAnswers: number;
}

/** What the page sends with a confirmation. */
export interface ConfirmationProof {
    code?: string;
    password?: string;
    totp?: string;
}

export type Decision = "confirmed" | "wrong" | "refused";

export interface ConfirmationAuthority {
    readonly name: KeyringAuthorityName;
    /** Shows the text of a new ticket where the authority reads it. Rejects when it cannot. */
    publish(ticket: Ticket): Promise<void>;
    /** Takes away what `publish()` showed of a ticket that ended. */
    withdraw(ticket: Ticket): void;
    /** Decides a ticket from what the page sent, or from the device's own answer. */
    decide(ticket: Ticket, proof: ConfirmationProof): Promise<Decision>;
}

/** A refusal of a confirmation, by its code alone. */
export class ConfirmationError extends Error {

    constructor(readonly code: KeyringRouteErrorCode) {
        super(code);
        this.name = "ConfirmationError";
    }

}

/** The pending operations of the device and the limits of their tickets. */
export class Confirmations {

    private readonly tickets = new Map<string, Ticket>();
    private made: { sessionId: string; atMs: number }[] = [];
    private wrongAnswers: number[] = [];
    private stoppedUntilMs = 0;

    constructor(readonly authority: ConfirmationAuthority,
        private readonly now: () => number = () => Date.now()) {}

    /**
     * Registers a pending operation and publishes its text. The same operation asked again by the
     * same session answers its pending ticket, and publishes nothing.
     *
     * @throws ConfirmationError `protected-bundle` where the authority writes a file, `busy` over
     *         the limits of the session or the device.
     */
    async request(sessionId: string, operation: PendingOperation): Promise<Ticket> {
        this.endStale();
        if (operation.kind === "approve" && operation.hasProtectedNote
            && this.authority.name === "console") {
            throw new ConfirmationError("protected-bundle");
        }
        const key = keyOf(operation);
        for (const ticket of this.tickets.values()) {
            if (ticket.sessionId === sessionId && keyOf(ticket.operation) === key) {
                return ticket;
            }
        }
        this.checkLimits(sessionId);

        const ticket: Ticket = {
            id: randomCode(TICKET_ID_LENGTH),
            sessionId,
            operation,
            code: randomCode(CODE_LENGTH),
            expiresAtMs: this.now() + TICKET_LIFETIME_MS,
            wrongAnswers: 0
        };
        this.tickets.set(ticket.id, ticket);
        this.made.push({ sessionId, atMs: this.now() });
        try {
            await this.authority.publish(ticket);
        } catch (e) {
            this.end(ticket);
            throw e;
        }
        return ticket;
    }

    /**
     * Has the authority decide a ticket of the session, and carries the operation out once.
     *
     * @throws ConfirmationError `stopped`, `not-found`, `expired`, `wrong-code` or `refused`.
     */
    async confirm(sessionId: string, ticketId: string, proof: ConfirmationProof,
        carryOut: (operation: PendingOperation) => Promise<void>): Promise<void> {
        this.endStale();
        if (this.now() < this.stoppedUntilMs) {
            throw new ConfirmationError("stopped");
        }
        const ticket = this.tickets.get(ticketId);
        if (!ticket || ticket.sessionId !== sessionId) {
            throw new ConfirmationError("not-found");
        }

        const decision = await this.authority.decide(ticket, proof);
        this.endStale();
        if (this.tickets.get(ticketId) !== ticket) {
            throw new ConfirmationError("expired");
        }
        if (decision === "wrong") {
            throw new ConfirmationError(this.countWrongAnswer(ticket));
        }
        this.end(ticket);
        if (decision === "refused") {
            throw new ConfirmationError("refused");
        }
        await carryOut(ticket.operation);
    }

    /** The tickets that wait, after the ones that ended were taken away. */
    getPending(): Ticket[] {
        this.endStale();
        return [ ...this.tickets.values() ];
    }

    /**
     * Ends the tickets that expired, those of another installation, and those whose protected
     * session ended.
     */
    endStale() {
        const { installation } = getKeyring().getStatus();
        const isProtectedSessionOpen = protectedSession.isProtectedSessionAvailable();
        for (const ticket of [ ...this.tickets.values() ]) {
            const { operation } = ticket;
            if (this.now() >= ticket.expiresAtMs || operation.installation !== installation
                || (operation.kind === "approve" && operation.hasProtectedNote
                    && !isProtectedSessionOpen)) {
                this.end(ticket);
            }
        }
    }

    private end(ticket: Ticket) {
        this.tickets.delete(ticket.id);
        this.authority.withdraw(ticket);
    }

    /** Counts a wrong answer, and answers the code of the refusal. */
    private countWrongAnswer(ticket: Ticket): KeyringRouteErrorCode {
        const nowMs = this.now();
        ticket.wrongAnswers++;
        this.wrongAnswers = [
            ...this.wrongAnswers.filter((atMs) => nowMs - atMs < WRONG_ANSWERS_WINDOW_MS), nowMs
        ];
        if (this.wrongAnswers.length >= WRONG_ANSWERS_PER_DEVICE) {
            this.stoppedUntilMs = nowMs + STOP_MS;
            this.wrongAnswers = [];
            getLog().warn(
                "The keyring takes no confirmation for 15 minutes after ten wrong codes.");
        }
        if (ticket.wrongAnswers >= WRONG_ANSWERS_PER_TICKET) {
            this.end(ticket);
            return "expired";
        }
        return "wrong-code";
    }

    private checkLimits(sessionId: string) {
        const nowMs = this.now();
        this.made = this.made.filter(({ atMs }) => nowMs - atMs < DEVICE_WINDOW_MS);
        const pending = [ ...this.tickets.values() ];
        const pendingOfSession = pending.filter((ticket) => ticket.sessionId === sessionId);
        const madeBySession = this.made.filter((made) => made.sessionId === sessionId
            && nowMs - made.atMs < SESSION_WINDOW_MS);
        if (pendingOfSession.length >= SESSION_PENDING || madeBySession.length >= SESSION_MADE
            || pending.length >= DEVICE_PENDING || this.made.length >= DEVICE_MADE) {
            throw new ConfirmationError("busy");
        }
    }

}

/**
 * The authority of a server by default: the text in a file of the data directory, and the kind,
 * the file and a code on the server's standard output, which the app's log never holds.
 */
export function createConsoleAuthority(directory: string,
    write: (text: string) => void = (text) => {
        process.stdout.write(text);
    }): ConfirmationAuthority {
    return {
        name: "console",
        async publish(ticket) {
            const fileName = `keyring-confirm-${ticket.id}.txt`;
            const handle = await fs.promises.open(path.join(directory, fileName), "wx", 0o600);
            try {
                await handle.writeFile(`${t("keyring.confirm-ticket", { ticketId: ticket.id })}\n\n`
                    + `${ticket.operation.text}\n`, "utf-8");
                await handle.sync();
            } finally {
                await handle.close();
            }
            ticket.fileName = fileName;
            write([
                t("keyring.confirm-console-heading"),
                `  ${t("keyring.confirm-console-change", { summary: ticket.operation.summary })}`,
                `  ${t("keyring.confirm-console-review", { fileName })}`,
                `  ${t("keyring.confirm-console-code", { code: ticket.code })}`,
                ""
            ].join("\n"));
        },
        withdraw(ticket) {
            fs.rmSync(path.join(directory, `keyring-confirm-${ticket.id}.txt`), { force: true });
        },
        async decide(ticket, { code }) {
            const answer = Buffer.from(String(code ?? "").replace(/\s+/g, "").toUpperCase());
            const expected = Buffer.from(ticket.code);
            return answer.length === expected.length && crypto.timingSafeEqual(answer, expected)
                ? "confirmed"
                : "wrong";
        }
    };
}

/**
 * The authority of a server where `TRILIUM_KEYRING_CONFIRMATION` is `page`: the page shows the
 * text and sends the password, and a code of the second factor where one is set.
 */
export function createPageAuthority(): ConfirmationAuthority {
    return {
        name: "page",
        publish: () => Promise.resolve(),
        withdraw: () => {},
        async decide(_ticket, { password, totp }) {
            // The desktop app imports this module before core starts, and `auth.js` needs core.
            const { verifyLoginCredentials } = await import("../auth.js");
            const refusal = await cls.init(() => verifyLoginCredentials(password, totp));
            return refusal ? "wrong" : "confirmed";
        }
    };
}

let confirmations: Confirmations | null = null;
let nativeAuthority: ConfirmationAuthority | null = null;

events.subscribe(events.LEAVE_PROTECTED_SESSION, () => confirmations?.endStale());

/** Registers the desktop app's own authority, before the first confirmation. */
export function registerNativeAuthority(authority: ConfirmationAuthority) {
    nativeAuthority = authority;
    confirmations = null;
}

/**
 * The confirmations of this process, made at their first use with the authority of the device.
 * The first use deletes every file of a confirmation, which no ticket of this process wrote.
 */
export function getConfirmations(): Confirmations {
    if (!confirmations) {
        sweepConfirmationFiles(dataDir.TRILIUM_DATA_DIR);
        confirmations = new Confirmations(nativeAuthority ?? chooseServerAuthority());
    }
    return confirmations;
}

/** Deletes every file of a confirmation in a folder. */
export function sweepConfirmationFiles(directory: string) {
    let names: string[];
    try {
        names = fs.readdirSync(directory);
    } catch {
        return;
    }
    for (const name of names.filter((candidate) => CONFIRMATION_FILE.test(candidate))) {
        fs.rmSync(path.join(directory, name), { force: true });
    }
}

/** Carries out a confirmed operation, with the guard that it kept. */
export async function carryOut(operation: PendingOperation): Promise<void> {
    const keyring = getKeyring();
    if (operation.kind === "reset") {
        await keyring.reset(operation.installation);
        return;
    }
    await keyring.setDeviceState(operation.approvalName, operation.digest, {
        revision: operation.revision, installation: operation.installation
    });
}

/** The pending approval of a bundle, with the text of everything that it decides. */
export function describeApproval(subject: ApprovalSubject, revision: number,
    installation: string): ApprovalOperation {
    const names = subject.secretNames.length > 0
        ? subject.secretNames.join(", ")
        : t("keyring.confirm-no-secrets");
    const text = [
        t("keyring.confirm-approve-heading", { owner: subject.owner }),
        t("keyring.confirm-note", { title: oneLine(subject.title), noteId: subject.noteId }),
        t("keyring.confirm-secrets", { names: oneLine(names) }),
        t("keyring.confirm-digest", { digest: subject.digest }),
        "",
        subject.reviewText
    ].join("\n");
    return {
        kind: "approve",
        noteId: subject.noteId,
        digest: subject.digest,
        approvalName: subject.approvalName,
        revision,
        installation,
        text,
        summary: t("keyring.confirm-summary-approve", { owner: subject.owner }),
        hasProtectedNote: subject.hasProtectedNote
    };
}

/** The pending reset, with what it removes. Counts are unknown while the keyring is locked. */
export function describeReset(installation: string,
    counts: { items: number; approvals: number } | null): ResetOperation {
    const removal = counts
        ? t("keyring.confirm-reset-counts", counts)
        : t("keyring.confirm-reset-locked");
    return {
        kind: "reset",
        installation,
        text: [ t("keyring.confirm-reset-heading"), removal ].join("\n"),
        summary: t("keyring.confirm-summary-reset")
    };
}

/**
 * A text of one line that a note or a peer chose: every invisible character, the line feed and
 * the tab written as code points, and cut at 200 characters, so that it adds no line.
 */
export function oneLine(text: string): string {
    const marked = markControlCharacters(text)
        .replaceAll("\n", "[U+000A]")
        .replaceAll("\t", "[U+0009]");
    const characters = [ ...marked ];
    return characters.length > ONE_LINE_MAX
        ? `${characters.slice(0, ONE_LINE_MAX).join("")}…`
        : marked;
}

/** A random text of the code alphabet, without bias: 32 divides 256. */
export function randomCode(length: number): string {
    return Array.from(crypto.randomBytes(length), (byte) => CODE_ALPHABET[byte % 32]).join("");
}

/** The authority of a server: `page` where the environment asks for it, else `console`. */
export function chooseServerAuthority(): ConfirmationAuthority {
    const name = process.env[CONFIRMATION_VARIABLE];
    if (name === "page") {
        return createPageAuthority();
    }
    if (name && name !== "console") {
        getLog().warn(
            `${CONFIRMATION_VARIABLE} names no authority, so the code on the output confirms.`);
    }
    return createConsoleAuthority(dataDir.TRILIUM_DATA_DIR);
}

/** What makes two operations the same: the kind, and for an approval the note and the digest. */
function keyOf(operation: PendingOperation) {
    return operation.kind === "reset"
        ? "reset"
        : `approve\n${operation.noteId}\n${operation.digest}`;
}
