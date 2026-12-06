/**
 * @module
 *
 * The sending side of `api.secrets.fetch()` on the server: a request that core assembled, sent
 * with `safeFetch()` without following a redirect, and answered without the cookies and the
 * location of the receiver. A failure is a code alone: no message holds the URL.
 */
import { KeyringError } from "@triliumnext/core";
import type {
    AssembledSecretRequest,
    SecretFetchPort,
    SecretResponse
} from "@triliumnext/core/src/services/keyring/script_secrets.js";

import config from "../config.js";
import { safeFetch, SafeFetchRefusal } from "../safe_fetch.js";

export const FETCH_TIMEOUT_MS = 30_000;
export const MAX_ANSWER_BYTES = 5 * 1024 * 1024;
const DROPPED_HEADERS = new Set([ "location", "set-cookie" ]);
const PUBLIC_ONLY = { allowPrivate: false, allowLoopback: false };

export const secretFetchPort: SecretFetchPort = { send: sendSecretRequest };

/**
 * Sends an assembled request. A private or loopback address is reached only where the binding
 * and the host's `allowLocalNetworkWebhooks` both allow it, and plain HTTP only goes there.
 *
 * @throws KeyringError `not-allowed` for a refused destination, `too-large` for an answer over
 *         5 MiB, `failed` for any other failure.
 */
export async function sendSecretRequest(request: AssembledSecretRequest): Promise<SecretResponse> {
    let response: Response;
    try {
        response = await safeFetch(request.url, {
            method: request.method,
            headers: request.headers,
            body: request.body
        }, {
            localRanges: config.Notifications.allowLocalNetworkWebhooks
                ? request.network
                : PUBLIC_ONLY,
            isPlainHttpLocalOnly: true,
            maxRedirects: 0,
            timeoutMs: FETCH_TIMEOUT_MS
        });
    } catch (e) {
        if (e instanceof SafeFetchRefusal && e.reason === "redirect") {
            return { status: e.status as number, headers: {}, body: "" };
        }
        throw new KeyringError(e instanceof SafeFetchRefusal ? "not-allowed" : "failed");
    }
    const bytes = await readBody(response);
    return {
        status: response.status,
        headers: pickHeaders(response.headers),
        body: request.responseType === "base64" ? bytes.toString("base64") : bytes.toString("utf-8")
    };
}

/** Reads an answer up to its limit. Leaving the loop early cancels the rest of the stream. */
async function readBody(response: Response): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for await (const chunk of response.body ?? []) {
            size += chunk.length;
            if (size > MAX_ANSWER_BYTES) {
                throw new KeyringError("too-large");
            }
            chunks.push(chunk);
        }
    } catch (e) {
        throw e instanceof KeyringError ? e : new KeyringError("failed");
    }
    return Buffer.concat(chunks);
}

function pickHeaders(headers: Headers): Record<string, string> {
    const picked: Record<string, string> = {};
    for (const [ name, value ] of headers) {
        if (!DROPPED_HEADERS.has(name)) {
            picked[name] = value;
        }
    }
    return picked;
}
