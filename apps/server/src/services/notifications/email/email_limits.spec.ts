import { getLog } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring
} from "@triliumnext/core/src/services/keyring/keyring.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    ChangeRefusal,
    EmailLimits,
    getAccountKey,
    getEmailLimits,
    LIMITS_NAME,
    LIMITS_OWNER,
    LimitRefusal,
    type LimitsStore,
    resetEmailLimits,
    type SessionKind,
    type SignInRequest,
    watchHolds
} from "./email_limits.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 10, 29, 12, 0, 0);

/** A store of the item that a spec can hold back or fail. */
class SpecStore implements LimitsStore {

    text: string | null = null;
    writes = 0;
    isReadFailing = false;
    isWriteFailing = false;
    private held: (() => void)[] | null = null;

    read() {
        if (this.isReadFailing) {
            return Promise.reject(new Error("locked"));
        }
        return Promise.resolve(this.text);
    }

    async write(text: string) {
        if (this.held) {
            await new Promise<void>((resolve) => this.held?.push(resolve));
        }
        if (this.isWriteFailing) {
            throw new Error("failed");
        }
        this.text = text;
        this.writes++;
    }

    hold() {
        this.held = [];
    }

    release() {
        const held = this.held ?? [];
        this.held = null;
        for (const resolve of held) {
            resolve();
        }
    }

    get state() {
        return JSON.parse(this.text ?? "{}") as Record<string, unknown[]>;
    }

}

let now = START;
let store: SpecStore;
let limits: EmailLimits;

beforeEach(async () => {
    now = START;
    store = new SpecStore();
    limits = new EmailLimits(store, () => now);
    await limits.load();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the start of the limits", () => {
    it("admits nothing until the item is read, and reads it once in a process", async () => {
        const fresh = new EmailLimits(store, () => now);
        expect(fresh.isLoaded()).toBe(false);
        expect(() => fresh.reserve("channelA", "send", null)).toThrow(LimitRefusal);
        expect(() => fresh.takeChange("channelA", null)).toThrow(ChangeRefusal);

        store.isReadFailing = true;
        expect(await fresh.load()).toBe(false);
        store.isReadFailing = false;
        const read = vi.spyOn(store, "read");
        expect(await Promise.all([ fresh.load(), fresh.load() ])).toEqual([ true, true ]);
        expect(await fresh.load()).toBe(true);
        expect(read).toHaveBeenCalledTimes(1);
    });

    it("starts empty from an item of another version or one that does not parse", async () => {
        const info = vi.spyOn(getLog(), "info");
        const item = (fields: Record<string, unknown>) => JSON.stringify({
            v: 1, stops: [], refusals: [], begun: [], flagClears: [], changes: [], mails: [],
            ...fields
        });
        const texts = [
            "{\"v\":2}", "not json", item({ stops: {} }),
            item({ stops: [ [ "a", 9, 0, 0, [], 0, null ] ] }),
            item({ stops: [ [ "a", 0, 1, 1, [], 0, 5 ] ] }),
            item({ refusals: [ 1.5 ] }),
            item({ mails: [ [ 1, 2 ] ] }),
            item({ flagClears: [ { channelId: 1 } ] }),
            item({ begun: [ { id: "a" } ] }),
            item({ begun: [ { id: "a", account: "b", isAccepted: true, hasPlace: false,
                tryKind: "other", channelId: "c", installation: "d", settingsRevision: 1,
                at: 1 } ] })
        ];
        for (const text of texts) {
            store.text = text;
            const fresh = new EmailLimits(store, () => now);
            expect(await fresh.load()).toBe(true);
            expect(() => fresh.reserve("channelA", "send", signIn())).not.toThrow();
        }
        expect(info).toHaveBeenCalledTimes(texts.length);
        expect(info).toHaveBeenCalledWith(
            "The counts of the email channels could not be read, so they start empty.");
    });

    it("keeps one flag-clear of a sign-in that was settled before a restart cut it", async () => {
        const credentials = { channelId: "channelA", installation: "installation1",
            settingsRevision: 1 };
        store.text = JSON.stringify({
            v: 1,
            stops: [ [ "accountA", 0, now + 15 * MINUTE, now, [ now ], 0, "begunA" ] ],
            refusals: [ now ],
            begun: [ { ...credentials, id: "begunA", at: now, account: "accountA",
                isAccepted: true, hasPlace: false, tryKind: "change" } ],
            flagClears: [ credentials ],
            changes: [],
            mails: []
        });
        const fresh = new EmailLimits(store, () => now);
        await fresh.load();
        expect(fresh.getFlagClears()).toEqual([ credentials ]);
        // The try that the change allowed came back with the end of the sign-in.
        expect(() => fresh.reserve("channelA", "send", signIn())).not.toThrow();
    });
});

describe("the stop of sign-ins of an account", () => {
    it("holds an account for 15 minutes, an hour, then six hours at each refused try", async () => {
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: START + 15 * MINUTE });
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toEqual({ reason: "stop", retryAfterMs: 15 * MINUTE });

        now += 15 * MINUTE;
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + HOUR });
        now += HOUR;
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });
        now += 6 * HOUR;
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });
        expect(limits.isStopped("accountA")).toBe(true);
        expect(limits.isStopped("accountB")).toBe(false);
    });

    it("moves the stop for each refusal, also of a sign-in that began before it", () => {
        const first = limits.reserve("channelA", "send", signIn());
        const second = limits.reserve("channelB", "send", signIn("accountA", false, "channelB"));
        expect(first.end("refused")).toEqual({ stoppedUntil: now + 15 * MINUTE });
        expect(second.end("refused")).toEqual({ stoppedUntil: now + HOUR });
    });

    it("shares the try at the end of a step among the channels of the account", () => {
        end(signIn(), "refused");
        now += 15 * MINUTE;
        const session = limits.reserve("channelA", "send", signIn());
        expect(refusalOf(() => limits.reserve("channelB", "send",
            signIn("accountA", false, "channelB"))))
            .toEqual({ reason: "stop", retryAfterMs: MINUTE });

        // An end that tells nothing gives the try back.
        session.end("returned");
        const retry = limits.reserve("channelB", "send", signIn("accountA", false, "channelB"));
        expect(retry.end("accepted")).toEqual({});
        expect(limits.isStopped("accountA")).toBe(false);
        expect(() => limits.reserve("channelA", "send", signIn())).not.toThrow();
    });

    it("allows a try after a change three times in six hours, keeping the step", () => {
        end(signIn(), "refused");
        for (let index = 0; index < 3; index++) {
            limits.takeChange("channelA", "accountA");
            expect(end(signIn(), "refused")).toEqual(
                { stoppedUntil: now + (index === 0 ? HOUR : 6 * HOUR) });
            now += MINUTE;
        }
        limits.takeChange("channelA", "accountA");
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });

        // The six hours of the first grant pass, and a change allows one more.
        now = START + 6 * HOUR + SECOND;
        limits.takeChange("channelA", "accountA");
        expect(() => limits.reserve("channelA", "send", signIn())).not.toThrow();
    });

    it("gives back a try after a change that a 454 ends, and allows none outside a stop", () => {
        end(signIn(), "refused");
        limits.takeChange("channelA", "accountA");
        limits.takeChange("channelA", "accountA");
        end(signIn(), "returned");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + HOUR });

        // At the end of the step the account has its try, so a change grants nothing.
        now += HOUR;
        limits.takeChange("channelA", "accountA");
        end(signIn(), "refused");
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
    });

    it("forgets a stop twelve hours after its last refusal", () => {
        end(signIn(), "refused");
        now += 11 * HOUR;
        expect(limits.isStopped("accountA")).toBe(false);
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + HOUR });
        now += 12 * HOUR;
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 15 * MINUTE });
    });

    it("lets no refusal of an attempt that began before the account signed in move its stop",
        async () => {
            const old = limits.reserve("channelA", "send",
                signIn("accountA", false, "channelA", 1));
            now += SECOND;
            const fresh = limits.reserve("channelB", "check",
                signIn("accountA", false, "channelB", 2));
            fresh.end("accepted");
            now += SECOND;
            expect(old.end("refused")).toEqual({});
            expect(limits.isStopped("accountA")).toBe(false);
            // It still counts among the refused sign-ins of the instance.
            await limits.write();
            expect(store.state.refusals).toEqual([ now ]);
        });
});

describe("the refused sign-ins of the hour", () => {
    it("lets credentials that no server accepted sign in while fewer than ten count", async () => {
        for (let index = 0; index < 9; index++) {
            end(signIn(`account${index}`), "refused");
        }
        const last = limits.reserve("channelX", "send", signIn("accountX"));
        expect(refusalOf(() => limits.reserve("channelY", "send", signIn("accountY"))))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        // Credentials with `isAccepted` need no place.
        const accepted = limits.reserve("channelZ", "send", signIn("accountZ", true, "channelZ"));
        last.end("refused");
        expect(refusalOf(() => limits.reserve("channelY", "send", signIn("accountY"))))
            .toEqual({ reason: "limit", retryAfterMs: HOUR });

        // Refused with nine counted and one place in use, the count reaches eleven.
        expect(accepted.end("refused")).toEqual({
            flagClear: { channelId: "channelZ", installation: "installation1",
                settingsRevision: 1 },
            stoppedUntil: now + 15 * MINUTE
        });
        await limits.write();
        expect(store.state.refusals).toHaveLength(11);
        expect(limits.hasFlagClear({ channelId: "channelZ", installation: "installation1",
            settingsRevision: 1 })).toBe(true);
        expect(refusalOf(() => limits.reserve("channelZ", "send",
            signIn("accountW", true, "channelZ")))).toMatchObject({ reason: "limit" });

        now += HOUR;
        expect(() => limits.reserve("channelY", "send", signIn("accountY"))).not.toThrow();
    });

    it("gives the place back at an end that tells nothing, and keeps it at a cut", async () => {
        for (let index = 0; index < 9; index++) {
            end(signIn(`account${index}`), "refused");
        }
        end(signIn("accountX"), "returned");
        expect(end(signIn("accountX"), "cut")).toEqual({ stoppedUntil: now + 15 * MINUTE });
        expect(refusalOf(() => limits.reserve("channelY", "send", signIn("accountY"))))
            .toMatchObject({ reason: "limit" });
        // A cut of accepted credentials counts nothing, clears the flag and keeps the try.
        expect(end(signIn("accountZ", true, "channelZ"), "cut")).toEqual({
            flagClear: { channelId: "channelZ", installation: "installation1",
                settingsRevision: 1 }
        });
        await limits.write();
        expect(store.state.refusals).toHaveLength(10);
    });
});

describe("the 200 stops of the instance", () => {
    it("holds back new credentials of an account without a stop, and not accepted ones",
        async () => {
            // Refusals of accepted credentials need no place, so they reach 200 stops in an hour.
            for (let index = 0; index < 200; index++) {
                end(signIn(`account${index}`, true, `channel${index}`), "refused");
                now += 2 * SECOND;
            }
            now += HOUR;
            expect(refusalOf(() => limits.reserve("channelN", "send", signIn("accountNew"))))
                .toEqual({ reason: "limit", retryAfterMs: START + 12 * HOUR - now });
            expect(() => limits.reserve("channelA", "send", signIn("account0")).end("returned"))
                .not.toThrow();

            const accepted = limits.reserve("channelZ", "send",
                signIn("accountZ", true, "channelZ"));
            expect(accepted.end("refused")).toEqual({
                flagClear: { channelId: "channelZ", installation: "installation1",
                    settingsRevision: 1 }
            });
            expect(limits.isStopped("accountZ")).toBe(false);

            now = START + 12 * HOUR;
            expect(() => limits.reserve("channelN", "send", signIn("accountNew"))).not.toThrow();
        });
});

describe("the limits of the moment", () => {
    it("runs three conversations at once and starts 30 connections a minute", () => {
        const sessions = [ 0, 1, 2 ].map((index) =>
            limits.reserve(`channel${index}`, "send", null));
        expect(refusalOf(() => limits.reserve("channel3", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        sessions[0].end(null);

        for (let index = 0; index < 27; index++) {
            now += SECOND;
            limits.reserve(`channel${index}`, "send", null).end(null);
        }
        expect(refusalOf(() => limits.reserve("channelX", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: 33 * SECOND });
        now += 33 * SECOND;
        expect(() => limits.reserve("channelX", "send", null)).not.toThrow();
    });

    it("runs ten tests a minute and three checks of a channel, ten of the instance, in five "
        + "minutes", () => {
        for (let index = 0; index < 10; index++) {
            limits.reserve(`channel${index}`, "test", null).end(null);
        }
        expect(refusalOf(() => limits.reserve("channelX", "test", null)))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        expect(() => limits.reserve("channelX", "send", null).end(null)).not.toThrow();

        now += MINUTE;
        for (let index = 0; index < 3; index++) {
            limits.reserve("channelA", "check", null).end(null);
        }
        expect(refusalOf(() => limits.reserve("channelA", "check", null)))
            .toMatchObject({ reason: "limit" });
        for (let index = 0; index < 7; index++) {
            limits.reserve(`channel${index}`, "check", null).end(null);
        }
        expect(refusalOf(() => limits.reserve("channelB", "check", null)))
            .toMatchObject({ reason: "limit" });
        now += 5 * MINUTE;
        expect(() => limits.reserve("channelA", "check", null)).not.toThrow();
    });
});

describe("the mails of the day", () => {
    it("counts 100 a channel and 300 for the instance at the handoff, tests included", () => {
        for (let index = 0; index < 100; index++) {
            const kind: SessionKind = index % 2 === 0 ? "send" : "test";
            mail("channelA", kind);
            now += MINUTE;
        }
        expect(refusalOf(() => limits.reserve("channelA", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: START + DAY - now });
        for (let index = 0; index < 200; index++) {
            mail(`channel${index}`, "send");
            now += 3 * SECOND;
        }
        const oldest = START;
        expect(refusalOf(() => limits.reserve("channelB", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: oldest + DAY - now });
        // A check sends nothing, so it takes no room.
        expect(() => limits.reserve("channelB", "check", null).end(null)).not.toThrow();

        now = START + DAY + SECOND;
        expect(() => mail("channelA", "send")).not.toThrow();
    });

    it("gives the room back to an attempt that did not reach its handoff", () => {
        for (let index = 0; index < 99; index++) {
            mail("channelA", "send");
            now += 3 * SECOND;
        }
        limits.reserve("channelA", "send", null).end("returned");
        mail("channelA", "send");
        expect(refusalOf(() => limits.reserve("channelA", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: START + DAY - now });
    });
});

describe("the changes of the settings", () => {
    it("takes ten an hour for a channel, 30 for the instance, and 100 a day", () => {
        for (let index = 0; index < 10; index++) {
            limits.takeChange("channelA", null);
        }
        expect(() => limits.takeChange("channelA", null)).toThrow(ChangeRefusal);
        for (let index = 0; index < 20; index++) {
            limits.takeChange(`channel${index}`, null);
        }
        expect(() => limits.takeChange("channelB", null)).toThrow(ChangeRefusal);

        for (let hour = 1; hour <= 3; hour++) {
            now = START + hour * HOUR;
            for (let index = 0; index < 30 && hour * 30 + index < 100; index++) {
                limits.takeChange(`channel${hour}-${index}`, null);
            }
        }
        now = START + 4 * HOUR;
        expect(() => limits.takeChange("channelC", null)).toThrow(ChangeRefusal);
        now = START + DAY;
        expect(() => limits.takeChange("channelC", null)).not.toThrow();
    });

    it("gives a change and its try back when its count is not written", async () => {
        end(signIn(), "refused");
        store.isWriteFailing = true;
        await expect(limits.takeChange("channelA", "accountA").confirm()).rejects.toThrow();
        store.isWriteFailing = false;
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
        await limits.takeChange("channelA", "accountA").confirm();
        expect(store.state.changes).toHaveLength(1);
        expect(() => limits.reserve("channelA", "send", signIn())).not.toThrow();
    });

    it("gives back a change that allowed no try when its count is not written", async () => {
        store.isWriteFailing = true;
        await expect(limits.takeChange("channelA", null).confirm()).rejects.toThrow();
        await expect(limits.takeChange("channelA", "accountA").confirm()).rejects.toThrow();
        store.isWriteFailing = false;
        await limits.write();
        expect(store.state.changes).toEqual([]);
    });
});

describe("the credentials of a grant", () => {
    const GRANT = {
        channelId: "channelG", installation: "installation1", settingsRevision: 1, grantId: "grant1"
    };

    it("tells the grants of one channel and revision apart, in memory and in the item",
        async () => {
            expect(end(signIn("accountG", true, "channelG", 1, "grant1"), "refused")).toEqual(
                { flagClear: GRANT, stoppedUntil: now + 15 * MINUTE });
            expect(limits.hasFlagClear(GRANT)).toBe(true);
            expect(limits.hasFlagClear({ ...GRANT, grantId: "grant2" })).toBe(false);
            expect(limits.hasFlagClear({ channelId: "channelG", installation: "installation1",
                settingsRevision: 1 })).toBe(false);

            // With ten refusals, the flag-clear of one grant takes the exemption of that grant.
            for (let index = 0; index < 9; index++) {
                end(signIn(`account${index}`), "refused");
            }
            expect(refusalOf(() => limits.reserve("channelG", "send",
                signIn("accountH", true, "channelG", 1, "grant1"))))
                .toEqual({ reason: "limit", retryAfterMs: HOUR });
            limits.reserve("channelG", "send", signIn("accountH", true, "channelG", 1, "grant2"))
                .end("accepted");

            await limits.write();
            expect(store.state.flagClears).toEqual([ GRANT ]);
            const restarted = new EmailLimits(store, () => now);
            await restarted.load();
            expect(restarted.getFlagClears()).toEqual([ GRANT ]);
            expect(restarted.hasFlagClear({ ...GRANT, grantId: "grant2" })).toBe(false);
        });

    it("keeps the grant of a sign-in that a restart cut short", async () => {
        const begun = limits.reserve("channelG", "send",
            signIn("accountG", true, "channelG", 1, "grant1"));
        expect(await begun.confirm(null)).toBe(true);
        expect(store.state.begun).toMatchObject([ { grantId: "grant1", isAccepted: true } ]);

        const restarted = new EmailLimits(store, () => now);
        await restarted.load();
        expect(restarted.getFlagClears()).toEqual([ GRANT ]);
    });

    it("cannot read an item whose grant is not a text", async () => {
        const info = vi.spyOn(getLog(), "info");
        store.text = JSON.stringify({
            v: 1, stops: [], refusals: [], begun: [], changes: [], mails: [],
            flagClears: [ { ...GRANT, grantId: 7 } ]
        });
        const fresh = new EmailLimits(store, () => now);
        expect(await fresh.load()).toBe(true);
        expect(fresh.getFlagClears()).toEqual([]);
        expect(info).toHaveBeenCalledWith(
            "The counts of the email channels could not be read, so they start empty.");
    });
});

describe("the check of the tokens of a sign-in", () => {
    it("counts neither as a check nor as a mail, and takes a conversation", async () => {
        for (let index = 0; index < 9; index++) {
            limits.reserve(`channel${index}`, "check", null).end(null);
        }
        const checking = limits.reserve("channelA", "sign-in", signIn());
        expect(await checking.confirm(null)).toBe(true);
        expect(store.state).toMatchObject(
            { mails: [], begun: [ { account: "accountA", hasPlace: true } ] });
        // The tenth check of the instance still has room, and a sign-in passes the ten.
        limits.reserve("channel9", "check", null).end(null);
        expect(refusalOf(() => limits.reserve("channelB", "check", null)))
            .toMatchObject({ reason: "limit" });

        limits.reserve("channelB", "sign-in", null);
        limits.reserve("channelC", "send", null);
        expect(refusalOf(() => limits.reserve("channelD", "sign-in", null)))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        checking.end("accepted");
        await limits.write();
        expect(store.state).toMatchObject({ begun: [], refusals: [] });
    });

    it("takes a connection of the minute and a place among the refused sign-ins", () => {
        for (let index = 0; index < 29; index++) {
            limits.reserve(`channel${index}`, "send", null).end(null);
        }
        limits.reserve("channelA", "sign-in", null).end(null);
        expect(refusalOf(() => limits.reserve("channelB", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });

        now += MINUTE;
        for (let index = 0; index < 9; index++) {
            end(signIn(`account${index}`), "refused");
        }
        const checking = limits.reserve("channelA", "sign-in", signIn("accountX"));
        expect(refusalOf(() => limits.reserve("channelB", "send", signIn("accountY"))))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        checking.end("accepted");
        expect(() => limits.reserve("channelB", "send", signIn("accountY"))).not.toThrow();
    });
});

describe("a try after a sign-in", () => {
    it("lets an account try once during its stop, among the three tries of six hours", () => {
        end(signIn(), "refused");
        limits.allowTry("accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + HOUR });
        limits.takeChange("channelA", "accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });
        limits.allowTry("accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });

        // A fourth try in six hours comes neither from a sign-in nor from a change.
        limits.allowTry("accountA");
        limits.takeChange("channelA", "accountA");
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
    });

    it("allows nothing without a stop, twice before a sign-in, or at the end of a step", () => {
        limits.allowTry("accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 15 * MINUTE });

        // Two grants before a sign-in make one try, of the three.
        limits.allowTry("accountA");
        limits.allowTry("accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + HOUR });
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
        for (let index = 0; index < 2; index++) {
            limits.allowTry("accountA");
            expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });
        }
        limits.allowTry("accountA");
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });

        // At the end of a step the account has its try, and a grant adds none.
        now += 6 * HOUR;
        limits.allowTry("accountA");
        expect(end(signIn(), "refused")).toEqual({ stoppedUntil: now + 6 * HOUR });
        expect(refusalOf(() => limits.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
    });
});

describe("a second sign-in on a connection", () => {
    const CREDENTIALS = {
        channelId: "channelA", installation: "installation1", settingsRevision: 1
    };

    it("settles the refusal of the first sign-in at once, while the session goes on", async () => {
        const session = limits.reserve("channelA", "send", signIn("accountA", true));
        expect(session.settleSignIn("refused")).toEqual(
            { flagClear: CREDENTIALS, stoppedUntil: now + 15 * MINUTE });
        expect(limits.hasFlagClear(CREDENTIALS)).toBe(true);
        await limits.write();
        expect(store.state).toMatchObject({ refusals: [ START ], begun: [] });

        // The session keeps its conversation, and settles nothing more.
        limits.reserve("channelB", "send", null);
        limits.reserve("channelC", "send", null);
        expect(refusalOf(() => limits.reserve("channelD", "send", null)))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        expect(session.settleSignIn("refused")).toEqual({});
        expect(session.end("refused")).toEqual({});
        expect(() => limits.reserve("channelD", "send", null)).not.toThrow();
        await limits.write();
        expect(store.state.refusals).toEqual([ START ]);
    });

    it("takes a place for the second sign-in, past the stop that the first refusal moved",
        async () => {
            const session = limits.reserve("channelA", "send", signIn("accountA", true));
            session.settleSignIn("refused");
            expect(limits.isStopped("accountA")).toBe(true);

            session.beginSignIn(signIn("accountA", true));
            expect(await session.confirmSignIn(5 * SECOND)).toBe(true);
            expect(store.state.begun).toMatchObject(
                [ { account: "accountA", isAccepted: false, hasPlace: true } ]);
            // The second sign-in took no try of the stop.
            expect(store.state.stops).toEqual(
                [ [ "accountA", 0, START + 15 * MINUTE, START, [], 0, null ] ]);

            // Its acceptance ends the stop, and the session settles once.
            expect(session.end("accepted")).toEqual({});
            expect(limits.isStopped("accountA")).toBe(false);
            expect(session.end("refused")).toEqual({});
            await limits.write();
            expect(store.state).toMatchObject({ refusals: [ START ], begun: [], stops: [] });
        });

    it("begins a second sign-in for an account without a stop", async () => {
        const session = limits.reserve("channelA", "send", signIn());
        session.settleSignIn("returned");
        session.beginSignIn(signIn());
        expect(await session.confirmSignIn(5 * SECOND)).toBe(true);
        expect(store.state.begun).toMatchObject([ { account: "accountA", hasPlace: true } ]);
        expect(session.end("returned")).toEqual({});
        expect(limits.isStopped("accountA")).toBe(false);
    });

    it("takes no second sign-in past the ten refused sign-ins", () => {
        for (let index = 0; index < 9; index++) {
            end(signIn(`account${index}`), "refused");
        }
        const session = limits.reserve("channelA", "send", signIn("accountA", true));
        session.settleSignIn("refused");
        expect(refusalOf(() => session.beginSignIn(signIn("accountA", true))))
            .toEqual({ reason: "limit", retryAfterMs: HOUR });
        expect(session.end(null)).toEqual({});
    });

    it("takes no second sign-in at 200 stops for an account without one", () => {
        for (let index = 0; index < 200; index++) {
            end(signIn(`account${index}`, true, `channel${index}`), "refused");
            now += 2 * SECOND;
        }
        now += HOUR;
        const fresh = limits.reserve("channelN", "send", signIn("accountNew", true, "channelN"));
        expect(fresh.settleSignIn("refused")).toEqual({
            flagClear: { channelId: "channelN", installation: "installation1", settingsRevision: 1 }
        });
        expect(refusalOf(() => fresh.beginSignIn(signIn("accountNew", true, "channelN"))))
            .toEqual({ reason: "limit", retryAfterMs: START + 12 * HOUR - now });
        fresh.end(null);

        // An account with a stop gets its second sign-in.
        const stopped = limits.reserve("channel0", "send", signIn("account0", true, "channel0"));
        stopped.settleSignIn("refused");
        expect(() => stopped.beginSignIn(signIn("account0", true, "channel0"))).not.toThrow();
    });

    it("refuses a second sign-in once the session ended, and settles nothing then", () => {
        const session = limits.reserve("channelA", "send", signIn());
        session.end("returned");
        expect(refusalOf(() => session.beginSignIn(signIn())))
            .toEqual({ reason: "limit", retryAfterMs: MINUTE });
        expect(session.settleSignIn("refused")).toEqual({});
    });

    it("gives the second sign-in back when its write fails or comes late, counting nothing",
        async () => {
            vi.useFakeTimers({ now: START });
            const failing = limits.reserve("channelA", "send", signIn("accountA", true));
            failing.settleSignIn("refused");
            failing.beginSignIn(signIn("accountA", true));
            store.isWriteFailing = true;
            expect(await failing.confirmSignIn(5 * SECOND)).toBe(false);
            store.isWriteFailing = false;
            expect(failing.end("refused")).toEqual({});
            await limits.write();
            expect(store.state).toMatchObject({ refusals: [ START ], begun: [] });

            store.hold();
            const late = limits.reserve("channelB", "send", signIn("accountB", true, "channelB"));
            late.settleSignIn("refused");
            late.beginSignIn(signIn("accountB", true, "channelB"));
            const confirming = late.confirmSignIn(5 * SECOND);
            await vi.advanceTimersByTimeAsync(5 * SECOND);
            expect(await confirming).toBe(false);
            store.release();
            await vi.advanceTimersByTimeAsync(0);
            expect(late.end("refused")).toEqual({});
            await limits.write();
            expect(store.state).toMatchObject({ refusals: [ START, START ], begun: [] });
        });

    it("lets no second sign-in out of a session that ended while its write ran", async () => {
        store.hold();
        const session = limits.reserve("channelA", "send", signIn("accountA", true));
        session.settleSignIn("refused");
        session.beginSignIn(signIn("accountA", true));
        const confirming = session.confirmSignIn(5 * SECOND);
        expect(session.end("returned")).toEqual({});
        store.release();
        expect(await confirming).toBe(false);
        await limits.write();
        expect(store.state).toMatchObject({ refusals: [ START ], begun: [] });
    });
});

describe("the limits of the process", () => {
    afterEach(() => {
        resetEmailLimits();
        initKeyring(createUnavailableKeyring());
    });

    it("keeps one object over the keyring, until a spec puts another in its place", async () => {
        const keyring = new MemoryKeyring();
        await keyring.setDocument("documentA");
        initKeyring(keyring);
        resetEmailLimits();
        const processLimits = getEmailLimits();
        expect(getEmailLimits()).toBe(processLimits);

        expect(await processLimits.load()).toBe(true);
        await processLimits.takeChange("channelA", null).confirm();
        expect(JSON.parse(await keyring.get(LIMITS_OWNER, LIMITS_NAME) ?? "{}"))
            .toMatchObject({ v: 1, changes: [ [ expect.any(Number), expect.any(String) ] ] });

        resetEmailLimits(limits);
        expect(getEmailLimits()).toBe(limits);
    });
});

describe("the writes of the counts", () => {
    it("admits a session once its counts are written, and shares a write not yet started",
        async () => {
            store.hold();
            const first = limits.reserve("channelA", "send", signIn("accountA"));
            const second = limits.reserve("channelB", "send",
                signIn("accountB", false, "channelB"));
            let isAdmitted = false;
            const firstTwo = Promise.all([ first.confirm(null), second.confirm(null) ])
                .then((answers) => {
                    isAdmitted = true;
                    return answers;
                });
            // The shared write starts, and a session after its start needs the next one.
            await new Promise((resolve) => setImmediate(resolve));
            const third = limits.reserve("channelC", "send", null);
            const thirdWrite = third.confirm(null);
            await new Promise((resolve) => setImmediate(resolve));
            expect(isAdmitted).toBe(false);

            store.release();
            expect(await firstTwo).toEqual([ true, true ]);
            expect(await thirdWrite).toBe(true);
            expect(store.writes).toBe(2);
            expect(store.state.begun).toHaveLength(2);
            expect(store.state.mails).toHaveLength(3);
        });

    it("gives everything back to a session whose counts fail or take five seconds", async () => {
        vi.useFakeTimers({ now: START });
        store.isWriteFailing = true;
        const failed = limits.reserve("channelA", "send", signIn());
        expect(await failed.confirm(5 * SECOND)).toBe(false);
        expect(failed.end("refused")).toEqual({});

        store.isWriteFailing = false;
        store.hold();
        const slow = limits.reserve("channelA", "test", signIn());
        const confirmed = slow.confirm(5 * SECOND);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(await confirmed).toBe(false);
        store.release();
        await vi.advanceTimersByTimeAsync(0);
        await limits.write();
        expect(store.state).toMatchObject({ begun: [], mails: [] });

        // The places came back: three conversations, the try of a stop, a test.
        for (let index = 0; index < 3; index++) {
            limits.reserve(`channel${index}`, "test", null);
        }
    });

    it("gives back a check and a session without a sign-in, also past their window", async () => {
        store.isWriteFailing = true;
        const check = limits.reserve("channelA", "check", null);
        expect(await check.confirm(null)).toBe(false);

        // A later session drops the connection of the first from the minute, then it fails.
        const early = limits.reserve("channelB", "send", null);
        now += 2 * MINUTE;
        limits.reserve("channelC", "send", null).end(null);
        expect(await early.confirm(null)).toBe(false);
        store.isWriteFailing = false;

        for (let index = 0; index < 3; index++) {
            limits.reserve("channelA", "check", null).end(null);
        }
        expect(refusalOf(() => limits.reserve("channelA", "check", null)))
            .toMatchObject({ reason: "limit" });
    });
});

describe("a restart", () => {
    it("counts a sign-in that it cut short as refused, once, for credentials not accepted",
        async () => {
            store.hold();
            const begun = limits.reserve("channelA", "send", signIn());
            const confirmed = begun.confirm(null);
            store.release();
            await confirmed;

            // The item holds the sign-in as begun; a new process reads it.
            let restarted = new EmailLimits(store, () => now);
            expect(await restarted.load()).toBe(true);
            expect(restarted.isStopped("accountA")).toBe(true);
            expect(store.state.refusals).toEqual([ START ]);
            restarted = new EmailLimits(store, () => now);
            await restarted.load();
            expect(store.state.refusals).toEqual([ START ]);
            expect(store.state.begun).toEqual([]);
        });

    it("turns a cut sign-in of accepted credentials into a flag-clear, with its try back",
        async () => {
            end(signIn(), "refused");
            now += 15 * MINUTE;
            const begun = limits.reserve("channelA", "send", signIn("accountA", true));
            await begun.confirm(null);

            let restarted = new EmailLimits(store, () => now);
            await restarted.load();
            const credentials = { channelId: "channelA", installation: "installation1",
                settingsRevision: 1 };
            expect(restarted.getFlagClears()).toEqual([ credentials ]);
            expect(() => restarted.reserve("channelA", "send", signIn("accountA", true)))
                .not.toThrow();

            // A second start before the flag-clear is retired keeps one and counts nothing.
            restarted = new EmailLimits(store, () => now);
            await restarted.load();
            expect(restarted.getFlagClears()).toEqual([ credentials ]);
            expect(store.state.refusals).toEqual([ START ]);
            restarted.retireFlagClear(credentials);
            await restarted.write();
            expect(restarted.hasFlagClear(credentials)).toBe(false);
            expect(store.state.flagClears).toEqual([]);
        });

    it("keeps the stops, their tries after changes, the refusals, changes and mails", async () => {
        end(signIn(), "refused");
        limits.takeChange("channelA", "accountA");
        mail("channelA", "send");
        await limits.write();

        const restarted = new EmailLimits(store, () => now);
        await restarted.load();
        // The try that the change allowed survives, once.
        restarted.reserve("channelA", "send", signIn()).end("refused");
        expect(refusalOf(() => restarted.reserve("channelA", "send", signIn())))
            .toMatchObject({ reason: "stop" });
        await restarted.write();
        expect(store.state).toMatchObject({
            refusals: [ START, START ], changes: [ [ START, expect.any(String) ] ],
            mails: [ [ START, expect.any(String) ] ]
        });
    });

    it("retires a flag-clear in memory when its write fails, for the next write", async () => {
        const credentials = { channelId: "channelZ", installation: "installation1",
            settingsRevision: 1 };
        end(signIn("accountZ", true, "channelZ"), "refused");
        await limits.write();
        store.isWriteFailing = true;
        limits.retireFlagClear(credentials);
        await expect(limits.write()).rejects.toThrow();
        expect(limits.hasFlagClear(credentials)).toBe(false);
        store.isWriteFailing = false;
        await limits.write();
        expect(store.state.flagClears).toEqual([]);
    });

    it("does not settle a restart whose write fails, and reads again later", async () => {
        const begun = limits.reserve("channelA", "send", signIn());
        await begun.confirm(null);
        store.isWriteFailing = true;
        const restarted = new EmailLimits(store, () => now);
        expect(await restarted.load()).toBe(false);
        store.isWriteFailing = false;
        expect(await restarted.load()).toBe(true);
        expect(store.state.refusals).toEqual([ START ]);
    });
});

describe("the item of the counts", () => {
    it("stays within the 64 KiB of an item at its fullest", async () => {
        // The changes of a day, the mails of a day and 200 stops, with long channel IDs.
        for (let index = 0; index < 100; index++) {
            limits.takeChange(`${"c".repeat(100)}${index}`, null);
            now += 3 * MINUTE;
        }
        // Refused sends that never reached a handoff, so their rooms came back.
        for (let index = 0; index < 200; index++) {
            const account = getAccountKey(`smtp${index}.example.com`, `user${index}@example.com`);
            const { flagClear } = end(signIn(account, true, `channel${index}`), "refused");
            if (flagClear) {
                limits.retireFlagClear(flagClear);
            }
            now += 3 * SECOND;
        }
        for (let index = 0; index < 300; index++) {
            mail(`${"c".repeat(100)}${index}`, "send");
            now += 3 * SECOND;
        }
        await limits.write();
        expect(store.state).toMatchObject({
            changes: expect.any(Array), mails: expect.any(Array), refusals: expect.any(Array)
        });
        expect([ store.state.changes, store.state.mails, store.state.stops,
            store.state.refusals ].map((counts) => counts.length)).toEqual([ 100, 300, 200, 100 ]);
        expect(Buffer.byteLength(store.text ?? "")).toBeLessThan(64 * 1024);
    });

    it("keys a stop by host and user in lower case, whatever the port", () => {
        expect(getAccountKey("smtp.example.com", "Me@Example.com"))
            .toBe(getAccountKey("SMTP.example.com", "me@example.com"));
        expect(getAccountKey("smtp.example.com", "me")).not.toBe(
            getAccountKey("smtp.example.com", "me@example.com"));
        expect(getAccountKey("a", "b\nc")).not.toBe(getAccountKey("a\nb", "c"));
    });
});

describe("the holds of the process", () => {
    it("adds up by how much a timer of one second falls behind, in one hold or many", () => {
        vi.useFakeTimers({ now: START });
        const watch = watchHolds();
        vi.advanceTimersByTime(3 * SECOND);
        // A hold of 16 seconds: the clock moves on and no timer fires meanwhile.
        vi.setSystemTime(Date.now() + 16 * SECOND);
        vi.advanceTimersByTime(SECOND);
        expect(watch.stop()).toBe(16 * SECOND);

        const many = watchHolds();
        for (let hold = 0; hold < 7; hold++) {
            vi.setSystemTime(Date.now() + 4 * SECOND);
            vi.advanceTimersByTime(SECOND);
        }
        expect(many.stop()).toBe(28 * SECOND);

        // A hold that ends with the sign-in, before the timer fired again, counts too.
        const late = watchHolds();
        vi.setSystemTime(Date.now() + 6 * SECOND);
        expect(late.stop()).toBe(5 * SECOND);
    });
});

/** A sign-in of the account `accountA` by default, of credentials that no server accepted. */
function signIn(account = "accountA", isAccepted = false, channelId = "channelA",
    settingsRevision = 1, grantId?: string): SignInRequest {
    const credentials = { channelId, installation: "installation1", settingsRevision };
    return {
        account,
        credentials: grantId === undefined ? credentials : { ...credentials, grantId },
        isAccepted
    };
}

/** Reserves a session with a sign-in and ends it at once. */
function end(request: SignInRequest, settlement: "accepted" | "refused" | "cut" | "returned") {
    return limits.reserve(request.credentials.channelId, "send", request).end(settlement);
}

/** A mail that reached its handoff. */
function mail(channelId: string, kind: SessionKind) {
    const session = limits.reserve(channelId, kind, null);
    session.markHandedOff();
    session.end(null);
}

function refusalOf(reserve: () => unknown) {
    try {
        reserve();
    } catch (e) {
        if (e instanceof LimitRefusal) {
            return { reason: e.reason, retryAfterMs: e.retryAfterMs };
        }
        throw e;
    }
    return null;
}
