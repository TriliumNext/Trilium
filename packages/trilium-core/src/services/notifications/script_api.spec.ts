import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import * as cls from "../context.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import { getNotificationService } from "./index.js";
import { formatUtcDateTime } from "./model.js";
import { createScriptNotificationApi } from "./script_api.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const AT = formatUtcDateTime(NOW);
const DATA_KEY = Uint8Array.from({ length: 16 }, (_, index) => 100 + index);
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records"
];

const api = createScriptNotificationApi("spec0script");

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
});

afterEach(() => {
    getNotificationService().stop();
    protectedSessionService.resetDataKey();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the notifications of a backend script", () => {
    it("resolves an update to null for a stale revision or a missing ID, and rejects the rest",
        async () => {
            const raised = await cls.init(() => api.create({ id: "spec:script", title: "Title" }));
            if (!raised) {
                throw new Error("Nothing was raised.");
            }
            await cls.init(() => api.update("spec:script", { title: "Changed" }));

            expect(await cls.init(() => api.update(raised, { title: "Stale" }))).toBeNull();
            expect(await cls.init(() => api.update("spec:missing", { title: "x" }))).toBeNull();
            await expect(cls.init(() => api.update("spec:script", { title: "a\nb" })))
                .rejects.toMatchObject({ code: "invalid-input" });
            await expect(cls.init(() => api.update("trilium:spec", { title: "x" })))
                .rejects.toMatchObject({ code: "reserved-name" });
            expect((await api.getById("spec:script"))?.title).toBe("Changed");
        });

    it("dismisses the current generation of an ID, or the one that a ref names", async () => {
        const persistent = { title: "Title", type: "persistent" } as const;
        await cls.init(() => api.create({ id: "spec:ref", raisedAt: AT, ...persistent }));
        await cls.init(() => api.dismiss({ id: "spec:ref", raisedAt: formatUtcDateTime(NOW - 1) }));
        expect(await api.getById("spec:ref")).not.toBeNull();
        await cls.init(() => api.dismiss({ id: "spec:ref", raisedAt: AT }));
        expect(await api.getById("spec:ref")).toBeNull();

        await cls.init(() => api.create({ id: "spec:id", ...persistent }));
        await cls.init(() => api.dismiss("spec:id"));
        expect(await api.getById("spec:id")).toBeNull();
    });
});

describe("a transient notification of a backend script", () => {
    it("sends each change of its handle at once, and none once it is dismissed", () => {
        const handle = api.createTransientNotification({ title: "Import" });
        const shown = () => getNotificationService().getPage().transients
            ?.find(({ id }) => id === handle.id);
        handle.setTitle("Export");
        handle.setDescription("Two files");
        handle.setIcon("bx bx-export");
        handle.setProgress(0.5);
        handle.setProgressLabel("Half");
        handle.setActions([ { id: "stop", caption: "Stop" } ]);
        expect(shown()).toMatchObject({
            producer: "script:spec0script", title: "Export", description: "Two files",
            icon: "bx bx-export", progress: 0.5, progressLabel: "Half",
            actions: [ { id: "stop", caption: "Stop" } ]
        });

        protectedSessionService.setDataKey(DATA_KEY);
        handle.setProtectedTitle("Bank export");
        handle.setProtectedDescription("Of the accounts");
        expect(shown()).toMatchObject({
            sensitive: true, protectedTitle: "Bank export",
            protectedDescription: "Of the accounts"
        });

        const dismissTransient = vi.spyOn(getNotificationService(), "dismissTransient");
        handle.dismiss();
        handle.dismiss();
        expect(dismissTransient).toHaveBeenCalledOnce();
        handle.setTitle("After the end");
        expect(shown()).toBeUndefined();
    });
});
