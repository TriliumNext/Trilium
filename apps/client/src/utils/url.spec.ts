import { describe, expect, it } from "vitest";

import {
    canOpenUrl, getWebPageUrl, isAppOriginUrl, normalizeExternalUrl, safeUrlHref
} from "./url";

describe("normalizeExternalUrl", () => {
    it("keeps the schemes an address may carry, and defaults the one a bare address is missing", () => {
        expect(normalizeExternalUrl("https://example.com/a?b=c#d")).toBe("https://example.com/a?b=c#d");
        expect(normalizeExternalUrl("http://example.com")).toBe("http://example.com");
        // Followed as stored, a bare address would resolve against Trilium's own origin.
        expect(normalizeExternalUrl("example.com/path")).toBe("https://example.com/path");
        expect(normalizeExternalUrl("  example.com  ")).toBe("https://example.com");
    });

    it("rejects a scheme that would run in Trilium's own origin", () => {
        // A label's value can arrive from an import or a sync peer, so following one must not run it.
        expect(normalizeExternalUrl("javascript:alert(1)")).toBeNull();
        expect(normalizeExternalUrl("JavaScript:alert(1)")).toBeNull();
        expect(normalizeExternalUrl("  javascript:alert(1)")).toBeNull();
        expect(normalizeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
        expect(normalizeExternalUrl("vbscript:msgbox(1)")).toBeNull();
    });

    it("rejects a value that is no address at all", () => {
        expect(normalizeExternalUrl(undefined)).toBeNull();
        expect(normalizeExternalUrl(null)).toBeNull();
        expect(normalizeExternalUrl("   ")).toBeNull();
    });
});

describe("safeUrlHref", () => {
    it("links what may be followed and renders the rest inert, rather than leaving it out", () => {
        expect(safeUrlHref("example.com")).toBe("https://example.com");
        expect(safeUrlHref("https://example.com")).toBe("https://example.com");
        expect(safeUrlHref("javascript:alert(1)")).toBe("about:blank");
    });

    it("renders a blank href for missing values, an empty cell being no link", () => {
        expect(safeUrlHref(undefined)).toBe("");
        expect(safeUrlHref(null)).toBe("");
        expect(safeUrlHref("   ")).toBe("");
    });
});

describe("canOpenUrl", () => {
    it("accepts pages, app links, raster images and Trilium's own files", () => {
        for (const url of [
            "https://example.com/a", "HTTP://example.com", "mailto:a@example.com", "tel:123",
            "file:///tmp/a", "api/attachments/a/image/b.png", "/api/images/a/b.png",
            "data:image/png;base64,AAAA", `blob:${window.location.origin}/0-1`
        ]) {
            expect(canOpenUrl(url), url).toBe(true);
        }
    });

    it("refuses what can run script, however it is spelled", () => {
        for (const url of [
            "javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)",
            "\u0001javascript:alert(1)", "javascript://example.com/%0Aalert(1)",
            "data:text/html,<script>alert(1)</script>", "data:image/svg+xml,<svg/>",
            "vbscript:a", "https://", "", undefined, null
        ]) {
            expect(canOpenUrl(url), String(url)).toBe(false);
        }
    });
});

describe("getWebPageUrl", () => {
    it("returns only absolute http(s) addresses", () => {
        expect(getWebPageUrl(" https://example.com/a ")).toBe("https://example.com/a");
        expect(getWebPageUrl("http://example.com")).toBe("http://example.com");
        for (const url of [
            "javascript:alert(1)", "data:text/html,a", "share/abc?raw", "/share/abc?raw",
            "//example.com", "example.com", "file:///etc/passwd", "", null, undefined
        ]) {
            expect(getWebPageUrl(url), String(url)).toBeNull();
        }
    });
});

describe("isAppOriginUrl", () => {
    it("recognizes an address on the origin that serves the app", () => {
        expect(isAppOriginUrl(`${window.location.origin}/share/abc?raw`)).toBe(true);
        expect(isAppOriginUrl("share/abc?raw")).toBe(true);
        expect(isAppOriginUrl("https://example.com/")).toBe(false);
        expect(isAppOriginUrl("https://")).toBe(false);
    });
});
