import { afterEach, describe, expect, it, vi } from "vitest";

const netFetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("ok"));
const netSentinel = { request: () => ({ on() {}, end() {} }), fetch: netFetch };
const setFetch = vi.fn();
const isReady = vi.fn(() => true);
const whenReady = vi.fn(() => Promise.resolve());

vi.mock("electron", () => ({
    default: {
        net: netSentinel,
        app: {
            isReady: () => isReady(),
            whenReady: () => whenReady()
        }
    }
}));

vi.mock("@triliumnext/server/src/services/resources.js", () => ({ default: { setFetch } }));

const { default: ElectronRequestProvider, setupResourceDownloads } = await import("./request.js");

// `getClient` is protected; expose it through a thin subclass for testing.
class TestableProvider extends ElectronRequestProvider {
    public getClientPublic(opts: Parameters<TestableProvider["getClient"]>[0]) {
        return this.getClient(opts);
    }

    public decodesContentEncodingPublic(client: Parameters<TestableProvider["decodesContentEncoding"]>[0]) {
        return this.decodesContentEncoding(client);
    }
}

describe("ElectronRequestProvider", () => {
    const provider = new TestableProvider();

    afterEach(() => {
        vi.clearAllMocks();
        isReady.mockReturnValue(true);
    });

    it("uses electron.net for proxyless requests once the app is ready", async () => {
        isReady.mockReturnValue(true);
        const client = await provider.getClientPublic({ method: "GET", url: "https://example.com" });
        expect(client).toBe(netSentinel);
        expect(whenReady).not.toHaveBeenCalled();
    });

    it("awaits app readiness before returning electron.net when not yet ready", async () => {
        isReady.mockReturnValue(false);
        const client = await provider.getClientPublic({ method: "GET", url: "https://example.com" });
        expect(client).toBe(netSentinel);
        expect(whenReady).toHaveBeenCalledOnce();
    });

    it("leaves content decoding to electron.net, which decodes bodies itself, but not to Node http(s)", async () => {
        const net = await provider.getClientPublic({ method: "GET", url: "https://example.com" });
        const node = await provider.getClientPublic({ method: "GET", url: "https://example.com", proxy: "http://127.0.0.1:8888" });
        expect(provider.decodesContentEncodingPublic(net)).toBe(true);
        expect(provider.decodesContentEncodingPublic(node)).toBe(false);
    });

    it("falls through to Node http(s) when an explicit proxy is configured", async () => {
        const client = await provider.getClientPublic({
            method: "GET",
            url: "https://example.com",
            proxy: "http://127.0.0.1:8888"
        });
        expect(client).not.toBe(netSentinel);
        expect(typeof client.request).toBe("function");
    });
});

describe("setupResourceDownloads", () => {
    afterEach(() => {
        vi.clearAllMocks();
        isReady.mockReturnValue(true);
    });

    it("downloads resources through electron.net, once the app is ready", async () => {
        setupResourceDownloads();
        const [ [ fetch ] ] = setFetch.mock.calls;
        const init = { headers: { Range: "bytes=10-" } };

        isReady.mockReturnValue(false);
        await fetch("https://example.com/model.onnx", init);
        expect(whenReady).toHaveBeenCalledOnce();
        expect(netFetch).toHaveBeenCalledExactlyOnceWith("https://example.com/model.onnx", init);

        // Once ready, it fetches straight away.
        vi.clearAllMocks();
        isReady.mockReturnValue(true);
        await fetch("https://example.com/model.onnx", init);
        expect(whenReady).not.toHaveBeenCalled();
        expect(netFetch).toHaveBeenCalledOnce();
    });
});
