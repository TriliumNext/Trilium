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
    isPluginOnline: vi.fn(() => false),
    isPluginResourceRoot: vi.fn((root: unknown) => typeof root === "string" && root.startsWith("https://notes.example.com/")),
    syncPluginResources: vi.fn()
}));

vi.mock("../../services/resources.js", () => ({ default: resources }));
vi.mock("../../services/plugin_resources.js", () => pluginResources);

import resourcesRoute, { getPluginResourcePolicy } from "./resources.js";

beforeEach(() => {
    const { isPluginResourceRoot, ...resettable } = pluginResources;
    for (const mock of [ ...Object.values(resources), ...Object.values(resettable) ]) {
        mock.mockReset();
    }
    isPluginResourceRoot.mockClear();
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
        const query = { root: "https://notes.example.com/trilium/" };

        expect(resourcesRoute.getPluginResource(req({ params, query }) as Request<typeof params>)).toEqual({ installed: true, key: "k1" });
        expect(resourcesRoute.getPluginResource(req({ params, query }) as Request<typeof params>))
            .toEqual([ 404, { message: "No installed plugin declares this resource." } ]);
        expect(pluginResources.getPluginResourceAccess).toHaveBeenCalledWith("drawio", "editor", "https://notes.example.com/trilium/");

        // The address of the app becomes a source of a policy, so one that is not an address is refused.
        for (const root of [ undefined, "https://evil.example.com/; script-src *" ]) {
            expect(() => resourcesRoute.getPluginResource(req({ params, query: { root } }) as Request<typeof params>))
                .toThrow(ValidationError);
        }
        expect(pluginResources.getPluginResourceAccess).toHaveBeenCalledTimes(2);
    });

    it("serves a file of a plugin resource as a sandboxed document that loads the files of the resource only", async () => {
        type Params = { pluginId: string, resourceId: string, key: string, root: string, path: string[] };
        const root = "https://notes.example.com/trilium/";
        const encode = (text: string) => Buffer.from(text).toString("base64url");
        const params: Params = { pluginId: "drawio", resourceId: "editor", key: "k1", root: encode(root), path: [ "js", "app.js" ] };
        const request = { params } as unknown as Request<Params>;
        const policy = "sandbox allow-scripts; "
            + "default-src https://notes.example.com/trilium/api/plugins/drawio/resources/editor/ 'unsafe-inline' 'unsafe-eval' data: blob:";
        pluginResources.findPluginResourceFile.mockResolvedValueOnce({ size: 6, open: async () => Readable.from([ "run();" ]) });

        const found = response();
        found.headers["x-frame-options"] = "SAMEORIGIN";
        await resourcesRoute.getPluginResourceFile(request, found.res);
        expect(pluginResources.findPluginResourceFile).toHaveBeenCalledExactlyOnceWith("drawio", "editor", "k1", root, "js/app.js");
        expect(found.body()).toBe("run();");
        expect(found.headers).toMatchObject({
            "content-type": expect.stringContaining("javascript"),
            "content-length": 6,
            "cache-control": "private, max-age=31536000, immutable",
            "cross-origin-resource-policy": "cross-origin",
            "access-control-allow-origin": "*",
            "content-security-policy": policy
        });
        expect(found.headers).not.toHaveProperty("x-frame-options");

        pluginResources.findPluginResourceFile.mockResolvedValueOnce({ size: 2, open: async () => Readable.from([ "ab" ]) });
        const unknown = response();
        await resourcesRoute.getPluginResourceFile({ params: { ...params, path: [ "data.unknown-type" ] } } as unknown as Request<Params>, unknown.res);
        expect(unknown.headers["content-type"]).toBe("application/octet-stream");

        pluginResources.findPluginResourceFile.mockResolvedValueOnce(null);
        const missing = response();
        await resourcesRoute.getPluginResourceFile(request, missing.res);
        expect(missing.status).toEqual([ 404 ]);
        expect(missing.headers).not.toHaveProperty("access-control-allow-origin");

        // The sandbox takes the origin away, and the rest of the server is no source: neither
        // `'self'` nor the bare host is named.
        expect(getPluginResourcePolicy("https://notes.example.com/trilium/api/plugins/drawio/resources/editor/")).toBe(policy);
        expect(policy).not.toContain("'self'");

        // A plugin with the network permission reaches HTTPS from its resources, but scripts stay
        // the archive's: `script-src` falls back to `default-src`, which names no remote source.
        pluginResources.isPluginOnline.mockReturnValueOnce(true);
        pluginResources.findPluginResourceFile.mockResolvedValueOnce({ size: 6, open: async () => Readable.from([ "run();" ]) });
        const online = response();
        await resourcesRoute.getPluginResourceFile(request, online.res);
        expect(pluginResources.isPluginOnline).toHaveBeenLastCalledWith("drawio");
        const onlinePolicy = String(online.headers["content-security-policy"]);
        expect(onlinePolicy.startsWith(`${policy}; `)).toBe(true);
        expect(onlinePolicy).toContain("connect-src https://notes.example.com/trilium/api/plugins/drawio/resources/editor/ data: blob: https:");
        expect(onlinePolicy).not.toMatch(/script-src|style-src/);

        // An address that is none is not looked up, as it would be written into the policy.
        const forged = response();
        await resourcesRoute.getPluginResourceFile(
            { params: { ...params, root: encode("https://evil.example.com/; script-src *") } } as unknown as Request<Params>, forged.res);
        expect(forged.status).toEqual([ 404 ]);
        expect(pluginResources.findPluginResourceFile).toHaveBeenCalledTimes(4);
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
