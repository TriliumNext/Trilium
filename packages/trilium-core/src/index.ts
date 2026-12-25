import type { SetupMarker } from "@triliumnext/commons";

import { ExecutionContext, initContext } from "./services/context";
import { CryptoProvider, initCrypto } from "./services/encryption/crypto";
import LogService, { getLog, initLog } from "./services/log";
import BackupService, { initBackup, type BackupOptionsService } from "./services/backup";
import { initSql } from "./services/sql/index";
import { SqlService, SqlServiceParams } from "./services/sql/sql";
import { initMessaging, MessagingProvider } from "./services/messaging/index";
import { initSearchExecutor, type SearchExecutor } from "./services/search/search_executor";
import { initRequest, RequestProvider } from "./services/request";
import { initTranslations, TranslationProvider } from "./services/i18n";
import { enterSetupMode, initSetupPlatform, type SetupPlatform } from "./services/setup_mode";
import { initSchema, initDemoArchive } from "./services/sql_init";
import appInfo from "./services/app_info";
import { type PlatformProvider, initPlatform } from "./services/platform";
import { type ZipProvider, initZipProvider } from "./services/zip_provider";
import { type ZipExportProviderFactory, initZipExportProviderFactory } from "./services/export/zip_export_provider_factory";
import { type ContentJobExecutor, initContentJobExecutor } from "./services/content_jobs/executor";
import { InAppHelpProvider, initInAppHelp } from "./services/in_app_help";
import { type ImageProvider, initImageProvider } from "./services/image_provider";
import { type CoreConfig, initConfig } from "./services/config";
import { initKeyring, type KeyringProvider } from "./services/keyring/keyring";
import { initReminders } from "./services/reminders/index";

export { default as LogService, getLog } from "./services/log";
export { default as FileBasedLogService, type LogFileInfo, type LogFileTail } from "./services/file_based_log";
export {
    default as BackupService,
    getBackup,
    initBackup,
    type BackupOptionsService,
    TOTP_STEP_MS
} from "./services/backup";
export * as device_records from "./services/device_records";
export * as notifications from "./services/notifications/index";
export * as reminders from "./services/reminders/index";
export {
    checkIdentifier as checkKeyringIdentifier,
    checkValue as checkKeyringValue,
    getKeyring,
    KeyringError,
    type KeyringProvider,
    MAX_VALUE_BYTES as MAX_KEYRING_VALUE_BYTES,
    type WriteGuard
} from "./services/keyring/keyring";
export type {
    ChannelAddressState, ChannelSendRequest, DeliveryRecordPort, NotificationChannelType
} from "./services/notifications/channels/types";
export { ChannelSendError } from "./services/notifications/channels/types";
export type * from "./services/sql/types";
export * from "./services/sql/index";
export { default as sql_init } from "./services/sql_init";
export { getRunningSetupOperation, holdSetup, withSetupLock } from "./services/setup_lock";
export {
    authenticateSetup,
    initSetupSecondFactor,
    isSetupAuthorized,
    isSetupAuthRequired,
    isSetupSecondFactorRequired,
    resetSetupAuth,
    type SetupSecondFactor
} from "./services/setup_auth";
export {
    enterSetupMode,
    getSetupLanguage,
    getSetupTargetScreen,
    hasExistingData,
    isInitialSetup,
    isSetupRequested,
    leaveSetupMode,
    parseSetupMarker,
    type SetupPlatform
} from "./services/setup_mode";
export {
    type CandidateDatabase,
    type DatabaseRejection,
    type DatabaseValidation,
    looksLikeSqlite,
    OLDEST_SUPPORTED_DB_VERSION,
    validateDatabase,
    type ValidationOptions
} from "./services/database_validation";
export * as protected_session from "./services/protected_session";
export { default as data_encryption } from "./services/encryption/data_encryption";
export { default as scrypt } from "./services/encryption/scrypt";
export { default as password_encryption } from "./services/encryption/password_encryption";
export { default as password } from "./services/encryption/password";
export * as binary_utils from "./services/utils/binary";
export * as utils from "./services/utils/index";
export * from "./services/build";
export { default as date_utils } from "./services/utils/date";
export { default as events } from "./services/events";
export { default as blob } from "./services/blob";
export { default as options } from "./services/options";
export * as options_init from "./services/options_init";
export { default as app_info } from "./services/app_info";
export { default as keyboard_actions } from "./services/keyboard_actions";
export { default as entity_changes } from "./services/entity_changes";
export { default as hidden_subtree } from "./services/hidden_subtree";
export * as icon_packs from "./services/icon_packs";
export * as task_states from "./services/task_states";
export { getContext, type ExecutionContext } from "./services/context";
export * as cls from "./services/context";
export * as i18n from "./services/i18n";
export * from "./errors";
export { default as getInstanceId } from "./services/instance_id";
export type { CryptoProvider, ScryptOptions, Cipher } from "./services/encryption/crypto";
export { default as note_types } from "./services/note_types";
export { default as tree } from "./services/tree";
export { default as cloning } from "./services/cloning";
export { default as handlers } from "./services/handlers";
export { default as TaskContext } from "./services/task_context";
export { default as revisions } from "./services/revisions";
export { default as erase } from "./services/erase";
export { default as getSharedBootstrapItems, isNextBasedTheme } from "./services/bootstrap_utils";
export { default as branches } from "./services/branches";
export { default as bulk_actions } from "./services/bulk_actions";
export { default as hoisted_note } from "./services/hoisted_note";
export { default as special_notes } from "./services/special_notes";
export { default as date_notes } from "./services/date_notes";
export { getCrypto } from "./services/encryption/crypto";

export { default as attribute_formatter} from "./services/attribute_formatter";
export { default as attributes } from "./services/attributes";

// Messaging system
export * from "./services/messaging/index";
export type { MessagingProvider, ServerMessagingProvider, MessageClient, MessageHandler } from "./services/messaging/types";

export { default as becca } from "./becca/becca";
export { default as becca_loader } from "./becca/becca_loader";
export { default as becca_service } from "./becca/becca_service";
export { default as entity_constructor } from "./becca/entity_constructor";
export { default as similarity } from "./becca/similarity";
export { default as BAttachment } from "./becca/entities/battachment";
export { default as BAttribute } from "./becca/entities/battribute";
export { default as BBlob } from "./becca/entities/bblob";
export { default as BBranch } from "./becca/entities/bbranch";
export { default as BEtapiToken } from "./becca/entities/betapi_token";
export { default as BNote } from "./becca/entities/bnote";
export { default as BOption } from "./becca/entities/boption";
export { default as BRecentNote } from "./becca/entities/brecent_note";
export { default as BRevision } from "./becca/entities/brevision";
export { default as AbstractBeccaEntity, MAX_BLOB_CONTENT_LENGTH } from "./becca/entities/abstract_becca_entity";
export { default as Becca } from "./becca/becca-interface";
export type { NotePojo } from "./becca/becca-interface";

export { default as NoteSet } from "./services/search/note_set";
export { default as SearchContext } from "./services/search/search_context";
export { default as search, } from "./services/search/services/search";
export { type default as SearchResult } from "./services/search/search_result";
export { type SearchParams } from "./services/search/services/types";
export { checkImageAttachments, collectCanvasImageFileIds, default as note_service, findBookmarks, findLlmChatLinks, findMindMapLinks, saveLinks } from "./services/notes";
export type { NoteParams } from "./services/notes";
export * as sanitize from "./services/sanitizer";
export { assertScriptingEnabled, assertSqlConsoleEnabled, isScriptingEnabled } from "./services/scripting_guard";
export * as routes from "./routes";
export { default as ws } from "./services/ws";
export { default as request } from "./services/request";
export { default as sync_options } from "./services/sync_options";
export { default as sync_update } from "./services/sync_update";
export { default as sync } from "./services/sync";
export { default as consistency_checks } from "./services/consistency_checks";
export { default as content_hash } from "./services/content_hash";
export { default as sync_mutex } from "./services/sync_mutex";
export { default as setup } from "./services/setup";
export { getPlatform, type PlatformProvider } from "./services/platform";
export { InAppHelpProvider } from "./services/in_app_help";
export {
    getVirtualNoteContent,
    getVirtualNoteProvider,
    getVirtualNoteProviders,
    registerVirtualNoteProvider,
    unregisterVirtualNoteProvider,
    type VirtualNoteProvider,
    type VirtualSubtreeAttribute,
    type VirtualSubtreeItem
} from "./services/virtual_notes";
export {
    type GeneratedToc, registerTocGenerator, type TocGenerator, unregisterTocGenerator
} from "./services/toc/index";
export { type ImageProvider, type ImageFormat, type ImageCompressionOutcome, type ImageCompressionRequest, type ImageShrink, type ProcessedImage, getImageProvider } from "./services/image_provider";
export { default as imageCompressionService } from "./services/image_compression";
export { default as imageInventoryService, type ImageInventoryOptions } from "./services/image_inventory";
export { getContentCounts } from "./services/space_usage";
export { getDatabaseSizeBytes, getReclaimableBytes } from "./services/database_size";
export { checkIntegrity } from "./services/database_maintenance";
export { default as imageInfoService } from "./services/image_info";
export { estimateJpegQuality } from "./services/jpeg_quality";
export { inspectImage, type InspectedImage, UNKNOWN_FORMAT } from "./services/image_inspect";
export { type CoreConfig, initConfig, getConfig } from "./services/config";
export { default as imageService } from "./services/image";
export { t } from "i18next";
export type { RequestProvider, ExecOpts, CookieJar, FetchApiOpts, FetchResourceOpts, FetchedResource } from "./services/request";
export { RequestStallError, RequestStatusError } from "./services/request";
export type * from "./meta";
export type {
    QueryString, QueryValue, Request, RequestHeaders, Response, ResponseLocals
} from "./http_interface";
export * as routeHelpers from "./routes/helpers";
export { resolveYouTubePreview, storeFavicon } from "./routes/api/link_embed";

export { getZipProvider, type ZipArchive, type ZipProvider } from "./services/zip_provider";
export { default as zipImportService } from "./services/import/zip";
export { importedAttributeName } from "./services/import/utils";
export { getInstalledPlugins, getPluginFile, installPlugin, type PluginFile } from "./services/plugins";
export { default as importDispatchService, type ImportOptions } from "./services/import/dispatch";
export type { File } from "./services/import/common";
export { default as zipExportService } from "./services/export/zip";
export { type AdvancedExportOptions, type ZipExportProviderData } from "./services/export/zip/abstract_provider";
export { ZipExportProvider } from "./services/export/zip/abstract_provider";
export { type ZipExportProviderFactory } from "./services/export/zip_export_provider_factory";
export { captureContentJobEnv, type ContentJobEnv } from "./services/content_jobs/env";
export { type ContentJobExecutor, getContentJobExecutor, initContentJobExecutor } from "./services/content_jobs/executor";
export {
    type ContentJob, type ContentJobKind, type ContentJobOf, type ContentJobResult, type ContentJobResults, runContentJob
} from "./services/content_jobs/jobs";
export { type ExportFormat } from "./meta";

export * as becca_easy_mocking from "./test/becca_easy_mocking";
export * as becca_mocking from "./test/becca_mocking";

export { default as markdownImportService } from "./services/import/markdown";
export { default as markdownExportService } from "./services/export/markdown";

export { default as scriptService } from "./services/script";
export { default as BackendScriptApi, type Api as BackendScriptApiInterface } from "./services/backend_script_api";
export * as scheduler from "./services/scheduler";
export {
    executeSearch, getSearchExecutor, inProcessSearchExecutor, initSearchExecutor, type SearchExecutor
} from "./services/search/search_executor";
export {
    deserializeSearchQueryError, runSearchQuery, serializeSearchQueryError,
    type AutocompleteArgs, type EtapiSearchArgs, type EtapiSearchResponse, type NeedsMainResult, type QuickSearchArgs,
    type RelatedNotesArgs, type RelatedNotesResponse,
    type SearchArgs, type SearchFromNoteArgs, type SearchQueryArgs, type SearchQueryBaseArgs, type SearchQueryError,
    type SearchQueryKind, type SearchQueryOptions, type SearchQueryResults, type SearchResultDetailsArgs,
    type SearchResultRecord
} from "./services/search/search_queries";
export {
    type BeccaReplicaSink, type EntityChangeRef, getBeccaReplicaSink, setBeccaReplicaSink
} from "./services/becca_replica_feed";
export { applyEntityChanges } from "./becca/becca_follower";

export async function initializeCore({
    dbConfig, executionContext, crypto, zip, zipExportProviderFactory, translations, messaging,
    request, schema, extraAppInfo, platform, getDemoArchive, inAppHelp, log, backup, image, config,
    setupMarker, setupPlatform, keyring, search, contentJobs
}: {
    dbConfig: SqlServiceParams,
    executionContext: ExecutionContext,
    crypto: CryptoProvider,
    zip: ZipProvider,
    translations: TranslationProvider,
    platform: PlatformProvider,
    schema: string,
    zipExportProviderFactory: ZipExportProviderFactory,
    messaging?: MessagingProvider,
    request?: RequestProvider,
    getDemoArchive?: () => Promise<Uint8Array | null>,
    inAppHelp?: InAppHelpProvider,
    extraAppInfo?: {
        nodeVersion: string;
        dataDirectory: string;
    };
    log?: LogService;
    backup: BackupService;
    image: ImageProvider;
    config?: CoreConfig;
    /**
     * The `setup.json` a running instance left behind for this start, already read and deleted by
     * the platform. Its presence keeps the database closed and sends the client to the setup screen.
     */
    setupMarker?: SetupMarker | null;
    /** How this platform writes that file, for the route that asks for the next start to be setup. */
    setupPlatform?: SetupPlatform;
    /** The store of secrets. Without one, the keyring is unavailable. */
    keyring?: KeyringProvider;
    /** Runs the import and export conversions; they run in this process when it is left out. */
    contentJobs?: ContentJobExecutor;
    /** Runs the route-level searches; they run in this process when it is left out. */
    search?: SearchExecutor;
}) {
    if (config) {
        initConfig(config);
    }
    if (keyring) {
        initKeyring(keyring);
    }
    initPlatform(platform);
    initLog(log);
    initBackup(backup);
    // Before anything reads the database: from here on this instance answers as one with nothing to
    // open, which is what `initSql` below relies on to leave the existing database alone.
    enterSetupMode(setupMarker ?? null);
    if (setupPlatform) {
        initSetupPlatform(setupPlatform);
    }
    // The wizard is for a user who has already chosen a language, so it opens in theirs. Passed in
    // here, where the resources for a language are actually loaded, because the place that language
    // is normally read from is the database this start is deliberately not opening.
    await initTranslations(translations, setupMarker?.lang);
    initCrypto(crypto);
    initZipProvider(zip);
    initZipExportProviderFactory(zipExportProviderFactory);
    initContentJobExecutor(contentJobs);
    initContext(executionContext);
    initReminders();
    if (inAppHelp) {
        // Must precede initSql: it registers the _help virtual note provider, and initSql can
        // resolve dbReady, which triggers the becca load that injects virtual subtrees.
        initInAppHelp(inAppHelp);
    }
    await initSql(new SqlService(dbConfig, getLog()));
    initSchema(schema);
    initImageProvider(image);
    if (getDemoArchive) {
        initDemoArchive(getDemoArchive);
    }
    Object.assign(appInfo, extraAppInfo);
    if (messaging) {
        initMessaging(messaging);
    }
    if (request) {
        initRequest(request);
    }
    initSearchExecutor(search);
};
