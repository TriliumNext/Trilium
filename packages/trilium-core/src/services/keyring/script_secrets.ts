/**
 * @module
 *
 * The secrets of backend scripts: `api.secrets` on the owner `script:<noteId>` of the root note
 * of a bundle. A call works only for a bundle loaded from the database whose digest the user
 * approved on this device; code that a page sends runs without a run context and is refused.
 */
import type { SecretBinding } from "@triliumnext/commons";
import { t } from "i18next";

import { getContext } from "../context.js";
import { getCrypto } from "../encryption/crypto.js";
import { getLog } from "../log.js";
import { getNotificationService } from "../notifications/index.js";
import { NotificationError } from "../notifications/model.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { encodeUtf8 } from "../utils/binary.js";
import { isElectron } from "../utils/index.js";
import { checkIdentifier, getKeyring, KeyringError, type KeyringProvider } from "./keyring.js";

export const SCRIPT_OWNER_PREFIX = "script:";
export const PAGE_OWNER_PREFIX = "page:";
export const MAX_SECRETS_PER_OWNER = 50;
export const MAX_FETCH_BODY_BYTES = 1024 * 1024;
export const FETCH_CALLS_PER_MINUTE = 60;

const STANDARD_METHODS = [ "GET", "HEAD", "POST", "PUT", "PATCH", "DELETE" ];
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** The bytes of a header value: no control characters, and nothing beyond Latin-1. */
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
const QUERY_NAME = /^[A-Za-z0-9_.~-]{1,64}$/;
/** Headers that no request of a script sets: transport headers, cookies and the session. */
const TRANSPORT_HEADERS = new Set([
    "host", "content-length", "connection", "transfer-encoding", "expect", "upgrade", "te",
    "trailer", "keep-alive", "cookie"
]);
const ENCODED_SEPARATOR = /%(2f|5c|2e)|\\/i;
const KEYRING_PRODUCER = { kind: "built-in", name: "trilium:keyring" } as const;
const ADVANCED_OPTIONS_LINK = "#root/_hidden/_options/_optionsAdvanced";

/** The facts of a run that no script sets. Code that a page sends has none. */
export interface ScriptSecretRun {
    /** The root note of the bundle, whose `script:` owner the run uses. */
    noteId: string;
    /** The digest of the record that the bundle was built from. */
    digest: string;
    /** The installation of the keyring when the run started. */
    installation: string;
}

export type { SecretBinding };

export interface SecretRequest {
    path: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    responseType?: "text" | "base64";
}

export interface SecretResponse {
    status: number;
    headers: Record<string, string>;
    body: string;
}

export interface ScriptSecretsApi {
    get(name: string): Promise<string | null>;
    set(name: string, value: string, binding?: SecretBinding): Promise<void>;
    has(name: string): Promise<boolean>;
    delete(name: string): Promise<boolean>;
    getNames(): Promise<string[]>;
    fetch(name: string, request: SecretRequest): Promise<SecretResponse>;
}

/** A request with the credential in its place, ready to send. */
export interface AssembledSecretRequest {
    url: string;
    method: string;
    headers: [ string, string ][];
    body?: string;
    responseType: "text" | "base64";
    network: { allowPrivate: boolean; allowLoopback: boolean };
}

/** What sends an assembled request. The server fills it; elsewhere a fetch is `unavailable`. */
export interface SecretFetchPort {
    /** @throws KeyringError with a code alone, never a message that holds the URL. */
    send(request: AssembledSecretRequest): Promise<SecretResponse>;
}

/** The value of an item of a script: the secret, and the destination that it was set for. */
interface StoredSecret {
    value: string;
    binding?: SecretBinding;
}

let fetchPort: SecretFetchPort | null = null;
const fetchCalls = new Map<string, number[]>();
const noticedDigests = new Set<string>();
const callingNoteIds = new Set<string>();

/** Sets what sends the requests of `api.secrets.fetch()`; `null` makes a fetch `unavailable`. */
export function initSecretFetch(port: SecretFetchPort | null) {
    fetchPort = port;
}

export function scriptOwnerOf(noteId: string) {
    return `${SCRIPT_OWNER_PREFIX}${noteId}`;
}

export function pageOwnerOf(noteId: string) {
    return `${PAGE_OWNER_PREFIX}${noteId}`;
}

/**
 * The name of the entry of device state that holds the approved digest of a note's bundle in a
 * document. A hash, since a document ID can hold characters that a name cannot.
 */
export function approvalStateName(documentId: string, noteId: string): string {
    const digest = getCrypto().createHash("sha256", `${documentId}\n${noteId}`);
    const hex = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `approval:${hex.slice(0, 32)}`;
}

/**
 * The root notes of the bundles that called `api.secrets` since the start, approved or not, so
 * that the options list a script without a `#secret` label or an item.
 */
export function getCallingNoteIds(): string[] {
    return [ ...callingNoteIds ];
}

/** The approved digest of a note's bundle in the open document, or `null`. */
export async function getApprovedDigest(noteId: string): Promise<string | null> {
    return await getKeyring().getDeviceState(approvalStateName(getDocumentId(), noteId));
}

/** `api.secrets` of one run. All notes of a bundle share it, so child modules share the secrets. */
export function createScriptSecretsApi(run: ScriptSecretRun | undefined): ScriptSecretsApi {
    return {
        get: (name) => withOwner(run, async (keyring, owner) => {
            const stored = await keyring.get(owner, checkIdentifier(name));
            return stored === null ? null : parseStoredSecret(stored)?.value ?? null;
        }),
        set: (name, value, binding) => withOwner(run, async (keyring, owner, { installation }) => {
            checkIdentifier(name);
            const text = serializeSecret(value, binding);
            const names = await keyring.getNames(owner);
            if (!names.includes(name) && names.length >= MAX_SECRETS_PER_OWNER) {
                throw new KeyringError("too-large");
            }
            await keyring.set(owner, name, text, { installation });
        }),
        has: (name) => withOwner(run, (keyring, owner) =>
            keyring.has(owner, checkIdentifier(name))),
        delete: (name) => withOwner(run, (keyring, owner, { installation }) =>
            keyring.delete(owner, checkIdentifier(name), { installation })),
        getNames: () => withOwner(run, (keyring, owner) => keyring.getNames(owner)),
        fetch: (name, request) => withOwner(run, async (keyring, owner) => {
            const stored = await keyring.get(owner, checkIdentifier(name));
            const secret = stored === null ? null : parseStoredSecret(stored);
            if (!secret?.binding) {
                throw new KeyringError("not-allowed");
            }
            const assembled = assembleSecretRequest(secret.binding, secret.value, request);
            countFetch(owner);
            if (!fetchPort) {
                throw new KeyringError("unavailable");
            }
            return await fetchPort.send(assembled);
        })
    };
}

/**
 * The value of an item of a script: JSON of the secret and its binding, so that a value never
 * reads as a binding.
 *
 * @throws KeyringError `invalid-input` for a value or a binding outside the checks.
 */
export function serializeSecret(value: unknown, binding?: unknown): string {
    if (typeof value !== "string") {
        throw new KeyringError("invalid-input");
    }
    const stored: { v: 1 } & StoredSecret = { v: 1, value };
    if (binding !== undefined) {
        stored.binding = checkBinding(binding);
    }
    return JSON.stringify(stored);
}

/** The secret and its binding, or `null` for a value that no writer of this module wrote. */
export function parseStoredSecret(text: string): StoredSecret | null {
    let stored: unknown;
    try {
        stored = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isPlainObject(stored) || stored.v !== 1 || typeof stored.value !== "string") {
        return null;
    }
    if (stored.binding === undefined) {
        return { value: stored.value };
    }
    try {
        return { value: stored.value, binding: checkBinding(stored.binding) };
    } catch {
        return null;
    }
}

/**
 * Checks a binding and writes it as it is kept: the origin as `URL` writes it, the methods in
 * capitals.
 *
 * @throws KeyringError `invalid-input`.
 */
export function checkBinding(value: unknown): SecretBinding {
    if (!isPlainObject(value) || Object.keys(value).some((key) => !BINDING_FIELDS.has(key))) {
        throw new KeyringError("invalid-input");
    }
    const binding: SecretBinding = {
        origin: checkOrigin(value.origin),
        placement: checkPlacement(value.placement)
    };
    if (value.pathPrefix !== undefined) {
        binding.pathPrefix = checkPathPrefix(value.pathPrefix, binding.origin);
    }
    if (value.methods !== undefined) {
        binding.methods = checkMethods(value.methods);
    }
    if (value.network !== undefined) {
        binding.network = checkNetwork(value.network);
    }
    return binding;
}

/**
 * Builds the request of a fetch: the URL from the origin and the path, with a query credential
 * added by the URL API; checks that it stays at the origin and under the prefix; places the
 * credential. The script names no place for the credential.
 *
 * @throws KeyringError `invalid-input` for a request outside the checks, `not-allowed` for one
 *         that leaves the binding.
 */
export function assembleSecretRequest(
    binding: SecretBinding,
    credential: string,
    request: unknown
): AssembledSecretRequest {
    if (!isPlainObject(request) || Object.keys(request).some((key) => !REQUEST_FIELDS.has(key))
        || typeof request.path !== "string" || !request.path.startsWith("/")) {
        throw new KeyringError("invalid-input");
    }
    const method = request.method === undefined ? "GET" : checkMethods([ request.method ])[0];
    if (!(binding.methods ?? STANDARD_METHODS).includes(method)) {
        throw new KeyringError("not-allowed");
    }

    const path = request.path;
    if (ENCODED_SEPARATOR.test(path) || path.startsWith("//")) {
        throw new KeyringError("not-allowed");
    }
    const url = new URL(path, binding.origin);
    url.hash = "";
    if (url.origin !== binding.origin || url.username || url.password
        || !isUnderPrefix(url.pathname, binding.pathPrefix ?? "/")) {
        throw new KeyringError("not-allowed");
    }

    const headers = checkRequestHeaders(request.headers, binding.placement);
    if ("query" in binding.placement) {
        url.searchParams.set(binding.placement.query, credential);
    } else {
        const headerValue = `${binding.placement.prefix ?? ""}${credential}`;
        if (!HEADER_VALUE.test(headerValue)) {
            throw new KeyringError("invalid-input");
        }
        headers.push([ binding.placement.header, headerValue ]);
    }

    const assembled: AssembledSecretRequest = {
        url: url.href,
        method,
        headers,
        responseType: checkResponseType(request.responseType),
        network: binding.network ?? { allowPrivate: false, allowLoopback: false }
    };
    if (request.body !== undefined) {
        assembled.body = checkBody(request.body, method);
    }
    return assembled;
}

/**
 * Removes the items and the approvals of notes after their erasure, in the installation that the
 * erasure happened in. The removal starts after the synchronous transaction of the erasure ends,
 * so a note that is still stored, after an erasure that was rolled back, keeps them.
 */
export function forgetErasedNotes(noteIds: string[]) {
    for (const noteId of noteIds) {
        callingNoteIds.delete(noteId);
    }
    const keyring = getKeyring();
    const { state, installation } = keyring.getStatus();
    const documentId = optionService.getOptionOrNull("documentId");
    if (noteIds.length === 0 || state === "unavailable" || documentId === null) {
        return;
    }
    void Promise.resolve()
        .then(() => forget(keyring, noteIds, installation, documentId))
        .catch(() => {
            getLog().error("The secrets of erased notes could not be removed.");
        });
}

async function forget(keyring: KeyringProvider, noteIds: string[], installation: string,
    documentId: string) {
    for (const noteId of noteIds) {
        if (getSql().getValue("SELECT 1 FROM notes WHERE noteId = ?", [ noteId ]) === 1) {
            continue;
        }
        await ignoreRefusal(() => keyring.deleteOwner(scriptOwnerOf(noteId), installation));
        await ignoreRefusal(() => keyring.deleteOwner(pageOwnerOf(noteId), installation));
        const approvalName = approvalStateName(documentId, noteId);
        await ignoreRefusal(async () => {
            if (await keyring.getDeviceState(approvalName) !== null) {
                await keyring.setDeviceState(approvalName, null, { installation });
            }
        });
    }
}

/**
 * Runs a call of the keyring. A refusal, such as `locked` or `stale`, leaves the items for the
 * next reset; the store logs a failure of its own.
 */
async function ignoreRefusal(call: () => Promise<unknown>) {
    await call().catch(() => undefined);
}

/** Checks a run, then calls the keyring with the owner of its note. */
async function withOwner<T>(
    run: ScriptSecretRun | undefined,
    call: (keyring: KeyringProvider, owner: string, run: ScriptSecretRun) => Promise<T>
): Promise<T> {
    if (!run) {
        throw new KeyringError("not-allowed");
    }
    const keyring = getKeyring();
    if (keyring.getStatus().installation !== run.installation) {
        throw new KeyringError("stale");
    }
    const owner = scriptOwnerOf(run.noteId);
    checkIdentifier(owner);
    callingNoteIds.add(run.noteId);
    if (await getApprovedDigest(run.noteId) !== run.digest) {
        raiseNotApprovedNotice(run);
        throw new KeyringError("not-approved");
    }
    return await call(keyring, owner, run);
}

/** Counts a fetch of an owner. Over 60 a minute, the call is refused. */
function countFetch(owner: string) {
    const nowMs = Date.now();
    const calls = (fetchCalls.get(owner) ?? []).filter((callMs) => nowMs - callMs < 60_000);
    if (calls.length >= FETCH_CALLS_PER_MINUTE) {
        throw new KeyringError("too-large");
    }
    calls.push(nowMs);
    fetchCalls.set(owner, calls);
}

/** Raises the notice of a bundle that waits for approval, once per digest in a process. */
function raiseNotApprovedNotice(run: ScriptSecretRun) {
    const key = `${run.noteId}\n${run.digest}`;
    if (noticedDigests.has(key)) {
        return;
    }
    noticedDigests.add(key);
    const device = isElectron() ? "desktop" : "server";
    getContext().init(() => {
        try {
            getNotificationService().create({
                id: `trilium:keyring:approval:${run.noteId}`,
                category: "security",
                type: "standard",
                attentionLevel: "medium",
                icon: "bx bx-lock-open-alt",
                title: t("keyring.approval-title"),
                description: t("keyring.approval-description", {
                    device: t(`keyring.device-${device}`)
                }),
                link: ADVANCED_OPTIONS_LINK
            }, KEYRING_PRODUCER);
        } catch (e) {
            const code = e instanceof NotificationError ? e.code : "internal";
            getLog().error(
                `Could not raise the notice of a script that waits for approval: ${code}.`);
        }
    });
}

function getDocumentId() {
    return optionService.getOption("documentId");
}

const BINDING_FIELDS = new Set([ "origin", "placement", "pathPrefix", "methods", "network" ]);
const REQUEST_FIELDS = new Set([ "path", "method", "headers", "body", "responseType" ]);

/** An `https` or `http` origin, without a path, a query or credentials. */
function checkOrigin(value: unknown): string {
    if (typeof value !== "string" || !URL.canParse(value)) {
        throw new KeyringError("invalid-input");
    }
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password
        || url.pathname !== "/" || url.search || url.hash) {
        throw new KeyringError("invalid-input");
    }
    return url.origin;
}

function checkPlacement(value: unknown): SecretBinding["placement"] {
    if (!isPlainObject(value)) {
        throw new KeyringError("invalid-input");
    }
    if (Object.keys(value).length === 1 && typeof value.query === "string"
        && QUERY_NAME.test(value.query)) {
        return { query: value.query };
    }
    const keys = Object.keys(value);
    const header = value.header;
    if (typeof header !== "string" || !HEADER_NAME.test(header) || isTransportHeader(header)
        || keys.some((key) => key !== "header" && key !== "prefix")) {
        throw new KeyringError("invalid-input");
    }
    if (value.prefix === undefined) {
        return { header };
    }
    if (typeof value.prefix !== "string" || value.prefix.length > 64
        || !HEADER_VALUE.test(value.prefix)) {
        throw new KeyringError("invalid-input");
    }
    return { header, prefix: value.prefix };
}

/** A path that starts with `/` and that `URL` writes as it is: no dots, no query, no fragment. */
function checkPathPrefix(value: unknown, origin: string): string {
    if (typeof value !== "string" || !value.startsWith("/") || value.length > 1024
        || /[?#]/.test(value) || ENCODED_SEPARATOR.test(value) || value.startsWith("//")
        || new URL(value, origin).href !== `${origin}${value}`) {
        throw new KeyringError("invalid-input");
    }
    return value;
}

function checkMethods(value: unknown): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new KeyringError("invalid-input");
    }
    const methods = value.map((method) => (typeof method === "string" ? method.toUpperCase() : ""));
    if (methods.some((method) => !STANDARD_METHODS.includes(method))) {
        throw new KeyringError("invalid-input");
    }
    return [ ...new Set(methods) ];
}

function checkNetwork(value: unknown): { allowPrivate: boolean; allowLoopback: boolean } {
    if (!isPlainObject(value) || Object.keys(value).length !== 2
        || typeof value.allowPrivate !== "boolean" || typeof value.allowLoopback !== "boolean") {
        throw new KeyringError("invalid-input");
    }
    return { allowPrivate: value.allowPrivate, allowLoopback: value.allowLoopback };
}

/** The headers of a request: tokens, Latin-1 values, none that the server sets or reserves. */
function checkRequestHeaders(value: unknown, placement: SecretBinding["placement"]) {
    if (value === undefined) {
        return [];
    }
    if (!isPlainObject(value)) {
        throw new KeyringError("invalid-input");
    }
    const placementHeader = "header" in placement ? placement.header.toLowerCase() : null;
    const headers: [ string, string ][] = [];
    for (const [ name, text ] of Object.entries(value)) {
        if (!HEADER_NAME.test(name) || typeof text !== "string" || !HEADER_VALUE.test(text)) {
            throw new KeyringError("invalid-input");
        }
        const lowerName = name.toLowerCase();
        if (isTransportHeader(name) || lowerName === "authorization"
            || lowerName === placementHeader) {
            throw new KeyringError("not-allowed");
        }
        headers.push([ name, text ]);
    }
    return headers;
}

function checkBody(value: unknown, method: string): string {
    if (typeof value !== "string" || method === "GET" || method === "HEAD") {
        throw new KeyringError("invalid-input");
    }
    if (encodeUtf8(value).length > MAX_FETCH_BODY_BYTES) {
        throw new KeyringError("too-large");
    }
    return value;
}

function checkResponseType(value: unknown): "text" | "base64" {
    if (value === undefined || value === "text" || value === "base64") {
        return value ?? "text";
    }
    throw new KeyringError("invalid-input");
}

/** Whether a path is the prefix, or below it at a separator. */
function isUnderPrefix(pathname: string, prefix: string) {
    if (prefix.endsWith("/")) {
        return pathname.startsWith(prefix);
    }
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isTransportHeader(name: string) {
    const lowerName = name.toLowerCase();
    return TRANSPORT_HEADERS.has(lowerName) || lowerName.startsWith("proxy-");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
