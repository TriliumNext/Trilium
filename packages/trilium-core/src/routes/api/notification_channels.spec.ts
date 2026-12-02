import type {
    EntityChangeRecord,
    NotificationChannelConfig,
    NotificationChannelListResponse,
    NotificationChannelReview,
    NotificationChannelSwitchResponse,
    NotificationChannelTestAnswer,
    NotificationChannelView,
    NotificationErrorBody
} from "@triliumnext/commons";
import { t } from "i18next";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import becca_loader from "../../becca/becca_loader";
import config from "../../services/config";
import { getContext } from "../../services/context";
import { createUnavailableKeyring, initKeyring } from "../../services/keyring/keyring";
import noteService from "../../services/notes";
import { hashTemplate } from "../../services/notifications/channels/body_template";
import {
    getActivation, getRecords, writeDefinition, writeStatus
} from "../../services/notifications/channels/records";
import {
    clearChannelTypes, getChannelType, registerChannelType
} from "../../services/notifications/channels/registry";
import {
    type ChannelAddressState,
    ChannelSendError,
    type NotificationChannelType
} from "../../services/notifications/channels/types";
import { getNotificationForwarder } from "../../services/notifications/index";
import { CHANNEL_RECORD_MAX_BYTES, formatUtcDateTime } from "../../services/notifications/model";
import optionService from "../../services/options";
import { getPlatform } from "../../services/platform";
import protectedSessionService from "../../services/protected_session";
import { getSql } from "../../services/sql/index";
import sqlInit from "../../services/sql_init";
import syncUpdateService from "../../services/sync_update";
import { CoreApiTester } from "../../test/api_tester";
import { MemoryKeyring } from "../../test/memory_keyring";

const TABLES = [ "notification_channel_records", "notification_deliveries" ];
const SETTINGS = { graceTime: 120, protectedNotes: "none" };
const AT = "2026-11-27 10:00:00.000Z";
const DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 50 + index);

const SPEC_TYPE: NotificationChannelType = {
    type: "spechook",
    title: "Spec hook",
    icon: "bx bx-test-tube",
    isAvailable: () => true,
    checkConfig: (config) => (config ?? {}) as NotificationChannelConfig,
    getAddressState: () => null,
    send: () => Promise.resolve()
};

let api: CoreApiTester;

beforeAll(() => {
    api = CoreApiTester.build();
});

beforeEach(() => {
    getContext().init(() => getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
    }));
    becca.notificationChannelRecords = {};
    clearChannelTypes();
    registerChannelType(SPEC_TYPE);
});

afterEach(() => {
    vi.restoreAllMocks();
});

function createChannelNote(mime = "application/javascript;env=backend") {
    return getContext().init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root",
            title: "Spec channel",
            type: "code",
            mime,
            content: "return api.channelSettings;"
        });
        note.setLabel("notificationChannel");
        return note;
    });
}

async function review(channelId: string) {
    const { status, body } = await api.get<NotificationChannelReview>(
        `/api/notification-channels/${channelId}/review`);
    expect(status).toBe(200);
    return body;
}

async function list() {
    return (await api.get<NotificationChannelListResponse>("/api/notification-channels")).body;
}

describe("the channel routes", () => {
    it("enables a reviewed script channel with its widget's labels, and disables it", async () => {
        const note = createChannelNote();
        const { revision, text, isRunnable } = await review(note.noteId);
        expect(isRunnable).toBe(true);
        expect(text).toContain("return api.channelSettings;");
        expect((await list()).channels.find(({ channelId }) => channelId === note.noteId)?.state)
            .toBe("found");

        const stale = await api.post<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision: "outdated", ...SETTINGS } });
        expect(stale).toMatchObject({ status: 409, body: { code: "stale-revision" } });

        const enabled = await api.post<NotificationChannelSwitchResponse>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision, ...SETTINGS, labels: { topic: "alerts" } } });
        expect(enabled.status).toBe(200);
        expect(enabled.body).toMatchObject(
            { isRecorded: true, channel: { state: "enabled", settings: SETTINGS } });
        expect(becca.getNoteOrThrow(note.noteId).getOwnedLabelValue("topic")).toBe("alerts");
        expect(getActivation(note.noteId)?.ownedAttributes).toContainEqual(
            { type: "label", name: "topic", value: "alerts", isInheritable: false });

        getContext().init(() => becca.getNoteOrThrow(note.noteId).setContent("return 2;"));
        expect((await list()).channels.find(({ channelId }) => channelId === note.noteId)?.state)
            .toBe("changed");

        const disabled = await api.delete<NotificationChannelSwitchResponse>(
            `/api/notification-channels/${note.noteId}/enable`);
        expect(disabled.body).toMatchObject({ isRecorded: true, channel: { state: "found" } });
        expect(getRecords("revocation").map(({ channelId }) => channelId)).toEqual([ note.noteId ]);
    });

    it("enables nothing that changed after the review while the record was written", async () => {
        const note = createChannelNote();
        const { revision } = await review(note.noteId);
        const forwarder = getNotificationForwarder();
        const switchOn = forwarder.switchOn.bind(forwarder);
        vi.spyOn(forwarder, "switchOn").mockImplementationOnce(
            (channelId, writeActivation, check) => switchOn(channelId, writeActivation, () => {
                check?.();
                getContext().init(() =>
                    becca.getNoteOrThrow(note.noteId).setContent("return 2;"));
            }));

        const enabled = await api.post<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision, ...SETTINGS, labels: { topic: "alerts" } } });
        expect(enabled).toMatchObject({ status: 409, body: { code: "stale-revision" } });
        expect(getActivation(note.noteId)).toBeNull();
        expect(becca.getNoteOrThrow(note.noteId).getOwnedLabelValue("topic")).toBeNull();
    });

    it("keeps the first of two enablings at one revision live in the record", async () => {
        const note = createChannelNote();
        const { revision } = await review(note.noteId);
        const url = `/api/notification-channels/${note.noteId}/enable`;
        const [ first, second ] = await Promise.all([
            api.post<NotificationChannelSwitchResponse>(url,
                { body: { revision, ...SETTINGS, labels: { topic: "alerts" } } }),
            api.post<NotificationErrorBody>(url,
                { body: { revision, ...SETTINGS, labels: { topic: "other" } } })
        ]);

        expect(first.status).toBe(200);
        expect(second).toMatchObject({ status: 409, body: { code: "stale-revision" } });
        expect(becca.getNoteOrThrow(note.noteId).getOwnedLabelValue("topic")).toBe("alerts");
        expect((await list()).channels.find(({ channelId }) => channelId === note.noteId))
            .toMatchObject({
                state: "enabled", activationId: first.body.channel.activationId, recordHold: "live"
            });
    });

    it("refuses an enabling over the size limit before the record takes it", async () => {
        const note = createChannelNote();
        const enable = async <T>(labels?: Record<string, string>) => api.post<T>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision: (await review(note.noteId)).revision, ...SETTINGS, labels } });
        const sizeOf = (value: unknown) => JSON.stringify(value).length;
        const attributeSize = (name: string, value: string) =>
            1 + sizeOf({ type: "label", name, value, isInheritable: false });
        const labels = Object.fromEntries(
            Array.from({ length: 20 }, (_, index) => [ `new${index}`, "z".repeat(1000) ]));
        let labelsSize = 0;
        for (const [ name, value ] of Object.entries(labels)) {
            labelsSize += attributeSize(name, value);
        }

        await enable();
        // The filler puts the activation of an enabling with `labels` 64 bytes over the limit.
        const fillerLength = CHANNEL_RECORD_MAX_BYTES + 64 - sizeOf(getActivation(note.noteId))
            - labelsSize - attributeSize("filler", "");
        getContext().init(() =>
            becca.getNoteOrThrow(note.noteId).setLabel("filler", "x".repeat(fillerLength)));
        const live = await enable<NotificationChannelSwitchResponse>();
        expect(live.status).toBe(200);

        const large = await enable<NotificationErrorBody>(labels);
        expect(large.body.code).toBe("too-large");
        expect((await list()).channels.find(({ channelId }) => channelId === note.noteId))
            .toMatchObject({
                state: "enabled", activationId: live.body.channel.activationId, recordHold: "live"
            });
    });

    it("refuses the labels of a widget beyond their limits", async () => {
        const note = createChannelNote();
        const { revision } = await review(note.noteId);
        const manyLabels = Object.fromEntries(
            Array.from({ length: 21 }, (_, index) => [ `label${index}`, "x" ]));
        for (const labels of [ manyLabels, { big: "x".repeat(2048) }, { run: "hourly" },
            { "bad name": "x" }, { topic: 1 } ]) {
            const { status, body } = await api.post<NotificationErrorBody>(
                `/api/notification-channels/${note.noteId}/enable`,
                { body: { revision, ...SETTINGS, labels } });
            expect([ status, body.code ], JSON.stringify(labels).substring(0, 40))
                .toEqual([ 400, "invalid-input" ]);
        }

        getContext().init(() => {
            for (let index = 0; index < 20; index++) {
                becca.getNoteOrThrow(note.noteId).setLabel(`own${index}`, "y".repeat(1000));
            }
        });
        const large = await api.post<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/enable`, { body: {
                revision: (await review(note.noteId)).revision, ...SETTINGS,
                labels: Object.fromEntries(Array.from({ length: 20 }, (_, index) =>
                    [ `new${index}`, "z".repeat(1000) ]))
            } });
        expect(large.body.code).toBe("too-large");
        expect(getActivation(note.noteId)).toBeNull();
    });

    it("refuses an enabling whose labels run a script that makes it too large or locks it",
        async () => {
        const locked = createLockedNote("root");
        const tooLarge = createHookedChannel(`api.originEntity.getNote()
            .setLabel("filler", "x".repeat(${CHANNEL_RECORD_MAX_BYTES}));`);
        const lockedOut = createHookedChannel(
            `api.ensureNoteIsPresentInParent("${locked.noteId}", api.originEntity.noteId);`);
        const isScriptingEnabled = config.Security.backendScriptingEnabled;
        config.Security.backendScriptingEnabled = true;
        try {
            for (const [ noteId, status, code ] of [
                [ tooLarge.noteId, 400, "too-large" ], [ lockedOut.noteId, 409, "not-runnable" ]
            ] as const) {
                const { revision } = await review(noteId);
                const enabled = await api.post<NotificationErrorBody>(
                    `/api/notification-channels/${noteId}/enable`,
                    { body: { revision, ...SETTINGS, labels: { topic: "alerts" } } });
                expect(enabled, code).toMatchObject({ status, body: { code } });
                expect(getActivation(noteId), code).toBeNull();
            }
        } finally {
            config.Security.backendScriptingEnabled = isScriptingEnabled;
            // The server loads Becca again after a rollback; the spec setup does not.
            getContext().init(() => becca_loader.load());
        }

        for (const { noteId } of [ tooLarge, lockedOut ]) {
            const note = becca.getNoteOrThrow(noteId);
            expect(note.getOwnedLabelValue("topic")).toBeNull();
            expect(note.getOwnedLabelValue("filler")).toBeNull();
            expect(note.getChildNotes()).toEqual([]);
        }
    });

    it("refuses malformed enablings, types that cannot run, and labels of a built-in channel",
        async () => {
        const note = createChannelNote();
        const { revision } = await review(note.noteId);
        const enable = (channelId: string, body?: Record<string, unknown>) =>
            api.post<NotificationErrorBody>(`/api/notification-channels/${channelId}/enable`,
                { body });
        for (const body of [
            undefined, { revision, graceTime: -1, protectedNotes: "none" },
            { revision, ...SETTINGS, labels: "topic" }, { revision, ...SETTINGS, labels: null },
            { revision, ...SETTINGS, labels: [ "topic" ] }
        ]) {
            expect(await enable(note.noteId, body), JSON.stringify(body))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }

        getContext().init(() => {
            writeDefinition("specMailChannel", { v: 1, type: "email", title: "Mail", config: {} });
            writeDefinition("specGoneChannel",
                { v: 1, type: "gonetype", title: "Gone", config: {} });
        });
        for (const channelId of [ "specMailChannel", "specGoneChannel" ]) {
            const refused = await enable(channelId,
                { revision: (await review(channelId)).revision, ...SETTINGS });
            expect(refused, channelId)
                .toMatchObject({ status: 409, body: { code: "type-unavailable" } });
        }

        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const { channelId } = created.body.channel;
        const labeled = await enable(channelId, {
            revision: (await review(channelId)).revision, ...SETTINGS, labels: { topic: "alerts" }
        });
        expect(labeled).toMatchObject({ status: 400, body: { code: "invalid-input" } });
        expect(getRecords("activation")).toEqual([]);
    });

    it("reviews and lists a channel that holds a locked note as not runnable, and enables none",
        async () => {
        const note = createChannelNote();
        createLockedNote(note.noteId);

        expect(await review(note.noteId)).toMatchObject(
            { revision: "", text: "{}", isRunnable: false, hasConfigWidget: false });
        expect((await list()).channels.find(({ channelId }) => channelId === note.noteId))
            .toMatchObject({ state: "found", isNotRunnable: true });
        const enabled = await api.post<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision: "anyRevision", ...SETTINGS } });
        expect(enabled).toMatchObject({ status: 409, body: { code: "not-runnable" } });
        expect(getActivation(note.noteId)).toBeNull();
    });

    it("enables a channel whose label a peer synced without a date, leaving out its reference",
        async () => {
        const synced = createChannelNote();
        const control = createChannelNote();
        const labelId = synced.getOwnedLabel("notificationChannel")?.attributeId ?? "";
        const row = getSql().getRow<Record<string, unknown>>(
            "SELECT * FROM attributes WHERE attributeId = ?", [ labelId ]);
        const records = [ {
            entityChange: {
                entityName: "attributes", entityId: labelId, hash: "peerHash", isErased: false,
                utcDateChanged: formatUtcDateTime(Date.now()), isSynced: true,
                changeId: "peerLabelChange", instanceId: "peer"
            },
            entity: { ...row, utcDateModified: "" }
        } ] as unknown as EntityChangeRecord[];
        getContext().init(() => getSql().transactional(
            () => syncUpdateService.updateEntities(records, "peer")));
        expect(becca.getAttributeOrThrow(labelId).utcDateModified).toBe("");

        for (const { noteId } of [ synced, control ]) {
            const enabled = await api.post<NotificationChannelSwitchResponse>(
                `/api/notification-channels/${noteId}/enable`,
                { body: { revision: (await review(noteId)).revision, ...SETTINGS } });
            expect(enabled.body.channel.state, noteId).toBe("enabled");
        }
        const activation = getActivation(synced.noteId);
        expect(activation).not.toHaveProperty("label");
        expect(activation).toMatchObject({
            restRevision: expect.stringMatching(/^[\w-]{86}$/),
            ownedAttributes: [
                { type: "label", name: "notificationChannel", value: "", isInheritable: false }
            ]
        });
        // A label saved on this instance keeps its reference.
        const controlLabel = control.getOwnedLabel("notificationChannel");
        expect(getActivation(control.noteId)?.label).toEqual({
            attributeId: controlLabel?.attributeId, utcDateModified: controlLabel?.utcDateModified
        });
    });

    it("changes settings of the current state, and serves the widget at its revision", async () => {
        const note = createChannelNote();
        const widget = createChannelNote("application/javascript;env=frontend");
        getContext().init(() => {
            becca.getNoteOrThrow(widget.noteId).removeLabel("notificationChannel");
            becca.getNoteOrThrow(note.noteId).setRelation("configWidget", widget.noteId);
        });
        const { revision, hasConfigWidget } = await review(note.noteId);
        expect(hasConfigWidget).toBe(true);
        const enabled = await api.post<NotificationChannelSwitchResponse>(
            `/api/notification-channels/${note.noteId}/enable`,
            { body: { revision, ...SETTINGS } });
        const { activationId } = enabled.body.channel;

        const changed = await api.patch<{ channel: NotificationChannelView }>(
            `/api/notification-channels/${note.noteId}/settings`,
            { body: { graceTime: 600, expected: { activationId, recordIds: [] } } });
        expect(changed.body.channel.settings).toEqual({ graceTime: 600, protectedNotes: "none" });
        const again = await api.patch<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/settings`,
            { body: { graceTime: 60, expected: { activationId, recordIds: [] } } });
        expect(again).toMatchObject({ status: 409, body: { code: "stale-revision" } });

        const served = await api.get<{ bundle: { noteId: string } }>(
            `/api/notification-channels/${note.noteId}/config-widget`, { query: { revision } });
        expect(served.body.bundle.noteId).toBe(widget.noteId);
        expect((await api.get(`/api/notification-channels/${note.noteId}/config-widget`,
            { query: { revision: "other" } })).status).toBe(409);
        vi.spyOn(getPlatform(), "getEnv").mockImplementation((key) =>
            (key === "TRILIUM_SAFE_MODE" ? "1" : undefined));
        const inSafeMode = await api.get<NotificationErrorBody>(
            `/api/notification-channels/${note.noteId}/config-widget`, { query: { revision } });
        expect(inSafeMode.body).toEqual({ code: "safe-mode" });
    });

    it("changes one setting at a time against the settings records that the client read",
        async () => {
        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const { channelId } = created.body.channel;
        const enabled = await api.post<NotificationChannelSwitchResponse>(
            `/api/notification-channels/${channelId}/enable`,
            { body: { revision: (await review(channelId)).revision, ...SETTINGS } });
        const { activationId } = enabled.body.channel;
        const change = <T>(body?: Record<string, unknown>) => api.patch<T>(
            `/api/notification-channels/${channelId}/settings`, { body });

        for (const body of [ undefined, { graceTime: 60, expected: null },
            { graceTime: 60, expected: activationId } ]) {
            expect(await change(body), JSON.stringify(body))
                .toMatchObject({ status: 409, body: { code: "stale-revision" } });
        }
        expect(await change({ graceTime: -1, expected: { activationId, recordIds: [] } }))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });

        const first = await change<{ channel: NotificationChannelView }>(
            { protectedNotes: "public", expected: { activationId, recordIds: [] } });
        expect(first.body.channel.settings).toEqual({ graceTime: 120, protectedNotes: "public" });
        const { settingsRecordIds } = first.body.channel;
        expect(settingsRecordIds).toHaveLength(1);
        const otherRead = { activationId, recordIds: [ "specOther" ] };
        expect(await change({ graceTime: 60, expected: otherRead }))
            .toMatchObject({ status: 409, body: { code: "stale-revision" } });
        const second = await change<{ channel: NotificationChannelView }>(
            { graceTime: 600, expected: { activationId, recordIds: settingsRecordIds } });
        expect(second.body.channel.settings).toEqual({ graceTime: 600, protectedNotes: "public" });
    });

    it("serves no widget of a channel that has none", async () => {
        const note = createChannelNote();
        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        for (const channelId of [ note.noteId, created.body.channel.channelId ]) {
            const { revision } = await review(channelId);
            const served = await api.get(`/api/notification-channels/${channelId}/config-widget`,
                { query: { revision } });
            expect(served, channelId).toMatchObject({ status: 404, body: { code: "not-found" } });
        }
    });

    it("creates, edits and deletes a built-in channel; five test sends a minute", async () => {
        // The Node-only types are listed where no host registers them, and refuse everything.
        for (const type of [ "webhook", "email" ]) {
            const unavailable = await api.post<NotificationErrorBody>(
                "/api/notification-channels", { body: { type, title: "Hook" } });
            expect(unavailable.body.code).toBe("type-unavailable");
        }
        const placeholder = getChannelType("email");
        expect(placeholder?.getAddressState("anyChannel")).toBeNull();
        await expect(placeholder?.send({} as never)).rejects.toMatchObject({ code: "policy" });

        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const { channelId } = created.body.channel;
        expect(created.body.channel)
            .toMatchObject({ kind: "built-in", type: "spechook", state: "found" });
        const edited = await api.patch<{ channel: NotificationChannelView }>(
            `/api/notification-channels/${channelId}`, { body: { title: "Renamed" } });
        expect(edited.body.channel.title).toBe("Renamed");

        const { revision } = await review(channelId);
        await api.post(`/api/notification-channels/${channelId}/enable`,
            { body: { revision, ...SETTINGS } });
        const codes: unknown[] = [];
        for (let index = 0; index < 6; index++) {
            const { status, body } = await api.post<{ code: string }>(
                `/api/notification-channels/${channelId}/test`);
            codes.push(status === 200 ? body.code : `${status} ${body.code}`);
        }
        expect(codes).toEqual([ ...new Array(5).fill("address"), "409 rate-limit" ]);

        expect((await api.delete(`/api/notification-channels/${channelId}`)).status).toBe(204);
        expect((await list()).channels.map((channel) => channel.channelId))
            .not.toContain(channelId);
        const types = (await list()).types;
        expect(types.filter(({ type }) => type === "email" || type === "webhook")).toEqual([
            { type: "email", title: "Email", icon: "bx bx-envelope", isAvailable: false },
            { type: "webhook", title: "Webhook", icon: "bx bx-broadcast", isAvailable: false }
        ]);
    });

    it("creates no channel of an unknown type or with a title that fails its checks", async () => {
        for (const body of [ undefined, { type: 5, title: "Pager" },
            { type: "unknowntype", title: "Pager" } ]) {
            expect(await api.post("/api/notification-channels", { body }), JSON.stringify(body))
                .toMatchObject({ status: 404, body: { code: "not-found" } });
        }
        for (const title of [ undefined, 5, " ", "x".repeat(201), "Pager\u{7}" ]) {
            const created = await api.post("/api/notification-channels",
                { body: { type: "spechook", title } });
            expect(created, JSON.stringify(title))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }
        expect(getRecords("channel")).toEqual([]);
    });

    it("edits the configuration of a built-in channel, and only the title where its type is gone",
        async () => {
        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const url = `/api/notification-channels/${created.body.channel.channelId}`;
        const edited = await api.patch<{ channel: NotificationChannelView }>(url,
            { body: { config: { template: "{{title}}" } } });
        expect(edited.body.channel)
            .toMatchObject({ title: "Pager", config: { template: "{{title}}" } });
        const unchanged = await api.patch<{ channel: NotificationChannelView }>(url);
        expect(unchanged.status).toBe(200);
        expect(unchanged.body).toEqual(edited.body);

        getContext().init(() => writeDefinition("specGoneChannel",
            { v: 1, type: "gonetype", title: "Gone", config: {} }));
        const goneUrl = "/api/notification-channels/specGoneChannel";
        expect(await api.patch(goneUrl, { body: { config: {} } }))
            .toMatchObject({ status: 409, body: { code: "type-unavailable" } });
        const renamed = await api.patch<{ channel: NotificationChannelView }>(goneUrl,
            { body: { title: "Renamed" } });
        expect(renamed.body.channel)
            .toMatchObject({ title: "Renamed", type: "gonetype", icon: "bx bx-broadcast" });

        expect((await api.delete(url)).status).toBe(204);
        for (const path of [ url, "/api/notification-channels/missingChannel" ]) {
            expect(await api.patch(path, { body: { title: "Again" } }), path)
                .toMatchObject({ status: 404, body: { code: "not-found" } });
            expect(await api.delete(path), path)
                .toMatchObject({ status: 404, body: { code: "not-found" } });
        }
    });

    it("disables a channel by a valid ID alone, and answers not-found once it is gone",
        async () => {
        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const { channelId } = created.body.channel;
        expect((await api.delete(`/api/notification-channels/${channelId}`)).status).toBe(204);
        const deletionSequence = getActivation(channelId)?.sequence ?? 0;

        const disabled = await api.delete(`/api/notification-channels/${channelId}/enable`);
        expect(disabled).toMatchObject({ status: 404, body: { code: "not-found" } });
        // The `activation` record still takes the disabling, as for a channel deleted elsewhere.
        expect(getActivation(channelId)?.sequence).toBeGreaterThan(deletionSequence);
        expect(await api.delete("/api/notification-channels/bad%20id/enable"))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });

        for (const [ method, path ] of [
            [ "get", `${channelId}/review` ], [ "get", "bad%20id/review" ],
            [ "get", "missingChannel/config-widget" ], [ "post", `${channelId}/test` ]
        ] as const) {
            expect(await api.request(method, `/api/notification-channels/${path}`), path)
                .toMatchObject({ status: 404, body: { code: "not-found" } });
        }
    });

    it("says on the forwarding instance whether its keyring is locked", async () => {
        const keyring = new MemoryKeyring();
        await keyring.setDocument("documentA");
        initKeyring(keyring);
        try {
            expect((await list()).forwarding.isKeyringLocked).toBe(false);
            keyring.lock("password-missing");
            expect((await list()).forwarding.isKeyringLocked).toBe(true);
            // An instance that does not forward keeps no address of its own.
            getContext().init(() =>
                optionService.setOption("syncServerHost", "https://sync.invalid"));
            expect((await list()).forwarding.isKeyringLocked).toBe(false);
        } finally {
            getContext().init(() => optionService.setOption("syncServerHost", ""));
            initKeyring(createUnavailableKeyring());
        }
    });

    it("reviews by its status elsewhere whether the forwarding instance runs backend scripts",
        async () => {
        const created = await api.post<{ channel: NotificationChannelView }>(
            "/api/notification-channels", { body: { type: "spechook", title: "Pager" } });
        const { channelId } = created.body.channel;
        const runsHere = (await review(channelId)).forwardingRunsBackendScripts;
        expect(runsHere).toBe(config.Security.backendScriptingEnabled);
        getContext().init(() =>
            optionService.setOption("syncServerHost", "https://sync.invalid"));
        try {
            expect((await review(channelId)).forwardingRunsBackendScripts).toBeNull();
            getContext().init(() => writeStatus(channelId, {
                counts: {
                    sent: 0, sentPublic: 0, skipped: 0, failed: 0, expired: 0, waitingForBudget: 0
                },
                runsBackendScripts: !runsHere,
                recordHoldsActivation: false,
                recordSequence: 0
            }));
            expect((await review(channelId)).forwardingRunsBackendScripts).toBe(!runsHere);
        } finally {
            getContext().init(() => optionService.setOption("syncServerHost", ""));
        }
    });

    it("lists the pause of forwarding until the user resumes it", async () => {
        await getNotificationForwarder().pauseFor("restore");
        expect((await list()).forwarding.pause).toEqual({
            causes: [ "restore" ], since: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/)
        });

        expect(await api.post("/api/notification-channels/resume"))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        const resumed = await api.post("/api/notification-channels/resume",
            { body: { sendDue: false } });
        expect(resumed.status).toBe(204);
        expect((await list()).forwarding.pause).toBeNull();
    });

    it("answers the status of a failed test send, and binds no unknown address", async () => {
        let address: ChannelAddressState | "unknown" = {
            configurationId: "conf1", templateHash: hashTemplate(undefined), changedAt: AT
        };
        registerChannelType({
            ...SPEC_TYPE,
            type: "spechttp",
            getAddressState: () => address,
            send: () => Promise.reject(new ChannelSendError("http", { httpStatus: 502 }))
        });
        getContext().init(() => writeDefinition("specHttpChannel", {
            v: 1, type: "spechttp", title: "Receiver", config: {}, configurationId: "conf1"
        }));
        const { revision } = await review("specHttpChannel");
        await api.post("/api/notification-channels/specHttpChannel/enable",
            { body: { revision, ...SETTINGS } });
        const view = async () => (await list()).channels
            .find(({ channelId }) => channelId === "specHttpChannel");

        expect((await api.post("/api/notification-channels/specHttpChannel/test")).body)
            .toEqual({ code: "http", httpStatus: 502 });
        expect((await view())?.isTemplateBound).toBe(true);

        address = "unknown";
        expect((await api.post("/api/notification-channels/specHttpChannel/test")).body)
            .toEqual({ code: "secret" });
        expect(await view()).toMatchObject({ isAddressSet: true });
        expect((await view())?.isTemplateBound).toBeUndefined();
    });

    it("answers the test of a frontend channel with what the window runs", async () => {
        const enableAndTest = async (mime: string, content?: string) => {
            const note = createChannelNote(mime);
            if (content !== undefined) {
                getContext().init(() => becca.getNoteOrThrow(note.noteId).setContent(content));
            }
            const { revision } = await review(note.noteId);
            await api.post(`/api/notification-channels/${note.noteId}/enable`,
                { body: { revision, ...SETTINGS, labels: { topic: "alerts" } } });
            const test = async () => (await api.post<NotificationChannelTestAnswer>(
                `/api/notification-channels/${note.noteId}/test`)).body;
            return { noteId: note.noteId, test };
        };

        const { noteId, test } = await enableAndTest("application/javascript;env=frontend");
        const answer = await test();
        expect(answer).toEqual({ run: {
            bundle: expect.objectContaining({ noteId, allNoteIds: [ noteId ] }),
            payload: {
                key: expect.stringMatching(/^test-[A-Za-z0-9]{16}$/),
                title: t("notifications.payload-title-general"),
                category: "general",
                attentionLevel: "high",
                raisedAt: expect.stringMatching(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}Z$/)
            },
            channelSettings: { topic: "alerts" }
        } });
        expect("run" in answer ? answer.run.bundle.script : "")
            .toContain("return api.channelSettings;");

        getContext().init(() => becca.getNoteOrThrow(noteId).setContent("return 2;"));
        expect(await test()).toEqual({ code: "changed" });

        // JSX is built on the backend, so its syntax error answers as a script's error.
        const jsx = await enableAndTest("text/jsx", "export default <div>;");
        expect(await jsx.test()).toEqual({
            code: "script-error", diagnostic: expect.stringMatching(/\S/)
        });
    });

    it("checks the bodies of claims and results", async () => {
        for (const body of [
            undefined,
            { deliveryKey: "short", profileId: "p1" },
            { deliveryKey: "a".repeat(43), profileId: "p 1" }
        ]) {
            expect((await api.post("/api/notification-channels/deliveries/claim", { body })).status)
                .toBe(400);
        }
        const key = "a".repeat(43);
        // A delivery that was never announced is granted to no tab.
        expect(await api.post("/api/notification-channels/deliveries/claim",
            { body: { deliveryKey: key, profileId: "p1" } }))
            .toMatchObject({ status: 200, body: { granted: false } });
        for (const body of [
            undefined,
            { deliveryKey: key, profileId: "p1", durationMs: 5, errorCode: "boom" },
            { deliveryKey: key, profileId: "p1", durationMs: 24 * 3600 * 1000 },
            { deliveryKey: key, profileId: "p1", durationMs: 1.5 }
        ]) {
            const { status } = await api.post("/api/notification-channels/deliveries/result",
                { body });
            expect(status).toBe(400);
        }
        const unknown = await api.post<NotificationErrorBody>(
            "/api/notification-channels/deliveries/result",
            { body: { deliveryKey: key, profileId: "p1", durationMs: 5 } });
        expect(unknown.body).toEqual({ code: "not-found" });
        const resumed = await api.post("/api/notification-channels/resume",
            { body: { sendDue: "yes" } });
        expect(resumed.status).toBe(400);
    });

    it("refuses every route on a database that has not opened", async () => {
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        const url = "/api/notification-channels";
        for (const [ method, path ] of [
            [ "get", url ], [ "post", url ], [ "post", `${url}/resume` ],
            [ "post", `${url}/deliveries/claim` ], [ "post", `${url}/deliveries/result` ],
            [ "patch", `${url}/specChannel` ], [ "delete", `${url}/specChannel` ],
            [ "get", `${url}/specChannel/review` ], [ "post", `${url}/specChannel/enable` ],
            [ "delete", `${url}/specChannel/enable` ], [ "patch", `${url}/specChannel/settings` ],
            [ "get", `${url}/specChannel/config-widget` ], [ "post", `${url}/specChannel/test` ]
        ] as const) {
            expect(await api.request(method, path), `${method} ${path}`)
                .toMatchObject({ status: 409, body: { code: "not-initialized" } });
        }
    });
});

/** A protected note, left without a protected session. */
function createLockedNote(parentNoteId: string) {
    protectedSessionService.setDataKey(DATA_KEY);
    try {
        return getContext().init(() => noteService.createNewNote({
            parentNoteId, title: "Locked", type: "text", content: "<p>Locked</p>", isProtected: true
        }).note);
    } finally {
        protectedSessionService.resetDataKey();
    }
}

/** A script channel whose `~runOnAttributeCreation` runs `script` as a backend script. */
function createHookedChannel(script: string) {
    const note = createChannelNote();
    getContext().init(() => {
        const { note: hook } = noteService.createNewNote({
            parentNoteId: "root",
            title: "Spec hook",
            type: "code",
            mime: "application/javascript;env=backend",
            content: script
        });
        note.setRelation("runOnAttributeCreation", hook.noteId);
    });
    return note;
}
