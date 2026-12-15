import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchDemoArchive } from "./demo_archive.js";

const english = "/server-assets/db/demo.zip";
const russian = "/server-assets/db/demo-ru.zip";
const bytes = new Uint8Array([ 0x50, 0x4b, 0x03, 0x04, 0x01 ]);

afterEach(() => vi.restoreAllMocks());

describe("fetchDemoArchive", () => {
    it("uses the chosen translation without requesting the default archive", async () => {
        const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(bytes));
        expect(await fetchDemoArchive("ru")).toEqual(bytes);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(russian);
    });

    it.each([ undefined, "en", "not-a-locale" ])("requests only the English archive for %s", async (locale) => {
        const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(bytes));
        expect(await fetchDemoArchive(locale)).toEqual(bytes);
        expect(fetch).toHaveBeenCalledExactlyOnceWith(english);
    });

    it.each([
        [ "missing", () => Promise.resolve(new Response("", { status: 404 })) ],
        [ "offline", () => Promise.reject(new Error("not cached")) ],
        [ "SPA", () => Promise.resolve(new Response("<html>", { status: 200 })) ],
        [ "HTML", () => Promise.resolve(new Response(bytes, { headers: { "content-type": "text/html" } })) ],
        [ "truncated header", () => Promise.resolve(new Response("PK")) ]
    ] as const)("falls back to the default if the localized file is %s", async (_reason, response) => {
        const fetch = vi.spyOn(globalThis, "fetch")
            .mockImplementationOnce(response)
            .mockResolvedValueOnce(new Response(bytes));
        expect(await fetchDemoArchive("ru")).toEqual(bytes);
        expect(fetch.mock.calls.map(([ url ]) => url)).toEqual([ russian, english ]);
    });

    it("leaves setup usable when both archives are missing", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
        expect(await fetchDemoArchive("ru")).toBeNull();
    });
});
