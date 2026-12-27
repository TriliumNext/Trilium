import { options } from "@triliumnext/core";

/**
 * Reads an OCR option, falling back when the row is missing or unreadable. Options are
 * created at startup, but the factory reads them on every call and tests mock the option
 * service narrowly, so a missing row must mean "the default", not a thrown error that
 * takes OCR down with a configuration detail.
 */
export function readOcrOption(name: string, fallback: string): string {
    try {
        const value = options.getOption(name as never);
        return typeof value === "string" && value.length > 0 ? value : fallback;
    } catch {
        return fallback;
    }
}

export function readOcrBool(name: string, fallback: boolean): boolean {
    try {
        return options.getOption(name as never) === "true";
    } catch {
        return fallback;
    }
}

export function readOcrPositiveInt(name: string, fallback: number): number {
    const value = parseInt(readOcrOption(name, String(fallback)), 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** The `ocrMinConfidence` threshold as a 0..1 fraction, 0 when unset or unparsable. */
export function getOcrMinConfidence(): number {
    const value = parseFloat(readOcrOption("ocrMinConfidence", "0"));
    return Number.isFinite(value) ? value : 0;
}

/**
 * Validates a provider base URL and strips trailing slashes, so `{base}/ocr` and
 * `{base}/api/...` join cleanly. Hosted providers require HTTPS: the access token
 * travels in the request, so a plaintext base URL is refused rather than warned about.
 */
export function normalizeProviderBaseUrl(rawUrl: string, label: string, requireHttps: boolean): string {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error(`The ${label} URL '${rawUrl}' is not a valid URL.`);
    }
    if (requireHttps && url.protocol !== "https:") {
        throw new Error(`The ${label} URL must use https://.`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(`The ${label} URL must use http:// or https://.`);
    }
    return rawUrl.replace(/\/+$/, "");
}

/**
 * Validates an OpenAI-compatible base URL. HTTP and HTTPS are both accepted:
 * a self-hosted vLLM often runs on another machine on the user's own LAN
 * without TLS, and the endpoint is the user's own choice. HTTPS is still
 * recommended for any provider outside that trusted network, since the token
 * travels in the request header.
 */
export function normalizeOpenAiCompatibleBaseUrl(rawUrl: string): string {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error(`The OpenAI-compatible API URL '${rawUrl}' is not a valid URL.`);
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error("The OpenAI-compatible API URL must use http:// or https://.");
    }
    return rawUrl.replace(/\/+$/, "");
}
