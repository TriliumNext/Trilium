import http from "node:http";
import type { AddressInfo } from "node:net";

import { LoopbackError } from "@triliumnext/server/src/services/oauth/loopback.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
    openExternal: vi.fn<(url: string) => void>(),
    buildAuthorizationUrl: vi.fn((_config: unknown, opts: { redirectUri: string; state: string; challenge: string }) =>
        `https://login.example/authorize?redirect_uri=${encodeURIComponent(opts.redirectUri)}&state=${opts.state}&challenge=${opts.challenge}`),
    exchangeCodeForToken: vi.fn<(...args: unknown[]) => Promise<unknown>>()
}));

vi.mock("electron", () => ({
    default: { shell: { openExternal: h.openExternal } }
}));

vi.mock("@triliumnext/server/src/services/oauth/oauth.js", () => ({
    default: {
        generatePkce: () => ({ verifier: "the-verifier", challenge: "the-challenge" }),
        generateState: () => "the-state",
        buildAuthorizationUrl: h.buildAuthorizationUrl,
        exchangeCodeForToken: h.exchangeCodeForToken
    }
}));

const { authorizeViaLoopback } = await import("./loopback_oauth.js");

const CONFIG = { clientId: "client" } as unknown as Parameters<typeof authorizeViaLoopback>[0];
const TOKENS = { access_token: "at", refresh_token: "rt", expires_in: 3600 };
const MINUTE = 60 * 1000;
const hasIpv6Loopback = await canBind("::1");

/** A `server.listen()`: the port and the address that it asked for, and the port that it took. */
interface Listen {
    server: http.Server;
    port: unknown;
    address: unknown;
    boundPort?: number;
}

describe("authorizeViaLoopback", () => {
    beforeEach(() => {
        h.exchangeCodeForToken.mockResolvedValue(TOKENS);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        h.openExternal.mockReset();
        h.buildAuthorizationUrl.mockClear();
        h.exchangeCodeForToken.mockReset();
    });

    it("exchanges the code from the loopback redirect and ignores unrelated requests", async () => {
        const responses: Array<{ status: number; body: string }> = [];
        h.openExternal.mockImplementation((url) => {
            const redirectUri = redirectUriOf(url);
            void (async () => {
                responses.push(await get(`${redirectUri}favicon.ico`));
                responses.push(await get(`${redirectUri}?code=the-code&state=the-state`));
            })();
        });

        const result = await authorizeViaLoopback(CONFIG);

        expect(result).toEqual(TOKENS);
        const [, opts] = h.exchangeCodeForToken.mock.calls[0] as [unknown, { code: string; verifier: string; redirectUri: string }];
        expect(opts.code).toBe("the-code");
        expect(opts.verifier).toBe("the-verifier");
        expect(opts.redirectUri).toMatch(/^http:\/\/localhost:\d+\/$/);
        expect(h.buildAuthorizationUrl.mock.calls[0][1]).toMatchObject({ state: "the-state", challenge: "the-challenge" });
        await vi.waitFor(() => expect(responses).toHaveLength(2));
        expect(responses[0].status).toBe(404);
        expect(responses[1].status).toBe(200);
        expect(responses[1].body)
            .toContain("Signed in. You can close this window and return to Trilium.");
        // The server is closed once the flow settles.
        await expect(get(opts.redirectUri)).rejects.toThrow();
    });

    it("passes the configuration and the options of the token request through", async () => {
        const config = {
            ...CONFIG, clientSecret: "the-secret", authorizeParams: { prompt: "consent" }
        };
        const request = { timeoutMs: 10_000 };
        h.openExternal.mockImplementation((url) => {
            void get(`${redirectUriOf(url)}?code=the-code&state=the-state`);
        });

        await authorizeViaLoopback(config, { request });

        expect(h.buildAuthorizationUrl)
            .toHaveBeenCalledWith(config, expect.objectContaining({ state: "the-state" }));
        const [ redirectUri ] = h.openExternal.mock.calls.map(([ url ]) => redirectUriOf(url));
        expect(h.exchangeCodeForToken).toHaveBeenCalledWith(config,
            { code: "the-code", verifier: "the-verifier", redirectUri }, request);
    });

    it("answers 404 to a redirect of another state or without a result, and goes on waiting",
        async () => {
            const statuses: number[] = [];
            h.openExternal.mockImplementation((url) => {
                const redirectUri = redirectUriOf(url);
                void (async () => {
                    for (const query of [
                        "?code=forged-code&state=forged", "?error=access_denied&state=forged",
                        "?code=the-code", "?error=access_denied", "?state=the-state",
                        "?code=the-code&state=the-state"
                    ]) {
                        statuses.push((await get(`${redirectUri}${query}`)).status);
                    }
                })();
            });

            await authorizeViaLoopback(CONFIG);

            await vi.waitFor(() => expect(statuses).toEqual([ 404, 404, 404, 404, 404, 200 ]));
            expect(h.exchangeCodeForToken).toHaveBeenCalledTimes(1);
            expect(h.exchangeCodeForToken.mock.calls[0][1]).toMatchObject({ code: "the-code" });
        });

    it("ends as declined or as exchange at an error, with a page of fixed text", async () => {
        const cases = [
            { error: "access_denied", code: "declined", page: "The sign-in was declined." },
            { error: "<b>server_error</b>", code: "exchange", page: "could not be completed" }
        ];
        for (const { error, code, page } of cases) {
            let body = "";
            h.openExternal.mockImplementation((url) => {
                const query = new URLSearchParams({
                    error, error_description: "<script>alert(1)</script>", state: "the-state"
                });
                void get(`${redirectUriOf(url)}?${query}`).then((response) => {
                    body = response.body;
                });
            });

            const failure = await authorizeViaLoopback(CONFIG).catch((e: unknown) => e);

            expect(failure).toBeInstanceOf(LoopbackError);
            expect(failure).toMatchObject({ code });
            expect(String((failure as Error).message)).not.toMatch(/access_denied|server_error/);
            await vi.waitFor(() => expect(body).not.toBe(""));
            expect(body).toContain(page);
            expect(body).not.toMatch(/access_denied|server_error|alert/);
        }
        expect(h.exchangeCodeForToken).not.toHaveBeenCalled();
    });

    it.skipIf(!hasIpv6Loopback)("binds both loopback addresses of localhost on one port",
        async () => {
            const statuses: number[] = [];
            h.openExternal.mockImplementation((url) => {
                const { port } = new URL(redirectUriOf(url));
                void (async () => {
                    statuses.push((await get(`http://127.0.0.1:${port}/favicon.ico`)).status);
                    statuses.push((await get(`http://[::1]:${port}/favicon.ico`)).status);
                    statuses.push(
                        (await get(`http://[::1]:${port}/?code=the-code&state=the-state`)).status);
                })();
            });

            await authorizeViaLoopback(CONFIG);

            await vi.waitFor(() => expect(statuses).toEqual([ 404, 404, 200 ]));
        });

    it("binds 127.0.0.1 alone for the redirect host 127.0.0.1", async () => {
        const listens = spyOnListen();
        let isIpv6Refused = false;
        h.openExternal.mockImplementation((url) => {
            const redirectUri = redirectUriOf(url);
            const { port } = new URL(redirectUri);
            void (async () => {
                isIpv6Refused = await get(`http://[::1]:${port}/`).then(() => false, () => true);
                await get(`${redirectUri}?code=the-code&state=the-state`);
            })();
        });

        await authorizeViaLoopback(CONFIG, { redirectHost: "127.0.0.1" });

        expect(listens.map(({ address }) => address)).toEqual([ "127.0.0.1" ]);
        expect(h.exchangeCodeForToken.mock.calls[0][1])
            .toMatchObject({ redirectUri: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/) });
        expect(isIpv6Refused).toBe(true);
    });

    it("moves both addresses to another port when another process holds the port at ::1",
        async () => {
            const listens = spyOnListen({ "::1": [ "EADDRINUSE" ] });
            h.openExternal.mockImplementation((url) => {
                void get(`${redirectUriOf(url)}?code=the-code&state=the-state`);
            });

            await authorizeViaLoopback(CONFIG);

            expect(listens.map(({ address }) => address))
                .toEqual([ "127.0.0.1", "::1", "127.0.0.1", "::1" ]);
            const [ held, heldIpv6, moved, movedIpv6 ] = listens;
            expect(heldIpv6.port).toBe(held.boundPort);
            expect(movedIpv6.port).toBe(moved.boundPort);
            expect(moved.boundPort).not.toBe(held.boundPort);
            const [ redirectUri ] = h.openExternal.mock.calls.map(([ url ]) => redirectUriOf(url));
            expect(Number(new URL(redirectUri).port)).toBe(moved.boundPort);
            // No listener of the held port is left.
            expect(held.server.listening).toBe(false);
        });

    it("goes on with 127.0.0.1 alone on a machine without ::1", async () => {
        for (const code of [ "EADDRNOTAVAIL", "EAFNOSUPPORT" ]) {
            const listens = spyOnListen({ "::1": [ code ] });
            h.openExternal.mockImplementation((url) => {
                const { port } = new URL(redirectUriOf(url));
                void get(`http://127.0.0.1:${port}/?code=the-code&state=the-state`);
            });

            await expect(authorizeViaLoopback(CONFIG)).resolves.toEqual(TOKENS);

            expect(listens.map(({ address }) => address)).toEqual([ "127.0.0.1", "::1" ]);
            vi.restoreAllMocks();
        }
    });

    it("rejects another error of ::1, and a port held at ::1 five times", async () => {
        let listens = spyOnListen({ "::1": [ "EACCES" ] });
        await expect(authorizeViaLoopback(CONFIG)).rejects.toThrow("EACCES");
        expect(listens[0].server.listening).toBe(false);
        vi.restoreAllMocks();

        listens = spyOnListen({ "::1": Array<string>(5).fill("EADDRINUSE") });
        await expect(authorizeViaLoopback(CONFIG)).rejects.toThrow("EADDRINUSE");
        expect(listens).toHaveLength(10);
        expect(listens.some(({ server }) => server.listening)).toBe(false);
        expect(h.openExternal).not.toHaveBeenCalled();
    });

    it("treats a request without a URL as unrelated", async () => {
        const createServer = http.createServer;
        let server: http.Server | undefined;
        vi.spyOn(http, "createServer").mockImplementation(((listener: http.RequestListener) => {
            server = createServer(listener);
            return server;
        }) as typeof http.createServer);
        const writeHead = vi.fn(() => ({ end: vi.fn() }));
        h.openExternal.mockImplementation((url) => {
            server?.emit("request", { url: undefined }, { writeHead });
            void get(`${redirectUriOf(url)}?code=c&state=the-state`);
        });

        await authorizeViaLoopback(CONFIG);

        expect(writeHead).toHaveBeenCalledWith(404);
    });

    it("closes the server and rejects when opening the browser throws", async () => {
        vi.spyOn(http.Server.prototype, "address").mockReturnValue(null);
        h.openExternal.mockImplementation(() => {
            throw new Error("no browser");
        });
        const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");
        const closeSpy = vi.spyOn(http.Server.prototype, "close");

        await expect(authorizeViaLoopback(CONFIG)).rejects.toThrow("no browser");

        // address() returning a non-object falls back to port 0.
        expect(h.buildAuthorizationUrl.mock.calls.at(-1)?.[1]).toMatchObject({ redirectUri: "http://localhost:0/" });
        expect(closeSpy).toHaveBeenCalled();
        expect(clearTimeoutSpy).toHaveBeenCalled();
    });

    it("times out after ten minutes when the user never completes sign-in", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        h.openExternal.mockImplementation(() => undefined);

        let isSettled = false;
        const failure = authorizeViaLoopback(CONFIG).catch((e: unknown) => e).finally(() => {
            isSettled = true;
        });
        await vi.waitFor(() => expect(h.openExternal).toHaveBeenCalled());
        await vi.advanceTimersByTimeAsync(9 * MINUTE);
        expect(isSettled).toBe(false);
        await vi.advanceTimersByTimeAsync(MINUTE);

        expect(await failure).toMatchObject({
            code: "expired",
            message: "The sign-in was not completed within ten minutes. Please try again."
        });
    });

    it("ends as cancelled at an abort before the browser opens and while it waits", async () => {
        const createServer = vi.spyOn(http, "createServer");
        const aborted = AbortSignal.abort();
        const before = await authorizeViaLoopback(CONFIG, { signal: aborted })
            .catch((e: unknown) => e);
        expect(before).toBeInstanceOf(LoopbackError);
        expect(before).toMatchObject({ code: "cancelled", message: "The sign-in was canceled." });
        expect(createServer).not.toHaveBeenCalled();

        const controller = new AbortController();
        let redirectUri = "";
        h.openExternal.mockImplementation((url) => {
            redirectUri = redirectUriOf(url);
            controller.abort();
        });
        const during = await authorizeViaLoopback(CONFIG, { signal: controller.signal })
            .catch((e: unknown) => e);
        expect(during).toMatchObject({ code: "cancelled" });
        await expect(get(redirectUri)).rejects.toThrow();
        expect(h.exchangeCodeForToken).not.toHaveBeenCalled();
    });

    it("ends as cancelled at an abort while it binds, before the browser opens", async () => {
        const controller = new AbortController();
        const listens = spyOnListen({}, () => controller.abort());

        const failure = await authorizeViaLoopback(CONFIG, { signal: controller.signal })
            .catch((e: unknown) => e);

        expect(failure).toMatchObject({ code: "cancelled" });
        expect(h.openExternal).not.toHaveBeenCalled();
        await vi.waitFor(() =>
            expect(listens.some(({ server }) => server.listening)).toBe(false));
    });

    it("rejects when the loopback server cannot listen", async () => {
        vi.spyOn(http.Server.prototype, "listen").mockImplementation(function (this: http.Server) {
            this.emit("error", new Error("EADDRINUSE"));
            return this;
        });

        await expect(authorizeViaLoopback(CONFIG)).rejects.toThrow("EADDRINUSE");
        expect(h.openExternal).not.toHaveBeenCalled();
    });
});

/**
 * Records every `server.listen()` and lets the listens of an address fail with the codes given
 * for it, one code per listen in order. `onListen` runs before each listen that passes.
 */
function spyOnListen(failures: Record<string, string[]> = {}, onListen?: () => void): Listen[] {
    const listens: Listen[] = [];
    const listen = http.Server.prototype.listen;
    const remaining = Object.fromEntries(
        Object.entries(failures).map(([ address, codes ]) => [ address, [ ...codes ] ]));
    vi.spyOn(http.Server.prototype, "listen").mockImplementation(function (
        this: http.Server, ...args: unknown[]
    ) {
        const [ port, address ] = args;
        const recorded: Listen = { server: this, port, address };
        listens.push(recorded);
        const code = remaining[String(address)]?.shift();
        if (code) {
            process.nextTick(() => this.emit("error", Object.assign(new Error(code), { code })));
            return this;
        }
        onListen?.();
        this.once("listening", () => {
            recorded.boundPort = (this.address() as AddressInfo).port;
        });
        return listen.apply(this, args as Parameters<typeof listen>);
    });
    return listens;
}

function redirectUriOf(authorizationUrl: string) {
    const redirectUri = new URL(authorizationUrl).searchParams.get("redirect_uri");
    if (!redirectUri) {
        throw new Error("Authorization URL carries no redirect_uri");
    }
    return redirectUri;
}

function get(url: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        http.get(url, { agent: false }, (res) => {
            let body = "";
            res.setEncoding("utf8");
            res.on("data", (chunk: string) => { body += chunk; });
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        }).on("error", reject);
    });
}

/** Whether this machine can listen on an address, as a machine without IPv6 cannot on `::1`. */
async function canBind(address: string) {
    const server = http.createServer();
    try {
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, address, resolve);
        });
        server.close();
        return true;
    } catch {
        return false;
    }
}
