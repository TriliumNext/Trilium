import { cls, getLog, getSql, notifications, options } from "@triliumnext/core";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import fs from "fs";
import path from "path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The keyring writes its files for real, in a folder of its own.
vi.mock("../data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-keyring-index-"))
        }
    };
});

import config from "../config.js";
import dataDir from "../data_dir.js";
import { readKeyFile } from "./key_file.js";
import { createServerKeyring, raiseLockedNotice } from "./index.js";

const KEYRING_VARIABLES = [
    "TRILIUM_KEYRING_PASSWORD", "TRILIUM_KEYRING_PASSWORD_FILE", "TRILIUM_KEYRING_PROTECTOR"
];
let errors: string[];

beforeEach(() => {
    getSql().execute("DELETE FROM keyring");
    errors = [];
    vi.spyOn(getLog(), "error").mockImplementation((message: unknown) => {
        errors.push(String(message));
    });
    vi.spyOn(getLog(), "info").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    for (const name of KEYRING_VARIABLES) {
        delete process.env[name];
    }
    config.General.instanceName = "";
    for (const name of fs.readdirSync(dataDir.TRILIUM_DATA_DIR)) {
        fs.rmSync(path.join(dataDir.TRILIUM_DATA_DIR, name), { recursive: true, force: true });
    }
    cls.init(() => {
        for (const device of [ "server", "desktop" ]) {
            notifications.getNotificationService().dismissById(`trilium:keyring:locked:${device}`);
        }
    });
});

afterAll(() => fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true }));

function lockedNotice(device: string) {
    return notifications.getNotificationService().getById(`trilium:keyring:locked:${device}`);
}

describe("createServerKeyring", () => {
    it("opens in the data directory and learns the document of the open database", async () => {
        const keyring = createServerKeyring("server");
        await vi.waitFor(() => expect(keyring.getStatus().state).toBe("uninitialized"));

        await keyring.set("trilium:spec", "token", "value");
        expect((await readKeyFile(dataDir.TRILIUM_DATA_DIR)).kind).toBe("valid");
        expect(await keyring.get("trilium:spec", "token")).toBe("value");
        expect(lockedNotice("server")).toBeNull();
    });

    it("takes the password from the environment and removes it from there", async () => {
        process.env.TRILIUM_KEYRING_PASSWORD = "correct horse battery";
        const keyring = createServerKeyring("server");
        expect(process.env.TRILIUM_KEYRING_PASSWORD).toBeUndefined();
        await vi.waitFor(() => expect(keyring.getStatus().state).toBe("uninitialized"));

        await keyring.set("trilium:spec", "token", "value");
        const read = await readKeyFile(dataDir.TRILIUM_DATA_DIR);
        expect(read.kind === "valid" && read.file.protector).toBe("password");
    }, 20_000);

    it("raises one notification for a keyring that the environment locks", async () => {
        process.env.TRILIUM_KEYRING_PROTECTOR = "vault";
        const keyring = createServerKeyring("server");
        await vi.waitFor(() => expect(lockedNotice("server")).not.toBeNull());

        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "configuration" });
        expect(lockedNotice("server")).toMatchObject({
            producer: "trilium:keyring",
            category: "general",
            type: "standard",
            attentionLevel: "high",
            icon: "bx bx-lock-alt",
            title: "Stored secrets cannot be used",
            description: "The keyring of the server is locked, so webhooks and scripts that use "
                + "its secrets fail. The environment variables of the keyring contradict each "
                + "other. The Advanced options show the keyring.",
            link: "#root/_hidden/_options/_optionsAdvanced"
        });
    });

    it("logs a database whose document cannot be read", async () => {
        vi.spyOn(options, "getOption").mockImplementation(() => {
            throw new Error("Option 'documentId' doesn't exist");
        });
        createServerKeyring("server");
        await vi.waitFor(() => expect(errors).toContain(
            "The keyring could not be given the document of the database."));
    });
});

describe("raiseLockedNotice", () => {
    it("names the device, and the instance where it has a name", () => {
        config.General.instanceName = "Lab";
        raiseLockedNotice({ state: "locked", reason: "password-missing", installation: "I1",
            store: "sealed-table" }, "desktop");
        expect(lockedNotice("desktop")?.description).toBe("The keyring of the desktop app Lab is "
            + "locked, so webhooks and scripts that use its secrets fail. Its key is protected "
            + "by a password, and TRILIUM_KEYRING_PASSWORD is not set. The Advanced options "
            + "show the keyring.");

        raiseLockedNotice({ state: "locked", reason: "key-missing", installation: "I1",
            store: "sealed-table" }, "server");
        expect(lockedNotice("server")?.description)
            .toContain("The keyring of the server Lab is locked");
    });

    it("raises nothing for a keyring that is open, has no key yet, or waits for the setup", () => {
        const create = vi.spyOn(notifications.getNotificationService(), "create");
        for (const status of [
            { state: "unlocked" as const }, { state: "uninitialized" as const },
            { state: "locked" as const },
            { state: "locked" as const, reason: "no-document" as const }
        ]) {
            raiseLockedNotice({ ...status, installation: "I1", store: "sealed-table" }, "server");
        }
        expect(create).not.toHaveBeenCalled();
    });

    it("logs a refusal of the notification service by its code", () => {
        const create = vi.spyOn(notifications.getNotificationService(), "create")
            .mockImplementationOnce(() => {
                throw new NotificationError("full");
            })
            .mockImplementationOnce(() => {
                throw new Error("a message with a path");
            });
        const status = {
            state: "locked" as const, reason: "os-keyring" as const, installation: "I1",
            store: "sealed-table"
        };
        raiseLockedNotice(status, "desktop");
        raiseLockedNotice(status, "desktop");
        expect(create).toHaveBeenCalledTimes(2);
        expect(errors).toEqual([
            "Could not raise the notice of the locked keyring: full.",
            "Could not raise the notice of the locked keyring: internal."
        ]);
    });
});
