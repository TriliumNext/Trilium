import { becca_loader, getLog, initializeCore, options, sql_init, ws } from "@triliumnext/core";
import ServerBackupService from "@triliumnext/server/src/backup_provider.js";
import AsyncLocalStorageExecutionContext from "@triliumnext/server/src/cls_provider.js";
import { loadCoreSchema } from "@triliumnext/server/src/core_assets.js";
import NodejsCryptoProvider from "@triliumnext/server/src/crypto_provider.js";
import NodejsInAppHelpProvider from "@triliumnext/server/src/in_app_help_provider.js";
import ServerLogService from "@triliumnext/server/src/log_provider.js";
import config from "@triliumnext/server/src/services/config.js";
import { applyPostInit, createCoreExtensions, shutdownWorkers } from "@triliumnext/server/src/services/core_extensions.js";
import { recoverInterruptedRestore } from "@triliumnext/server/src/services/database_restore.js";
import dataDirs from "@triliumnext/server/src/services/data_dir.js";
import { registerNativeAuthority } from "@triliumnext/server/src/services/keyring/confirmations.js";
import { createServerKeyring } from "@triliumnext/server/src/services/keyring/index.js";
import { registerLoopbackFlow } from "@triliumnext/server/src/services/oauth/loopback.js";
import port from "@triliumnext/server/src/services/port.js";
import { consumeSetupMarker, setupPlatform } from "@triliumnext/server/src/services/setup_marker.js";
import { RESOURCE_DIR } from "@triliumnext/server/src/services/resource_dir.js";
import { setWorkerSpawner } from "@triliumnext/server/src/services/workers/worker_host.js";
import WebSocketMessagingProvider from "@triliumnext/server/src/services/ws_messaging_provider.js";
import BetterSqlite3Provider from "@triliumnext/server/src/sql_provider.js";
import NodejsZipProvider from "@triliumnext/server/src/zip_provider.js";
import { spawn } from "child_process";
import { app, BrowserWindow,globalShortcut } from "electron";
import electronDebug from "electron-debug";
import electronDl from "electron-dl";
import type { Application } from "express";
import fs from "fs";
import { t } from "i18next";
import path, { join, resolve } from "path";

import { deferred, LOCALES } from "../../../packages/commons/src";
import { PRODUCT_NAME } from "./app-info";
import CompositeMessagingProvider from "./composite_messaging_provider";
import IpcMessagingProvider from "./ipc_messaging_provider";
import DesktopPlatformProvider from "./platform_provider";
import { registerTriliumAppScheme, setupTriliumAppProtocol } from "./protocol";
import { registerAppLinkScheme, setupAppLinks, unregisterAppLinkScheme } from "./services/app_links";
import { applyLaunchOnStartup, setupAutoLaunch, wasLaunchedHidden } from "./services/auto_launch";
import { setupBackupLocationHandlers } from "./services/backup_location";
import { setupCustomDictionary } from "./services/custom_dictionary";
import { setupReferer } from "./services/referer";
import { setupDialogHandlers } from "./services/dialog";
import { setupExportHandlers } from "./services/export";
import { setupImportHandlers } from "./services/import";
import {
    adoptBackupPassphrase,
    getBackupPassphrase,
    isPassphraseSet,
    registerBackupPassphraseIpcHandlers
} from "./services/backup_passphrase";
import { authorizeViaLoopback } from "./services/loopback_oauth";
import { setupOneNoteHandlers } from "./services/onenote";
import { createNativeAuthority } from "./services/keyring_authority";
import { osKeyProtector } from "./services/os_keyring";
import { setupPrintingHandlers } from "./services/printing";
import ElectronRequestProvider, { setupResourceDownloads } from "./services/request";
import { setupRestoreHandlers } from "./services/restore";
import { getSecuritySettings, registerSecurityIpcHandlers } from "./services/security_settings";
import { setupShellHandlers } from "./services/shell";
import { markStartupMetric, setupStartupMetricsIpc } from "./services/startup_metrics";
import { setupSystemNotifications } from "./services/system_notifications/channel";
import { setupTranscriptionHandlers } from "./services/transcription";
import { setupSystemTray } from "./services/tray";
import windowService, { setupWindowing } from "./services/window";
import { utilityProcessSpawner } from "./services/worker_spawner";

export async function main() {
    markStartupMetric("main-process-start");

    // Ignore EPIPE errors on stdout/stderr — these occur when the parent process
    // pipe breaks (e.g. after system suspend with Snap packaging).
    for (const stream of [process.stdout, process.stderr]) {
        stream?.on("error", (err: NodeJS.ErrnoException) => {
            if (err.code !== "EPIPE") {
                throw err;
            }
        });
    }

    registerTriliumAppScheme();

    const userDataPath = getUserData();
    app.setPath("userData", userDataPath);

    // Resolved once initializeCore() has finished — the DB is open and options
    // and translations are readable. That is all window creation needs, so it
    // (not full server startup) gates onReady(): the renderer spins up
    // concurrently with the Express app being built.
    const coreInitializedPromise = deferred<void>();

    // Resolved with the Express app once the server has finished building. The
    // trilium-app:// protocol handler awaits this per request, so renderer
    // requests that arrive before the server is up simply wait.
    const expressAppPromise = deferred<Application>();
    setupTriliumAppProtocol(expressAppPromise);

    // Prevent Trilium starting twice on first install and on uninstall for the Windows installer.
    if (handleSquirrelEvent()) {
        process.exit(0);
    }

    // Adds debug features like hotkeys for triggering dev tools and reload.
    // `showDevTools: false` prevents DevTools from auto-opening on every window
    // in dev mode — the hotkeys (F12, Ctrl/Cmd+R) remain available.
    electronDebug({ showDevTools: false });
    electronDl({ saveAs: true });

    // needed for excalidraw export https://github.com/zadam/trilium/issues/4271
    app.commandLine.appendSwitch("enable-experimental-web-platform-features");

    // In dev mode, disable Chromium's HTTP cache so stale assets cached from a
    // previous production run (which served `max-age: 1y` headers) don't shadow
    // freshly built dev output. Must be set before the app's `ready` event.
    if (process.env.TRILIUM_ENV === "dev") {
        app.commandLine.appendSwitch("disable-http-cache");
    }

    if (process.platform === "linux") {
        app.setName(PRODUCT_NAME);

        // Electron 36 crashes with "Using GTK 2/3 and GTK 4 in the same process is not supported" on some distributions.
        // See https://github.com/electron/electron/issues/46538 for more info.
        app.commandLine.appendSwitch("gtk-version", "3");

        // Enable global shortcuts in Flatpak
        // the app runs in a Wayland session.
        const features = [ "GlobalShortcutsPortal" ];
        // The Flatpak sandbox has no access to the Secret Service, so `safeStorage` encrypts
        // with the per-app key of the Secret portal. Data encrypted this way needs the flag
        // kept on.
        if (process.env.FLATPAK_ID) {
            features.push("SecretPortalKeyProviderUseForEncryption");

            // On GNOME, Chromium passes the tray icon as a file under TMPDIR, read at each write.
            // The sandbox's /tmp is private; this directory has the same path on the host.
            if (process.env.XDG_RUNTIME_DIR) {
                process.env.TMPDIR = join(process.env.XDG_RUNTIME_DIR, "app", process.env.FLATPAK_ID);
            }
        }
        app.commandLine.appendSwitch("enable-features", features.join(","));
    }

    // Quit when all windows are closed, except on macOS. There, it's common
    // for applications and their menu bar to stay active until the user quits
    // explicitly with Cmd + Q.
    app.on("window-all-closed", () => {
        if (process.platform !== "darwin") {
            app.quit();
        }
    });

    app.on("ready", async () => {
        markStartupMetric("electron-ready");
        await coreInitializedPromise;
        console.log("Starting Electron...");
        await onReady();
    });

    setupWindowing();
    setupSystemTray();
    setupAutoLaunch();
    setupAppLinks();
    setupCustomDictionary();
    setupShellHandlers();
    setupOneNoteHandlers();
    registerLoopbackFlow(authorizeViaLoopback);
    setupPrintingHandlers();
    setupExportHandlers();
    setupImportHandlers();
    setupRestoreHandlers();
    setupDialogHandlers();
    registerSecurityIpcHandlers();
    registerBackupPassphraseIpcHandlers();
    setupBackupLocationHandlers();
    setupStartupMetricsIpc();
    setupResourceDownloads();
    setupTranscriptionHandlers();
    setupSystemNotifications();

    app.on("will-quit", () => {
        globalShortcut.unregisterAll();
        shutdownWorkers();
    });

    app.on("second-instance", (event, commandLine) => {
        if (commandLine.includes("--new-window")) {
            windowService.createExtraWindow("");
        } else {
            // A window that started hidden has no focus history, so use the main window.
            const targetWindow = windowService.getLastFocusedWindow()
                ?? windowService.getMainWindow();
            if (targetWindow) {
                windowService.showAndFocusWindow(targetWindow);
            }
        }
    });

    // await initializeTranslations();

    // Synchronous: `app` and `config`/`dataDirs` are all statically imported, so nothing
    // between the top of main() and the database open below awaits. That keeps the whole
    // prologue — including the pre-`ready` Chromium switches — running before Electron can
    // emit `ready`, while still letting us open the database and read options from it first.
    const isPrimaryInstance = app.requestSingleInstanceLock();
    if (!isPrimaryInstance) {
        // Deliberately not localized: this guard runs before the database is
        // opened and initializeCore() wires up i18next, so t() would always
        // return undefined here (which is why a second launch used to print a
        // bare "undefined"). Opening the DB just to translate a diagnostic line
        // that a second, immediately-exiting instance emits would defeat the
        // point of bailing out early. The already-running window is focused via
        // the `second-instance` handler registered above.
        console.info("There's already an instance running, focusing that instance instead.");
        process.exit(0);
    }

    // this is to disable electron warning spam in the dev console (local development only)
    process.env["ELECTRON_DISABLE_SECURITY_WARNINGS"] = "true";

    // Override scripting config from security.json (lives outside the DB for tamper resistance)
    const securitySettings = getSecuritySettings();
    if (securitySettings.backendScriptingEnabled !== undefined) {
        config.Security.backendScriptingEnabled = securitySettings.backendScriptingEnabled;
    }
    if (securitySettings.sqlConsoleEnabled !== undefined) {
        config.Security.sqlConsoleEnabled = securitySettings.sqlConsoleEnabled;
    }
    // Applied before the server (and host.ts) load below, so getHost() picks up
    // the desktop LAN-access choice on this boot.
    if (securitySettings.allowLanAccess !== undefined) {
        config.Security.allowLanAccess = securitySettings.allowLanAccess;
    }

    // Before the database is opened: undoes a restore that was interrupted partway through
    // exchanging the files, so the app starts on a whole database rather than on neither.
    recoverInterruptedRestore();

    const dbProvider = new BetterSqlite3Provider();
    dbProvider.loadFromFile(dataDirs.DOCUMENT_PATH, config.General.readOnly);
    markStartupMetric("database-opened");

    // These Chromium switches must be applied before `ready`; the prologue above is
    // await-free, so `ready` cannot have fired yet. Their option values are read straight
    // from the provider we just opened (and reuse for the whole app below) because the core
    // options service isn't wired up until initializeCore() runs — reading via
    // options.getOptionOrNull() here would always return null (#10559).
    app.commandLine.appendSwitch("lang", getElectronLocale(dbProvider));
    if (readDbOption(dbProvider, "smoothScrollEnabled") === "false") {
        app.commandLine.appendSwitch("disable-smooth-scrolling");
    }
    // Lets users work around GPU driver incompatibilities that render a blank window
    // (see #10572) without having to pass --disable-gpu on the command line. Like the
    // switch above, this must run before `ready`.
    if (readDbOption(dbProvider, "hardwareAccelerationEnabled") === "false") {
        app.disableHardwareAcceleration();
    }

    // The IPC provider just registers an `ipcMain.on` listener; no TCP socket
    // or session parser needed, so we can init it here (before startTriliumServer).
    // It's the messaging channel to the trusted renderer window(s).
    const ipcMessaging = new IpcMessagingProvider();
    ipcMessaging.init();

    // Browser clients (accessing the desktop's HTTP listener directly) can't use the
    // IPC channel, so they need a WebSocket endpoint for live updates. We only expose
    // one when the user has opted into LAN/network access (`allowLanAccess`, already
    // applied to config above) — otherwise the renderer's IPC channel is the sole
    // transport and no WS port is bound. When enabled, the composite serves both: IPC
    // for the renderer and WS for browsers. www.ts attaches the WS server (it owns the
    // http.Server + session parser) via attachToHttpServer().
    const messaging = config.Security.allowLanAccess
        ? new CompositeMessagingProvider(ipcMessaging, new WebSocketMessagingProvider())
        : ipcMessaging;

    // A packaged build has the RunAsNode fuse off, so child_process.fork cannot start workers.
    // A utility process can only start once the app is ready.
    setWorkerSpawner(utilityProcessSpawner, app.whenReady());
    const extensions = createCoreExtensions();

    // The window of the main process confirms the approvals and the resets of the keyring.
    registerNativeAuthority(createNativeAuthority());

    await initializeCore({
        dbConfig: {
            provider: dbProvider,
            isReadOnly: config.General.readOnly,
            async onTransactionCommit() {
                ws.sendTransactionEntityChangesToAllClients();
            },
            async onTransactionRollback() {
                becca_loader.recoverFromRollback();
            }
        },
        crypto: new NodejsCryptoProvider(),
        zip: new NodejsZipProvider(),
        zipExportProviderFactory: (await import("@triliumnext/server/src/services/export/zip/factory.js")).serverZipExportProviderFactory,
        request: new ElectronRequestProvider(),
        executionContext: new AsyncLocalStorageExecutionContext(),
        messaging,
        schema: loadCoreSchema(),
        platform: new DesktopPlatformProvider(),
        translations: (await import("@triliumnext/server/src/services/i18n.js")).initializeTranslationsWithParams,
        // demo.zip is a server-owned asset; src/assets is copied to dist/assets
        // by the build script, so the same RESOURCE_DIR-relative path works in
        // both source and bundled-production modes.
        getDemoArchive: async () => fs.readFileSync(path.join(RESOURCE_DIR, "db", "demo.zip")),
        inAppHelp: new NodejsInAppHelpProvider(),
        log: new ServerLogService(),
        // Only the desktop lets the user pick where backups go; the server uses TRILIUM_BACKUP_DIR.
        backup: new ServerBackupService(
            options,
            {
                allowCustomDirectory: true,
                getPassphrase: getBackupPassphrase,
                isPassphraseStored: isPassphraseSet,
                setPassphrase: adoptBackupPassphrase
            }
        ),
        image: (await import("@triliumnext/server/src/services/image_provider.js")).serverImageProvider,
        config,
        keyring: createServerKeyring("desktop", osKeyProtector),
        // Read before core exists, because what it says is whether to open the database at all: a
        // relaunch asked for by the app itself comes back here and goes to the setup window instead.
        setupMarker: consumeSetupMarker(),
        setupPlatform,
        contentJobs: extensions.contentJobs,
        search: extensions.search,
        extraAppInfo: {
            nodeVersion: process.version,
            dataDirectory: path.resolve(dataDirs.TRILIUM_DATA_DIR)
        }
    });
    applyPostInit(extensions);
    markStartupMetric("core-initialized");
    coreInitializedPromise.resolve();

    try {
        const startTriliumServer = (await import("@triliumnext/server/src/www.js")).default;
        const expressApp = await startTriliumServer();
        markStartupMetric("server-started");

        expressAppPromise.resolve(expressApp);
    } catch (err) {
        // The window may already be up and loading trilium-app:// — fail its
        // requests with a 500 instead of leaving them awaiting a server that
        // will never come up. The no-op catch marks the deferred itself as
        // handled (each protocol request awaits it separately).
        expressAppPromise.reject(err instanceof Error ? err : new Error(String(err)));
        expressAppPromise.catch(() => {});
        throw err;
    }
}

/**
 * Reads a single option value from an already-open database provider, synchronously.
 *
 * Needed for the handful of settings consulted before `app.ready` (e.g. the
 * `--disable-smooth-scrolling` Chromium switch): at that point initializeCore() has not
 * run and the core options service is not wired up, so options.getOptionOrNull() always
 * returns null — which silently dropped a persisted "false" (#10559). Returns null (the
 * safe default) when the database has no schema yet, e.g. on the very first run.
 */
function readDbOption(provider: BetterSqlite3Provider, name: string): string | null {
    try {
        const value = provider.prepare("SELECT value FROM options WHERE name = ?").pluck().get(name);
        return typeof value === "string" ? value : null;
    } catch {
        return null;
    }
}

/**
 * Handles the `--squirrel-*` argument the Squirrel.Windows installer launches the app with: on
 * install, update or uninstall, `Update.exe` (one directory above the versioned app directory)
 * creates or removes the shortcuts. Returns `true` when the app was launched for such an event and
 * must exit instead of starting.
 */
function handleSquirrelEvent() {
    if (process.platform !== "win32") {
        return false;
    }

    const target = path.basename(process.execPath);
    const actions: Record<string, string | null> = {
        "--squirrel-install": `--createShortcut=${target}`,
        "--squirrel-updated": `--createShortcut=${target}`,
        "--squirrel-uninstall": `--removeShortcut=${target}`,
        "--squirrel-obsolete": null
    };
    const action = actions[process.argv[1] ?? ""];
    if (action === undefined) {
        return false;
    }

    if (process.argv[1] === "--squirrel-uninstall") {
        unregisterAppLinkScheme();
    }

    if (action) {
        const updateExe = path.resolve(path.dirname(process.execPath), "..", "Update.exe");
        spawn(updateExe, [ action ], { detached: true });
    }
    return true;
}

/**
 * Returns a unique user data directory for Electron so that single instance locks between legitimately different instances such as different port or data directory can still act independently, but we are focusing the main window otherwise.
 *
 * When running in portable mode, set TRILIUM_ELECTRON_DATA_DIR (e.g. via the trilium-portable script)
 * so that no Electron files are written to the system's roaming profile (e.g. %APPDATA% on Windows).
 */
export function getUserData() {
    if (process.env.TRILIUM_ELECTRON_DATA_DIR) {
        return resolve(process.env.TRILIUM_ELECTRON_DATA_DIR);
    }

    return join(app.getPath("appData"), `${app.getName()}-${port}`);
}

async function onReady() {
    //    app.setAppUserModelId('com.github.zadam.trilium');

    // Supply a valid Referer for embed providers (e.g. YouTube) that reject the
    // custom `trilium-app://` origin. We use the desktop's local server origin —
    // the same value the working browser client sends. Registered on the shared
    // default session before any window is created.
    setupReferer(`http://localhost:${port}/`);
    registerAppLinkScheme();

    // if db is not initialized -> setup process
    // if db is initialized, then we need to wait until the migration process is finished
    if (sql_init.isDbInitialized()) {
        await sql_init.dbReady;

        // Open minimized to the tray only when launched at login with the option
        // on (never on a manual launch, which expects a window) and the tray is
        // available to summon it from.
        const startHidden = wasLaunchedHidden() && !options.getOptionBool("disableTray");
        await windowService.createMainWindow(startHidden);

        // Repair the OS autostart entry so it matches the stored option (it can
        // drift if the user toggled it elsewhere). Options are loaded now that the
        // DB is ready.
        applyLaunchOnStartup();

        if (process.platform === "darwin") {
            app.on("activate", async () => {
                if (BrowserWindow.getAllWindows().length === 0) {
                    await windowService.createMainWindow();
                } else {
                    // Close-to-tray, or hide-on-autostart, may have left a hidden
                    // window that was never focused, so fall back to the main window
                    // to reveal it on a dock-icon click.
                    const win = windowService.getLastFocusedWindow() ?? windowService.getMainWindow();
                    if (win) {
                        windowService.showAndFocusWindow(win);
                    }
                }
            });
        }
    } else {
        getLog().banner(t("sql_init.db_not_initialized_desktop"));
        await windowService.createSetupWindow();
    }

    await windowService.registerGlobalShortcuts();
}

export function getElectronLocale(provider: BetterSqlite3Provider) {
    const uiLocale = readDbOption(provider, "locale");
    const formattingLocale = readDbOption(provider, "formattingLocale");
    const correspondingLocale = LOCALES.find(l => l.id === uiLocale);

    // For RTL, we have to force the UI locale to align the window buttons properly.
    if (formattingLocale && !correspondingLocale?.rtl) return formattingLocale;

    return uiLocale || "en";
}

/* v8 ignore next 3 -- auto-start guard; unit tests import and invoke main() explicitly */
if (process.env.TRILIUM_UNIT_TEST !== "1") {
    main();
}
