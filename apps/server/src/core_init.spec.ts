import fs from "fs";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    initializeCore: vi.fn(),
    recoverInterruptedRestore: vi.fn(),
    providerConstructed: vi.fn(),
    loadFromFile: vi.fn(),
    loadFromBuffer: vi.fn(),
    sendTransactionEntityChangesToAllClients: vi.fn(),
    recoverFromRollback: vi.fn(),
    setupMarker: { kind: "restore" },
    setupPlatform: { name: "server" },
    coreExtensions: { contentJobs: { run() {} }, search: { run() {} }, replicaSink: {} },
    applyPostInit: vi.fn(),
    keyring: { store: "sealed table" },
    createServerKeyring: vi.fn()
}));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    initializeCore: mocks.initializeCore,
    ws: { sendTransactionEntityChangesToAllClients: mocks.sendTransactionEntityChangesToAllClients },
    becca_loader: { recoverFromRollback: mocks.recoverFromRollback }
}));
vi.mock("./sql_provider.js", () => ({
    default: class {
        loadFromFile = mocks.loadFromFile;
        loadFromBuffer = mocks.loadFromBuffer;
        constructor() {
            mocks.providerConstructed();
        }
    }
}));
vi.mock("./services/core_extensions.js", () => ({
    createCoreExtensions: () => mocks.coreExtensions,
    applyPostInit: mocks.applyPostInit
}));
vi.mock("./services/database_restore.js", () => ({ recoverInterruptedRestore: mocks.recoverInterruptedRestore }));
vi.mock("./services/setup_marker.js", () => ({
    consumeSetupMarker: () => mocks.setupMarker,
    setupPlatform: mocks.setupPlatform
}));
vi.mock("./services/keyring/index.js", () => ({ createServerKeyring: mocks.createServerKeyring }));

import { initializeServerCore } from "./core_init.js";
import NodejsCryptoProvider from "./crypto_provider.js";
import NodejsInAppHelpProvider from "./in_app_help_provider.js";
import ServerLogService from "./log_provider.js";
import ServerPlatformProvider from "./platform_provider.js";
import config from "./services/config.js";
import dataDirs from "./services/data_dir.js";
import { serverZipExportProviderFactory } from "./services/export/zip/factory.js";
import { initializeTranslationsWithParams } from "./services/i18n.js";
import { serverImageProvider } from "./services/image_provider.js";
import { RESOURCE_DIR } from "./services/resource_dir.js";
import WebSocketMessagingProvider from "./services/ws_messaging_provider.js";

type CoreInitArgs = {
    dbConfig: {
        provider: unknown;
        isReadOnly: boolean;
        onTransactionCommit(): Promise<void>;
        onTransactionRollback(): Promise<void>;
    };
    log: ServerLogService;
    getDemoArchive(): Promise<Uint8Array>;
    [key: string]: unknown;
};

describe("initializeServerCore", () => {
    const originalIntegrationTest = process.env.TRILIUM_INTEGRATION_TEST;
    const originalReadOnly = config.General.readOnly;
    const readFileSync = fs.readFileSync;
    const documentBuffer = Buffer.from("document");
    const demoBuffer = Buffer.from("demo");

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.createServerKeyring.mockReturnValue(mocks.keyring);
        vi.spyOn(fs, "readFileSync").mockImplementation(((file: fs.PathOrFileDescriptor, options?: unknown) => {
            if (file === dataDirs.DOCUMENT_PATH) {
                return documentBuffer;
            }
            if (file === path.join(RESOURCE_DIR, "db", "demo.zip")) {
                return demoBuffer;
            }
            return readFileSync(file, options as BufferEncoding);
        }) as typeof fs.readFileSync);
    });

    afterEach(() => {
        if (originalIntegrationTest === undefined) {
            delete process.env.TRILIUM_INTEGRATION_TEST;
        } else {
            process.env.TRILIUM_INTEGRATION_TEST = originalIntegrationTest;
        }
        config.General.readOnly = originalReadOnly;
        vi.restoreAllMocks();
    });

    async function initialize() {
        await initializeServerCore();
        expect(mocks.initializeCore).toHaveBeenCalledOnce();
        return mocks.initializeCore.mock.calls[0][0] as CoreInitArgs;
    }

    it("recovers an interrupted restore, then hands core an in-memory copy and every Node provider", async () => {
        process.env.TRILIUM_INTEGRATION_TEST = "memory";
        config.General.readOnly = false;

        const args = await initialize();

        expect(mocks.recoverInterruptedRestore.mock.invocationCallOrder[0])
            .toBeLessThan(mocks.providerConstructed.mock.invocationCallOrder[0]);
        expect(mocks.loadFromBuffer).toHaveBeenCalledExactlyOnceWith(documentBuffer);
        expect(mocks.loadFromFile).not.toHaveBeenCalled();

        expect(args.dbConfig.isReadOnly).toBe(false);
        expect(args.log).toBeInstanceOf(ServerLogService);
        expect(args.crypto).toBeInstanceOf(NodejsCryptoProvider);
        expect(args.messaging).toBeInstanceOf(WebSocketMessagingProvider);
        expect(args.platform).toBeInstanceOf(ServerPlatformProvider);
        expect(args.inAppHelp).toBeInstanceOf(NodejsInAppHelpProvider);
        expect(args.schema).toEqual(expect.stringContaining("CREATE TABLE"));
        expect(mocks.createServerKeyring).toHaveBeenCalledExactlyOnceWith("server");
        expect(args).toMatchObject({
            config,
            keyring: mocks.keyring,
            zipExportProviderFactory: serverZipExportProviderFactory,
            translations: initializeTranslationsWithParams,
            image: serverImageProvider,
            setupMarker: mocks.setupMarker,
            setupPlatform: mocks.setupPlatform,
            extraAppInfo: {
                nodeVersion: process.version,
                dataDirectory: path.resolve(dataDirs.TRILIUM_DATA_DIR)
            }
        });
        expect(await args.getDemoArchive()).toBe(demoBuffer);
    });

    it("opens the database file itself outside integration tests, honouring read-only mode", async () => {
        delete process.env.TRILIUM_INTEGRATION_TEST;
        config.General.readOnly = true;

        const args = await initialize();

        expect(mocks.loadFromFile).toHaveBeenCalledExactlyOnceWith(dataDirs.DOCUMENT_PATH, true);
        expect(mocks.loadFromBuffer).not.toHaveBeenCalled();
        expect(args.dbConfig.isReadOnly).toBe(true);
    });

    it("sends the changes of a commit and recovers from a rollback at once", async () => {
        const args = await initialize();

        void args.dbConfig.onTransactionCommit();
        expect(mocks.sendTransactionEntityChangesToAllClients).toHaveBeenCalledOnce();
        void args.dbConfig.onTransactionRollback();
        expect(mocks.recoverFromRollback).toHaveBeenCalledExactlyOnceWith();

        // Core calls the hooks inside its transaction, where an error of a hook must not throw.
        const failure = new Error("The socket is closed.");
        mocks.sendTransactionEntityChangesToAllClients.mockImplementationOnce(() => {
            throw failure;
        });
        await expect(args.dbConfig.onTransactionCommit()).rejects.toBe(failure);
    });

    it("hands core the content-job executor and the search replica, then applies them", async () => {
        const args = await initialize();

        expect(args.contentJobs).toBe(mocks.coreExtensions.contentJobs);
        expect(args.search).toBe(mocks.coreExtensions.search);
        expect(mocks.applyPostInit).toHaveBeenCalledExactlyOnceWith(mocks.coreExtensions);
        expect(mocks.initializeCore.mock.invocationCallOrder[0])
            .toBeLessThan(mocks.applyPostInit.mock.invocationCallOrder[0]);
    });
});
