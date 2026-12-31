// =============================================================================
// ERROR HANDLERS FIRST - No static imports above this!
// ES modules hoist static imports, so they execute BEFORE any code runs.
// We use dynamic imports below to ensure error handlers are registered first.
// =============================================================================

/**
 * Set once the worker has finished starting up, which is what decides an escaped
 * error's cost.
 *
 * Before it, an error means the application never came up — an unreadable database,
 * a failed migration — and the page has nothing to show but the overlay saying so.
 * After it, the worker is serving requests and the error belongs to one background
 * task: an LLM completion, a sync tick, a timer. Blanking the screen and failing
 * every request in flight over that costs the user their session for something that
 * is usually inconsequential to it, so those are reported and the worker carries on.
 *
 * The server draws the same line for the same reason, in `process_errors.ts`.
 */
let workerStarted = false;

/**
 * Report an error nothing else caught, as fatal or as an aside depending on
 * {@link workerStarted}. Deliberately free of imports: this runs before any module
 * has loaded, which is exactly when the fatal case happens.
 */
function reportEscapedError(label: string, message: string, stack?: string) {
    console.error(`[Worker] ${label}: ${message}`, stack);
    try {
        self.postMessage(workerStarted
            // The same destination as the server's process-level safety net: a
            // notification naming the failure, with the stack behind a details
            // step. The client renders it from `unhandled-error` either way.
            ? { type: "WS_MESSAGE", message: { type: "unhandled-error", message, stack } }
            : { type: "WORKER_ERROR", error: { message, stack } });
    } catch (e) {
        console.error(`[Worker] Failed to report ${label.toLowerCase()}:`, e);
    }
}

/**
 * Tell the page which startup step the worker has reached, so the splash's progress bar can
 * advance. Import-free for the same reason as {@link reportEscapedError}: the first of these
 * fires before any module has loaded. Ids match `STANDALONE_STARTUP_PHASES` in main.ts.
 */
function reportStartupPhase(phase: string) {
    self.postMessage({ type: "STARTUP_PROGRESS", phase });
}

self.addEventListener("error", (event) => {
    reportEscapedError(
        "Uncaught error",
        `${event.message}\n  at ${event.filename}:${event.lineno}:${event.colno}`,
        event.error?.stack || new Error().stack
    );
});

self.onunhandledrejection = (event) => {
    const reason = event.reason;
    reportEscapedError(
        "Unhandled rejection",
        String(reason?.message || reason),
        reason?.stack || new Error().stack
    );
};

console.log("[Worker] Error handlers installed, loading modules...");

// =============================================================================
// TYPE-ONLY IMPORTS (erased at runtime, safe as static imports)
// =============================================================================
import type { BrowserRouter } from './lightweight/browser_router';
import type { StandaloneRestoreProgress, StandaloneRestoreResult } from "@triliumnext/commons";

// Nothing that opens a database or a backup is imported statically: both reach for the backup
// container and the whole of core, and evaluating those at worker startup is what kept the iOS
// worker from booting. Every use below loads its module when it is actually needed.

// Build-time constant injected by Vite (see `define` in vite.config.mts).
declare const __TRILIUM_INTEGRATION_TEST__: string;

// =============================================================================
// MODULE STATE (populated by dynamic imports)
// =============================================================================
let WorkerMessagingProvider: typeof import('./lightweight/messaging_provider').default;
let BrowserExecutionContext: typeof import('./lightweight/cls_provider').default;
let BrowserCryptoProvider: typeof import('./lightweight/crypto_provider').default;
let BrowserZipProvider: typeof import('./lightweight/zip_provider').default;
let FetchRequestProvider: typeof import('./lightweight/request_provider').default;
let BridgedRequestProvider: typeof import('./lightweight/bridged_request_provider').default;
let StandalonePlatformProvider: typeof import('./lightweight/platform_provider').default;
let StandaloneLogService: typeof import('./lightweight/log_provider').default;
let StandaloneBackupService: typeof import('./lightweight/backup_provider').default;
let removeBackupLeftovers: typeof import('./lightweight/backup_provider').removeBackupLeftovers;
let StandaloneInAppHelpProvider: typeof import('./lightweight/in_app_help_provider').default;
let inAppHelpProvider: InstanceType<typeof import('./lightweight/in_app_help_provider').default>;
let inAppHelpLoaded: Promise<void> | null = null;
let translationProvider: typeof import('./lightweight/translation_provider').default;
let createConfiguredRouter: typeof import('./lightweight/browser_routes').createConfiguredRouter;
let createEarlyBootstrapRouter: typeof import('./lightweight/browser_routes').createEarlyBootstrapRouter;
let standaloneZipExportProviderFactory: typeof import('./lightweight/zip_export_provider_factory').standaloneZipExportProviderFactory;
let standaloneImageProvider: typeof import('./services/image_provider').standaloneImageProvider;
let setupMarkerModule: typeof import('./lightweight/setup_marker');
let databaseSchema: string;

// Instance state
let sqlProvider: InstanceType<typeof import('./lightweight/sql_provider').default> | null = null;
let messagingProvider: InstanceType<typeof WorkerMessagingProvider> | null = null;

/** Holds the lock on `security.json` for as long as this worker lives, and is its only writer. */
let securityStore: import('./lightweight/security_settings').SecuritySettingsStore | null = null;

/**
 * The page's end of that channel, taken from the INIT message. Module scope is what makes it
 * trustworthy: backend scripts run through `eval()` in this worker's realm, which reaches its
 * globals, `self.onmessage` among them, but no module's bindings.
 */
let securityPort: MessagePort | null = null;

// Core module, router, and initialization state
let coreModule: typeof import("@triliumnext/core") | null = null;
let router: BrowserRouter | null = null;
let initPromise: Promise<void> | null = null;
let initError: Error | null = null;
let queryString = "";
let workerEnv: Record<string, string> = {};
let useNativeHttp = false;

/**
 * Verify that a buffer contains a valid SQLite database by checking the
 * 16-byte magic string "SQLite format 3\0".
 */
function assertSqliteMagic(buffer: Uint8Array, source: string): void {
    const magic = new TextDecoder().decode(buffer.subarray(0, 15));
    if (magic !== "SQLite format 3") {
        throw new Error(
            `${source} is not a SQLite database ` +
            `(got ${buffer.byteLength} bytes starting with "${magic}"). ` +
            `The file is likely missing and the SPA fallback is returning index.html.`
        );
    }
}

/**
 * Load the test fixture database for integration tests.
 * Seeds from the fixture if not already present.
 */
async function loadTestDatabase(dbName: string): Promise<void> {
    const poolFiles = sqlProvider!.sahPool!.getFileNames();
    if (!poolFiles.includes(dbName)) {
        console.log("[Worker] Integration test mode: seeding fixture database into SAHPool...");
        const buffer = await fetchTestFixture();
        await sqlProvider!.sahPool!.importDb(dbName, buffer);
    } else {
        console.log("[Worker] Integration test mode: reusing existing SAHPool DB from earlier in this test");
    }
    sqlProvider!.loadFromSahPool(dbName);
}

/**
 * Fetch the test fixture database and validate it.
 */
async function fetchTestFixture(): Promise<Uint8Array> {
    const response = await fetch("/test-fixtures/document.db");
    if (!response.ok) {
        throw new Error(`Failed to fetch test fixture: ${response.status} ${response.statusText}`);
    }
    const buffer = new Uint8Array(await response.arrayBuffer());
    assertSqliteMagic(buffer, "Test fixture at /test-fixtures/document.db");
    return buffer;
}

/**
 * Load core and the modules around it using dynamic imports.
 * This allows errors to be caught by our error handlers.
 */
async function loadModules(): Promise<void> {
    console.log("[Worker] Loading modules...");
    const [
        core,
        schemaModule,
        messagingModule,
        clsModule,
        cryptoModule,
        zipModule,
        requestModule,
        bridgedRequestModule,
        platformModule,
        logModule,
        backupModule,
        translationModule,
        routesModule,
        inAppHelpModule,
        zipExportModule,
        imageModule,
        setupMarker
    ] = await Promise.all([
        import("@triliumnext/core"),
        import("@triliumnext/core/src/assets/schema.sql?raw"),
        import('./lightweight/messaging_provider.js'),
        import('./lightweight/cls_provider.js'),
        import('./lightweight/crypto_provider.js'),
        import('./lightweight/zip_provider.js'),
        import('./lightweight/request_provider.js'),
        import('./lightweight/bridged_request_provider.js'),
        import('./lightweight/platform_provider.js'),
        import('./lightweight/log_provider.js'),
        import('./lightweight/backup_provider.js'),
        loadTranslationProvider(),
        import('./lightweight/browser_routes.js'),
        import('./lightweight/in_app_help_provider.js'),
        import("./lightweight/zip_export_provider_factory.js"),
        import("./services/image_provider.js"),
        import('./lightweight/setup_marker.js')
    ]);

    coreModule = core;
    databaseSchema = schemaModule.default;
    WorkerMessagingProvider = messagingModule.default;
    BrowserExecutionContext = clsModule.default;
    BrowserCryptoProvider = cryptoModule.default;
    BrowserZipProvider = zipModule.default;
    FetchRequestProvider = requestModule.default;
    BridgedRequestProvider = bridgedRequestModule.default;
    StandalonePlatformProvider = platformModule.default;
    StandaloneLogService = logModule.default;
    StandaloneBackupService = backupModule.default;
    removeBackupLeftovers = backupModule.removeBackupLeftovers;
    translationProvider = translationModule.default;
    createConfiguredRouter = routesModule.createConfiguredRouter;
    createEarlyBootstrapRouter = routesModule.createEarlyBootstrapRouter;
    StandaloneInAppHelpProvider = inAppHelpModule.default;
    standaloneZipExportProviderFactory = zipExportModule.standaloneZipExportProviderFactory;
    standaloneImageProvider = imageModule.standaloneImageProvider;
    setupMarkerModule = setupMarker;

    // Create instances
    inAppHelpProvider = new StandaloneInAppHelpProvider();
    messagingProvider = new WorkerMessagingProvider();

    console.log("[Worker] Modules loaded successfully");
}

/** The catalogue starts downloading as soon as its provider has loaded, without waiting for core. */
async function loadTranslationProvider() {
    const translationModule = await import('./lightweight/translation_provider.js');
    translationModule.requestEnglishCatalogue();
    return translationModule;
}

/**
 * Opens the database, and takes the lock on the security settings. This runs while core loads, so
 * nothing here can use a module that imports core, the log service included.
 */
async function openDatabase(): Promise<void> {
    const { StepTimer } = await import("@triliumnext/commons/src/lib/step_timer.js");
    const timer = new StepTimer("Worker database", "modules");
    // Started ahead of the locks below: it only compiles code, and touches no file.
    const sqliteLoaded = loadSqlite();
    // Reported by the `await` below, unless a lock fails first.
    sqliteLoaded.catch(() => {});

    // Before the database, and before anything that can take time: the window in which
    // this file is locked by nobody is the window in which a page that outlived the
    // previous worker could write it, so it is made as short as this boot allows.
    const { acquireSecuritySettings } = await import('./lightweight/security_settings.js');
    timer.step("security settings");
    securityStore = await acquireSecuritySettings();

    // A reload starts this worker while the browser is still releasing the previous
    // worker's exclusive OPFS access handles, so the boot waits for the database pool
    // to be free. Running installSahPool() against files another context still holds is worse
    // than not booting: installOpfsSAHPoolVfs() answers the acquisition failure by deleting
    // the pool directory, and a lock covering only part of it takes the rest with it.
    timer.step("OPFS release");
    const { waitForSahPoolRelease } = await import('./lightweight/sql_provider.js');
    if (!await waitForSahPoolRelease()) {
        throw opfsAccessError("another context still holds the database files");
    }

    reportStartupPhase("sqlite");
    timer.step("sqlite");
    const provider = await sqliteLoaded;

    // A failure past the wait is a broken environment rather than a transient, so it
    // ends the boot: throwing from initialize() reaches the page as WORKER_ERROR.
    timer.step("pool");
    try {
        await provider.installSahPool();
    } catch (e) {
        throw opfsAccessError(e instanceof Error ? e.message : String(e));
    }

    // Which pool entry holds the database is a stored answer rather than a constant: a
    // restore cannot rename an entry, so it writes the new database in beside the old one
    // and changes this. Unrestored instances read the name they have always used.
    reportStartupPhase("database");
    timer.step("database");
    const { readCurrentDatabaseName } = await import('./lightweight/current_database.js');
    const dbName = await readCurrentDatabaseName();

    // Integration test mode is baked in at build time via the
    // __TRILIUM_INTEGRATION_TEST__ Vite define (derived from the
    // TRILIUM_INTEGRATION_TEST env var when the bundle was built).
    if (__TRILIUM_INTEGRATION_TEST__ === "memory") {
        // Use OPFS for the DB in integration test mode so option changes
        // (and any other writes) survive page reloads within a single test.
        // Playwright gives each test a fresh BrowserContext, which means a
        // fresh OPFS — so on the first worker init of a test we seed from
        // the fixture, and subsequent inits in the same test reuse it.
        await loadTestDatabase(dbName);
    } else {
        console.log("[Worker] Loading persistent database from SAHPool (WAL)...");
        provider.loadFromSahPool(dbName);
    }

    console.log(`[Worker] Database opened in ${timer.finish()}`);
}

async function loadSqlite() {
    const { default: BrowserSqlProvider } = await import('./lightweight/sql_provider.js');
    const provider = new BrowserSqlProvider();
    sqlProvider = provider;
    await provider.initWasm();
    return provider;
}

/**
 * Open the database and start core.
 * This happens once at worker startup.
 */
async function initialize(): Promise<void> {
    if (initPromise) {
        return initPromise; // Already initializing
    }
    if (initError) {
        throw initError; // Failed before, don't retry
    }

    initPromise = (async () => {
        try {
            // From the time origin, so the first step covers fetching and evaluating this script.
            const { StepTimer } = await import("@triliumnext/commons/src/lib/step_timer.js");
            const timer = new StepTimer("Worker startup", "worker script", 0);

            timer.step("modules and database");
            await Promise.all([ loadModules(), openDatabase() ]);
            if (!coreModule || !securityStore) {
                throw new Error("The worker's modules did not load");
            }

            // After the wait for the previous worker, which holds the log file the same way as
            // the database. The service keeps the entries in memory until the file is open.
            const logService = new StandaloneLogService();
            void logService.initialize().then(
                () => logService.info("[Worker] Log service initialized with OPFS"),
                (e) => console.warn("[Worker] The log file could not be opened:", e)
            );

            // A backup interrupted by the page going away leaves its snapshot in the pool, up to
            // the database's own size. Reclaimed here so the space is back whether or not another
            // backup is ever taken.
            const backupPool = sqlProvider?.sahPool;
            if (backupPool) {
                removeBackupLeftovers(backupPool);
            }

            const {
                consumeSetupMarker,
                hasSetupMarker,
                removeSetupMarker,
                writeSetupMarker
            } = setupMarkerModule;
            const { toCoreConfig } = await import('./lightweight/security_settings.js');
            // Read before core opens anything, because what it says is whether to open the
            // database at all: a page reloaded by the app itself comes back to the wizard.
            timer.step("setup marker");
            const setupMarker = await consumeSetupMarker();

            reportStartupPhase("core");

            timer.step("core init");
            await coreModule.initializeCore({
                executionContext: new BrowserExecutionContext(),
                crypto: new BrowserCryptoProvider(),
                zip: new BrowserZipProvider(),
                zipExportProviderFactory: standaloneZipExportProviderFactory,
                messaging: messagingProvider!,
                request: useNativeHttp ? new BridgedRequestProvider() : new FetchRequestProvider(),
                platform: new StandalonePlatformProvider(queryString, workerEnv),
                log: logService,
                backup: new StandaloneBackupService(coreModule!.options),
                translations: translationProvider,
                schema: databaseSchema,
                getDemoArchive: async () => {
                    const response = await fetch("/server-assets/db/demo.zip");
                    if (!response.ok) return null;
                    return new Uint8Array(await response.arrayBuffer());
                },
                inAppHelp: inAppHelpProvider,
                image: standaloneImageProvider,
                // What `assertScriptingEnabled()` answers from. Read from a locked OPFS file rather
                // than the database, because the SQL console is enabled separately and an `UPDATE
                // options` would otherwise be all it takes to grant backend scripting.
                config: toCoreConfig(securityStore.read()),
                setupMarker,
                onDatabaseOpen: answerEarlyBootstrap,
                setupPlatform: {
                    writeMarker: writeSetupMarker,
                    hasMarker: hasSetupMarker,
                    removeMarker: removeSetupMarker,
                    removeDatabase: removeStandaloneDatabase
                },
                dbConfig: {
                    provider: sqlProvider!,
                    isReadOnly: false,
                    onTransactionCommit: () => {
                        coreModule?.ws.sendTransactionEntityChangesToAllClients();
                    },
                    onTransactionRollback: () => {
                        // No-op for now
                    }
                }
            });
            coreModule.ws.init();

            // Nothing can read a help page before the routes are up, and by then this has long
            // since resolved; awaited so a slow network delays the first page rather than
            // silently serving it empty.
            timer.step("help");
            await loadInAppHelp();

            // This build's half of the LLM stack, mirroring what the server
            // contributes in registerServerLlmExtensions. Imported here rather than
            // at the top of the file so the skill sheets it inlines travel in a
            // chunk of their own instead of the worker's startup bundle.
            timer.step("llm");
            (await import("./lightweight/llm_skills.js")).registerStandaloneLlmExtensions();

            logService.info(`[Worker] Supported routes: ${Object.keys(coreModule.routes).join(", ")}`);

            timer.step("router");
            // Create and configure the router
            router = createConfiguredRouter();
            logService.info("[Worker] Router configured");

            timer.step("connection");
            // initializeDb runs initDbConnection inside an execution context,
            // which resolves dbReady — required before beccaLoaded can settle.
            coreModule.sql_init.initializeDb();

            if (coreModule.sql_init.isDbInitialized()) {
                reportStartupPhase("becca");
                timer.step("becca");
                logService.info("[Worker] Database already initialized, loading becca...");
                await coreModule.becca_loader.beccaLoaded;

                // `initTranslations` runs before `initSql` inside `initializeCore`
                // (options_init needs translations, creating a chicken-and-egg),
                // so it always defaults to "en" on a fresh worker boot. Now that
                // the DB is up we can read the real locale and, if it differs,
                // switch i18next and rebuild the hidden subtree with the correct
                // titles. This must happen BEFORE `startScheduler` registers its
                // own `dbReady.then(checkHiddenSubtree)` so the scheduled rebuild
                // sees the right language.
                const dbLocale = coreModule.options.getOptionOrNull("locale");
                if (dbLocale && dbLocale !== "en") {
                    logService.info(`[Worker] Reconciling i18next locale to "${dbLocale}" from DB`);
                    // `changeLanguage` rebuilds the hidden subtree, and committing that writes
                    // entity change ids into the execution context, so it needs one open.
                    const { getContext, i18n } = coreModule;
                    await getContext().init(() => i18n.changeLanguage(dbLocale));
                }
            } else {
                logService.info("[Worker] Database not initialized, skipping becca load (will be loaded during DB initialization)");

                // An interrupted initial sync (schema present but not yet
                // initialized) is resumed by startSyncTimer()'s kickoff below:
                // sync() calls setDbAsInitialized() once it converges, and the
                // client stays on the sync-in-progress screen via the
                // `syncInProgress` bootstrap flag. No explicit trigger needed here.
            }

            timer.step("services");
            coreModule.sync.startSyncTimer();
            coreModule.scheduler.startScheduler();
            const { becca_loader, notifications, reminders } = coreModule;
            const { default: SlotRecordPort } = await import("./lightweight/delivery_record_slots.js");
            notifications.initDeliveryRecordPort(new SlotRecordPort());
            void becca_loader.beccaLoaded.then(() => {
                notifications.startNotifications();
                reminders.startReminders();
            });

            logService.info(`[Worker] Initialization complete in ${timer.finish()}`);
            // Past this point an escaped error is one background task's problem
            // rather than the application's — see `workerStarted`.
            workerStarted = true;
        } catch (error) {
            initError = error instanceof Error ? error : new Error(String(error));
            console.error("[Worker] Initialization failed:", initError);
            throw initError;
        }
    })();

    return initPromise;
}

/**
 * The startup error for a database the browser will not grant exclusive OPFS access to, painted
 * by `error-overlay.ts`. Opening an in-memory database instead would boot an empty instance
 * whose notes vanish on the next reload.
 */
function opfsAccessError(reason: string): Error {
    return new Error(
        "The notes database could not be opened, because the browser did not grant exclusive "
        + `access to its persistent storage (OPFS): ${reason}\n\n`
        + "Close any other window running Trilium and reload this page. Your notes are not "
        + "affected. If the browser does not support OPFS sync access handles at all, Trilium "
        + "cannot run in it."
    );
}

/**
 * Ensure the worker is initialized before processing requests.
 * Returns the router if initialization was successful.
 */
async function ensureInitialized() {
    await initialize();
    if (!router) {
        throw new Error("Router not initialized");
    }
    return router;
}

/** Settles before Becca loads, with the router for the `/bootstrap` requests that can be answered. */
let resolveEarlyRouter: (router: BrowserRouter | null) => void;
const earlyRouter = new Promise<BrowserRouter | null>((resolve) => {
    resolveEarlyRouter = resolve;
});
let isNoteLoadStarted = false;

/**
 * Answers the `/bootstrap` requests received so far, so the page renders while Becca loads. The
 * load blocks this worker, so it has to start only after the answers have been posted.
 */
async function answerEarlyBootstrap() {
    resolveEarlyRouter(createEarlyBootstrapRouter());
    void loadInAppHelp();
    await new Promise((resolve) => setTimeout(resolve, 0));
    isNoteLoadStarted = true;
}

/**
 * Loads the pages of the user guide, once. They are several MB of JSON that `/bootstrap` does not
 * need, so the download starts after the early answers and runs while Becca loads.
 */
function loadInAppHelp() {
    inAppHelpLoaded ??= inAppHelpProvider.load();
    return inAppHelpLoaded;
}

/** The router that answers `request` before the worker is ready, if there is one. */
async function getEarlyRouter({ url }: LocalRequest) {
    const { pathname, searchParams } = new URL(url);
    // A printed page keeps the icons it shows, so it waits for the notes.
    if (pathname !== "/bootstrap" || searchParams.has("print") || isNoteLoadStarted) {
        return null;
    }
    // A database that is not opened never settles `earlyRouter`.
    return Promise.race([ earlyRouter, initialize().then(() => null) ]);
}

interface LocalRequest {
    method: string;
    url: string;
    body?: unknown;
    headers?: Record<string, string>;
}

// Main dispatch
async function dispatch(request: LocalRequest) {
    // Ensure initialization is complete and get the router
    const appRouter = await getEarlyRouter(request) ?? await ensureInitialized();

    // Dispatch to the router
    return appRouter.dispatch(request.method, request.url, request.body, request.headers);
}

/**
 * Erases the database the wizard was booted away from, and leaves an empty one in its place.
 *
 * The pool has no notion of "no database", and everything after this point in the wizard writes to
 * one: creating a document, converging a sync. So the entry is unlinked and a fresh one opened under
 * the name a first run uses, which is exactly the state a browser that had never run Trilium is in.
 */
async function removeStandaloneDatabase(): Promise<void> {
    const pool = sqlProvider?.sahPool;
    if (!sqlProvider || !pool || !coreModule) {
        throw new Error("The database is not open, so there is nothing to erase.");
    }

    const { eraseDatabase } = await import('./lightweight/database_restore.js');

    await eraseDatabase({
        pool,
        // Closed through the SQL service rather than straight at the provider: the service holds
        // prepared statements of its own, bound to the connection this closes, and the wizard goes
        // on using the same worker afterwards — creating a document runs against the database
        // opened at the end of this, in this very request.
        close: () => coreModule?.getSql().detachConnection(),
        open: (dbName) => sqlProvider?.loadFromSahPool(dbName)
    });
}

/**
 * Restores the database from a backup handed straight to this worker.
 *
 * Answers rather than throws: the caller is a page waiting on a message, and every way this can end
 * is something the setup screen has to say to the user. A missing passphrase is not a failure but a
 * question, so it is reported as one and the same file can be offered again with an answer.
 */
async function handleRestoreBackup(id: string, backup: File, passphrase?: string): Promise<void> {
    const answer = (result: StandaloneRestoreResult) =>
        (self as unknown as Worker).postMessage({ type: "RESTORE_RESULT", id, result });
    const report = (progress: StandaloneRestoreProgress) =>
        (self as unknown as Worker).postMessage({ type: "RESTORE_PROGRESS", id, progress });

    const core = coreModule;
    const pool = sqlProvider?.sahPool;
    if (!core || !sqlProvider || !pool) {
        answer({ status: "error", reason: "swap-failed", message: "The database is not ready yet." });
        return;
    }

    // What `checkAppNotInitialized` is to the server's routes. A restore replaces the database
    // wholesale, so it is only ever offered by the setup screen; a tab left open on that screen
    // after another one finished setting up must not act on it.
    if (core.sql_init.isDbInitialized()) {
        answer({ status: "error", reason: "already-initialized", message: "The database is already set up." });
        return;
    }

    // Two restores would prepare over each other, since they write the same candidate.
    if (restoreInProgress) {
        answer({ status: "error", reason: "restore-refused", message: "A restore is already running." });
        return;
    }

    restoreInProgress = true;

    const { restoreDatabase, RestoreFailure } = await import('./lightweight/database_restore.js');

    try {
        await restoreDatabase(
            {
                pool,
                close: () => sqlProvider?.close(),
                open: (dbName) => sqlProvider?.loadFromSahPool(dbName)
            },
            backup,
            { passphrase, report: ({ stage, fraction }) => report({ stage, fraction }) }
        );

        // Whatever asked this instance into setup has had its answer, and until this is said the
        // instance keeps reporting that it has nothing to open, which is what the next line checks.
        core.leaveSetupMode();

        // What the "create new document" path announces for the same reason: everything that waits
        // on a database being there starts from here.
        await core.sql_init.initDbConnection();
        core.events.emit(core.events.DB_INITIALIZED);

        answer({ status: "restored" });
    } catch (e) {
        const reason = e instanceof RestoreFailure ? e.reason : "swap-failed";
        const message = e instanceof Error ? e.message : String(e);

        answer(reason === "passphrase-required"
            ? { status: "needs-passphrase" }
            : { status: "error", reason, message });
    } finally {
        restoreInProgress = false;
    }
}

/** Whether a restore is running, since a second one would prepare over the first one's work. */
let restoreInProgress = false;

/**
 * Takes the page's end of the security channel, once, and answers what arrives on it. Once, because
 * the port is what proves a message came from the page: a second one could be substituted by
 * anything that reaches the INIT path.
 */
function adoptSecurityPort(port: MessagePort | undefined): void {
    if (securityPort || !port) {
        return;
    }

    securityPort = port;
    securityPort.onmessage = async (event) => {
        const msg = event.data;
        if (msg?.type !== "SECURITY_SET") {
            return;
        }

        // Waits for the boot that takes the lock: a change arriving before it would be written by
        // a store that has no handle, and reported as refused for no reason the user could see.
        await initialize().catch(() => undefined);
        handleSecuritySet(msg.id, msg.setting, msg.enabled);
    };
}

/**
 * Writes a security setting the user has agreed to, which this worker is the only writer of.
 *
 * Reached only over {@link securityPort}, which carries what `requestSecurityChange` sends after
 * the browser's own confirmation dialog. What arrives is still just a message, so the name and the
 * value are checked by the store rather than trusted. The change applies at the next start, since
 * core was handed its config when it was initialized.
 */
function handleSecuritySet(id: string, setting: unknown, enabled: unknown): void {
    const written = securityStore?.setSetting(setting, enabled) === true;

    if (written) {
        console.log(`[Worker] Security setting "${setting}" written; it applies from the next start.`);
    }

    securityPort?.postMessage({ type: "SECURITY_SET_RESULT", id, written });
}

/**
 * Streams the database into a download the service worker is holding open on the other end of
 * `port`. Every way this ends is reported twice over: through the port for the download's sake,
 * and to the page, which keeps the service worker alive while the stream runs and whose screen
 * gates its Continue on the outcome.
 */
async function handleBackupStream(port: MessagePort, passphrase?: string): Promise<void> {
    const announce = (active: boolean, result?: { status: string; message?: string }) =>
        (self as unknown as Worker).postMessage({ type: "BACKUP_STREAM_ACTIVE", active, result });

    const core = coreModule;
    if (!core || !sqlProvider?.isOpen()) {
        port.postMessage({ type: "error", message: "The database is not ready yet." });
        port.close();
        announce(false, { status: "failed", message: "The database is not ready yet." });
        return;
    }

    console.log("[Worker] Streaming a backup download...");
    announce(true);

    const { streamDatabaseDownload } = await import("./lightweight/backup-download.js");
    const result = await streamDatabaseDownload(
        {
            getValue: (sql, params) => core.getSql().getValue(sql, params),
            getColumn: (sql, params) => core.getSql().getColumn(sql, params)
        },
        // A MessagePort satisfies the seam at runtime; only the `onmessage` property's event
        // parameter is typed wider here than the seam's, which a cast is the whole cost of.
        port as unknown as import("./lightweight/backup-download.js").DownloadPort,
        {
            passphrase,
            // To the page rather than the port: the browser's own download UI is out of reach on
            // a phone until the notification shade is pulled down, so the screen says it itself.
            onProgress: (sentBytes, totalBytes) => (self as unknown as Worker).postMessage({
                type: "BACKUP_STREAM_PROGRESS",
                sentBytes,
                totalBytes
            })
        }
    );

    announce(false, result);
    console.log(`[Worker] Backup download stream ended: ${result.status}.`);
}

// Wait for the INIT message before initializing so that queryString
// (which may contain ?integrationTest=memory for e2e) is available.
let initReceived = false;

self.onmessage = async (event) => {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === "INIT") {
        queryString = msg.queryString || "";
        workerEnv = msg.env ?? {};
        useNativeHttp = msg.useNativeHttp || false;
        adoptSecurityPort(msg.securityPort);
        if (!initReceived) {
            initReceived = true;
            console.log("[Worker] Starting initialization...");
            reportStartupPhase("worker-modules");
            initialize().catch(err => {
                console.error("[Worker] Initialization failed:", err);
                self.postMessage({
                    type: "WORKER_ERROR",
                    error: {
                        message: String(err?.message || err),
                        stack: err?.stack
                    }
                });
            });
        }
        return;
    }

    if (msg.type === "RESTORE_BACKUP") {
        await handleRestoreBackup(msg.id, msg.backup, msg.passphrase);
        return;
    }

    if (msg.type === "BACKUP_STREAM") {
        await handleBackupStream(msg.port, msg.passphrase);
        return;
    }

    if (msg.type !== "LOCAL_REQUEST") return;

    const { id, request } = msg;

    try {
        const response = await dispatch(request);

        // Transfer body back (if any) - use options object for proper typing
        (self as unknown as Worker).postMessage({
            type: "LOCAL_RESPONSE",
            id,
            response
        }, { transfer: response.body ? [response.body] : [] });
    } catch (e) {
        console.error("[Worker] Dispatch error:", e);
        (self as unknown as Worker).postMessage({
            type: "LOCAL_RESPONSE",
            id,
            error: String((e as Error)?.message || e)
        });
    }
};
