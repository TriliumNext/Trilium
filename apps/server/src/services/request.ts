"use strict";

import { type CookieJar, type ExecOpts, type FetchApiOpts, type FetchedResource, type FetchResourceOpts, getLog, type RequestProvider, sync_options as syncOptions } from "@triliumnext/core";
import { readCappedResponse, RequestStallError, RequestStatusError } from "@triliumnext/core/src/services/request.js";
import url from "url";
import zlib from "zlib";

import { createPinnedLookup, safeFetch, validateHostResolution, validateUrl } from "./safe_fetch.js";

// this service provides abstraction over node's HTTP/HTTPS modules.
// Subclasses (e.g. apps/desktop's ElectronRequestProvider) can override
// `getClient` to plug in alternative transports such as `electron.net`
// (which honours the system proxy).

export interface ClientOpts {
    method: string;
    url: string;
    protocol?: string | null;
    host?: string | null;
    port?: string | null;
    path?: string | null;
    timeout?: number;
    headers?: Record<string, string | number>;
    agent?: any;
    proxy?: string | null;
    /**
     * Resolves the host for the node http/https clients. Supplying one keeps a connection on an
     * address that has already been vetted, rather than on whatever DNS answers at connect time.
     */
    lookup?: unknown;
    /** Chromium HTTP cache mode, read by `electron.net` and ignored by the node clients. */
    cache?: "default" | "no-store";
}

/** The most bytes that `getImage()` reads into memory for one picture. */
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

/** How long `getImage()` waits for one whole picture. */
export const IMAGE_TIMEOUT_MS = 2 * 60_000;

type RequestEvent = "error" | "response" | "abort" | "finish";

interface NetRequest {
    on(event: RequestEvent, cb: (e: any) => void): void;
    end(payload?: string | Uint8Array): void;
    /** Electron's `ClientRequest` cancels with `abort()`; Node's prefers `destroy()`. */
    abort?(): void;
    destroy?(): void;
}

export interface Client {
    request(opts: ClientOpts): NetRequest;
}

const HTTP = "http:",
    HTTPS = "https:";

function generateError(
    opts: {
        method: string;
        url: string;
    },
    message: string
) {
    return new Error(`Request to ${opts.method} ${opts.url} failed, error: ${message}`);
}

async function getProxyAgent(opts: ClientOpts) {
    if (!opts.proxy) {
        return null;
    }

    const { protocol } = url.parse(opts.url);

    if (!protocol || ![HTTP, HTTPS].includes(protocol)) {
        return null;
    }

    const AgentClass = HTTP === protocol ? (await import("http-proxy-agent")).HttpProxyAgent : (await import("https-proxy-agent")).HttpsProxyAgent;

    return new AgentClass(opts.proxy);
}

export default class NodeRequestProvider implements RequestProvider {

    /**
     * Resolves the HTTP client for a given request. The default implementation
     * picks Node's `http` or `https` module based on the URL scheme. Subclasses
     * may override to provide a transport that supports system proxy etc.
     */
    protected async getClient(opts: ClientOpts): Promise<Client> {
        const { protocol } = url.parse(opts.url);

        if (protocol === "http:" || protocol === "https:") {
            return await import(protocol.substr(0, protocol.length - 1));
        } else {
            throw new Error(`Unrecognized protocol '${protocol}'`);
        }
    }

    /**
     * Whether `client` hands bodies over already decoded from their `Content-Encoding`. Node's
     * `http` does not, so {@link exec} asks for brotli or gzip and decodes the body itself.
     */
    protected decodesContentEncoding(_client: Client): boolean {
        return false;
    }

    async exec<T>(opts: ExecOpts): Promise<T> {
        const client = this.getClient(opts);

        // hack for cases where electron.net does not work, but we don't want to set proxy
        if (opts.proxy === "noproxy") {
            opts.proxy = null;
        }

        const paging = opts.paging || {
            pageCount: 1,
            pageIndex: 0,
            requestId: "n/a"
        };

        const proxyAgent = await getProxyAgent(opts);
        const parsedTargetUrl = url.parse(opts.url);
        const resolvedClient = await client;
        const clientDecodes = this.decodesContentEncoding(resolvedClient);

        return new Promise((resolve, reject) => {
            try {
                const headers: Record<string, string | number> = {
                    Cookie: (opts.cookieJar && opts.cookieJar.header) || "",
                    "Content-Type": requestContentType(opts.body, paging.pageCount),
                    pageCount: paging.pageCount,
                    pageIndex: paging.pageIndex,
                    requestId: paging.requestId
                };

                if (!clientDecodes) {
                    headers["Accept-Encoding"] = "br, gzip";
                }

                if (opts.auth) {
                    headers["trilium-cred"] = Buffer.from(`dummy:${opts.auth.password}`).toString("base64");
                    if (opts.auth.totpToken) {
                        headers["trilium-totp"] = opts.auth.totpToken;
                    }
                }

                const request = resolvedClient.request({
                    method: opts.method,
                    // url is used by electron net module
                    url: opts.url,
                    // 4 fields below are used by http and https node modules
                    protocol: parsedTargetUrl.protocol,
                    host: parsedTargetUrl.hostname,
                    port: parsedTargetUrl.port,
                    path: parsedTargetUrl.path,
                    timeout: opts.timeout, // works only for node.js client
                    headers,
                    agent: proxyAgent,
                    // Chromium caches a 301 indefinitely, so a cached redirect would outlive a fixed sync host.
                    cache: "no-store"
                });

                // A response that stops arriving for `idleTimeout` is given up, however long it has taken.
                let idleTimer: ReturnType<typeof setTimeout> | undefined;
                const restartIdleTimer = () => {
                    if (!opts.idleTimeout) {
                        return;
                    }
                    clearTimeout(idleTimer);
                    idleTimer = setTimeout(() => {
                        cancelRequest(request);
                        reject(new RequestStallError(generateError(opts, `no data for ${opts.idleTimeout}ms`).message));
                    }, opts.idleTimeout);
                };

                request.on("finish", () => opts.onSent?.());

                request.on("error", (err) => {
                    clearTimeout(idleTimer);
                    reject(generateError(opts, err));
                });

                request.on("response", (response) => {
                    restartIdleTimer();
                    // Once headers arrive, `electron.net` reports a mid-body failure by
                    // destroying the response stream rather than the request. An "error"
                    // event with no listener is rethrown by Node and crashes the Electron
                    // main process, so this listener is load-bearing, not defensive.
                    response.on("error", (err: unknown) => {
                        clearTimeout(idleTimer);
                        reject(generateError(opts, String(err)));
                    });

                    if (opts.cookieJar && response.headers["set-cookie"]) {
                        absorbSetCookies(opts.cookieJar, response.headers["set-cookie"]);
                    }

                    // A compressed body is decoded on the thread pool while it arrives.
                    const encoding = response.headers["content-encoding"];
                    const decoder = clientDecodes ? null : createContentDecoder(encoding);
                    if (decoder === undefined) {
                        clearTimeout(idleTimer);
                        cancelRequest(request);
                        reject(generateError(opts, `Unsupported Content-Encoding '${encoding}'`));
                        return;
                    }

                    const chunks: Buffer[] = [];

                    response.on("data", (chunk: Buffer) => {
                        restartIdleTimer();
                        if (decoder) {
                            decoder.write(chunk);
                        } else {
                            chunks.push(chunk);
                        }
                    });

                    response.on("end", () => {
                        clearTimeout(idleTimer);
                        if (decoder) {
                            decoder.end();
                        } else {
                            settle(Buffer.concat(chunks));
                        }
                    });

                    if (decoder) {
                        decoder.on("data", (chunk: Buffer) => chunks.push(chunk));
                        decoder.on("end", () => settle(Buffer.concat(chunks)));
                        decoder.on("error", (err) => {
                            clearTimeout(idleTimer);
                            cancelRequest(request);
                            reject(generateError(opts, err.message));
                        });
                    }

                    function settle(body: Buffer) {
                        let responseStr = "";

                        if (opts.responseType === "bytes" && [200, 404].includes(response.statusCode)) {
                            resolve((response.statusCode === 200 ? body : null) as T);
                            return;
                        }

                        // use Buffer instead of string concatenation to avoid implicit decoding for each chunk
                        // decode the entire data chunks explicitly as utf-8
                        responseStr = body.toString("utf-8");

                        if ([200, 201, 204].includes(response.statusCode)) {
                            try {
                                const jsonObj = responseStr.trim() ? JSON.parse(responseStr) : null;

                                resolve(jsonObj);
                            } catch (e: any) {
                                getLog().error(`Failed to deserialize sync response: ${responseStr}`);

                                reject(generateError(opts, e.message));
                            }
                        } else {
                            let errorMessage;

                            try {
                                const jsonObj = JSON.parse(responseStr);

                                errorMessage = jsonObj?.message || "";
                            } catch (e: any) {
                                errorMessage = responseStr.substr(0, Math.min(responseStr.length, 100));
                            }

                            const message = generateError(opts, `${response.statusCode} ${response.statusMessage} ${errorMessage}`).message;
                            reject(new RequestStatusError(message, response.statusCode));
                        }
                    }
                });

                let payload: string | Uint8Array | undefined;

                if (opts.body instanceof Uint8Array) {
                    payload = opts.body;
                } else if (opts.body) {
                    payload = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
                }

                request.end(payload);
                restartIdleTimer();
            } catch (e: any) {
                reject(generateError(opts, e.message));
            }
        });
    }

    /**
     * Fetches a third-party resource, hardened the same way {@link getImage} is: the address is
     * vetted, the name resolved, the private ranges refused, and the connection pinned to the
     * addresses that were actually checked, so a second lookup cannot answer differently.
     *
     * This is the runtime where all of that is possible, and where it is most needed — the network
     * a server can see is not one the author of a note is entitled to reach through it.
     */
    async fetchResource(resourceUrl: string, opts: FetchResourceOpts): Promise<FetchedResource> {
        const response = await safeFetch(resourceUrl, {
            method: opts.method, headers: opts.headers
        });

        return await readCappedResponse(response, opts.maxBytes, opts.prefixLength);
    }

    /**
     * Calls a configured API endpoint, vetted the same way {@link fetchResource} is but under a
     * policy that fits what is being called rather than what a note linked to.
     *
     * Three things differ, and each is the endpoint's nature rather than a relaxation for its own
     * sake. A private address is allowed where the caller says the operator chose the destination,
     * because a model server on this machine is the ordinary case and the ranges that stay refused
     * are the ones nothing is served on. No deadline is imposed, because a completion runs for
     * however long the model takes and the caller carries its own abort. And a redirect is refused
     * outright: the hop would be re-vetted as an address, but the request's `Authorization` header
     * would go with it, and an API key is not something to hand to whoever a base URL names.
     */
    async fetchApi(url: string, init: RequestInit, opts: FetchApiOpts): Promise<Response> {
        return await safeFetch(url, init, {
            allowPrivateNetwork: opts.allowPrivateNetwork,
            timeoutMs: null,
            maxRedirects: 0
        });
    }

    /**
     * Fetches an image named by note content.
     *
     * The URL comes from whoever wrote the note, and a note is not always written by the person
     * whose server fetches it — a clipped page and an imported file both name their own images. So
     * the address is vetted before anything is sent: the server's own network is not somewhere note
     * content gets to reach, and what comes back is stored as an attachment the author can read.
     *
     * Vetting an address and then connecting to a name would leave the two free to disagree, so the
     * connection is pinned to the addresses that were actually checked. The pin is honoured by the
     * node clients; `electron.net` and a proxy each resolve the host themselves, and there it is
     * the check above that stands alone.
     *
     * Rejects a picture larger than {@link MAX_IMAGE_BYTES} or slower than {@link IMAGE_TIMEOUT_MS}.
     */
    async getImage(imageUrl: string): Promise<ArrayBuffer> {
        const parsedTargetUrl = validateUrl(imageUrl);
        const validatedAddresses = await validateHostResolution(parsedTargetUrl.hostname);

        const proxyConf = syncOptions.getSyncProxy();
        const opts: ClientOpts = {
            method: "GET",
            url: imageUrl,
            proxy: proxyConf !== "noproxy" ? proxyConf : null
        };

        const client = await this.getClient(opts);
        const proxyAgent = await getProxyAgent(opts);

        let timer: ReturnType<typeof setTimeout> | undefined;
        const image = new Promise<ArrayBuffer>((resolve, reject) => {
            try {
                const request = client.request({
                    method: opts.method,
                    // url is used by electron net module
                    url: opts.url,
                    // 4 fields below are used by http and https node modules
                    protocol: parsedTargetUrl.protocol,
                    host: parsedTargetUrl.hostname,
                    port: parsedTargetUrl.port,
                    path: `${parsedTargetUrl.pathname}${parsedTargetUrl.search}`,
                    timeout: opts.timeout, // works only for the node client
                    headers: {},
                    agent: proxyAgent,
                    lookup: createPinnedLookup(validatedAddresses)
                });

                const refuse = (reason: string) => {
                    reject(generateError(opts, reason));
                    cancelRequest(request);
                };
                timer = setTimeout(() => refuse(`it took longer than ${IMAGE_TIMEOUT_MS / 1000} seconds`), IMAGE_TIMEOUT_MS);

                request.on("error", (err) => reject(generateError(opts, err)));

                request.on("abort", (err) => reject(generateError(opts, err)));

                request.on("response", (response) => {
                    // See the equivalent listener in `exec`: without it, a connection
                    // reset after headers crashes the Electron main process.
                    response.on("error", (err: unknown) => reject(generateError(opts, String(err))));

                    if (![200, 201, 204].includes(response.statusCode)) {
                        refuse(`${response.statusCode} ${response.statusMessage}`);
                        return;
                    }
                    if (Number(response.headers["content-length"]) > MAX_IMAGE_BYTES) {
                        refuse("the picture is too large");
                        return;
                    }

                    let chunks: Buffer[] = [];
                    let receivedBytes = 0;

                    response.on("data", (chunk: Buffer) => {
                        receivedBytes += chunk.length;
                        if (receivedBytes > MAX_IMAGE_BYTES) {
                            chunks = [];
                            refuse("the picture is too large");
                            return;
                        }
                        chunks.push(chunk);
                    });
                    response.on("end", () => {
                        const buf = Buffer.concat(chunks);
                        resolve(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
                    });
                });

                request.end(undefined);
            } catch (e: any) {
                reject(generateError(opts, e.message));
            }
        });
        return image.finally(() => clearTimeout(timer));
    }
}

/**
 * Merges the cookies from a response's Set-Cookie header(s) into the jar, storing a
 * single "name=value; name=value" string.
 *
 * The naive alternative — replaying the raw Set-Cookie value(s) as the next Cookie
 * header — breaks in two ways (#10548):
 *
 * - `electron.net` serializes an array header value via `Array.prototype.toString()`,
 *   i.e. a bare-comma join. With more than one Set-Cookie in a response (a reverse
 *   proxy's affinity cookie next to `trilium.sid`), the merged header glues
 *   "…HttpOnly,trilium.sid=…" into a junk cookie name and the sync server loses the
 *   session ("Logged in session not found"). Node's `http` special-cases cookie arrays
 *   with a "; " join, which is why server↔server sync never exposed this.
 * - Wholesale replacement drops cookies a later response didn't re-set.
 *
 * Cookie attributes (Path, Expires, HttpOnly, …) are stripped — clients must not echo
 * them back, and the sync jar only lives for one sync cycle anyway.
 */
export function absorbSetCookies(cookieJar: CookieJar, setCookieValues: string | string[]) {
    const cookies = new Map<string, string>();

    const addPair = (pair: string) => {
        const eqIndex = pair.indexOf("=");
        if (eqIndex > 0) {
            cookies.set(pair.slice(0, eqIndex).trim(), pair.slice(eqIndex + 1).trim());
        }
    };

    for (const pair of (cookieJar.header ?? "").split(";")) {
        addPair(pair);
    }

    for (const setCookie of Array.isArray(setCookieValues) ? setCookieValues : [setCookieValues]) {
        // Only the leading name=value matters; the rest are attributes.
        addPair(setCookie.split(";")[0]);
    }

    cookieJar.header = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
}

function cancelRequest(request: NetRequest) {
    if (request.abort) {
        request.abort();
    } else {
        request.destroy?.();
    }
}

/** A byte body goes as is; text is JSON, unless it is one page of several. */
function requestContentType(body: unknown, pageCount: number) {
    if (body instanceof Uint8Array) {
        return "application/octet-stream";
    }
    return pageCount === 1 ? "application/json" : "text/plain";
}

/**
 * A decoder for the `Content-Encoding` of a response, `null` for a body sent as is, or
 * `undefined` for an encoding it cannot decode.
 */
function createContentDecoder(encoding: string | undefined) {
    switch (encoding?.trim().toLowerCase()) {
        case undefined:
        case "":
        case "identity":
            return null;
        case "br":
            return zlib.createBrotliDecompress();
        case "gzip":
            return zlib.createGunzip();
        case "deflate":
            return zlib.createInflate();
        default:
            return undefined;
    }
}
