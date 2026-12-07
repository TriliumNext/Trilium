/**
 * @module
 *
 * The limits of the email channels of the forwarding instance. The counts of an hour and longer
 * (the stops of sign-ins, the refused sign-ins, the sign-ins under way, the flag-clears, the
 * changes of the settings and the mails of the day) are kept in one item of the keyring, and each
 * is written before what it allows, so that a restart allows no new try. The counts of a few
 * minutes (conversations, connections, tests and checks) live in memory. The copy in memory
 * decides.
 *
 * The counts survive a keyring reset: the next `write()` saves the copy in memory to a new item.
 * A restore runs before the counts are loaded, so `load()` reads the restored item.
 */
import { getKeyring, getLog } from "@triliumnext/core";
import crypto from "crypto";

/** The owner of the item of the counts, which no entry of a channel shares. */
export const LIMITS_OWNER = "trilium:notification-limits";
export const LIMITS_NAME = "email";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The stop of an account after a refused sign-in, then after each refusal of a try. */
const STOP_STEPS_MS = [ 15 * MINUTE, HOUR, 6 * HOUR ];
/** A stop is forgotten this long after its last refusal. */
const STOP_FORGET_MS = 12 * HOUR;
/** The tries that changes of the settings allow an account during a stop, in six hours. */
const CHANGE_TRIES = 3;
const CHANGE_TRIES_WINDOW_MS = 6 * HOUR;
const MAX_STOPS = 200;
/** The refused sign-ins of an hour from which credentials that no server accepted wait. */
const REFUSALS_PER_HOUR = 10;
/** The newest refusals that the item keeps, enough to count past the ten. */
const KEPT_REFUSALS = 100;
const CONVERSATIONS = 3;
const CONNECTIONS_PER_MINUTE = 30;
const TESTS_PER_MINUTE = 10;
const CHECKS_PER_CHANNEL = 3;
const CHECKS_PER_INSTANCE = 10;
const CHECK_WINDOW_MS = 5 * MINUTE;
const CHANGES_PER_CHANNEL = 10;
const CHANGES_PER_HOUR = 30;
const CHANGES_PER_DAY = 100;
const MAILS_PER_CHANNEL = 100;
const MAILS_PER_DAY = 300;
/** A process held for more than this in all during a sign-in, as by a long search. */
export const HOLDS_LIMIT_MS = 5 * SECOND;
const ITEM_VERSION = 1;

/** What names the credentials of an entry: changes of any part make other credentials. */
export interface Credentials {
    channelId: string;
    installation: string;
    settingsRevision: number;
    /** The grant of the tokens of an OAuth sign-in, which every completed sign-in renews. */
    grantId?: string;
}

/** The sign-in of a session: the account, the credentials, and their exemption. */
export interface SignInRequest {
    /** `getAccountKey()` of the mail server and the user. */
    account: string;
    credentials: Credentials;
    /** Whether the entry has `isAccepted` set, before the flag-clears of this instance. */
    isAccepted: boolean;
}

/** A send, a test send, a check that a page asks for, or the check of the tokens of a sign-in. */
export type SessionKind = "send" | "test" | "check" | "sign-in";

/** How a sign-in ended, as the limits settle it. */
export type SignInSettlement =
    /** The mail server took it: the stop of the account ends. */
    | "accepted"
    /** The mail server refused it: it counts among the refused sign-ins and moves the stop. */
    | "refused"
    /** A restart, `stop()` or holds of the process ended it without an answer. */
    | "cut"
    /** Neither an acceptance nor a refusal: the place and the try come back. */
    | "returned";

/** What a session ended with, beside the counts. */
export interface SessionEffects {
    /** The entry whose `isAccepted` a refusal cleared, to be written. */
    flagClear?: Credentials;
    /** The end of the stop of the account, after a refusal that moved it. */
    stoppedUntil?: number;
}

/** A session that the limits refused before its connection. */
export class LimitRefusal extends Error {

    /**
     * @param reason `limit` for a limit of the instance or the channel, `stop` for the stop of
     *        the account.
     * @param retryAfterMs when the session can be tried again, a minute to an hour.
     */
    constructor(readonly reason: "limit" | "stop", readonly retryAfterMs: number) {
        super(reason);
        this.name = "LimitRefusal";
    }

}

/** A change of the settings that a rate refused. */
export class ChangeRefusal extends Error {

    constructor() {
        super("rate-limit");
        this.name = "ChangeRefusal";
    }

}

/** Where the item of the counts is read and written. */
export interface LimitsStore {
    read(): Promise<string | null>;
    write(text: string): Promise<void>;
}

interface Stop {
    /** The index of its hold in `STOP_STEPS_MS`. */
    step: number;
    /** No sign-in for the account before this time, but a try that a change allows. */
    until: number;
    lastRefusal: number;
    /** The times of the tries that changes allowed. */
    grants: number[];
    /** Whether a change allowed a try that no sign-in took yet. */
    isAllowed: boolean;
    /** The sign-in that took the try of the stop, while it runs. */
    takenBy?: string;
}

interface BegunSignIn extends Credentials {
    id: string;
    at: number;
    account: string;
    /** Whether the credentials signed in without a place among the refused sign-ins. */
    isAccepted: boolean;
    hasPlace: boolean;
    /** The try of a stop that the sign-in took: at the end of a step, or allowed by a change. */
    tryKind?: "step" | "change";
}

interface Counted {
    at: number;
    /** `getChannelKey()` of the channel. */
    channel: string;
}

interface LimitsState {
    stops: Map<string, Stop>;
    refusals: number[];
    begun: BegunSignIn[];
    flagClears: Credentials[];
    changes: Counted[];
    mails: Counted[];
}

/** The counts of the email channels. One object per process: `getEmailLimits()`. */
export class EmailLimits {

    private state: LimitsState = emptyState();
    private isRead = false;
    private loading: Promise<boolean> | null = null;
    private conversations = 0;
    private connections: number[] = [];
    private tests: number[] = [];
    private checks: Counted[] = [];
    /** When a mail server last accepted a sign-in of each account, in this process. */
    private lastAccepted = new Map<string, number>();
    /** The chain of writes of the item. */
    private writes: Promise<void> = Promise.resolve();
    /** A write that has not started yet, which takes the copy as it is when it starts. */
    private nextWrite: Promise<void> | null = null;

    constructor(
        private readonly store: LimitsStore,
        readonly now: () => number = Date.now
    ) {}

    /** Whether the item was read in this process. Until then, nothing is admitted. */
    isLoaded() {
        return this.isRead;
    }

    /**
     * Reads the item once in a process. A sign-in that it lists as begun was cut short by a
     * restart: credentials without `isAccepted` count it as refused, others get a flag-clear.
     * Settles once that is written.
     *
     * @returns whether the counts are loaded.
     */
    load(): Promise<boolean> {
        if (this.isRead) {
            return Promise.resolve(true);
        }
        this.loading ??= this.read().finally(() => {
            this.loading = null;
        });
        return this.loading;
    }

    /**
     * Takes the places of a session before its connection: a conversation, a connection of the
     * minute, a test or a check of the instance, room among the mails of the day, and for a
     * sign-in a place among the refused sign-ins or the try of a stop. The caller then waits for
     * `Session.confirm()` before it connects.
     *
     * @throws LimitRefusal when a limit or a stop blocks the session.
     */
    reserve(channelId: string, kind: SessionKind, signIn: SignInRequest | null): Session {
        const now = this.now();
        if (!this.isRead) {
            throw new LimitRefusal("limit", MINUTE);
        }
        this.prune(now);
        const channel = getChannelKey(channelId);
        this.checkMoment(now, channel, kind);
        const isMail = kind === "send" || kind === "test";
        if (isMail) {
            this.checkMails(now, channel);
        }
        const begun = signIn ? this.beginSignIn(now, signIn, false) : null;

        this.conversations++;
        this.connections.push(now);
        if (kind === "test") {
            this.tests.push(now);
        } else if (kind === "check") {
            this.checks.push({ at: now, channel });
        }
        const mail = isMail ? { at: now, channel } : null;
        if (mail) {
            this.state.mails.push(mail);
        }
        return new Session(this, { kind, channel, begun, mail, at: now });
    }

    /**
     * Counts a change of the settings of a channel before its entry is written, and lets the
     * account of the entry try once more during its stop, three times in six hours at most.
     *
     * @param account `getAccountKey()` of the entry after the change, `null` without a sign-in.
     * @throws ChangeRefusal past ten changes of the channel or 30 of the instance in an hour, or
     *         100 in a day.
     */
    takeChange(channelId: string, account: string | null): Change {
        const now = this.now();
        this.prune(now);
        const channel = getChannelKey(channelId);
        const { changes } = this.state;
        const ofHour = changes.filter((change) => change.at > now - HOUR);
        if (!this.isRead || ofHour.length >= CHANGES_PER_HOUR || changes.length >= CHANGES_PER_DAY
            || ofHour.filter((change) => change.channel === channel).length
                >= CHANGES_PER_CHANNEL) {
            throw new ChangeRefusal();
        }
        const change = { at: now, channel };
        changes.push(change);
        return new Change(this, change, account ? this.grantTry(account, now) : undefined);
    }

    /**
     * Lets an account try once more during its stop, as a change of the settings does, after a
     * sign-in with OAuth 2.0 brought new tokens: three times in six hours at most.
     */
    allowTry(account: string) {
        const now = this.now();
        this.prune(now);
        this.grantTry(account, now);
    }

    /** Whether a refusal cleared the flag of the credentials, before their entry was written. */
    hasFlagClear(credentials: Credentials) {
        return this.state.flagClears.some((flagClear) => isSame(flagClear, credentials));
    }

    /** The flag-clears whose entries are still to be written. */
    getFlagClears(): Credentials[] {
        return [ ...this.state.flagClears ];
    }

    /** Retires a flag-clear once its entry was written, or replaced. */
    retireFlagClear(credentials: Credentials) {
        const { flagClears } = this.state;
        this.state.flagClears = flagClears.filter((flagClear) => !isSame(flagClear, credentials));
        void this.write().catch(() => undefined);
    }

    /** Whether the stop of an account blocks its sign-ins now. */
    isStopped(account: string) {
        const stop = this.state.stops.get(account);
        return !!stop && this.now() < stop.until && this.now() - stop.lastRefusal < STOP_FORGET_MS;
    }

    /**
     * Writes the copy in memory as it is when the write starts. Callers before that start share
     * the write; a write that fails leaves the copy as it is, for the next one.
     */
    write(): Promise<void> {
        if (this.nextWrite) {
            return this.nextWrite;
        }
        const write = this.writes.then(async () => {
            this.nextWrite = null;
            this.prune(this.now());
            await this.store.write(this.serialize());
        });
        this.nextWrite = write;
        this.writes = write.catch(() => undefined);
        return write;
    }

    /** Gives back what a session took and did not use, and settles its sign-in. */
    endSession(session: SessionParts, settlement: SignInSettlement | null): SessionEffects {
        this.conversations--;
        if (session.mail && !session.isHandedOff) {
            this.state.mails = this.state.mails.filter((mail) => mail !== session.mail);
        }
        return this.settleSignIn(session, settlement);
    }

    /** Settles the sign-in of a session, which then has none. */
    settleSignIn(session: SessionParts, settlement: SignInSettlement | null): SessionEffects {
        const { begun } = session;
        if (!begun) {
            return {};
        }
        session.begun = null;
        const now = this.now();
        this.state.begun = this.state.begun.filter((other) => other !== begun);
        const stop = this.state.stops.get(begun.account);
        const effects: SessionEffects = {};
        if (settlement === "accepted") {
            this.lastAccepted.set(begun.account, now);
            this.state.stops.delete(begun.account);
        } else if (settlement === "refused" || (settlement === "cut" && !begun.isAccepted)) {
            this.countRefusal(now);
            const lastAccepted = this.lastAccepted.get(begun.account);
            if (lastAccepted === undefined || begun.at >= lastAccepted) {
                effects.stoppedUntil = this.moveStop(begun, now);
            } else {
                restoreTry(stop, begun);
            }
        } else {
            restoreTry(stop, begun);
        }
        if (begun.isAccepted && (settlement === "refused" || settlement === "cut")) {
            effects.flagClear = toCredentials(begun);
            this.state.flagClears.push(effects.flagClear);
        }
        return effects;
    }

    /**
     * Begins a second sign-in of a session on its connection, with a place among the refused
     * sign-ins. The stop that the refusal of the first one moved does not hold it back.
     *
     * @throws LimitRefusal without a free place.
     */
    beginRenewal(session: SessionParts, signIn: SignInRequest) {
        session.begun = this.beginSignIn(this.now(), signIn, true);
    }

    /** Gives back the sign-in of a session whose counts were not written in time. */
    cancelSignIn(session: SessionParts) {
        const { begun } = session;
        if (begun) {
            session.begun = null;
            this.state.begun = this.state.begun.filter((other) => other !== begun);
            restoreTry(this.state.stops.get(begun.account), begun);
        }
    }

    /** Gives back everything that a session took: its counts were not written in time. */
    cancelSession(session: SessionParts) {
        this.conversations--;
        removeOne(this.connections, (at) => at === session.at);
        if (session.kind === "test") {
            removeOne(this.tests, (at) => at === session.at);
        } else if (session.kind === "check") {
            removeOne(this.checks,
                (check) => check.at === session.at && check.channel === session.channel);
        }
        if (session.mail) {
            this.state.mails = this.state.mails.filter((mail) => mail !== session.mail);
        }
        this.cancelSignIn(session);
    }

    /** Gives back a change whose count was not written. */
    cancelChange(change: Counted, grantedStop: Stop | undefined) {
        this.state.changes = this.state.changes.filter((other) => other !== change);
        if (grantedStop) {
            grantedStop.grants = grantedStop.grants.filter((at) => at !== change.at);
            grantedStop.isAllowed = false;
        }
    }

    private async read(): Promise<boolean> {
        let text: string | null;
        try {
            text = await this.store.read();
        } catch {
            return false;
        }
        const state = parseState(text);
        if (!state) {
            getLog().info("The counts of the email channels could not be read, so they start "
                + "empty.");
        }
        this.state = state ?? emptyState();
        const cutShort = this.state.begun;
        this.state.begun = [];
        for (const begun of cutShort) {
            if (begun.isAccepted) {
                restoreTry(this.state.stops.get(begun.account), begun);
                if (!this.hasFlagClear(begun)) {
                    this.state.flagClears.push(toCredentials(begun));
                }
            } else {
                this.countRefusal(begun.at);
                this.moveStop(begun, begun.at);
            }
        }
        if (cutShort.length > 0) {
            try {
                await this.write();
            } catch {
                return false;
            }
        }
        this.isRead = true;
        return true;
    }

    /** The limits of the moment, in memory. */
    private checkMoment(now: number, channel: string, kind: SessionKind) {
        if (this.conversations >= CONVERSATIONS) {
            throw new LimitRefusal("limit", MINUTE);
        }
        const connections = this.connections.filter((at) => at > now - MINUTE);
        if (connections.length >= CONNECTIONS_PER_MINUTE) {
            throw new LimitRefusal("limit", connections[0] + MINUTE - now);
        }
        const tests = this.tests.filter((at) => at > now - MINUTE);
        if (kind === "test" && tests.length >= TESTS_PER_MINUTE) {
            throw new LimitRefusal("limit", tests[0] + MINUTE - now);
        }
        const checks = this.checks.filter((check) => check.at > now - CHECK_WINDOW_MS);
        const ofChannel = checks.filter((check) => check.channel === channel);
        if (kind === "check" && (checks.length >= CHECKS_PER_INSTANCE
            || ofChannel.length >= CHECKS_PER_CHANNEL)) {
            throw new LimitRefusal("limit", MINUTE);
        }
        this.connections = connections;
        this.tests = tests;
        this.checks = checks;
    }

    /** Room among the mails of the day, per channel and for the instance. */
    private checkMails(now: number, channel: string) {
        const { mails } = this.state;
        const ofChannel = mails.filter((mail) => mail.channel === channel);
        const full = ofChannel.length >= MAILS_PER_CHANNEL ? ofChannel
            : mails.length >= MAILS_PER_DAY ? mails : null;
        if (full) {
            throw new LimitRefusal("limit", full[0].at + DAY - now);
        }
    }

    /**
     * Takes the try of a stop, or a place among the refused sign-ins for credentials that no
     * server accepted. A renewal, the second sign-in on a connection, takes no try of the stop.
     */
    private beginSignIn(now: number, signIn: SignInRequest, isRenewal: boolean): BegunSignIn {
        const { account, credentials } = signIn;
        const { stops, refusals, begun } = this.state;
        const stop = stops.get(account);
        let tryKind: BegunSignIn["tryKind"];
        if (stop && !isRenewal) {
            if (stop.takenBy !== undefined) {
                throw new LimitRefusal("stop", MINUTE);
            }
            if (now < stop.until && !stop.isAllowed) {
                throw new LimitRefusal("stop", stop.until - now);
            }
            tryKind = now < stop.until ? "change" : "step";
        }
        const isExempt = signIn.isAccepted && !this.hasFlagClear(credentials);
        const placesInUse = begun.filter((other) => other.hasPlace).length;
        if (!isExempt && !stop && stops.size >= MAX_STOPS) {
            const forgotten = Math.min(...[ ...stops.values() ].map((other) => other.lastRefusal));
            throw new LimitRefusal("limit", forgotten + STOP_FORGET_MS - now);
        }
        if (!isExempt && refusals.length + placesInUse >= REFUSALS_PER_HOUR) {
            // With no place in use, room comes when the tenth newest refusal leaves the hour.
            throw new LimitRefusal("limit", placesInUse > 0
                ? MINUTE
                : refusals[refusals.length - REFUSALS_PER_HOUR] + HOUR - now);
        }

        const sign: BegunSignIn = {
            ...credentials,
            id: crypto.randomBytes(8).toString("base64url"),
            at: now,
            account,
            isAccepted: isExempt,
            hasPlace: !isExempt,
            tryKind
        };
        if (stop && !isRenewal) {
            stop.takenBy = sign.id;
            stop.isAllowed &&= tryKind !== "change";
        }
        begun.push(sign);
        return sign;
    }

    /** Lets the account try once during its stop, three times in six hours at most. */
    private grantTry(account: string, now: number): Stop | undefined {
        const stop = this.state.stops.get(account);
        if (!stop || stop.isAllowed || now >= stop.until || stop.grants.length >= CHANGE_TRIES) {
            return undefined;
        }
        stop.grants.push(now);
        stop.isAllowed = true;
        return stop;
    }

    private countRefusal(at: number) {
        const { refusals } = this.state;
        refusals.push(at);
        refusals.sort((a, b) => a - b);
        this.state.refusals = refusals.slice(-KEPT_REFUSALS);
    }

    /**
     * Moves the stop of the account of a refused sign-in up a step, or starts one at 15 minutes
     * while the instance keeps fewer than 200.
     *
     * @returns the end of the stop, or `undefined` where none could start.
     */
    private moveStop(begun: BegunSignIn, at: number): number | undefined {
        const { stops } = this.state;
        const stop = stops.get(begun.account);
        if (!stop) {
            if (stops.size >= MAX_STOPS) {
                return undefined;
            }
            stops.set(begun.account, {
                step: 0, until: at + STOP_STEPS_MS[0], lastRefusal: at, grants: [], isAllowed: false
            });
            return at + STOP_STEPS_MS[0];
        }
        stop.step = Math.min(stop.step + 1, STOP_STEPS_MS.length - 1);
        stop.until = at + STOP_STEPS_MS[stop.step];
        stop.lastRefusal = at;
        if (stop.takenBy === begun.id) {
            stop.takenBy = undefined;
        }
        return stop.until;
    }

    /** Drops what left its window: refusals of an hour, mails and changes of a day, old stops. */
    private prune(now: number) {
        const state = this.state;
        state.refusals = state.refusals.filter((at) => at > now - HOUR);
        state.changes = state.changes.filter((change) => change.at > now - DAY);
        state.mails = state.mails.filter((mail) => mail.at > now - DAY);
        for (const [ account, stop ] of state.stops) {
            if (now - stop.lastRefusal >= STOP_FORGET_MS && stop.takenBy === undefined) {
                state.stops.delete(account);
            } else {
                stop.grants = stop.grants.filter((at) => at > now - CHANGE_TRIES_WINDOW_MS);
            }
        }
    }

    private serialize() {
        const { stops, refusals, begun, flagClears, changes, mails } = this.state;
        return JSON.stringify({
            v: ITEM_VERSION,
            stops: [ ...stops ].map(([ account, stop ]) => [ account, stop.step, stop.until,
                stop.lastRefusal, stop.grants, stop.isAllowed ? 1 : 0, stop.takenBy ?? null ]),
            refusals,
            begun,
            flagClears,
            changes: changes.map((change) => [ change.at, change.channel ]),
            mails: mails.map((mail) => [ mail.at, mail.channel ])
        });
    }

}

/** What a session took. */
export interface SessionParts {
    kind: SessionKind;
    channel: string;
    begun: BegunSignIn | null;
    mail: Counted | null;
    /** When the session took its places. */
    at: number;
    isHandedOff?: boolean;
}

/** The places of one attempt, test or check, from before its connection to its end. */
export class Session {

    private isEnded = false;

    constructor(private readonly limits: EmailLimits, private readonly parts: SessionParts) {}

    /**
     * Waits until the counts of the session are written. A write that fails, or that does not land
     * in `timeoutMs`, ends the session as if it never began.
     *
     * @returns whether the session can connect.
     */
    async confirm(timeoutMs: number | null): Promise<boolean> {
        const isWritten = await writeWithin(this.limits, timeoutMs);
        if (!isWritten && !this.isEnded) {
            this.isEnded = true;
            this.limits.cancelSession(this.parts);
            void this.limits.write().catch(() => undefined);
        }
        return isWritten && !this.isEnded;
    }

    /** The mail reached its handoff: its room stays among the mails of the day. */
    markHandedOff() {
        this.parts.isHandedOff = true;
    }

    /** Settles the sign-in of the session now: the session goes on without one. */
    settleSignIn(settlement: SignInSettlement): SessionEffects {
        return this.isEnded ? {} : this.limits.settleSignIn(this.parts, settlement);
    }

    /**
     * Begins a second sign-in on the connection of the session, with a place among the refused
     * sign-ins. The caller then waits for {@link confirmSignIn} before it signs in.
     *
     * @throws LimitRefusal without a free place, or once the session ended.
     */
    beginSignIn(signIn: SignInRequest) {
        if (this.isEnded) {
            throw new LimitRefusal("limit", MINUTE);
        }
        this.limits.beginRenewal(this.parts, signIn);
    }

    /**
     * Waits until the second sign-in is written. One whose write fails or does not land in
     * `timeoutMs` is given back.
     *
     * @returns whether the second sign-in can go out.
     */
    async confirmSignIn(timeoutMs: number): Promise<boolean> {
        const isWritten = await writeWithin(this.limits, timeoutMs);
        if (this.isEnded) {
            return false;
        }
        if (!isWritten) {
            this.limits.cancelSignIn(this.parts);
            void this.limits.write().catch(() => undefined);
        }
        return isWritten;
    }

    /** Ends the session once, settles its sign-in, and writes the counts at once. */
    end(settlement: SignInSettlement | null): SessionEffects {
        if (this.isEnded) {
            return {};
        }
        this.isEnded = true;
        const effects = this.limits.endSession(this.parts, settlement);
        void this.limits.write().catch(() => undefined);
        return effects;
    }

}

/** A change of the settings, counted in memory until its write lands. */
export class Change {

    constructor(
        private readonly limits: EmailLimits,
        private readonly change: Counted,
        private readonly grantedStop: Stop | undefined
    ) {}

    /**
     * Writes the count. A write that fails cancels the change.
     *
     * @throws the error of the store.
     */
    async confirm() {
        try {
            await this.limits.write();
        } catch (e) {
            this.limits.cancelChange(this.change, this.grantedStop);
            throw e;
        }
    }

}

let limits: EmailLimits | null = null;

/** The limits of this process, over the keyring. */
export function getEmailLimits(): EmailLimits {
    limits ??= new EmailLimits({
        read: () => getKeyring().get(LIMITS_OWNER, LIMITS_NAME),
        write: (text) => getKeyring().set(LIMITS_OWNER, LIMITS_NAME, text)
    });
    return limits;
}

/** Starts the limits afresh, as a new process would, for specs. */
export function resetEmailLimits(replacement: EmailLimits | null = null) {
    limits = replacement;
}

/** The key of the stop of an account: the SHA-256 of the host and the user, in lower case. */
export function getAccountKey(host: string, user: string) {
    return crypto.createHash("sha256")
        .update(JSON.stringify([ host.toLowerCase(), user.toLowerCase() ]), "utf-8")
        .digest("base64url");
}

/**
 * Adds up by how much a timer of one second falls behind until `stop()`: the holds of the
 * process, which can let silence or a deadline come due before an answer is read.
 */
export function watchHolds(now: () => number = Date.now) {
    let expected = now() + SECOND;
    let total = 0;
    const timer = setInterval(() => {
        const at = now();
        total += Math.max(0, at - expected);
        expected = at + SECOND;
    }, SECOND);
    return {
        /** @returns the holds in milliseconds. */
        stop() {
            clearInterval(timer);
            return total + Math.max(0, now() - expected);
        }
    };
}

/** Writes the counts, and tells whether the write landed within `timeoutMs`, or at all. */
async function writeWithin(limits: EmailLimits, timeoutMs: number | null): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>((resolve) => {
        if (timeoutMs !== null) {
            timer = setTimeout(() => resolve(false), timeoutMs);
        }
    });
    const isWritten = await Promise.race([
        limits.write().then(() => true, () => false),
        timeout
    ]);
    clearTimeout(timer);
    return isWritten;
}

/** A short key of a channel, so that the item stays small whatever the length of an ID. */
function getChannelKey(channelId: string) {
    return crypto.createHash("sha256").update(channelId, "utf-8").digest("base64url")
        .slice(0, 22);
}

/** Removes the first element that matches. */
function removeOne<T>(list: T[], isMatch: (element: T) => boolean) {
    const index = list.findIndex(isMatch);
    if (index >= 0) {
        list.splice(index, 1);
    }
}

/** Gives back the try of a stop that a sign-in took, and the allowance of a change with it. */
function restoreTry(stop: Stop | undefined, begun: BegunSignIn) {
    if (!stop || stop.takenBy !== begun.id) {
        return;
    }
    stop.takenBy = undefined;
    if (begun.tryKind === "change") {
        stop.isAllowed = true;
    }
}

function toCredentials(credentials: Credentials): Credentials {
    const { channelId, installation, settingsRevision, grantId } = credentials;
    return grantId === undefined
        ? { channelId, installation, settingsRevision }
        : { channelId, installation, settingsRevision, grantId };
}

function isSame(a: Credentials, b: Credentials) {
    return a.channelId === b.channelId && a.installation === b.installation
        && a.settingsRevision === b.settingsRevision && a.grantId === b.grantId;
}

function emptyState(): LimitsState {
    return { stops: new Map(), refusals: [], begun: [], flagClears: [], changes: [], mails: [] };
}

/** The state of the item, or `null` for one that this version cannot read. */
function parseState(text: string | null): LimitsState | null {
    if (text === null) {
        return emptyState();
    }
    try {
        const value = JSON.parse(text) as Record<string, unknown>;
        if (value.v !== ITEM_VERSION) {
            return null;
        }
        return {
            stops: new Map(asArray(value.stops).map(parseStop)),
            refusals: asArray(value.refusals).map(asTime),
            begun: asArray(value.begun).map(parseBegun),
            flagClears: asArray(value.flagClears).map(parseCredentials),
            changes: asArray(value.changes).map(parseCounted),
            mails: asArray(value.mails).map(parseCounted)
        };
    } catch {
        return null;
    }
}

function parseStop(value: unknown): [ string, Stop ] {
    const [ account, step, until, lastRefusal, grants, isAllowed, takenBy ] = asArray(value);
    if (typeof account !== "string" || !Number.isInteger(step) || (step as number) < 0
        || (step as number) >= STOP_STEPS_MS.length || (takenBy !== null
            && typeof takenBy !== "string")) {
        throw new Error("invalid");
    }
    return [ account, {
        step: step as number,
        until: asTime(until),
        lastRefusal: asTime(lastRefusal),
        grants: asArray(grants).map(asTime),
        isAllowed: isAllowed === 1,
        takenBy: takenBy ?? undefined
    } ];
}

function parseBegun(value: unknown): BegunSignIn {
    const begun = value as Partial<BegunSignIn>;
    const { id, account, isAccepted, hasPlace, tryKind } = begun;
    if (typeof id !== "string" || typeof account !== "string" || typeof isAccepted !== "boolean"
        || typeof hasPlace !== "boolean"
        || (tryKind !== undefined && tryKind !== "step" && tryKind !== "change")) {
        throw new Error("invalid");
    }
    return {
        ...parseCredentials(value), id, at: asTime(begun.at), account, isAccepted, hasPlace, tryKind
    };
}

function parseCredentials(value: unknown): Credentials {
    const { channelId, installation, settingsRevision, grantId } = value as Partial<Credentials>;
    if (typeof channelId !== "string" || typeof installation !== "string"
        || !Number.isInteger(settingsRevision)
        || (grantId !== undefined && typeof grantId !== "string")) {
        throw new Error("invalid");
    }
    return toCredentials({
        channelId, installation, settingsRevision: settingsRevision as number, grantId
    });
}

function parseCounted(value: unknown): Counted {
    const [ at, channel ] = asArray(value);
    if (typeof channel !== "string") {
        throw new Error("invalid");
    }
    return { at: asTime(at), channel };
}

function asArray(value: unknown): unknown[] {
    if (!Array.isArray(value)) {
        throw new Error("invalid");
    }
    return value;
}

function asTime(value: unknown): number {
    if (!Number.isSafeInteger(value)) {
        throw new Error("invalid");
    }
    return value as number;
}
