import { options } from "@triliumnext/core";
import { t } from "i18next";

/**
 * Reads an OCR option, falling back when the row is missing or unreadable:
 * a missing row means "the default", not an error that takes OCR down.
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
 * Validates a provider base URL and strips trailing slashes. When
 * `requireHttps` is set, the access token travels in the request, so a
 * plaintext base URL is refused.
 */
export function normalizeProviderBaseUrl(rawUrl: string, label: string, requireHttps: boolean): string {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error(t("ocr.provider.invalid-url", { label, url: rawUrl }));
    }
    if (requireHttps && url.protocol !== "https:") {
        throw new Error(t("ocr.provider.https-required", { label }));
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(t("ocr.provider.scheme-required", { label }));
    }
    return rawUrl.replace(/\/+$/, "");
}

/**
 * Validates an OpenAI-compatible base URL. HTTP is accepted for a self-hosted
 * server on the user's own LAN; HTTPS is recommended outside that trusted network.
 */
export function normalizeOpenAiCompatibleBaseUrl(rawUrl: string): string {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error(t("ocr.openai.invalid-url", { url: rawUrl }));
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
        throw new Error(t("ocr.openai.scheme-required"));
    }
    return rawUrl.replace(/\/+$/, "");
}
