import type { UserFont } from "@triliumnext/commons";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import * as i18n from "../../services/i18n";
import optionService from "../../services/options";
import { getConfig, initConfig } from "../../services/config";
import { getContext, initAsSystem } from "../../services/context";
import { getLog } from "../../services/log";
import { getSql } from "../../services/sql/index";
import sqlInit from "../../services/sql_init";
import userService from "../../services/user_service";
import { CoreApiTester } from "../../test/api_tester";

/**
 * Drives the shared core options routes through {@link CoreApiTester} (no
 * Express), so this spec runs under both the node and standalone (WASM) suites.
 */
let api: CoreApiTester;

function getOptionValue(name: string): string | null {
    return getSql().getValue<string | null>("SELECT value FROM options WHERE name = ?", [name]);
}

/** Forces the stored `syncServerHost` option, leaving every other option reading from the fixture. */
function mockSyncServerHost(syncServerHost: string) {
    const originalGetOption = optionService.getOption.bind(optionService);
    const originalGetOptionOrNull = optionService.getOptionOrNull.bind(optionService);
    vi.spyOn(optionService, "getOptionOrNull").mockImplementation((name) =>
        name === "syncServerHost" ? syncServerHost : originalGetOptionOrNull(name)
    );
    return vi.spyOn(optionService, "getOption").mockImplementation((name) =>
        name === "syncServerHost" ? syncServerHost : originalGetOption(name)
    );
}

/** Creates a file note carrying a `#customFont` label and returns its note ID. */
async function createFontNote(title: string): Promise<string> {
    const created = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
        body: { title, type: "file", mime: "font/woff2", content: "wOF2" }
    });
    const { noteId } = created.body.note;
    await api.put(`/api/notes/${noteId}/set-attribute`, {
        body: { type: "label", name: "customFont", value: "" }
    });
    return noteId;
}

/** Creates a code note carrying a `#run` label and returns its note ID. */
async function createCodeNote(title: string, mime: string): Promise<string> {
    const created = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
        body: { title, type: "code", mime, content: "api.log('hi');" }
    });
    const { noteId } = created.body.note;
    await api.put(`/api/notes/${noteId}/set-attribute`, {
        body: { type: "label", name: "run", value: "backendStartup" }
    });
    return noteId;
}

describe("Options API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("returns the allowed option map, isPasswordSet and skips read-only fields by default", async () => {
        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.status).toBe(200);
        // an allowed option is present
        expect(res.body.theme).toBeDefined();
        // a non-allowed option is omitted
        expect(res.body.passwordVerificationHash).toBeUndefined();
        // password is set in the demo fixture
        expect(res.body.isPasswordSet).toBe("true");
        // read-only branch not taken with the default (empty) config
        expect(res.body.databaseReadonly).toBeUndefined();
    });

    it("applies the read-only config branch", async () => {
        const original = getConfig();
        initConfig({ ...original, General: { ...original.General, readOnly: true } });
        try {
            const res = await api.get<Record<string, string>>("/api/options");
            expect(res.body.databaseReadonly).toBe("true");
            expect(res.body.autoReadonlySizeText).toBe("0");
            expect(res.body.autoReadonlySizeCode).toBe("0");
        } finally {
            initConfig(original);
        }
    });

    it("exposes the read-only security config flags", async () => {
        const original = getConfig();
        initConfig({
            ...original,
            Security: {
                ...original.Security,
                backendScriptingEnabled: true,
                sqlConsoleEnabled: true,
                allowLanAccess: true
            }
        });
        try {
            const res = await api.get<Record<string, string>>("/api/options");
            expect(res.body.backendScriptingEnabled).toBe("true");
            expect(res.body.sqlConsoleEnabled).toBe("true");
            expect(res.body.allowLanAccess).toBe("true");
        } finally {
            initConfig(original);
        }
    });

    describe("the effective sync server", () => {
        it("reports the normalized stored host, with credentials removed", async () => {
            mockSyncServerHost(" https://user:secret@sync.example.com//path/ ");

            const res = await api.get<Record<string, string>>("/api/options");
            expect(res.body.effectiveSyncServerHost).toBe("https://sync.example.com/path");
            expect(res.body.syncServerHostOverridden).toBe("false");
        });

        it("removes credentials from malformed and schemeless hosts, keeping the rest for diagnostics", async () => {
            const malformed = mockSyncServerHost("https://user:secret@host:99999");
            expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost)
                .toBe("https://host:99999");

            malformed.mockRestore();
            const schemeless = mockSyncServerHost("user:secret@sync.example.com");
            expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost)
                .toBe("sync.example.com");

            schemeless.mockRestore();
            mockSyncServerHost("not a URL");
            expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost)
                .toBe("not a URL");
        });

        it("keeps at signs that are not URL credentials", async () => {
            mockSyncServerHost("https://sync.example.com/path@name?recipient=user@example.com");

            const res = await api.get<Record<string, string>>("/api/options");
            expect(res.body.effectiveSyncServerHost)
                .toBe("https://sync.example.com/path@name?recipient=user@example.com");
        });

        it("is empty when no host is configured", async () => {
            const emptyHost = mockSyncServerHost("");
            expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost).toBe("");

            emptyHost.mockRestore();
            mockSyncServerHost("   ");
            expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost).toBe("");
        });

        it("prefers the config override over a stale or empty stored host, and flags it", async () => {
            const original = getConfig();
            initConfig({ ...original, Sync: { ...original.Sync, syncServerHost: "https://override.example.com/" } });
            try {
                const stale = mockSyncServerHost("https://stored.example.com");
                const overridden = await api.get<Record<string, string>>("/api/options");
                expect(overridden.body.effectiveSyncServerHost).toBe("https://override.example.com");
                expect(overridden.body.syncServerHostOverridden).toBe("true");

                stale.mockRestore();
                mockSyncServerHost("");
                expect((await api.get<Record<string, string>>("/api/options")).body.effectiveSyncServerHost)
                    .toBe("https://override.example.com");
            } finally {
                initConfig(original);
            }
        });

        it("is empty but still flagged when the config override disables sync", async () => {
            const original = getConfig();
            initConfig({ ...original, Sync: { ...original.Sync, syncServerHost: "disabled" } });
            try {
                mockSyncServerHost("https://stored.example.com");

                const res = await api.get<Record<string, string>>("/api/options");
                expect(res.body.effectiveSyncServerHost).toBe("");
                expect(res.body.syncServerHostOverridden).toBe("true");
            } finally {
                initConfig(original);
            }
        });
    });

    it("says whether the last sync of a device without a sync server did not finish", async () => {
        const getOptionMap = optionService.getOptionMap.bind(optionService);
        const withSyncIncomplete = (value: string) => vi.spyOn(optionService, "getOptionMap")
            .mockImplementation(() => ({ ...getOptionMap(), syncIncomplete: value }));

        mockSyncServerHost("");
        withSyncIncomplete("true");
        expect((await api.get<Record<string, string>>("/api/options")).body.isLastSyncUnfinished)
            .toBe("true");

        withSyncIncomplete("false");
        expect((await api.get<Record<string, string>>("/api/options")).body.isLastSyncUnfinished)
            .toBe("false");

        vi.restoreAllMocks();
        mockSyncServerHost("https://sync.example.com");
        withSyncIncomplete("true");
        expect((await api.get<Record<string, string>>("/api/options")).body.isLastSyncUnfinished)
            .toBe("false");
    });

    it.skipIf(typeof self !== "undefined")("turns sync off while there are several users", async () => {
        const read = async () => {
            const { body } = await api.get<Record<string, string>>("/api/options");
            return [ body.isSyncOffForSeveralUsers, body.effectiveSyncServerHost ];
        };
        mockSyncServerHost("https://sync.example.com");
        expect(await read()).toEqual([ "false", "https://sync.example.com" ]);

        const userId = initAsSystem(() => userService.createUser("sync-off", null, false));
        try {
            expect(await read()).toEqual([ "true", "" ]);
            const { body } = await api.post<{ success: boolean, message: string }>("/api/sync/now");
            expect(body.success).toBe(false);
            expect(body.message).toContain("several users");
        } finally {
            initAsSystem(() => userService.deleteUser(userId));
        }
        expect(await read()).toEqual([ "false", "https://sync.example.com" ]);
    });

    it("says whether the second factor is legacy", async () => {
        const getOptionMap = optionService.getOptionMap.bind(optionService);
        const withState = (secondFactorState: string) => vi.spyOn(optionService, "getOptionMap")
            .mockImplementation(() => ({ ...getOptionMap(), secondFactorState }));

        const cases = [ [ "legacy", "true" ], [ "blocked", "false" ], [ "", "false" ] ];
        for (const [ state, isLegacy ] of cases) {
            withState(state);
            const options = (await api.get<Record<string, string>>("/api/options")).body;
            expect(options.isSecondFactorLegacy).toBe(isLegacy);
            vi.restoreAllMocks();
        }
    });

    it("refuses to read or write an option before the database opens", async () => {
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        const before = getOptionValue("zoomFactor");

        expect((await api.get("/api/options")).status).toBe(400);
        expect((await api.put("/api/options/zoomFactor/1.5")).status).toBe(400);
        expect((await api.put("/api/options", { body: { zoomFactor: "1.5" } })).status).toBe(400);
        expect(getOptionValue("zoomFactor")).toBe(before);
    });

    it("flags backend scripts, ignoring #run labels on frontend scripts", async () => {
        expect((await api.get<Record<string, string>>("/api/options")).body.hasUserBackendScripts).toBe("false");

        // #run also appears on frontend scripts, so only the backend MIME type counts.
        await createCodeNote("Frontend script", "application/javascript;env=frontend");
        expect((await api.get<Record<string, string>>("/api/options")).body.hasUserBackendScripts).toBe("false");

        await createCodeNote("Backend script", "application/javascript;env=backend");
        expect((await api.get<Record<string, string>>("/api/options")).body.hasUserBackendScripts).toBe("true");
    });

    it("accepts write-only secrets but reports them only as a boolean flag", async () => {
        expect((await api.put("/api/options/openaiApiKey/sk-secret-value")).status).toBe(204);
        // openNoteContexts skips the logging branch entirely
        expect((await api.put("/api/options/openNoteContexts/%5B%5D")).status).toBe(204);

        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.body.openaiApiKey).toBeUndefined();
        expect(res.body.isOpenaiApiKeySet).toBe("true");
        // the other secret was never written
        expect(res.body.isAnthropicApiKeySet).toBe("false");
    });

    it("logs the name of an updated option but never its value", async () => {
        const info = vi.spyOn(getLog(), "info");
        const providers = JSON.stringify([{ id: "a", provider: "anthropic", apiKey: "sk-ant-leak" }]);

        expect((await api.put("/api/options", { body: { llmProviders: providers } })).status).toBe(204);
        expect((await api.put(`/api/options/syncProxy/${encodeURIComponent("http://u:pw-leak@proxy")}`)).status).toBe(204);

        const logged = info.mock.calls.map(([message]) => String(message));
        expect(logged.join("\n")).not.toMatch(/sk-ant-leak|pw-leak/);
        expect(logged).toContain("Updating option 'llmProviders'");
        expect(logged).toContain("Updating option 'syncProxy'");
    });

    it("updates a single allowed option via PUT /api/options/:name/:value", async () => {
        const res = await api.put("/api/options/zoomFactor/1.5");
        expect(res.status).toBe(204);
        expect(getOptionValue("zoomFactor")).toBe("1.5");
    });

    it("updates the options of reminders", async () => {
        const values = { reminderTimeZone: "Europe/Bucharest", reminderAllDayTime: "08:30" };
        expect((await api.put("/api/options", { body: values })).status).toBe(204);
        expect(Object.keys(values).map((name) => getOptionValue(name)))
            .toEqual(Object.values(values));
    });

    it("rejects a not-allowed single option with a ValidationError (400)", async () => {
        const res = await api.put("/api/options/passwordVerificationHash/hacked");
        expect(res.status).toBe(400);
    });

    it("refuses to let the security flags be written, and keeps them out of the database", async () => {
        // These two decide whether backend scripts and the SQL console run at all, and they come
        // from a file no route can reach: config.ini on a server, security.json in the desktop's
        // data directory, a locked OPFS file in standalone. Making either of them an option would
        // put the first behind the second — a script granted the SQL console could `UPDATE
        // options` its way to backend scripting, without the user being asked.
        for (const name of [ "backendScriptingEnabled", "sqlConsoleEnabled" ]) {
            expect((await api.put(`/api/options/${name}/true`)).status).toBe(400);
            // The map form rolls the whole batch back rather than validating up front, so this is
            // the 500 the surrounding tests describe — either way nothing is written.
            expect((await api.put("/api/options", { body: { [name]: "true" } })).status).toBe(500);
            // No row at all, which the two SQL providers report differently.
            expect(getOptionValue(name) ?? null).toBeNull();
        }

        // The route reports them from the config it was started with, so what a write would have
        // to reach is somewhere the API does not go.
        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.body.backendScriptingEnabled).toBe("false");
        expect(res.body.sqlConsoleEnabled).toBe("false");
    });

    it("refuses to write the desktop's backup folder, and still hands it to the page", async () => {
        // Only the desktop's main process writes it, from the folder picker: the folder decides
        // where backups go and which files the backup download serves.
        getContext().init(() => optionService.setOption("customDbBackupDir", "/home/user/backups"));

        expect((await api.put("/api/options/customDbBackupDir/%2F")).status).toBe(400);
        const batch = await api.put("/api/options", { body: { customDbBackupDir: "/" } });
        expect(batch.status).toBe(500);
        expect(getOptionValue("customDbBackupDir")).toBe("/home/user/backups");

        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.body.customDbBackupDir).toBe("/home/user/backups");
    });

    it("refuses to write backupEnableEncryption, which decides nothing", async () => {
        // A stored passphrase decides whether backups are encrypted; only the OS dialog clears it.
        const before = getOptionValue("backupEnableEncryption");

        expect((await api.put("/api/options/backupEnableEncryption/false")).status).toBe(400);
        const batch = await api.put("/api/options", { body: { backupEnableEncryption: "false" } });
        expect(batch.status).toBe(500);
        expect(getOptionValue("backupEnableEncryption")).toBe(before);
        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.body.backupEnableEncryption).toBeUndefined();
    });

    it("runs changeLanguage when updating the locale option", async () => {
        const changeLanguage = vi.spyOn(i18n, "changeLanguage").mockResolvedValue(undefined as never);
        const res = await api.put("/api/options/locale/de");
        expect(res.status).toBe(204);
        expect(changeLanguage).toHaveBeenCalledWith("de");
        expect(getOptionValue("locale")).toBe("de");
    });

    it("covers the isAllowed prefix/suffix branches", async () => {
        // starts with keyboardShortcuts, for an action that exists
        const shortcuts = encodeURIComponent("[\"Ctrl+Alt+7\"]");
        expect((await api.put(`/api/options/keyboardShortcutsFoo/${shortcuts}`)).status).toBe(400);
        expect((await api.put(`/api/options/keyboardShortcutsJumpToNote/${shortcuts}`)).status).toBe(204);
        // ends with Collapsed
        expect((await api.put("/api/options/somethingCollapsed/y")).status).toBe(204);
        // starts with hideArchivedNotes
        expect((await api.put("/api/options/hideArchivedNotes_main/true")).status).toBe(204);
        expect(getOptionValue("keyboardShortcutsJumpToNote")).toBe("[\"Ctrl+Alt+7\"]");
    });

    it("updates multiple options via PUT /api/options (map body)", async () => {
        const res = await api.put("/api/options", { body: { mainFontSize: "120", treeFontSize: "90" } });
        expect(res.status).toBe(204);
        expect(getOptionValue("mainFontSize")).toBe("120");
        expect(getOptionValue("treeFontSize")).toBe("90");
    });

    it("runs changeLanguage when the locale is present in the map body", async () => {
        const changeLanguage = vi.spyOn(i18n, "changeLanguage").mockResolvedValue(undefined as never);
        const res = await api.put("/api/options", { body: { locale: "fr" } });
        expect(res.status).toBe(204);
        expect(changeLanguage).toHaveBeenCalledWith("fr");
    });

    it("rolls back the batch and errors (500) when a not-allowed option is in the map body", async () => {
        const before = getOptionValue("mainFontSize");
        const res = await api.put("/api/options", {
            body: { mainFontSize: "200", passwordVerificationHash: "nope" }
        });
        expect(res.status).toBe(500);
        // earlier option in the same batch was rolled back
        expect(getOptionValue("mainFontSize")).toBe(before);
    });

    it("returns user themes, deriving the value from title when appTheme has no value", async () => {
        // theme with an explicit appTheme value
        const withValue = await api.post<{ note: { noteId: string } }>(
            "/api/notes/root/children?target=into",
            { body: { title: "Theme A", type: "text", content: "" } }
        );
        await api.put(`/api/notes/${withValue.body.note.noteId}/set-attribute`, {
            body: { type: "label", name: "appTheme", value: "my-theme" }
        });

        // theme with appTheme but no value -> derived from title
        const noValue = await api.post<{ note: { noteId: string } }>(
            "/api/notes/root/children?target=into",
            { body: { title: "Theme B!!", type: "text", content: "" } }
        );
        await api.put(`/api/notes/${noValue.body.note.noteId}/set-attribute`, {
            body: { type: "label", name: "appTheme", value: "" }
        });

        const res = await api.get<Array<{ val: string; title: string; noteId: string }>>(
            "/api/options/user-themes"
        );
        expect(res.status).toBe(200);
        const withValueEntry = res.body.find((t) => t.noteId === withValue.body.note.noteId);
        const noValueEntry = res.body.find((t) => t.noteId === noValue.body.note.noteId);
        expect(withValueEntry?.val).toBe("my-theme");
        // "Theme B!!" -> non-alphanumerics replaced with "-"
        expect(noValueEntry?.val).toBe("theme-b--");
    });

    it("returns each font note by id, named by its title", async () => {
        const noteId = await createFontNote("Iosevka");

        const res = await api.get<UserFont[]>("/api/options/user-fonts");
        expect(res.status).toBe(200);

        // The id an option points at, the name the picker offers it under, and the version the
        // request for its bytes carries.
        const entry = res.body.find((font) => font.noteId === noteId);
        expect(entry?.title).toBe("Iosevka");
        expect(entry?.blobId).toBeTruthy();
    });

    it("leaves out a font it cannot read and names one without a blob by an empty id", async () => {
        const lockedId = await createFontNote("Locked font");
        const blobless = becca.getNoteOrThrow(await createFontNote("Blobless font"));
        vi.spyOn(becca.getNoteOrThrow(lockedId), "isContentAvailable").mockReturnValue(false);
        const blobId = blobless.blobId;
        blobless.blobId = undefined;
        try {
            const res = await api.get<UserFont[]>("/api/options/user-fonts");
            expect(res.body.some((font) => font.noteId === lockedId)).toBe(false);
            expect(res.body.find((font) => font.noteId === blobless.noteId)?.blobId).toBe("");
        } finally {
            blobless.blobId = blobId;
        }
    });

    it("reports no password when none is set", async () => {
        const getOptionMap = optionService.getOptionMap.bind(optionService);
        vi.spyOn(optionService, "getOptionMap").mockImplementation(() => {
            const { passwordVerificationHash: _, ...rest } = getOptionMap();
            return rest as ReturnType<typeof getOptionMap>;
        });

        const res = await api.get<Record<string, string>>("/api/options");
        expect(res.body.isPasswordSet).toBe("false");
    });
});
