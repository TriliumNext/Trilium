import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ctrl = vi.hoisted(() => ({
    checkForUpdates: true,
    skippedVersion: "",
    appVersion: "0.104.0",
    putTransient: vi.fn((..._args: unknown[]) => "ownerToken"),
    dismissTransient: vi.fn(),
    log: { info: vi.fn(), error: vi.fn() },
    listeners: [] as { name: string; listener: (data: Record<string, unknown>) => void }[]
}));

vi.mock("@triliumnext/core", async (importOriginal) => {
    const original = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...original,
        getLog: () => ctrl.log,
        app_info: { get appVersion() { return ctrl.appVersion; } },
        options: {
            getOptionBool: () => ctrl.checkForUpdates,
            getOption: () => ctrl.skippedVersion
        },
        events: {
            ENTITY_CHANGED: "ENTITY_CHANGED",
            ENTITY_CHANGE_SYNCED: "ENTITY_CHANGE_SYNCED",
            subscribe: (name: string, listener: (data: Record<string, unknown>) => void) => {
                ctrl.listeners.push({ name, listener });
            }
        },
        notifications: {
            getNotificationService: () => ({
                putTransient: ctrl.putTransient,
                dismissTransient: ctrl.dismissTransient
            })
        }
    };
});

vi.mock("i18next", () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)
}));

let fetchMock: ReturnType<typeof vi.fn>;

async function start() {
    const module = await import("./software_update.js");
    module.startSoftwareUpdateCheck();
    await vi.advanceTimersByTimeAsync(0);
    return module;
}

function changeOption(event: "ENTITY_CHANGED" | "ENTITY_CHANGE_SYNCED", checkForUpdates: boolean) {
    ctrl.checkForUpdates = checkForUpdates;
    emitOption(event, { name: "checkForUpdates", value: String(checkForUpdates) });
}

function emitOption(event: "ENTITY_CHANGED" | "ENTITY_CHANGE_SYNCED", row: { name: string; value: string }) {
    for (const { name, listener } of ctrl.listeners) {
        if (name === event) {
            listener({ entityName: "options", entity: row, entityRow: row });
        }
    }
}

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    ctrl.checkForUpdates = true;
    ctrl.skippedVersion = "";
    ctrl.appVersion = "0.104.0";
    ctrl.putTransient.mockClear();
    ctrl.dismissTransient.mockClear();
    ctrl.listeners = [];
    fetchMock = vi.fn().mockResolvedValue({ json: async () => ({ tag_name: "v0.104.1" }) });
    vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe("startSoftwareUpdateCheck", () => {
    it("shows a newer release as a built-in transient notification with a link to the release notes", async () => {
        const { RELEASES_API_URL } = await start();

        expect(fetchMock).toHaveBeenCalledWith(RELEASES_API_URL);
        expect(ctrl.putTransient).toHaveBeenCalledOnce();
        const [ id, input, producer ] = ctrl.putTransient.mock.calls[0];
        expect(id).toBe("trilium:software-update");
        expect(producer).toEqual({ kind: "built-in", name: "trilium:software-update" });
        expect(input).toMatchObject({
            title: `notifications.software-update-title {"version":"0.104.1"}`,
            handler: "trilium:software-update",
            actions: [
                { id: "release-notes", caption: "notifications.software-update-release-notes" },
                { id: "skip:0.104.1", caption: "notifications.software-update-skip" }
            ]
        });
    });

    it("shows nothing while the running version is the latest, or GitHub cannot be reached", async () => {
        ctrl.appVersion = "0.104.1";
        await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();

        vi.resetModules();
        ctrl.appVersion = "0.104.0";
        fetchMock.mockRejectedValue(new Error("offline"));
        await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();
        expect(ctrl.log.info).toHaveBeenCalledWith("Could not check for a newer release: Error: offline");
    });

    it("checks again on the interval and ends the notice once this instance is up to date", async () => {
        const { UPDATE_CHECK_INTERVAL } = await start();
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        ctrl.appVersion = "0.104.1";
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");
    });

    it("follows the option, here and by sync", async () => {
        ctrl.checkForUpdates = false;
        await start();
        expect(fetchMock).not.toHaveBeenCalled();

        changeOption("ENTITY_CHANGE_SYNCED", true);
        await vi.advanceTimersByTimeAsync(0);
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        changeOption("ENTITY_CHANGED", false);
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");
    });

    it("ignores the changes of other options and of other entities", async () => {
        await start();
        for (const event of [ "ENTITY_CHANGED", "ENTITY_CHANGE_SYNCED" ]) {
            for (const { name, listener } of ctrl.listeners) {
                if (name === event) {
                    const row = { name: "theme", value: "dark" };
                    listener({ entityName: "options", entity: row, entityRow: row });
                    listener({ entityName: "notes", entity: { name: "checkForUpdates" } });
                }
            }
        }
        await vi.advanceTimersByTimeAsync(0);
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(ctrl.dismissTransient).not.toHaveBeenCalled();
    });

    it("drops the result of a check that the option overtook", async () => {
        let answer: (value: unknown) => void = () => undefined;
        fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        await start();

        changeOption("ENTITY_CHANGED", false);
        answer({ json: async () => ({ tag_name: "v0.104.1" }) });
        await vi.advanceTimersByTimeAsync(0);
        expect(ctrl.putTransient).not.toHaveBeenCalled();
    });

    it("logs a notice that the notification service refuses to show or to end", async () => {
        ctrl.putTransient.mockImplementationOnce(() => { throw new Error("transient-limit"); });
        const { UPDATE_CHECK_INTERVAL } = await start();
        expect(ctrl.log.error).toHaveBeenCalledWith(
            "Could not show the notice of a newer release: Error: transient-limit");

        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.putTransient).toHaveBeenCalledTimes(2);
        ctrl.dismissTransient.mockImplementationOnce(() => { throw new Error("not-owner"); });
        changeOption("ENTITY_CHANGED", false);
        expect(ctrl.log.error).toHaveBeenCalledWith(
            "Could not end the notice of a newer release: Error: not-owner");
    });
});

describe("skippedSoftwareUpdateVersion", () => {
    it("hides a skipped release, here and by sync, and shows the next one", async () => {
        ctrl.skippedVersion = "0.104.1";
        const { UPDATE_CHECK_INTERVAL } = await start();
        expect(ctrl.putTransient).not.toHaveBeenCalled();

        emitOption("ENTITY_CHANGE_SYNCED", { name: "skippedSoftwareUpdateVersion", value: "" });
        expect(fetchMock).toHaveBeenCalledOnce();
        expect(ctrl.putTransient).toHaveBeenCalledOnce();

        emitOption("ENTITY_CHANGED", { name: "skippedSoftwareUpdateVersion", value: "0.104.1" });
        expect(ctrl.dismissTransient).toHaveBeenCalledWith("trilium:software-update", "ownerToken");

        fetchMock.mockResolvedValue({ json: async () => ({ tag_name: "v0.105.0" }) });
        await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL);
        expect(ctrl.putTransient).toHaveBeenCalledTimes(2);
        expect(ctrl.putTransient.mock.calls[1][1]).toMatchObject({
            title: `notifications.software-update-title {"version":"0.105.0"}`
        });
    });
});

describe("parseLatestVersion", () => {
    it("strips the tag prefix, and ignores payloads without a usable tag", async () => {
        const { parseLatestVersion } = await import("./software_update.js");
        expect(parseLatestVersion({ tag_name: "v0.104.1" })).toBe("0.104.1");
        expect(parseLatestVersion({ tag_name: "0.104.1" })).toBe("0.104.1");
        expect(parseLatestVersion({})).toBeUndefined();
        expect(parseLatestVersion(undefined)).toBeUndefined();
        expect(parseLatestVersion({ tag_name: 104 })).toBeUndefined();
    });
});
