import {
    REMINDER_HANDLERS, REMINDER_PRODUCER_NAME, type TriliumNotification
} from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import type BNotification from "../../becca/entities/bnotification.js";
import config from "../config.js";
import { getContext } from "../context.js";
import events from "../events.js";
import { getBackendActions } from "../notifications/actions.js";
import { getNotificationService } from "../notifications/index.js";
import optionService from "../options.js";
import ws from "../ws.js";
import reminderHooks, { type StoredAttributeRow } from "./hooks.js";
import {
    getReminderService,
    initReminders,
    isCardHeld,
    isReminderCategoryOff,
    mergeServiceLabel,
    setReminderService,
    startReminders
} from "./index.js";
import { queryReminderList } from "./list.js";
import {
    getReminderIndex, MESSAGE_MAX_WAIT_MS, type ReminderIndex, setReminderIndex
} from "./reminder_index.js";
import type ReminderService from "./service.js";
import { TICK_MAX_MS } from "./service.js";

const SNOOZED = "k3Jd82LmQp0x 2026-12-14T09:00 snoozed 2026-12-13T07:00:00.000Z "
    + "2026-12-13T09:20:00Z 2026-12-13T07:20:04.512Z";
const DISMISSED = "k3Jd82LmQp0x 2026-12-14T09:00 dismissed 2026-12-13T07:00:00.000Z "
    + "2026-12-13T07:20:04.513Z";
const CARD_TAG = "trilium:reminders:k3Jd82LmQp0x:20261214T0900";

afterEach(() => {
    getReminderService()?.stop();
    setReminderService(null);
    vi.restoreAllMocks();
});

describe("mergeServiceLabel", () => {
    it("lets a state win by the order of answers, and a record by its time", () => {
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:state", DISMISSED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:state", DISMISSED),
            label("reminder:state", SNOOZED))).toBe("local");
        expect(mergeServiceLabel(label("reminder:activated", "all 2026-12-04T11:00:00.000Z"),
            label("reminder:activated", "all 2026-12-04T10:00:00.000Z"))).toBe("local");
        expect(mergeServiceLabel(label("reminder:activated", "end 2026-12-04T10:00:00.000Z"),
            label("reminder:activated", "end 2026-12-04T11:00:00.000Z"))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:activated", "start 2026-12-04T11:00:00.000Z"),
            label("reminder:activated", "start 2026-12-04T10:00:00.000Z"))).toBe("local");
    });

    it("lets a value that counts win over one that does not", () => {
        expect(mergeServiceLabel(label("reminder:state", "forged"),
            label("reminder:state", SNOOZED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:activated", "all 2026-12-04T10:00:00.000Z"),
            label("reminder:activated", ""))).toBe("local");
        const valueless = { ...label("reminder:state", ""), value: undefined };
        expect(mergeServiceLabel(valueless, label("reminder:state", SNOOZED))).toBe("incoming");
        expect(mergeServiceLabel(label("reminder:state", SNOOZED), valueless)).toBe("local");
    });

    it("leaves to the date rule two equal values, two that do not count, and other rows", () => {
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:state", SNOOZED))).toBeNull();
        expect(mergeServiceLabel(label("reminder:state", "x"),
            label("reminder:state", "y"))).toBeNull();
        expect(mergeServiceLabel(label("reminder:mark", "a"), label("reminder:mark", "b")))
            .toBeNull();
        expect(mergeServiceLabel(label("reminder:state", SNOOZED),
            label("reminder:activated", "all 2026-12-04T10:00:00.000Z"))).toBeNull();
        expect(mergeServiceLabel({ ...label("reminder:state", SNOOZED), type: "relation" },
            label("reminder:state", DISMISSED))).toBeNull();
    });
});

describe("the service of the database", () => {
    it("starts once, and not on a database set read-only", () => {
        const readOnly = config.General.readOnly;
        config.General.readOnly = true;
        startReminders();
        expect(getReminderService()).toBeNull();
        config.General.readOnly = readOnly;

        getContext().init(() => startReminders());
        const service = getReminderService();
        expect(service).not.toBeNull();
        getContext().init(() => {
            startReminders();
            service?.runDue();
        });
        expect(getReminderService()).toBe(service);
        // A second initialization keeps one subscription.
        initReminders();
    });

    it("runs the buttons of the cards of every class on a backend", () => {
        initReminders();
        const actions = [ { id: "snooze", caption: "Snooze" } ];
        for (const handler of [ ...REMINDER_HANDLERS, "trilium:reminders:other" ]) {
            const card = { id: `${REMINDER_PRODUCER_NAME}:a1`, producer: REMINDER_PRODUCER_NAME,
                handler, actions } as TriliumNotification;
            expect(getBackendActions(card), handler)
                .toEqual(REMINDER_HANDLERS.includes(handler) ? actions : []);
        }
    });

    it("holds every card through the gate until a service vouches for it", () => {
        const card = { notificationId: "abcdefghijkl000000001", tag: CARD_TAG };
        expect(isCardHeld(card)).toBe(true);
        expect(getNotificationService().isHeld(
            { ...card, producer: REMINDER_PRODUCER_NAME } as BNotification)).toBe(true);
        expect(isCardHeld({ ...card, tag: null })).toBe(false);

        const service = fakeService();
        setReminderService(service as unknown as ReminderService);
        expect(isCardHeld(card)).toBe(false);
        expect(service.isHeld).toHaveBeenCalledWith(card);
    });

    it("asks the service whether a card was announced, and tells it of each alert", () => {
        const register = vi.spyOn(getNotificationService(), "registerProducerGate");
        initReminders();
        const gate = register.mock.lastCall?.[1];
        const card = { notificationId: "abcdefghijkl000000001", tag: CARD_TAG } as BNotification;
        expect(register.mock.lastCall?.[0]).toBe(REMINDER_PRODUCER_NAME);
        expect(gate?.isAnnounced?.(card)).toBe(false);
        gate?.onAlerted?.(card);
        gate?.onAlertPending?.(card);
        gate?.onAlertDropped?.(card);

        const service = fakeService();
        setReminderService(service as unknown as ReminderService);
        expect(gate?.isAnnounced?.(card)).toBe(true);
        expect(service.isAnnounced).toHaveBeenCalledWith(card);
        gate?.onAlerted?.(card);
        expect(service.onAlerted).toHaveBeenCalledWith(card);
        gate?.onAlertPending?.(card);
        expect(service.onAlertPending).toHaveBeenCalledWith(card);
        gate?.onAlertDropped?.(card);
        expect(service.onAlertDropped).toHaveBeenCalledWith(card);
    });

    it("hands the service the local writes, the entity events and a converged sync", () => {
        const service = fakeService();
        setReminderService(service as unknown as ReminderService);
        const before = label("startDate", "2026-12-14");
        reminderHooks.takeAttributeWrite(before, null);
        expect(service.onLocalAttributeWrite).toHaveBeenCalledWith(before, null);

        events.emit(events.ENTITY_CHANGED, { entityName: "attributes", entity: {} });
        events.emit(events.ENTITY_CHANGED, { entityName: "branches", entity: { noteId: "n0" },
            isExpansion: true });
        events.emit(events.ENTITY_CHANGED, { entityName: "branches", entity: { noteId: "n1" } });
        expect(service.onLocalEntityChange).toHaveBeenCalledTimes(1);
        expect(service.onLocalEntityChange).toHaveBeenCalledWith("branches", { noteId: "n1" });

        events.emit(events.ENTITY_CHANGE_SYNCED, { entityName: "options",
            entityRow: { name: "reminderTimeZone" } });
        events.emit(events.ENTITY_CHANGE_SYNCED, { entityName: "notes", entityRow: {} });
        events.emit(events.ENTITY_DELETE_SYNCED, { entityName: "notes", entityId: "n2" });
        events.emit(events.ENTITY_DELETE_SYNCED, { entityName: "branches", entityId: "b1" });
        expect(service.onSyncedEntityChange.mock.calls).toEqual([
            [ "options", { name: "reminderTimeZone" } ],
            [ "notes", { noteId: "n2" } ]
        ]);

        events.emit(events.SYNC_CONVERGED);
        expect(service.onSyncConverged).toHaveBeenCalledTimes(1);
        events.emit(events.ENTER_PROTECTED_SESSION);
        expect(service.onProtectedSessionOpened).toHaveBeenCalledTimes(1);
    });

    it("hands the index of the list every event that changes the list, after its first query",
        () => {
            initReminders();
            const index = {
                onAttributeWrite: vi.fn(), onEntityEvent: vi.fn(), onSyncedChange: vi.fn(),
                onSyncedDeletion: vi.fn(), onProtectedSession: vi.fn(), onBeccaReloaded: vi.fn()
            };
            // Before the first query no index exists, and an event reaches nothing.
            setReminderIndex(null);
            events.emit(events.ENTITY_CHANGED, { entityName: "notes", entity: { noteId: "n0" } });
            reminderHooks.takeAttributeWrite(null, null);

            setReminderIndex(index as unknown as ReminderIndex);
            try {
                const row = { noteId: "n1" } as StoredAttributeRow;
                reminderHooks.takeAttributeWrite(null, row);
                events.emit(events.ENTITY_CREATED,
                    { entityName: "branches", entity: { noteId: "n1" } });
                events.emit(events.ENTITY_CHANGED,
                    { entityName: "branches", entity: { noteId: "n1" }, isExpansion: true });
                events.emit(events.ENTITY_CHANGED,
                    { entityName: "notes", entity: { noteId: "n1" } });
                events.emit(events.ENTITY_DELETED,
                    { entityName: "notes", entity: { noteId: "n2" } });
                events.emit(events.ENTITY_CHANGED, { entityName: "attributes", entity: {} });
                events.emit(events.ENTITY_CHANGE_SYNCED, { entityName: "notes",
                    entityRow: { noteId: "n3" } });
                events.emit(events.ENTITY_DELETE_SYNCED, { entityName: "notes", entityId: "n4" });
                events.emit(events.ENTER_PROTECTED_SESSION);
                events.emit(events.LEAVE_PROTECTED_SESSION);
                events.emit(events.BECCA_RELOADED);
                expect(index.onAttributeWrite).toHaveBeenCalledWith(null, row);
                expect(index.onEntityEvent.mock.calls).toEqual([
                    [ "created", "branches", { noteId: "n1" } ],
                    [ "changed", "notes", { noteId: "n1" } ],
                    [ "deleted", "notes", { noteId: "n2" } ]
                ]);
                expect(index.onSyncedChange).toHaveBeenCalledWith("notes", { noteId: "n3" });
                expect(index.onSyncedDeletion).toHaveBeenCalledWith("notes", "n4");
                expect(index.onProtectedSession.mock.calls).toEqual([ [ true ], [ false ] ]);
                expect(index.onBeccaReloaded).toHaveBeenCalledTimes(1);
            } finally {
                setReminderIndex(null);
            }
        });

    it("builds the index of the list by its factory, which tells the clients of a change",
        async () => {
            initReminders();
            setReminderIndex(null);
            const send = vi.spyOn(ws, "sendMessageToAllClients").mockImplementation(() => {});
            const index = getReminderIndex();
            vi.useFakeTimers({ toFake: [ "Date", "setTimeout", "clearTimeout" ] });
            try {
                const query = getContext().init(async () => await queryReminderList({}));
                await vi.advanceTimersByTimeAsync(100);
                await query;
                // A tick that finds the clock set back sends the message, and reads in the
                // background after the default yield.
                vi.setSystemTime(Date.now() - 60 * 60 * 1000);
                await vi.advanceTimersByTimeAsync(TICK_MAX_MS + MESSAGE_MAX_WAIT_MS);
                expect(send).toHaveBeenCalledWith({ type: "reminder-list-changed",
                    revision: expect.any(String) });
                expect(index.getState()).toBe("ready");
            } finally {
                vi.useRealTimers();
                index.stop();
                setReminderIndex(null);
            }
        });

    it("reads whether the category of reminders is off", () => {
        for (const [ value, isOff ] of [ [ "[\"reminder\"]", true ], [ "[\"general\"]", false ],
            [ "{\"reminder\": 1}", false ], [ "not json", false ], [ "", false ] ] as const) {
            getContext().init(() => optionService.setOption("notificationDisabledCategories",
                value));
            expect(isReminderCategoryOff(), value).toBe(isOff);
        }
        getContext().init(() => optionService.setOption("notificationDisabledCategories", "[]"));
    });
});

function label(name: string, value: string): StoredAttributeRow {
    return { attributeId: "stateRow0001", noteId: "root", type: "label", name, value };
}

/** The methods of a service, which record their calls; it vouches for every card. */
function fakeService() {
    return {
        isHeld: vi.fn(() => false),
        isAnnounced: vi.fn(() => true),
        onAlerted: vi.fn(),
        onAlertPending: vi.fn(),
        onAlertDropped: vi.fn(),
        stop: vi.fn(),
        onLocalAttributeWrite: vi.fn(),
        onLocalEntityChange: vi.fn(),
        onSyncedEntityChange: vi.fn(),
        onSyncConverged: vi.fn(),
        onProtectedSessionOpened: vi.fn()
    };
}
