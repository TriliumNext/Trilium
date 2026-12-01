import { ValidationError } from "@triliumnext/core";
import type { Request, Response } from "express";
import { PassThrough, Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";

const resources = vi.hoisted(() => ({
    getStatus: vi.fn(),
    startDownload: vi.fn(),
    cancelDownload: vi.fn(),
    delete: vi.fn(),
    deleteForeign: vi.fn()
}));

const pluginResources = vi.hoisted(() => ({
    closePluginResourceArchives: vi.fn(),
    findPluginResourceFile: vi.fn(),
    syncPluginResources: vi.fn()
}));

vi.mock("../../services/resources.js", () => ({ default: resources }));
vi.mock("../../services/plugin_resources.js", () => pluginResources);

import resourcesRoute from "./resources.js";

beforeEach(() => {
    for (const mock of [ ...Object.values(resources), ...Object.values(pluginResources) ]) {
        mock.mockReset();
    }
});

describe("resources API", () => {
    it("reports every resource without ids, and the listed ones with them", async () => {
        resources.getStatus.mockResolvedValue({ resources: [] });

        await expect(resourcesRoute.getStatus(req({ query: {} }))).resolves.toEqual({ resources: [] });
        await resourcesRoute.getStatus(req({ query: { ids: "ocr,whisper" } }));
        await resourcesRoute.getStatus(req({ query: { ids: [ "ocr" ] } }));

        expect(resources.getStatus.mock.calls).toEqual([ [ undefined ], [ [ "ocr", "whisper" ] ], [ [ "ocr" ] ] ]);
    });

    it("starts a download of the ids in the body", () => {
        const progress = { downloadId: "d1" };
        resources.startDownload.mockReturnValue(progress);

        expect(resourcesRoute.startDownload(req({ body: { ids: [ "ocr", "whisper" ] } }))).toBe(progress);
        expect(resources.startDownload).toHaveBeenCalledExactlyOnceWith([ "ocr", "whisper" ]);
    });

    it("rejects a missing, empty or non-string list of ids", () => {
        for (const body of [ undefined, {}, { ids: [] }, { ids: [ "ocr", 5 ] }, { ids: 5 } ]) {
            expect(() => resourcesRoute.startDownload(req({ body })))
                .toThrow(new ValidationError("Expected a list of resource IDs."));
        }
        expect(() => resourcesRoute.getStatus(req({ query: { ids: { a: "b" } } })))
            .toThrow(new ValidationError("Expected a list of resource IDs."));
        expect(resources.startDownload).not.toHaveBeenCalled();
        expect(resources.getStatus).not.toHaveBeenCalled();
    });

    it("cancels a download and deletes resources and foreign entries by the ids in the path", async () => {
        resources.delete.mockResolvedValue(undefined);
        resources.deleteForeign.mockResolvedValue(undefined);

        expect(resourcesRoute.cancelDownload(req({ params: { downloadId: "d1" } }) as Request<{ downloadId: string }>)).toBeUndefined();
        await expect(resourcesRoute.deleteResource(req({ params: { id: "ocr" } }) as Request<{ id: string }>)).resolves.toBeUndefined();
        await expect(resourcesRoute.deleteForeign(req({ params: { name: "stray" } }) as Request<{ name: string }>)).resolves.toBeUndefined();

        expect(resources.cancelDownload).toHaveBeenCalledExactlyOnceWith("d1");
        expect(resources.delete).toHaveBeenCalledExactlyOnceWith("ocr");
        expect(resources.deleteForeign).toHaveBeenCalledExactlyOnceWith("stray");

        // Windows deletes no file that is open, and an outdated archive of a plugin is a foreign entry.
        const [ closeBeforeDelete, closeBeforeDeleteForeign ] = pluginResources.closePluginResourceArchives.mock.invocationCallOrder;
        expect(closeBeforeDelete).toBeLessThan(resources.delete.mock.invocationCallOrder[0]);
        expect(closeBeforeDeleteForeign).toBeLessThan(resources.deleteForeign.mock.invocationCallOrder[0]);
    });

    it("streams a file of a plugin resource for good, and answers a missing one with 404", async () => {
        type Params = { pluginId: string, resourceId: string, version: string, path: string[] };
        const request = (path: string[]) => req({
            params: { pluginId: "drawio", resourceId: "editor", version: "0123456789ab", path } as never
        }) as unknown as Request<Params>;
        pluginResources.findPluginResourceFile
            .mockResolvedValueOnce({ size: 6, open: async () => Readable.from([ "run();" ]) })
            .mockResolvedValueOnce({ size: 2, open: async () => Readable.from([ "ab" ]) })
            .mockResolvedValueOnce(null);

        const script = response();
        await resourcesRoute.getPluginResourceFile(request([ "js", "app.js" ]), script.res);
        expect(pluginResources.findPluginResourceFile).toHaveBeenCalledWith("drawio", "editor", "0123456789ab", "js/app.js");
        expect(script.body()).toBe("run();");
        expect(script.headers).toEqual({
            "content-type": "text/javascript; charset=utf-8",
            "content-length": 6,
            "cache-control": "private, max-age=31536000, immutable"
        });

        const unknown = response();
        await resourcesRoute.getPluginResourceFile(request([ "data.unknown-type" ]), unknown.res);
        expect(unknown.headers["content-type"]).toBe("application/octet-stream");

        const missing = response();
        await resourcesRoute.getPluginResourceFile(request([ "nope.js" ]), missing.res);
        expect(missing.status).toEqual([ 404 ]);
        expect(missing.headers).toEqual({});
    });
});

/** A response that records its status and headers, and what is piped into it. */
function response() {
    const chunks: Buffer[] = [];
    const stream = new PassThrough();
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    const headers: Record<string, unknown> = {};
    const status: number[] = [];
    const res = Object.assign(stream, {
        setHeader: (name: string, value: unknown) => void (headers[name.toLowerCase()] = value),
        status(code: number) {
            status.push(code);
            return res;
        },
        type: () => res,
        send: () => res
    });
    return { res: res as unknown as Response, headers, status, body: () => Buffer.concat(chunks).toString() };
}

function req(parts: { query?: unknown; body?: unknown; params?: Record<string, string> }) {
    return { query: {}, params: {}, ...parts } as unknown as Request;
}
