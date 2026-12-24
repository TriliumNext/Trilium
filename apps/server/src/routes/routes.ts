import { routeHelpers, routes } from "@triliumnext/core";
import express from "express";

import etapiAppInfoRoutes from "../etapi/app_info.js";
import etapiAttachmentRoutes from "../etapi/attachments.js";
import etapiAttributeRoutes from "../etapi/attributes.js";
import etapiAuthRoutes from "../etapi/auth.js";
import etapiBackupRoute from "../etapi/backup.js";
import etapiBranchRoutes from "../etapi/branches.js";
import etapiMetricsRoute from "../etapi/metrics.js";
import etapiNoteRoutes from "../etapi/notes.js";
import etapiNotificationRoutes from "../etapi/notifications.js";
import etapiPluginRoutes from "../etapi/plugins.js";
import etapiReminderRoutes from "../etapi/reminders.js";
import etapiRevisionsRoutes from "../etapi/revisions.js";
import etapiSpecRoute from "../etapi/spec.js";
import etapiSpecialNoteRoutes from "../etapi/special_notes.js";
import auth from "../services/auth.js";
import { desktopClipperAuth } from "../services/desktop_network_gate.js";
import openID from '../services/open_id.js';
import { isElectron } from "../services/utils.js";
import shareRoutes from "../share/routes.js";
import clipperRoute from "./api/clipper.js";
import databaseRoute from "./api/database.js";
import downloadTokenRoute, { checkDownloadToken } from "./api/download_token.js";
import etapiTokensApiRoutes from "./api/etapi_tokens.js";
import filesRoute from "./api/files.js";
import keyringRoute from "./api/keyring.js";
// API routes
import llmChatRoute from "./api/llm_chat.js";
import loginApiRoute from "./api/login.js";
import mediaProxyRoute from "./api/media_proxy.js";
import metricsRoute from "./api/metrics.js";
import notificationEmailRoute from "./api/notification_email.js";
import notificationSecretsRoute from "./api/notification_secrets.js";
import ocrRoute from "./api/ocr.js";
import onenoteImportRoute from "./api/onenote_import.js";
import permissionsApiRoute from "./api/permissions.js";
import recoveryCodes from './api/recovery_codes.js';
import resourcesRoute from "./api/resources.js";
import scriptSecretsRoute from "./api/script_secrets.js";
import senderRoute from "./api/sender.js";
import setupAccountRoute from "./api/setup_account.js";
import setupRestoreRoute from "./api/setup_restore.js";
import shareTargetRoute from "./api/share_target.js";
import systemInfoRoute, { checkCpuArchMismatch } from "./api/system_info.js";
import totp from './api/totp.js';
import usersApiRoute from "./api/users.js";
import { doubleCsrfProtection as csrfMiddleware } from "./csrf_protection.js";
import * as indexRoute from "./index.js";
import loginRoute, { createLoginRateLimiter, rejectOtherSites } from "./login.js";
import {
    apiResultHandler, apiRoute, asyncApiRoute, asyncRoute, importMiddlewareWithErrorHandling, route,
    router, shareTargetMiddlewareWithErrorHandling, soundUploadMiddleware,
    uploadMiddlewareWithErrorHandling
} from "./route_api.js";

const GET = "get",
    PST = "post",
    PUT = "put",
    PATCH = "patch",
    DEL = "delete";

const { adminOnly } = routeHelpers;

function register(app: express.Application) {
    route(GET, "/login", [auth.checkAppInitialized, auth.checkPasswordSet], loginRoute.loginPage);
    route(GET, "/set-password", [auth.checkAppInitialized, auth.checkPasswordNotSet], loginRoute.setPasswordPage);

    const loginRateLimiter = createLoginRateLimiter();

    route(GET, "/bootstrap", [ auth.checkAuth ], indexRoute.bootstrap);
    asyncRoute(PST, "/login", [rejectOtherSites, loginRateLimiter], loginRoute.login, null);
    route(PST, "/logout", [csrfMiddleware, auth.checkAuth], loginRoute.logout);
    asyncRoute(PST, "/set-password",
        [rejectOtherSites, auth.checkAppInitialized, auth.checkPasswordNotSet, loginRateLimiter],
        loginRoute.setPassword, null);

    // A user's setup link, opened before they have a password and so without a session. Both take
    // the token in the body, which, unlike the URL, stays out of the request log.
    asyncRoute(PST, "/api/setup-account/check", [rejectOtherSites, loginRateLimiter], setupAccountRoute.getSetupAccount, apiResultHandler);
    asyncRoute(PST, "/api/setup-account", [rejectOtherSites, loginRateLimiter], setupAccountRoute.completeSetupAccount, apiResultHandler);

    // Restoring a backup, which only the setup screen offers: `checkAppNotInitialized` is what keeps
    // it from ever running against a live database, since before the database exists there is no
    // session to authenticate against and the whole wizard stands unauthenticated. Where a knowledge
    // base is sitting behind the wizard there IS something to authenticate against, and
    // `checkSetupAuth` asks for it — a restore replaces that database. None of these may be
    // transactional — the swap detaches the database, which a wrapping transaction would be in the
    // middle of.
    asyncRoute(PST, "/api/setup/restore/upload/begin", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.beginUpload, apiResultHandler);
    asyncRoute(PST, "/api/setup/restore/upload/:uploadId/chunk", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.uploadChunk, apiResultHandler);
    asyncRoute(GET, "/api/setup/restore/upload/:uploadId", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.uploadStatus, apiResultHandler);
    asyncRoute(PST, "/api/setup/restore/upload/:uploadId/finish", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.finishUpload, apiResultHandler);
    asyncRoute(DEL, "/api/setup/restore/upload/:uploadId", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.abortUpload, apiResultHandler);
    asyncRoute(PST, "/api/setup/restore/start", [auth.checkAppNotInitialized, auth.checkSetupAuth], setupRestoreRoute.start, apiResultHandler);
    // Readable throughout, including once the restore has succeeded: that is how the screen learns it
    // is over and the application can be opened.
    asyncRoute(GET, "/api/setup/restore/status", [], setupRestoreRoute.status, apiResultHandler);


    // Changes to the second factor ask for the password and, when a factor is set, a current code.
    const withCredentials = [
        auth.checkApiAuth,
        csrfMiddleware,
        loginRateLimiter,
        auth.checkCredentials
    ];

    apiRoute(GET, '/api/totp/generate', adminOnly(totp.generateSecret));
    apiRoute(PST, '/api/totp/verify', adminOnly(totp.verifySecret));
    route(PST, '/api/totp/enable', withCredentials, adminOnly(totp.enableSecret), apiResultHandler);
    apiRoute(GET, '/api/totp/status', adminOnly(totp.getTOTPStatus));
    route(PST, '/api/totp/reset', withCredentials, adminOnly(totp.resetTOTP), apiResultHandler);
    route(PUT, '/api/totp/method', withCredentials, adminOnly(totp.setMethod), apiResultHandler);

    apiRoute(GET, '/api/oauth/status', adminOnly(openID.getOAuthStatus));
    asyncApiRoute(GET, '/api/oauth/validate', adminOnly(openID.isTokenValid));
    route(PST, '/api/oauth/disconnect', withCredentials, adminOnly(openID.clearSavedUser),
        apiResultHandler);

    route(PST, '/api/totp_recovery/regenerate', withCredentials,
        adminOnly(recoveryCodes.regenerateRecoveryCodes), apiResultHandler);
    apiRoute(GET, '/api/totp_recovery/enabled', adminOnly(recoveryCodes.checkForRecoveryKeys));
    apiRoute(GET, '/api/totp_recovery/used', adminOnly(recoveryCodes.getUsedRecoveryCodes));
    apiRoute(GET, '/api/sign-in/records', adminOnly(totp.getSignInRecords));

    route(PST, '/api/database/download-token', withCredentials,
        adminOnly(downloadTokenRoute.issueDownloadToken), apiResultHandler);

    // The secrets of a webhook channel, in the keyring. A change needs the signed-in session alone.
    asyncApiRoute(GET, "/api/notification-channels/:channelId/secret",
        adminOnly(notificationSecretsRoute.getSecret));
    asyncApiRoute(PUT, "/api/notification-channels/:channelId/secret",
        adminOnly(notificationSecretsRoute.putSecret));
    asyncApiRoute(DEL, "/api/notification-channels/:channelId/secret",
        adminOnly(notificationSecretsRoute.deleteSecret));
    // The mail settings of an email channel, in the keyring, and a sign-in that sends nothing.
    asyncApiRoute(GET, "/api/notification-channels/email-host",
        adminOnly(notificationEmailRoute.getEmailHost));
    asyncApiRoute(GET, "/api/notification-channels/:channelId/email",
        adminOnly(notificationEmailRoute.getEmail));
    asyncApiRoute(PUT, "/api/notification-channels/:channelId/email",
        adminOnly(notificationEmailRoute.putEmail));
    asyncApiRoute(DEL, "/api/notification-channels/:channelId/email",
        adminOnly(notificationEmailRoute.deleteEmail));
    asyncApiRoute(PST, "/api/notification-channels/:channelId/email/check",
        adminOnly(notificationEmailRoute.checkEmail));
    asyncApiRoute(GET, "/api/notification-channels/:channelId/email/oauth",
        adminOnly(notificationEmailRoute.getEmailOAuth));
    asyncApiRoute(PST, "/api/notification-channels/:channelId/email/oauth",
        adminOnly(notificationEmailRoute.startEmailOAuth));
    asyncApiRoute(DEL, "/api/notification-channels/:channelId/email/oauth/pending",
        adminOnly(notificationEmailRoute.cancelEmailOAuth));
    asyncApiRoute(DEL, "/api/notification-channels/:channelId/email/oauth",
        adminOnly(notificationEmailRoute.signOutEmail));
    // A navigation of the browser, which checks its session itself and writes its own answer.
    asyncRoute(GET, "/api/notification-channels/oauth/callback", [],
        notificationEmailRoute.completeEmailOAuth);
    asyncRoute(GET, "/api/notification-channels/oauth/done", [],
        notificationEmailRoute.showEmailOAuthDone);

    // The keyring, and the secrets of backend scripts. A confirmation can check the password.
    asyncApiRoute(GET, "/api/keyring/status", adminOnly(keyringRoute.getStatus));
    asyncApiRoute(PST, "/api/keyring/confirmations", adminOnly(keyringRoute.requestConfirmation));
    asyncRoute(PST, "/api/keyring/confirmations/:ticket",
        [ auth.checkApiAuth, csrfMiddleware, loginRateLimiter ], adminOnly(keyringRoute.confirm),
        apiResultHandler);
    asyncApiRoute(GET, "/api/script-secrets", adminOnly(scriptSecretsRoute.list));
    asyncApiRoute(PUT, "/api/script-secrets/script/:noteId/secrets/:name",
        adminOnly(scriptSecretsRoute.putSecret));
    asyncApiRoute(DEL, "/api/script-secrets/script/:noteId/secrets/:name",
        adminOnly(scriptSecretsRoute.deleteSecret));
    asyncApiRoute(DEL, "/api/script-secrets/script/:noteId/approval",
        adminOnly(scriptSecretsRoute.withdrawApproval));
    asyncApiRoute(GET, "/api/script-secrets/script/:noteId/review",
        adminOnly(scriptSecretsRoute.getReview));

    routes.buildSharedApiRoutes({
        route,
        asyncRoute,
        // The server's asyncRoute never opened a transaction to begin with.
        asyncRouteWithoutTransaction: asyncRoute,
        apiRoute,
        asyncApiRoute,
        apiResultHandler,
        checkApiAuth: auth.checkApiAuth,
        checkApiAuthOrElectron: auth.checkApiAuthOrElectron,
        checkSyncAuth: auth.checkSyncAuth,
        checkBackupDownload: checkDownloadToken("backup"),
        checkAppNotInitialized: auth.checkAppNotInitialized,
        checkSetupAuth: auth.checkSetupAuth,
        checkCredentials: auth.checkCredentials,
        loginRateLimiter,
        uploadMiddlewareWithErrorHandling,
        importMiddlewareWithErrorHandling,
        soundUploadMiddleware,
        csrfMiddleware
    });

    // Only the desktop app opens files this way. The routes write to the disk and answer with a path.
    apiRoute(PST, "/api/notes/:noteId/save-to-tmp-dir", adminOnly(filesRoute.saveNoteToTmpDir));
    apiRoute(PST, "/api/notes/:noteId/upload-modified-file", adminOnly(filesRoute.uploadModifiedFileToNote));

    apiRoute(PST, "/api/attachments/:attachmentId/save-to-tmp-dir", adminOnly(filesRoute.saveAttachmentToTmpDir));
    apiRoute(PST, "/api/attachments/:attachmentId/upload-modified-file", adminOnly(filesRoute.uploadModifiedFileToAttachment));

    // Node only: standalone reads third-party files with the page's `fetch`, under CORS.
    apiRoute(PST, "/api/link-embed/media-proxy", mediaProxyRoute.createProxy);
    asyncRoute(GET, "/api/link-embed/media-proxy/:token", [auth.checkApiAuthOrElectron],
        mediaProxyRoute.streamProxy, null);

    apiRoute(GET, "/api/metrics", adminOnly(metricsRoute.getMetrics));
    asyncApiRoute(GET, "/api/system-checks", systemInfoRoute.systemChecks);
    apiRoute(GET, "/api/network-addresses", adminOnly(systemInfoRoute.getNetworkAddresses));

    // docker health check
    route(GET, "/api/health-check", [], () => ({ status: "ok" }), apiResultHandler);

    asyncRoute(PST, "/api/login/sync", [loginRateLimiter], loginApiRoute.loginSync, apiResultHandler);
    asyncRoute(PST, "/api/login/token", [loginRateLimiter], loginApiRoute.token, apiResultHandler);

    apiRoute(GET, "/api/etapi-tokens", etapiTokensApiRoutes.getTokens);
    apiRoute(PST, "/api/etapi-tokens", etapiTokensApiRoutes.createToken);
    apiRoute(PATCH, "/api/etapi-tokens/:etapiTokenId", etapiTokensApiRoutes.patchToken);
    apiRoute(DEL, "/api/etapi-tokens/:etapiTokenId", etapiTokensApiRoutes.deleteToken);

    apiRoute(GET, "/api/users",             usersApiRoute.getUsers);
    apiRoute(PST, "/api/users",             usersApiRoute.createUser);
    apiRoute(PATCH, "/api/users/:userId",   usersApiRoute.updateUser);
    apiRoute(PST, "/api/users/:userId/setup-link", usersApiRoute.createSetupLink);
    apiRoute(DEL, "/api/users/:userId/etapi-tokens", usersApiRoute.revokeTokens);
    apiRoute(DEL, "/api/users/:userId",     usersApiRoute.deleteUser);
    asyncRoute(PST, "/api/users/me/password",
        [ auth.checkApiAuth, csrfMiddleware, loginRateLimiter ], usersApiRoute.changeOwnPassword,
        apiResultHandler);

    apiRoute(GET,  "/api/notes/:noteId/permissions",        permissionsApiRoute.listPermissions);
    apiRoute(PST,  "/api/permissions",                      permissionsApiRoute.createPermission);
    apiRoute(DEL,  "/api/permissions/:permissionId",        permissionsApiRoute.deletePermission);
    apiRoute(GET,  "/api/notes/:noteId/access",             permissionsApiRoute.getNoteAccess);
    apiRoute(PUT,  "/api/notes/:noteId/access/:userId",     permissionsApiRoute.setNoteAccess);
    apiRoute(DEL,  "/api/notes/:noteId/access/:userId",     permissionsApiRoute.removeNoteAccess);

    // The desktop clipper serves the extension on this computer without a token; a server needs one.
    const clipperMiddleware = isElectron ? [desktopClipperAuth] : [auth.checkEtapiToken];

    route(GET, "/api/clipper/handshake", clipperMiddleware, clipperRoute.handshake, apiResultHandler);
    asyncRoute(PST, "/api/clipper/clippings", clipperMiddleware, clipperRoute.addClipping, apiResultHandler);
    asyncRoute(PST, "/api/clipper/notes", clipperMiddleware, clipperRoute.createNote, apiResultHandler);
    asyncRoute(PST, "/api/clipper/files", clipperMiddleware, clipperRoute.createFile, apiResultHandler);
    route(PST, "/api/clipper/open/:noteId", clipperMiddleware, clipperRoute.openNote, apiResultHandler);
    asyncRoute(GET, "/api/clipper/notes-by-url/:noteUrl", clipperMiddleware, clipperRoute.findNotesByUrl, apiResultHandler);

    asyncRoute(PST, "/api/database/anonymize/:type", [auth.checkApiAuthOrElectron, csrfMiddleware], adminOnly(databaseRoute.anonymize), apiResultHandler);
    apiRoute(GET, "/api/database/anonymized-databases", adminOnly(databaseRoute.getExistingAnonymizedDatabases));
    route(GET, "/api/database/anonymized/download",
        [auth.checkApiAuthOrElectron, checkDownloadToken("anonymized")],
        adminOnly(databaseRoute.downloadAnonymizedDatabase));
    apiRoute(DEL, "/api/database/anonymized", adminOnly(databaseRoute.deleteAnonymizedDatabase));

    if (process.env.TRILIUM_INTEGRATION_TEST === "memory") {
        asyncRoute(PST, "/api/database/rebuild/", [auth.checkApiAuthOrElectron], databaseRoute.rebuildIntegrationTestDatabase, apiResultHandler);
    }

    // backup routes (backups, backup-database, backup/download) are in core
    // VACUUM requires execution outside of transaction
    asyncRoute(PST, "/api/database/vacuum-database", [auth.checkApiAuthOrElectron, csrfMiddleware], adminOnly(databaseRoute.vacuumDatabase), apiResultHandler);
    apiRoute(GET, "/api/database/compaction-estimate", adminOnly(databaseRoute.getCompactionEstimate));

    asyncRoute(PST, "/api/database/find-and-fix-consistency-issues", [auth.checkApiAuthOrElectron, csrfMiddleware], adminOnly(databaseRoute.findAndFixConsistencyIssues), apiResultHandler);

    apiRoute(GET, "/api/database/check-integrity", adminOnly(databaseRoute.checkIntegrity));

    // LLM chat endpoints
    asyncRoute(PST, "/api/llm-chat/stream", [auth.checkApiAuthOrElectron, csrfMiddleware], llmChatRoute.streamChat, null);

    // no CSRF since this is called from android app
    asyncRoute(PST, "/api/sender/login", [loginRateLimiter], loginApiRoute.token, apiResultHandler);
    asyncRoute(PST, "/api/sender/image", [auth.checkEtapiToken, uploadMiddlewareWithErrorHandling], senderRoute.uploadImage, apiResultHandler);
    asyncRoute(PST, "/api/sender/note", [auth.checkEtapiToken], senderRoute.saveNote, apiResultHandler);

    // The OS share sheet posts this form, so it carries no CSRF token; `rejectOtherPages` refuses
    // the same form when another page posts it.
    asyncRoute(PST, "/share-target", [auth.checkApiAuth, shareTargetRoute.rejectOtherPages, shareTargetMiddlewareWithErrorHandling], shareTargetRoute.handleShare, null);

    // POST rather than GET: the URL would otherwise sit in the query string of every access-log
    // line (Trilium's own, and any reverse proxy in front of it), and a pasted URL can carry a
    // one-time token or a signed signature. The body is not logged.

    asyncApiRoute(PST, "/api/onenote-import/device-login", onenoteImportRoute.deviceLogin);
    asyncApiRoute(PST, "/api/onenote-import/device-poll", onenoteImportRoute.devicePoll);
    apiRoute(GET, "/api/onenote-import/status", onenoteImportRoute.getStatus);
    asyncApiRoute(PST, "/api/onenote-import/disconnect", onenoteImportRoute.disconnect);
    asyncApiRoute(GET, "/api/onenote-import/notebooks", onenoteImportRoute.getNotebooks);
    asyncApiRoute(PST, "/api/onenote-import/import", onenoteImportRoute.runImport);

    shareRoutes.register(router);

    etapiAuthRoutes.register(router, [loginRateLimiter]);
    etapiAppInfoRoutes.register(router);
    etapiAttachmentRoutes.register(router);
    etapiAttributeRoutes.register(router);
    etapiBranchRoutes.register(router);
    // Register revisions routes BEFORE notes routes so /etapi/notes/history is matched before /etapi/notes/:noteId
    etapiRevisionsRoutes.register(router);
    etapiNoteRoutes.register(router);
    etapiSpecialNoteRoutes.register(router);
    etapiSpecRoute.register(router);
    etapiBackupRoute.register(router);
    etapiPluginRoutes.register(router);
    etapiMetricsRoute.register(router);
    etapiNotificationRoutes.register(router);
    etapiReminderRoutes.register(router);

    // OCR API
    asyncApiRoute(PST, "/api/ocr/process-note/:noteId", ocrRoute.processNoteOCR);
    asyncApiRoute(PST, "/api/ocr/process-attachment/:attachmentId", ocrRoute.processAttachmentOCR);
    asyncApiRoute(PST, "/api/ocr/batch-process", adminOnly(ocrRoute.batchProcessOCR));
    asyncApiRoute(GET, "/api/ocr/batch-progress", adminOnly(ocrRoute.getBatchProgress));

    asyncApiRoute(GET, "/api/resources", resourcesRoute.getStatus);
    apiRoute(PST, "/api/resources/download", resourcesRoute.startDownload);
    apiRoute(PST, "/api/resources/download/:downloadId/cancel", resourcesRoute.cancelDownload);
    asyncApiRoute(DEL, "/api/resources/foreign/:name", resourcesRoute.deleteForeign);
    asyncApiRoute(DEL, "/api/resources/:id", resourcesRoute.deleteResource);
    apiRoute(GET, "/api/plugins/:pluginId/resources/:resourceId", resourcesRoute.getPluginResource);
    asyncRoute(GET, "/api/plugins/:pluginId/resources/:resourceId/:key/:root/*path", [], resourcesRoute.getPluginResourceFile, null);

    app.use("", router);

    // Started once the startup work in progress has run, so that `/bootstrap` can pass the result on
    // without a request of its own, and nothing on the way to the first page waits for `sysctl`.
    setTimeout(() => void checkCpuArchMismatch());
}

export default {
    register
};
