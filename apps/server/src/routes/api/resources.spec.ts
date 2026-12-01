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
    getPluginResourceAccess: vi.fn(),
    syncPluginResources: vi.fn()
}));

vi.mock("../../services/resources.js", () => ({ default: resources }));
vi.mock("../../services/plugin_resources.js", () => pluginResources);

import resourcesRoute, { getPluginResourcePolicy } from "./resources.js";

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

    it("tells a logged-in client whether a plugin resource is installed, and the key of its files", () => {
        pluginResources.getPluginResourceAccess.mockReturnValueOnce({ installed: true, key: "k1" }).mockReturnValueOnce(null);
        const params = { pluginId: "drawio", resourceId: "editor" };

        expect(resourcesRoute.getPluginResource(req({ params }) as Request<typeof params>)).toEqual({ installed: true, key: "k1" });
        expect(resourcesRoute.getPluginResource(req({ params }) as Request<typeof params>))
            .toEqual([ 404, { message: "No installed plugin declares this resource." } ]);
        expect(pluginResources.getPluginResourceAccess).toHaveBeenCalledWith("drawio", "editor");
    });

    it("serves a file of a plugin resource as a sandboxed document that loads from the server only", async () => {
        type Params = { pluginId: string, resourceId: string, key: string, path: string[] };
        const params: Params = { pluginId: "drawio", resourceId: "editor", key: "k1", path: [ "js", "app.js" ] };
        const request = { params, get: () => "notes.example.com:8080" } as unknown as Request<Params>;
        pluginResources.findPluginResourceFile.mockResolvedValueOnce({ size: 6, open: async () => Readable.from([ "run();" ]) });

        const found = response();
        found.headers["x-frame-options"] = "SAMEORIGIN";
        await resourcesRoute.getPluginResourceFile(request, found.res);
        expect(pluginResources.findPluginResourceFile).toHaveBeenCalledExactlyOnceWith("drawio", "editor", "k1", "js/app.js");
        expect(found.body()).toBe("run();");
        expect(found.headers).toMatchObject({
            "content-type": expect.stringContaining("javascript"),
            "content-length": 6,
            "cache-control": "private, max-age=31536000, immutable",
            "cross-origin-resource-policy": "cross-origin",
            "access-control-allow-origin": "*",
            "content-security-policy": getPluginResourcePolicy("notes.example.com:8080")
        });
        expect(found.headers).not.toHaveProperty("x-frame-options");

        pluginResources.findPluginResourceFile.mockResolvedValueOnce(null);
        const missing = response();
        await resourcesRoute.getPluginResourceFile(request, missing.res);
        expect(missing.status).toEqual([ 404 ]);
        expect(missing.headers).not.toHaveProperty("access-control-allow-origin");

        // The sandbox takes the origin away, and nothing but the server and inline data is a source.
        expect(getPluginResourcePolicy("notes.example.com:8080")).toBe(
            "sandbox allow-scripts allow-downloads; default-src 'self' notes.example.com:8080 'unsafe-inline' 'unsafe-eval' data: blob:");
        for (const host of [ undefined, "", "evil.example; script-src *", "a b" ]) {
            expect(getPluginResourcePolicy(host), String(host)).toBe(
                "sandbox allow-scripts allow-downloads; default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:");
        }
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
        removeHeader: (name: string) => void delete headers[name.toLowerCase()],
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
