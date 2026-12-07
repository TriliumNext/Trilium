import { KeyringError } from "@triliumnext/core";
import type {
    AssembledSecretRequest
} from "@triliumnext/core/src/services/keyring/script_secrets.js";
import { expectCode } from "@triliumnext/core/src/test/keyring_contract.js";
import http from "http";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// The real `safeFetch()`, with a spy on what it is asked.
const { safeFetch } = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("../safe_fetch.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../safe_fetch.js")>();
    safeFetch.mockImplementation(original.safeFetch);
    return { ...original, safeFetch };
});

import config from "../config.js";
import {
    FETCH_TIMEOUT_MS,
    MAX_ANSWER_BYTES,
    secretFetchPort,
    sendSecretRequest
} from "./secret_fetch.js";

interface Received {
    method?: string;
    url?: string;
    headers: http.IncomingHttpHeaders;
    body: string;
}

const LOOPBACK = { allowPrivate: false, allowLoopback: true };
let server: http.Server;
let origin = "";
let received: Received[] = [];
let respond: (response: http.ServerResponse) => void = (response) => response.end();

beforeAll(async () => {
    server = http.createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
            received.push({
                method: request.method, url: request.url, headers: request.headers,
                body: Buffer.concat(chunks).toString("utf-8")
            });
            respond(response);
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
    received = [];
    respond = (response) => response.end();
    config.Notifications.allowLocalNetworkWebhooks = true;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
});

describe("sendSecretRequest", () => {
    it("sends the request as assembled, and answers without cookies or a location", async () => {
        respond = (response) => {
            response.writeHead(201, {
                "Set-Cookie": "session=abc", "Location": "/v1/items/7", "X-Answer": "yes"
            });
            response.end("created");
        };
        const url = `${origin}/v1/items?x=1`;
        const headers: [ string, string ][] = [
            [ "Authorization", "Bearer t0ken" ], [ "X-Trace", "1" ]
        ];
        const body = "{\"a\":1}";
        const answer = await secretFetchPort.send(assembled({
            url, method: "POST", headers, body
        }));

        expect(answer).toMatchObject({
            status: 201, body: "created", headers: { "x-answer": "yes" }
        });
        expect(answer.headers).not.toHaveProperty("set-cookie");
        expect(answer.headers).not.toHaveProperty("location");
        expect(received).toEqual([ expect.objectContaining({
            method: "POST", url: "/v1/items?x=1", body,
            headers: expect.objectContaining({ "authorization": "Bearer t0ken", "x-trace": "1" })
        }) ]);
        expect(safeFetch).toHaveBeenLastCalledWith(url, { method: "POST", headers, body }, {
            localRanges: LOOPBACK,
            isPlainHttpLocalOnly: true,
            maxRedirects: 0,
            timeoutMs: FETCH_TIMEOUT_MS
        });
    });

    it("answers a binary body in base64, and an answer without a body as empty", async () => {
        respond = (response) => response.end(Buffer.from([ 0, 255, 1 ]));
        expect((await sendSecretRequest(assembled({ responseType: "base64" }))).body).toBe("AP8B");
        respond = (response) => response.writeHead(204).end();
        expect(await sendSecretRequest(assembled({ method: "DELETE" })))
            .toMatchObject({ status: 204, body: "" });
    });

    it("answers the status of a redirect alone, without following it", async () => {
        respond = (response) => {
            response.writeHead(302, { "Location": `${origin}/elsewhere`, "X-Answer": "moved" });
            response.end("see elsewhere");
        };
        expect(await sendSecretRequest(assembled()))
            .toEqual({ status: 302, headers: {}, body: "" });
        expect(received.map((entry) => entry.url)).toEqual([ "/v1/items" ]);
    });

    it("refuses a destination outside the ranges of the binding and of the host", async () => {
        const publicOnly = { allowPrivate: false, allowLoopback: false };
        await expectCode(sendSecretRequest(assembled({ network: publicOnly })), "not-allowed");
        config.Notifications.allowLocalNetworkWebhooks = false;
        await expectCode(sendSecretRequest(assembled()), "not-allowed");

        // Plain HTTP goes to the local network alone.
        config.Notifications.allowLocalNetworkWebhooks = true;
        const everywhere = { allowPrivate: true, allowLoopback: true };
        await expectCode(sendSecretRequest(assembled({
            url: "http://8.8.8.8/v1/items", network: everywhere
        })), "not-allowed");
        expect(received).toEqual([]);
    });

    it("refuses an answer over 5 MiB", async () => {
        respond = (response) => response.end(Buffer.alloc(MAX_ANSWER_BYTES + 1));
        await expectCode(sendSecretRequest(assembled()), "too-large");
        respond = (response) => response.end(Buffer.alloc(MAX_ANSWER_BYTES));
        expect((await sendSecretRequest(assembled())).body).toHaveLength(MAX_ANSWER_BYTES);
    });

    it("answers a failed connection or a broken answer with a code alone", async () => {
        respond = (response) => {
            response.writeHead(200, { "Content-Length": "100" });
            response.write("partial", () => response.socket?.destroy());
        };
        const broken = await sendSecretRequest(assembled()).then(() => null, (e: unknown) => e);
        expect(broken).toBeInstanceOf(KeyringError);
        expect(broken).toMatchObject({ code: "failed", message: "failed" });

        const closed = http.createServer();
        await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
        const { port } = closed.address() as AddressInfo;
        await new Promise((resolve) => closed.close(resolve));
        const refused = await sendSecretRequest(assembled({ url: `http://127.0.0.1:${port}/` }))
            .then(() => null, (e: unknown) => e);
        expect(refused).toMatchObject({ code: "failed", message: "failed" });
    });
});

function assembled(fields: Partial<AssembledSecretRequest> = {}): AssembledSecretRequest {
    return {
        url: `${origin}/v1/items`,
        method: "GET",
        headers: [],
        responseType: "text",
        network: LOOPBACK,
        ...fields
    };
}
