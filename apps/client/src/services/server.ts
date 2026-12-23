import type { AccessRefusal, StandaloneApi } from "@triliumnext/commons";

import { t } from "./i18n.js";
import { getSetupAuthToken } from "./setup_auth.js";
import { takeStartupResponse } from "./startup_requests.js";
import utils, { isShare } from "./utils.js";
import ValidationError from "./validation_error.js";

type Headers = Record<string, string | null | undefined>;

interface Response {
    headers: Headers;
    body: unknown;
}

export interface StandardResponse {
    success: boolean;
}

async function getHeaders(headers?: Headers) {
    if (isShare) {
        return {};
    }

    const activeNoteContext = glob.appContext?.tabManager ? glob.appContext.tabManager.getActiveContext() : null;

    // headers need to be lowercase because node.js automatically converts them to lower case
    // also avoiding using underscores instead of dashes since nginx filters them out by default
    const allHeaders: Headers = {
        "trilium-component-id": glob.componentId,
        "trilium-local-now-datetime": utils.localNowDateTime(),
        "trilium-hoisted-note-id": activeNoteContext ? activeNoteContext.hoistedNoteId : null,
        "x-csrf-token": glob.csrfToken,
        // What unlocks the setup wizard where a knowledge base is sitting behind it. Null on every
        // other page, and dropped below along with every other header that has no value.
        "trilium-setup-auth": getSetupAuthToken()
    };

    for (const headerName in headers) {
        if (headers[headerName]) {
            allHeaders[headerName] = headers[headerName];
        }
    }

    return allHeaders;
}

/** Rebuilds the headers for a retry: the caller's own headers, with a fresh `glob.csrfToken`. */
async function getRetryHeaders(headers: Headers) {
    return {
        ...headers,
        ...await getHeaders({ "trilium-component-id": headers["trilium-component-id"] })
    };
}

async function getWithSilentNotFound<T>(url: string, componentId?: string) {
    return await call<T>("GET", url, componentId, { silentNotFound: true });
}

/**
 * @param raw if `true`, the value will be returned as a string instead of a JavaScript object if JSON, XMLDocument if XML, etc.
 * @param silence suppresses the error toast for a 400, a 404 or a 409, for a caller that shows the
 * failure itself.
 */
async function get<T>(
    url: string, componentId?: string, raw?: boolean,
    silence?: Pick<CallOptions, "silentBadRequest" | "silentNotFound" | "silentConflict">
) {
    return await call<T>("GET", url, componentId, { raw, ...silence });
}

/** Gets without an error toast for a 400, 404 or 500, for a caller that handles the failure. */
async function getWithSilentErrors<T>(url: string, componentId?: string, raw?: boolean) {
    return await call<T>("GET", url, componentId, {
        raw, silentBadRequest: true, silentNotFound: true, silentInternalServerError: true
    });
}

async function getWithSilentUnauthorized<T>(url: string, componentId?: string) {
    return await call<T>("GET", url, componentId, { silentUnauthorized: true });
}

/** @param silence suppresses the error toast for a 409, for a caller that handles the conflict. */
async function post<T>(
    url: string, data?: unknown, componentId?: string, silence?: Pick<CallOptions, "silentConflict">
) {
    return await call<T>("POST", url, componentId, { data, ...silence });
}

async function postWithSilentInternalServerError<T>(url: string, data?: unknown, componentId?: string) {
    return await call<T>("POST", url, componentId, { data, silentInternalServerError: true });
}

/**
 * Posts without an error toast for a 400, 404, 409 or 500, for a caller that handles the failure.
 *
 * @param headers headers added to the default ones.
 */
async function postWithSilentErrors<T>(
    url: string, data?: unknown, componentId?: string, headers?: Record<string, string>
) {
    return await call<T>("POST", url, componentId, {
        data, headers, silentBadRequest: true, silentNotFound: true, silentConflict: true,
        silentInternalServerError: true
    });
}

/**
 * For an operation that runs in minutes rather than seconds — see {@link CallOptions.timeoutMs}. The
 * work carries on server-side whatever the client does, so giving up early does not stop it; it only
 * loses the answer, and reports a failure for something that is still succeeding.
 */
async function getWithTimeout<T>(url: string, timeoutMs: number, componentId?: string) {
    return await call<T>("GET", url, componentId, { timeoutMs });
}

/**
 * The POST counterpart of {@link getWithTimeout}. `silence` suppresses the error toast for a
 * caller that shows the failure itself.
 */
async function postWithTimeout<T>(
    url: string, timeoutMs: number, data?: unknown, componentId?: string,
    silence?: Pick<CallOptions, "silentBadRequest" | "silentNotFound" | "silentConflict"
        | "silentInternalServerError">
) {
    return await call<T>("POST", url, componentId, { data, timeoutMs, ...silence });
}

/**
 * @param options suppresses the error toast for a 400, a 404 or a 409, for a caller that
 * handles the failure itself, and adds headers to the default ones.
 */
async function put<T>(
    url: string, data?: unknown, componentId?: string,
    options?: Pick<CallOptions,
        "silentBadRequest" | "silentNotFound" | "silentConflict" | "headers">
) {
    return await call<T>("PUT", url, componentId, { data, ...options });
}

/**
 * @param silence suppresses the error toast for a 400, a 404 or a 409, for a caller that shows the
 * failure itself.
 */
async function patch<T>(
    url: string, data: unknown, componentId?: string,
    silence?: Pick<CallOptions, "silentBadRequest" | "silentNotFound" | "silentConflict">
) {
    return await call<T>("PATCH", url, componentId, { data, ...silence });
}

/**
 * @param data a body, for a route that needs one, such as a token.
 * @param silence suppresses the error toast for a 400, a 404 or a 409, for a caller that
 * handles the failure itself.
 */
async function remove<T>(
    url: string, componentId?: string, data?: unknown,
    silence?: Pick<CallOptions, "silentBadRequest" | "silentNotFound" | "silentConflict">
) {
    return await call<T>("DELETE", url, componentId, { data, ...silence });
}

async function upload(url: string, fileToUpload: File, componentId?: string, method = "PUT") {
    const doUpload = async () => uploadForm(url, {
        method,
        headers: await getHeaders(componentId ? {
            "trilium-component-id": componentId
        } : undefined),
        fields: {},
        file: fileToUpload,
        timeoutMs: UPLOAD_TIMEOUT
    });

    try {
        return await doUpload();
    } catch (e: unknown) {
        // jQuery rejects with the jqXHR object
        const jqXhr = e as JQuery.jqXHR;
        if (jqXhr?.status && isCsrfError(jqXhr.status, jqXhr.responseText)) {
            await refreshCsrfToken();
            return await doUpload();
        }
        throw e;
    }
}

export interface UploadFormOptions {
    method: string;
    headers: Headers;
    fields: Record<string, string>;
    /** Sent as the form's `upload` field. */
    file: File;
    timeoutMs: number;
    /** Passed to jQuery, which otherwise picks a parser from the response's content type. */
    dataType?: "json";
}

/** What `uploadForm()` rejects with on an error status: the fields of a jqXHR that callers read. */
export interface UploadFormError {
    status: number;
    responseText: string;
}

const UPLOAD_TIMEOUT = 60 * 60 * 1000;

/**
 * Sends a multipart form carrying one file and resolves with the parsed response. The standalone
 * leader tab hands the `File` to its worker through `standaloneApi.localUpload`, so the page never
 * reads it and an import can read a zip one entry at a time; everywhere else it goes out as an XHR.
 * Rejects with an {@link UploadFormError} on an error status.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the parsed body of whatever the route answers, as `$.ajax` gives it
async function uploadForm(url: string, options: UploadFormOptions): Promise<any> {
    const headers: Record<string, string> = {};
    for (const [ name, value ] of Object.entries(options.headers)) {
        if (value) {
            headers[name] = value;
        }
    }

    const localUpload = getLocalUpload();
    if (localUpload) {
        return await localUploadForm(localUpload, url, headers, options);
    }

    const formData = new FormData();
    formData.append("upload", options.file);
    for (const [ name, value ] of Object.entries(options.fields)) {
        formData.append(name, value);
    }

    return await $.ajax({
        url: window.glob.baseApiUrl + url,
        headers,
        data: formData,
        type: options.method,
        dataType: options.dataType,
        timeout: options.timeoutMs,
        contentType: false, // NEEDED, DON'T REMOVE THIS
        processData: false // NEEDED, DON'T REMOVE THIS
    });
}

/** The standalone leader tab's in-page upload to its worker, or `undefined` elsewhere. */
function getLocalUpload() {
    return USE_LOCAL_FETCH ? window.standaloneApi?.localUpload : undefined;
}

async function localUploadForm(
    localUpload: NonNullable<StandaloneApi["localUpload"]>,
    url: string,
    headers: Record<string, string>,
    options: UploadFormOptions
): Promise<unknown> {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const expiry = new Promise<never>((_, rej) => {
        timeoutHandle = setTimeout(
            () => rej(new Error(`Timed out after ${options.timeoutMs}ms: ${options.method} ${url}`)),
            options.timeoutMs
        );
    });

    let resp: globalThis.Response;
    try {
        resp = await Promise.race([
            localUpload(window.glob.baseApiUrl + url, {
                method: options.method,
                headers,
                fields: options.fields,
                file: options.file
            }),
            expiry
        ]);
    } finally {
        clearTimeout(timeoutHandle);
    }

    const responseText = await resp.text();
    if (!resp.ok) {
        throw { status: resp.status, responseText } satisfies UploadFormError;
    }
    if ((resp.headers.get("content-type") ?? "").includes("json")) {
        return responseText ? JSON.parse(responseText) : null;
    }
    return responseText;
}

let maxKnownEntityChangeId = 0;

let csrfRefreshInProgress: Promise<void> | null = null;

/**
 * Re-fetches /bootstrap to obtain a fresh CSRF token. This is needed when the
 * server session expires (e.g. mobile tab backgrounded for a long time) and the
 * existing CSRF token is no longer valid.
 *
 * Coalesces concurrent calls so only one bootstrap request is in-flight at a time.
 */
async function refreshCsrfToken(): Promise<void> {
    if (csrfRefreshInProgress) {
        return csrfRefreshInProgress;
    }

    csrfRefreshInProgress = (async () => {
        try {
            const response = await fetch(`./bootstrap${window.location.search}`, { cache: "no-store" });
            if (response.ok) {
                const json = await response.json();
                glob.csrfToken = json.csrfToken;
            }
        } finally {
            csrfRefreshInProgress = null;
        }
    })();

    return csrfRefreshInProgress;
}

function isCsrfError(status: number, responseText: string): boolean {
    if (status !== 403) {
        return false;
    }
    try {
        const body = JSON.parse(responseText);
        return body.message === "Invalid CSRF token";
    } catch {
        return false;
    }
}

interface CallOptions {
    data?: unknown;
    silentNotFound?: boolean;
    silentInternalServerError?: boolean;
    /** Suppresses the error toast for a 400, for callers that show the server's message themselves. */
    silentBadRequest?: boolean;
    /** Suppresses the error toast for a 409, for callers that handle the conflict themselves. */
    silentConflict?: boolean;
    /** Suppresses the generic error toast for a 401, for callers that present the failure themselves
     *  (e.g. the OneNote import dialog showing an expired connection inline, with the server's reason). */
    silentUnauthorized?: boolean;
    // If `true`, the value will be returned as a string instead of a JavaScript object if JSON, XMLDocument if XML, etc.
    raw?: boolean;
    /** Used internally to prevent infinite retry loops on CSRF refresh. */
    csrfRetried?: boolean;
    /**
     * How long to wait before giving up, for the few operations that legitimately run past
     * {@link DEFAULT_TIMEOUT} — a database rebuild, an erasure sweeping a large database. Left unset
     * everywhere else, so an ordinary request that hangs still fails rather than hanging its caller.
     */
    timeoutMs?: number;
    /** Headers added to the default ones, such as the credentials of {@link withCredentials}. */
    headers?: Record<string, string>;
}

/** The password, and a second factor code when the server asks for one. */
export interface Credentials {
    password: string;
    code: string;
}

/**
 * Sends a request to a route that asks for the password and, when a factor is set, a code.
 *
 * @param silence suppresses the error toast for a 400, a 404 or a 409, for a caller that shows the
 * failure itself.
 */
async function withCredentials<T>(
    method: "POST" | "PUT" | "DELETE", url: string, data: unknown, { password, code }: Credentials,
    silence?: Pick<CallOptions, "silentBadRequest" | "silentNotFound" | "silentConflict">
) {
    // `checkCredentials()` reads the password after the colon and ignores the user name.
    const bytes = new TextEncoder().encode(`user:${password}`);
    const headers: Record<string, string> = { "trilium-cred": btoa(String.fromCharCode(...bytes)) };
    if (code) {
        headers["trilium-totp"] = code;
    }
    return await call<T>(method, url, undefined, { data, headers, ...silence });
}

/**
 * Long enough for any request the UI makes while someone waits on it. Operations measured in
 * minutes state their own — see {@link CallOptions.timeoutMs}.
 */
const DEFAULT_TIMEOUT = 60000;

/**
 * Whether a standalone tab that owns the SQLite worker answers its own API calls, rather than
 * letting the XHR below reach that same worker through the service worker's forwarding.
 *
 * Build with `VITE_DISABLE_LOCAL_FETCH=true` to take the service worker's route instead, which is
 * what compares the two transports. An unset variable keeps the direct path, so a build that does
 * not name the variable still gets it.
 */
const USE_LOCAL_FETCH = import.meta.env.VITE_DISABLE_LOCAL_FETCH !== "true";

async function call<T>(method: string, url: string, componentId?: string, options: CallOptions = {}) {
    const headers = await getHeaders({
        "trilium-component-id": componentId,
        ...options.headers
    });
    const { data } = options;

    if (method === "GET" && !options.raw) {
        const startup = await takeStartupBody(url);
        if (startup) return startup.body as T;
    }

    // In Electron the page is loaded from the `trilium-app://` custom
    // protocol, whose handler routes everything through the same Express
    // app the browser build talks to over HTTP. So a single $.ajax path
    // covers both — no IPC bridge needed.
    const resp = await ajax(url, method, data, headers, options);
    recordMaxEntityChangeId(resp.headers["trilium-max-entity-change-id"]);

    return resp.body as T;
}

/**
 * The body of the request `index.ts` started for `url` as the app started, if it did and the
 * request succeeded; otherwise `call()` sends the request itself, reporting any failure.
 */
async function takeStartupBody(url: string): Promise<{ body: unknown } | undefined> {
    const request = takeStartupResponse(url);
    if (!request) return;

    try {
        const response = await request;
        if (!response.ok) return;
        recordMaxEntityChangeId(response.headers.get("trilium-max-entity-change-id"));
        return { body: await response.json() };
    } catch {
        return;
    }
}

function recordMaxEntityChangeId(header: string | null | undefined) {
    if (header?.trim()) {
        maxKnownEntityChangeId = Math.max(maxKnownEntityChangeId, parseInt(header));
    }
}

function ajax(url: string, method: string, data: unknown, headers: Headers, opts: CallOptions): Promise<Response> {
    // The standalone leader tab defines `standaloneApi.localFetch`, which the in-page SQLite
    // worker answers directly — the XHR below would reach the same worker through the service
    // worker's forwarding. Follower tabs and the other builds leave it unset.
    const localFetch = USE_LOCAL_FETCH ? window.standaloneApi?.localFetch : undefined;
    if (localFetch) {
        return localAjax(localFetch, url, method, data, headers, opts);
    }

    return new Promise((res, rej) => {
        const options: JQueryAjaxSettings = {
            url: window.glob.baseApiUrl + url,
            type: method,
            headers,
            timeout: opts.timeoutMs ?? DEFAULT_TIMEOUT,
            success: (body, _textStatus, jqXhr) => {
                const respHeaders: Headers = {};

                jqXhr
                    .getAllResponseHeaders()
                    .trim()
                    .split(/[\r\n]+/)
                    .forEach((line) => {
                        const parts = line.split(": ");
                        const header = parts.shift();
                        if (header) {
                            respHeaders[header] = parts.join(": ");
                        }
                    });

                res({
                    body,
                    headers: respHeaders
                });
            },
            error: async (jqXhr) => {
                if (jqXhr.status === 0) {
                    // don't report requests that are rejected by the browser, usually when the user is refreshing or going to a different page.
                    rej("rejected by browser");
                    return;
                }

                // If the CSRF token is stale (e.g. session expired while tab was backgrounded),
                // refresh it and retry the request once.
                if (!opts.csrfRetried && isCsrfError(jqXhr.status, jqXhr.responseText)) {
                    try {
                        await refreshCsrfToken();
                        const retryHeaders = await getRetryHeaders(headers);
                        const retryResult = await ajax(url, method, data, retryHeaders, { ...opts, csrfRetried: true });
                        res(retryResult);
                        return;
                    } catch (retryErr) {
                        rej(retryErr);
                        return;
                    }
                }

                if (opts.silentNotFound && jqXhr.status === 404) {
                    // report nothing
                } else if (opts.silentInternalServerError && jqXhr.status === 500) {
                    // report nothing
                } else if (opts.silentUnauthorized && jqXhr.status === 401) {
                    // report nothing
                } else if (opts.silentBadRequest && jqXhr.status === 400) {
                    // report nothing
                } else if (opts.silentConflict && jqXhr.status === 409) {
                    // report nothing
                } else {
                    try {
                        await reportError(method, url, jqXhr.status, jqXhr.responseText);
                    } catch {
                        // reportError may throw (e.g. ValidationError); ensure rej() is still called below.
                    }
                }

                rej(jqXhr.responseText);
            }
        };

        if (opts.raw) {
            options.dataType = "text";
        }

        if (data) {
            try {
                options.data = JSON.stringify(data);
            } catch (e) {
                console.log("Can't stringify data: ", data, " because of error: ", e);
            }
            options.contentType = "application/json";
        }

        $.ajax(options);
    });
}

/**
 * The `ajax()` fast path for the standalone leader tab: the same request shape, response contract
 * and error handling, but answered by `standaloneApi.localFetch` instead of an XHR.
 */
async function localAjax(
    localFetch: (request: Request) => Promise<globalThis.Response>,
    url: string,
    method: string,
    data: unknown,
    headers: Headers,
    opts: CallOptions
): Promise<Response> {
    const requestHeaders: Record<string, string> = {};
    for (const [ name, value ] of Object.entries(headers)) {
        if (value) {
            requestHeaders[name] = value;
        }
    }

    let body: string | undefined;
    if (data) {
        try {
            body = JSON.stringify(data);
            requestHeaders["content-type"] = "application/json";
        } catch (e) {
            console.log("Can't stringify data: ", data, " because of error: ", e);
        }
    }

    // The worker carries on with a request this stops waiting for, the same way the XHR path
    // abandons one still in flight. Nothing else bounds the wait: a worker that died rejects what
    // it was holding, but one stuck inside a request never answers it.
    const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT;
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    const expiry = new Promise<never>((_, rej) => {
        timeoutHandle = setTimeout(() => rej(new Error(`Timed out after ${timeoutMs}ms: ${method} ${url}`)), timeoutMs);
    });

    const request = new Request(window.glob.baseApiUrl + url, { method, headers: requestHeaders, body });
    const startedAt = performance.now();

    let resp: globalThis.Response;
    try {
        resp = await Promise.race([ localFetch(request), expiry ]);
    } finally {
        clearTimeout(timeoutHandle);
        if (import.meta.env.DEV) {
            // This transport opens no XHR, so devtools' network panel lists none of these.
            console.debug(`[api] ${method} ${url} ${(performance.now() - startedAt).toFixed(1)}ms`);
        }
    }

    const responseText = await resp.text();

    if (!resp.ok) {
        // If the CSRF token is stale (e.g. session expired while tab was backgrounded),
        // refresh it and retry the request once.
        if (!opts.csrfRetried && isCsrfError(resp.status, responseText)) {
            await refreshCsrfToken();
            const retryHeaders = await getRetryHeaders(headers);
            return await ajax(url, method, data, retryHeaders, { ...opts, csrfRetried: true });
        }

        const silenced = (opts.silentNotFound && resp.status === 404)
            || (opts.silentInternalServerError && resp.status === 500)
            || (opts.silentUnauthorized && resp.status === 401)
            || (opts.silentBadRequest && resp.status === 400)
            || (opts.silentConflict && resp.status === 409);

        if (!silenced) {
            try {
                await reportError(method, url, resp.status, responseText);
            } catch {
                // reportError may throw (e.g. ValidationError); the throw below signals the caller either way.
            }
        }

        throw responseText;
    }

    const respHeaders: Headers = {};
    for (const [ name, value ] of resp.headers.entries()) {
        respHeaders[name] = value;
    }

    let respBody: unknown = responseText;
    if (!opts.raw && (resp.headers.get("content-type") ?? "").includes("json")) {
        respBody = responseText ? JSON.parse(responseText) : null;
    }

    return { body: respBody, headers: respHeaders };
}

function getRefusalMessage(reason: AccessRefusal["reason"]) {
    switch (reason) {
        case "admin-only": return t("server.refused_admin_only");
        case "foreign-note-placement": return t("server.refused_foreign_note_placement");
        case "owner-only-sharing": return t("server.refused_owner_only_sharing");
        case "untrusted-script": return t("server.refused_untrusted_script");
        default: return t("server.refused_read_only_note");
    }
}

async function reportError(method: string, url: string, statusCode: number, response: unknown) {
    let message = response;

    if (typeof response === "string") {
        try {
            response = JSON.parse(response);
            message = (response as any).message;
        } catch (e) {}
    }

    // Dynamic import to avoid circular dependency (toast → app_context → options → server).
    const toastService = (await import("./toast.js")).default;

    const messageStr = (typeof message === "string" ? message : JSON.stringify(message)) || "-";

    const refusal = statusCode === 403 && response && typeof response === "object" ? response as Partial<AccessRefusal> : {};
    if (refusal.reason) {
        // One toast for all refusals, since an editor can send its save again and again.
        toastService.showPersistent({
            id: "access-refused",
            icon: "bx bx-lock-alt",
            message: getRefusalMessage(refusal.reason),
            notes: refusal.noteId ? [ refusal.noteId ] : undefined,
            timeout: 6000
        });
        return;
    }

    if ([400, 404].includes(statusCode) && response && typeof response === "object") {
        toastService.showError(messageStr);
        throw new ValidationError({
            requestUrl: url,
            method,
            statusCode,
            ...response
        });
    } else {
        toastService.showErrorTitleAndMessage(
            t("server.unknown_http_error_title"),
            t("server.unknown_http_error_content", { statusCode, method, url, message: messageStr }),
            15_000);
        window.logError(`${statusCode} ${method} ${url} - ${message}`);
    }
}

export default {
    get,
    getWithSilentNotFound,
    getWithSilentErrors,
    getWithSilentUnauthorized,
    getWithTimeout,
    post,
    postWithSilentErrors,
    postWithSilentInternalServerError,
    postWithTimeout,
    put,
    patch,
    remove,
    upload,
    uploadForm,
    // don't remove, used from CKEditor image upload!
    getHeaders,
    getLocalUpload,
    getMaxKnownEntityChangeId: () => maxKnownEntityChangeId,
    refreshCsrfToken,
    withCredentials
};
