import type {
    AlertBody, CoreChannelActor, NotificationAlert, NotificationFeedChange, TriliumNotification
} from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BEtapiToken from "../../becca/entities/betapi_token.js";
import BNotification from "../../becca/entities/bnotification.js";
import { clearTables, codeOf, failOnCall } from "../../test/notification_fixtures.js";
import * as cls from "../context.js";
import events from "../events.js";
import { getLog } from "../log.js";
import optionService from "../options.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import ws from "../ws.js";
import { type BackendActionRequest, registerActionHandler } from "./actions.js";
import {
    type AlertSettlement, type BackendAlertOffer, type BackendHostDependencies,
    BackendNotificationHost, type BackendNotificationPort
} from "./core_channels.js";
import {
    getBackendNotificationHost, getNotificationService, registerCoreChannel
} from "./index.js";
import { formatUtcDateTime, getNotificationId } from "./model.js";
import type { NotificationProducer } from "./service.js";

const NOW = Date.UTC(2026, 11, 7, 12);
const SECOND = 1000;
const HOUR = 60 * 60 * SECOND;
const DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 100 + index);
const CLIENT: NotificationProducer = { kind: "client", sessionId: "session-a" };
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const ALL = { id: "apply", caption: "Apply all" };
const ONE = { id: "apply", caption: "Apply one" };
const SUMMARY: AlertBody = { kind: "summary", category: "reminder", count: 2 };

const pressed = vi.fn((request: BackendActionRequest) =>
    ({ outcome: "handled" as const, result: request.action.caption }));
registerActionHandler("spec:handler", pressed);
registerActionHandler("trilium:spec-handler", pressed);
registerActionHandler("spec:failing", () => {
    throw new Error("specHandlerFailure");
});

/** The channels that a test registered, removed after it. */
const removers: (() => void)[] = [];

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => clearTables(TABLES)));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    getBackendNotificationHost().watcher.dropKeptView();
    pressed.mockClear();
});

afterEach(() => {
    for (const remove of removers.splice(0)) {
        remove();
    }
    getNotificationService().stop();
    protectedSessionService.resetDataKey();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the registry", () => {
    it("connects a channel at once, refuses a taken ID and private text, and ends what it "
        + "started on removal", async () => {
        const host = getBackendNotificationHost();
        const end = vi.fn();
        const ports: BackendNotificationPort[] = [];
        const remove = host.register({
            id: "spec:one", actor: "user", text: "public",
            connect: (port) => {
                ports.push(port);
                return end;
            }
        });
        expect(ports).toHaveLength(1);
        expect(() => host.register({ ...channel("user"), id: "spec:one" }))
            .toThrow("The core notification channel spec:one is registered already.");
        expect(() => host.register({ ...channel("user"), id: "spec:two", text: "session" }))
            .toThrow("The core notification channel spec:two asks for private text, which a "
                + "backend never gives.");

        const listener = vi.fn();
        ports[0].subscribe(listener);
        await raiseAndWake({ id: "spec-first" });
        expect(listener).toHaveBeenCalledOnce();
        remove();
        remove();
        expect(end).toHaveBeenCalledOnce();
        await raiseAndWake({ id: "spec-second" });
        expect(listener).toHaveBeenCalledOnce();

        // The ID is free again, and a channel that ends with nothing is removed as well.
        host.register({ ...channel("program"), id: "spec:one" })();

        // A connection that throws ends the subscriptions that it made.
        const leaked = vi.fn();
        expect(() => host.register({
            ...channel("user"), id: "spec:failing",
            connect: (port) => {
                port.subscribe(leaked);
                throw new Error("specConnectFailure");
            }
        })).toThrow("specConnectFailure");
        await raiseAndWake({ id: "spec-third" });
        expect(leaked).not.toHaveBeenCalled();
        removers.push(host.register({ ...channel("user"), id: "spec:failing" }));
    });

    it("logs a listener of a channel that throws by the channel and a code", async () => {
        const port = connect("user");
        const errors = vi.spyOn(getLog(), "error");
        const after = vi.fn();
        port.subscribe(() => {
            throw new Error("specListenerFailure");
        });
        port.subscribe(after);

        // The wake of the burst runs at once when a sample finds it due.
        raise({ id: "spec-listened" });
        cls.init(() => getNotificationService().notifyChanged());
        port.wakeIfDue({ nowMs: Date.now(), monotonicMs: performance.now() + 100 });
        expect(after).toHaveBeenCalledOnce();
        expect(errors).toHaveBeenCalledExactlyOnceWith(
            "The core notification channel spec:user failed: internal.");
    });
});

describe("the port", () => {
    it("gives the public text alone, whatever the session, at the moment it is given", () => {
        protectedSessionService.setDataKey(DATA_KEY);
        raise({ id: "spec-private", title: undefined, protectedTitle: "specPrivateTitle" });
        expect(cls.init(() => getNotificationService().getById("spec-private")))
            .toMatchObject({ protectedTitle: "specPrivateTitle" });

        const port = connect("program");
        const found = cls.init(() => port.find("spec-private"));
        const [ viewed ] = cls.init(() => port.getView());
        const [ fed ] = cls.init(() => port.getFeed()).notifications;
        for (const shown of [ found, viewed, fed ]) {
            expect(shown).toMatchObject({ id: "spec-private", sensitive: true });
            expect(JSON.stringify(shown)).not.toContain("specPrivate");
        }

        expect(cls.init(() => port.find("spec-private", { nowMs: NOW - 2 * HOUR }))).toBeNull();
        expect(cls.init(() => port.getView({ nowMs: NOW - 2 * HOUR }))).toEqual([]);
        expect(cls.init(() => port.find("spec-missing"))).toBeNull();
        expect(codeOf(() => cls.init(() => port.find("spec id")))).toBe("invalid-input");
    });

    it("marks and dismisses any number of refs, read once, in one transaction", () => {
        const port = connect("user");
        const stored = storeRows(501, (index) => (index % 2 === 0 ? "standard" : "persistent"));
        const refs = new Set(stored.map(({ id, raisedAt }) => ({ id, raisedAt })));

        cls.init(() => port.setState(refs, "read"));
        expect(countMarks("read")).toBe(501);
        expect(cls.init(() => port.dismiss(refs, "user"))).toEqual({ refused: 250 });
        expect(countRows()).toBe(250);
        expect(codeOf(() => cls.init(() => port.setState([], "unread" as never))))
            .toBe("invalid-input");
        expect(codeOf(() => cls.init(() => port.dismiss([], "never" as never))))
            .toBe("invalid-input");

        // A batch that fails undoes the one before it.
        failOnCall(getNotificationService(), "dismiss", 2);
        expect(() => cls.init(() => port.dismiss(stored, "force"))).toThrow("injected");
        expect(countRows()).toBe(250);
    });

    it("marks and dismisses a selection as the service does", () => {
        const port = connect("user");
        raise({ id: "spec-build", tag: "build" });
        raise({ id: "spec-kept", tag: "build", type: "persistent" });
        raise({ id: "spec-other", tag: "other" });
        raise({ id: "trilium:spec-built-in", tag: "build" }, BUILT_IN);

        expect(cls.init(() => port.markMatching({ tag: "build" }, "seen",
            { isBuiltInKept: true }))).toBe(2);
        expect(countMarks("seen")).toBe(2);
        expect(cls.init(() => port.dismissMatching({ tag: "build" }, { isBuiltInKept: true })))
            .toEqual({ dismissed: 1, kept: 2 });
    });
});

describe("the inputs of this database", () => {
    it("follow a token, Silent and the stored rows, here and by sync", async () => {
        const token = cls.init(() =>
            new BEtapiToken({ name: "Backup job", tokenHash: "spec-hash" }).save());
        const tokenId = token.etapiTokenId ?? "";
        raise({ id: "spec-token" }, { kind: "etapi", tokenId });
        const port = connect("program");
        expect(cls.init(() => port.getFeed()).notifications)
            .toMatchObject([ { id: "spec-token", etapiTokenName: "Backup job" } ]);
        const changes: NotificationFeedChange[] = [];
        port.subscribe((change) => changes.push(change));

        cls.init(() => {
            token.name = "Nightly backup";
            token.save();
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(1);
        expect(changes[0]).toMatchObject({ isViewWake: false, transients: [] });
        expect(changes[0].notifications).toMatchObject([
            { kind: "updated", current: { etapiTokenName: "Nightly backup" } }
        ]);

        cls.init(() => optionService.setOption("notificationsSilent", "true"));
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[1].feed.isSilent).toBe(true);
        cls.init(() => optionService.setOption("notificationsSilent", "false"));
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[2].feed.isSilent).toBe(false);

        // Another option and a synced deletion of another entity wake no one.
        const isSoundOn = optionService.getOption("notificationSoundEnabled");
        cls.init(() => optionService.setOption("notificationSoundEnabled",
            isSoundOn === "true" ? "false" : "true"));
        cls.init(() => optionService.setOption("notificationSoundEnabled", isSoundOn));
        events.emit(events.ENTITY_DELETE_SYNCED, { entityName: "revisions", entityId: "spec" });
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(3);

        const row = { ...token.getPojo(), name: "Synced name" };
        events.emit(events.ENTITY_CHANGE_SYNCED, { entityName: "etapi_tokens", entityRow: row });
        await vi.advanceTimersByTimeAsync(0);
        expect(changes[3].notifications).toMatchObject([
            { kind: "updated", current: { etapiTokenName: "Synced name" } }
        ]);
        cls.init(() => becca.getEtapiToken(tokenId)?.markAsDeletedSimple());
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(5);
        events.emit(events.ENTITY_DELETE_SYNCED, { entityName: "etapi_tokens", entityId: tokenId });
        await vi.advanceTimersByTimeAsync(0);
        expect(changes).toHaveLength(6);
    });

    it("say when the instance is full, and keep Silent when its option cannot be read", () => {
        const port = connect("user");
        storeRows(1000, () => "persistent");
        expect(cls.init(() => port.getFeed()).limits)
            .toEqual({ isFull: true, dailyBudgetReached: [] });

        vi.spyOn(optionService, "getOption").mockImplementation(() => {
            throw new Error("specMissingOption");
        });
        const errors = vi.spyOn(getLog(), "error");
        expect(cls.init(() => port.getFeed()).isSilent).toBe(false);
        expect(errors).toHaveBeenCalledWith("Notification feed input silent failed: internal.");
    });
});

describe("a press through a backend port", () => {
    it("runs the button at its place, for the generation and the revision that showed it", () => {
        const port = connect("program");
        const shown = raise({ id: "spec-press", handler: "spec:handler", actions: [ ALL, ONE ] });
        const ref = { id: shown.id, raisedAt: shown.raisedAt };
        expect(port.getActions(shown)).toEqual([ ALL, ONE ]);

        expect(invoke(port, shown, null)).toEqual({ outcome: "no-handler" });
        expect(invoke(port, { ...ref, id: "spec-missing" }, { index: 0, id: "apply" }))
            .toEqual({ outcome: "not-found" });
        expect(invoke(port, shown, { index: 1, id: "apply" }, { value: 5 }))
            .toEqual({ outcome: "handled", result: "Apply one" });
        expect(pressed).toHaveBeenCalledExactlyOnceWith({
            notification: shown, action: ONE, index: 1, input: { value: 5 }, actor: "program",
            channelId: "spec:program", nowMs: NOW
        });

        for (const button of [ { index: 1, id: "apply" }, { index: 1, id: "apply", revision: "x" },
            { index: 2, id: "apply", revision: shown.revision },
            { index: 0, id: "other", revision: shown.revision } ]) {
            expect(invoke(port, ref, button), JSON.stringify(button)).toEqual({ outcome: "stale" });
        }
        expect(invoke(port, ref, { index: 0, id: "apply", revision: shown.revision }))
            .toEqual({ outcome: "handled", result: "Apply all" });

        // The producer swaps the two buttons within the generation.
        cls.init(() => getNotificationService().update("spec-press", { actions: [ ONE, ALL ] },
            CLIENT));
        expect(invoke(port, ref, { index: 1, id: "apply", revision: shown.revision }))
            .toEqual({ outcome: "stale" });
        expect(invoke(port, shown, { index: 1, id: "apply" }))
            .toEqual({ outcome: "handled", result: "Apply one" });

        vi.setSystemTime(NOW + SECOND);
        raise({ id: "spec-press", handler: "spec:handler", actions: [ ALL, ONE ] });
        expect(invoke(port, shown, { index: 1, id: "apply" })).toEqual({ outcome: "stale" });
    });

    it("finds no handler without a name, a registration or the right to a built-in one", () => {
        const port = connect("user");
        const cases: [ Record<string, unknown>, NotificationProducer ][] = [
            [ { id: "spec-unnamed" }, CLIENT ],
            [ { id: "spec-unregistered", handler: "spec:unregistered" }, CLIENT ],
            [ { id: "spec-foreign", handler: "trilium:spec-handler" }, BUILT_IN ]
        ];
        for (const [ input, producer ] of cases) {
            const shown = raise({ ...input, actions: [ ALL ] }, producer);
            expect(port.getActions(shown), shown.id).toEqual([]);
            expect(invoke(port, shown, { index: 0, id: "apply" }), shown.id)
                .toEqual({ outcome: "no-handler" });
        }
        expect(port.getActions(raise({ id: "spec-no-actions", handler: "spec:handler" })))
            .toEqual([]);
        const own = raise({ id: "trilium:spec-own", handler: "trilium:spec-handler",
            actions: [ ALL ] }, BUILT_IN);
        expect(invoke(port, own, { index: 0, id: "apply" }))
            .toEqual({ outcome: "handled", result: "Apply all" });
        expect(pressed.mock.lastCall?.[0]).toMatchObject({ actor: "user", input: {} });

        const failing = raise({ id: "spec-failing", handler: "spec:failing", actions: [ ALL ] });
        expect(() => invoke(port, failing, { index: 0, id: "apply" }))
            .toThrow("specHandlerFailure");
    });
});

describe("the alerts of a backend", () => {
    it("give each channel that presents alerts one turn by rank, told what the earlier ones "
        + "claimed", async () => {
        const host = createAlertHost();
        const errors = vi.spyOn(getLog(), "error");
        const infos = vi.spyOn(getLog(), "info");
        const order: string[] = [];
        const kept: BackendAlertOffer[] = [];
        // Registered first, ranked last.
        const low = presenter(host, "spec:low", 0, () => {
            order.push("low");
        });
        presenter(host, "spec:thrower", 50, () => {
            order.push("thrower");
            throw new Error("specPresentFailure");
        });
        const slow = presenter(host, "spec:slow", 50, (_alert, offer) => {
            order.push("slow");
            vi.advanceTimersByTime(60);
            offer.claim({ isSounded: true });
        });
        presenter(host, "spec:device", 100, async (_alert, offer) => {
            order.push("device");
            expect(offer.claim({ isShown: true })).toBe(true);
            expect(offer.claim({ isSounded: true })).toBe(false);
            kept.push(offer);
            throw new Error("specDisplayFailure");
        });
        removers.push(host.register(channel("program")));

        const read = vi.fn(() => SUMMARY);
        vi.advanceTimersByTime(SECOND);
        const startedMs = performance.now();
        expect(startedMs).toBeGreaterThan(0);
        expect(host.offerAlert("spec-key", read, () => {}))
            .toEqual({ isShown: true, isSounded: true });
        expect(order).toEqual([ "device", "thrower", "slow", "low" ]);
        expect(read).toHaveBeenCalledTimes(4);
        expect(low.offers[0].alert)
            .toEqual({ ...SUMMARY, key: "spec-key", isSilent: true, isSoundOn: false });
        expect(slow.offers[0].offer.earlier).toEqual({ isShown: true, isSounded: false });
        expect(low.offers[0].offer.earlier).toEqual({ isShown: true, isSounded: true });
        expect(low.offers[0].offer.settlesAtMs).toBe(startedMs + 10 * SECOND);

        // After its turn, a channel claims nothing more, whether it claimed or not.
        for (const offer of [ kept[0], low.offers[0].offer ]) {
            expect(offer.claim({ isShown: true })).toBe(false);
            expect(offer.signal.aborted).toBe(true);
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(errors.mock.calls).toEqual([
            [ "The core notification channel spec:thrower failed to present an alert: internal." ],
            [ "The core notification channel spec:device failed to present an alert: internal." ]
        ]);
        expect(infos.mock.calls).toEqual([
            [ "The core notification channel spec:slow took 60 ms to present an alert." ]
        ]);
    });

    it("settle an offer once: at a confirmation, at the last release, or after ten seconds", () => {
        const host = createAlertHost();
        const first = presenter(host, "spec:first", 20, claimShown);
        const second = presenter(host, "spec:second", 10, claimShown);
        const sound = presenter(host, "spec:sound", 0, (_alert, offer) => {
            offer.claim({ isSounded: true });
        });
        const settled: [ string, AlertSettlement ][] = [];
        const offerKey = (key: string) =>
            host.offerAlert(key, () => SUMMARY, (settlement) => settled.push([ key, settlement ]));

        offerKey("spec-confirmed");
        expect(first.port.confirmAlert("spec-confirmed")).toBe(true);
        expect(second.port.releaseAlert("spec-confirmed")).toBe(false);
        expect(first.port.confirmAlert("spec-confirmed")).toBe(false);

        offerKey("spec-released");
        expect(first.port.releaseAlert("spec-released")).toBe(true);
        expect(first.port.releaseAlert("spec-released")).toBe(false);
        expect(first.port.confirmAlert("spec-released")).toBe(false);
        expect(sound.port.releaseAlert("spec-released")).toBe(false);
        expect(settled).toHaveLength(1);
        expect(second.port.releaseAlert("spec-released")).toBe(true);
        expect(second.port.confirmAlert("spec-released")).toBe(false);

        offerKey("spec-expired");
        vi.advanceTimersByTime(10 * SECOND - 1);
        expect(settled).toHaveLength(2);
        vi.advanceTimersByTime(1);
        expect(first.port.confirmAlert("spec-expired")).toBe(false);
        expect(first.port.releaseAlert("spec-unknown")).toBe(false);

        // An offer that no channel claims to show does not settle.
        sound.remove();
        first.remove();
        second.remove();
        presenter(host, "spec:silent", 0, (_alert, offer) => {
            offer.claim({ isSounded: true });
        });
        offerKey("spec-sounded");
        vi.advanceTimersByTime(10 * SECOND);

        expect(settled).toEqual([
            [ "spec-confirmed", { outcome: "shown" } ],
            [ "spec-released", { outcome: "released", claimed: { isSounded: true } } ],
            [ "spec-expired", { outcome: "released", claimed: { isSounded: true } } ]
        ]);
    });

    it("release the claims of a removed channel and of an earlier offer of the key, and log a "
        + "settlement that fails", () => {
        const host = createAlertHost();
        const errors = vi.spyOn(getLog(), "error");
        const first = presenter(host, "spec:first", 20, claimShown);
        const second = presenter(host, "spec:second", 10, claimShown);
        const settled: string[] = [];
        host.offerAlert("spec-removed", () => SUMMARY, ({ outcome }) => settled.push(outcome));
        first.remove();
        expect(settled).toEqual([]);
        second.remove();
        expect(settled).toEqual([ "released" ]);

        const third = presenter(host, "spec:third", 0, claimShown);
        host.offerAlert("spec-again", () => SUMMARY, () => {
            throw new Error("specSettleFailure");
        });
        host.offerAlert("spec-again", () => SUMMARY, ({ outcome }) => settled.push(outcome));
        expect(errors).toHaveBeenCalledExactlyOnceWith(
            "An alert of the core notification channels failed to settle: internal.");
        expect(third.port.confirmAlert("spec-again")).toBe(true);
        expect(settled).toEqual([ "released", "shown" ]);
    });

    it("end a claim in the turn that made it, and settle the offer only after it returns",
        async () => {
            const host = createAlertHost();
            const ended: boolean[] = [];
            const first = presenter(host, "spec:first", 20, ({ key }, offer) => {
                offer.claim({ isShown: true });
                ended.push(key === "spec-confirmed"
                    ? first.port.confirmAlert(key) : first.port.releaseAlert(key));
            });
            const second = presenter(host, "spec:second", 10, claimShown);
            const order: string[] = [];
            const offerKey = (key: string) => {
                const claimed = host.offerAlert(key, () => SUMMARY,
                    ({ outcome }) => order.push(`${key} ${outcome}`));
                order.push(`${key} returned`);
                return claimed;
            };

            expect(offerKey("spec-confirmed")).toEqual({ isShown: true, isSounded: false });
            expect(second.port.confirmAlert("spec-confirmed")).toBe(false);
            await Promise.resolve();

            // The release of the first channel leaves the claim of the second.
            offerKey("spec-kept");
            await Promise.resolve();
            expect(order.at(-1)).toBe("spec-kept returned");
            expect(second.port.confirmAlert("spec-kept")).toBe(true);
            expect(order.at(-1)).toBe("spec-kept shown");

            second.remove();
            expect(offerKey("spec-released")).toEqual({ isShown: true, isSounded: false });
            await Promise.resolve();
            expect(ended).toEqual([ true, true, true ]);
            expect(order).toEqual([
                "spec-confirmed returned", "spec-confirmed shown",
                "spec-kept returned", "spec-kept shown",
                "spec-released returned", "spec-released released"
            ]);
        });

    it("read nothing without a channel that presents alerts, skip a channel removed during the "
        + "offer, rank one without a rank as 0, and end the offer once the alert is gone", () => {
        const isSoundOn = vi.fn(() => true);
        const host = createAlertHost({ isSoundOn });
        const read = vi.fn((): AlertBody | null => SUMMARY);
        removers.push(host.register(channel("user")));
        expect(host.hasAlertPresenter()).toBe(false);
        expect(host.offerAlert("spec-unread", read, () => {})).toEqual({});
        expect(read).not.toHaveBeenCalled();
        expect(isSoundOn).not.toHaveBeenCalled();

        const order: string[] = [];
        let removeLater = () => {};
        presenter(host, "spec:remover", 30, () => {
            order.push("remover");
            removeLater();
        });
        removeLater = presenter(host, "spec:removed", 20, () => {
            order.push("removed");
        }).remove;
        presenter(host, "spec:unranked", undefined, () => {
            order.push("unranked");
        });
        presenter(host, "spec:reader", 10, () => {
            order.push("reader");
        });
        presenter(host, "spec:below", -1, () => {
            order.push("below");
        });
        expect(host.hasAlertPresenter()).toBe(true);
        expect(host.offerAlert("spec-ranked", read, () => {})).toEqual({});
        expect(order).toEqual([ "remover", "reader", "unranked", "below" ]);

        // The alert is gone after the turn of the reader.
        order.length = 0;
        read.mockImplementation(() => (order.includes("reader") ? null : SUMMARY));
        expect(host.offerAlert("spec-gone", read, () => {})).toEqual({});
        expect(order).toEqual([ "remover", "reader" ]);
    });

    it("reach the channels of this database from its alerts, with the public text alone", () => {
        const send = vi.spyOn(ws, "sendMessageToAllClients");
        protectedSessionService.setDataKey(DATA_KEY);
        const device = presenter(getBackendNotificationHost(), "spec:device", 100, claimShown);
        const isSilent = cls.init(() => optionService.getOption("notificationsSilent")) === "true";
        const isSoundOn = cls.init(() =>
            optionService.getOption("notificationSoundEnabled")) === "true";
        const shown = raise({
            id: "spec-private", title: undefined, protectedTitle: "specPrivateTitle",
            protectedDescription: "specPrivateDescription", attentionLevel: "high"
        });
        vi.advanceTimersByTime(0);

        expect(device.offers).toHaveLength(1);
        expect(device.offers[0].alert).toMatchObject({
            kind: "notification", key: shown.notificationId, isSilent, isSoundOn,
            notification: { notificationId: shown.notificationId, sensitive: true }
        });
        expect(JSON.stringify(device.offers[0].alert)).not.toContain("specPrivate");
        expect(send).toHaveBeenCalledWith({
            type: "notification-alert", notificationId: shown.notificationId,
            claimed: { isShown: true, isSounded: false }
        });
    });
});

/**
 * A host of its own over the service of this database, by default a silent device with sound
 * alerts off. The alerts of the service do not reach it.
 */
function createAlertHost(dependencies: Partial<BackendHostDependencies> = {}) {
    return new BackendNotificationHost({
        getService: () => getNotificationService(),
        isSilent: () => true,
        isSoundOn: () => false,
        getEtapiTokenName: () => null,
        subscribeToEntityEvents: () => {},
        ...dependencies
    });
}

/** Registers a channel that presents alerts as `present` does, removed after the test. */
function presenter(
    host: BackendNotificationHost,
    id: string,
    alertRank: number | undefined,
    present: (alert: NotificationAlert, offer: BackendAlertOffer) => void | Promise<void>
) {
    const ports: BackendNotificationPort[] = [];
    const offers: { alert: NotificationAlert; offer: BackendAlertOffer }[] = [];
    const remove = host.register({
        id, actor: "user", text: "public", alertRank,
        connect: (port) => {
            ports.push(port);
        },
        presentAlert(alert, offer) {
            offers.push({ alert, offer });
            return present(alert, offer);
        }
    });
    removers.push(remove);
    return { port: ports[0], offers, remove };
}

function claimShown(_alert: NotificationAlert, offer: BackendAlertOffer) {
    offer.claim({ isShown: true });
}

/** A channel of the actor, named after it. */
function channel(actor: CoreChannelActor) {
    return { id: `spec:${actor}`, actor, text: "public" as const, connect: () => {} };
}

/** The port of a channel of the actor, removed after the test. */
function connect(actor: CoreChannelActor) {
    const ports: BackendNotificationPort[] = [];
    removers.push(registerCoreChannel({
        ...channel(actor),
        connect: (port) => {
            ports.push(port);
        }
    }));
    return ports[0];
}

function raise(input: Record<string, unknown>, producer: NotificationProducer = CLIENT) {
    const { notification } = cls.init(() =>
        getNotificationService().create({ title: "Spec", ...input }, producer));
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

/** Raises, tells the listeners of the service as a commit does, and waits for the wake. */
async function raiseAndWake(input: Record<string, unknown>) {
    raise(input);
    cls.init(() => getNotificationService().notifyChanged());
    await vi.advanceTimersByTimeAsync(100);
}

function invoke(
    port: BackendNotificationPort,
    target: TriliumNotification | { id: string; raisedAt: string },
    action: { index: number; id: string; revision?: string } | null,
    input?: Record<string, unknown>
) {
    return cls.init(() => getSql().transactional(() =>
        port.invoke(target, action, { input, nowMs: Date.now() })));
}

/** Stores generations of a script an hour ago, as sync stores them. */
function storeRows(count: number, typeOf: (index: number) => "standard" | "persistent") {
    return cls.init(() => getSql().transactional(() =>
        Array.from({ length: count }, (_, index) => {
            const timeMs = NOW - HOUR - index;
            const raisedAt = formatUtcDateTime(timeMs);
            return new BNotification({
                notificationId: getNotificationId(`spec-row-${index}`, timeMs),
                id: `spec-row-${index}`, raisedAt, tag: null, noteId: null, category: "general",
                type: typeOf(index), attentionLevel: "low", isSensitive: false,
                producer: "script:specRows", content: JSON.stringify({ v: 1, title: "Row" }),
                userId: null, utcDateCreated: raisedAt, utcDateModified: raisedAt
            }).save();
        })));
}

function countRows() {
    return getSql().getValue<number>("SELECT COUNT(*) FROM notifications");
}

function countMarks(kind: string) {
    return getSql().getValue<number>("SELECT COUNT(*) FROM notification_marks WHERE kind = ?",
        [ kind ]);
}
