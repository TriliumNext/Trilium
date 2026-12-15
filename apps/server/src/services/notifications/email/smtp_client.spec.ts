import type { EmailServer } from "@triliumnext/commons";
import dns from "dns";
import net from "net";
import nodemailer from "nodemailer";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
    EXPIRED_CERTIFICATE,
    OTHER_NAME_CERTIFICATE,
    PROVIDER_CERTIFICATE,
    SELF_SIGNED_CERTIFICATE,
    SPEC_MAIL_CA,
    SPEC_PROVIDER_CA
} from "../../../../spec/support/smtp_certificates.js";
import { ScriptedSmtpServer, type SmtpScript } from "../../../../spec/support/smtp_server.js";
import type { MailContent } from "./message.js";
import {
    connect,
    getMailOptions,
    getTransportOptions,
    GREETING_NAME,
    sendMail,
    setSpecOptions,
    type SmtpDestination,
    type SmtpSignIn,
    toOutcome,
    verify
} from "./smtp_client.js";

const LOOPBACK = { allowPrivate: false, allowLoopback: true };
const SIGN_IN = {
    method: "password", user: "alerts@example.com", password: "app-password-1"
} satisfies SmtpSignIn;
const MAIL: MailContent = {
    fromAddress: "trilium@example.com",
    fromName: "Trilium",
    to: "me@example.org",
    subject: "Trilium Notes - Disk almost full",
    text: "You have a new notification in Trilium:\n\nTitle: Disk almost full\n"
        + "Date: 2026-11-28 15:05 (UTC+01:00)",
    messageId: "<local-part@example.com>",
    date: new Date(Date.UTC(2026, 10, 28, 14, 6))
};
const SPEC_OPTIONS = { ca: [ SPEC_MAIL_CA ], socketTimeoutMs: 400, greetingTimeoutMs: 400 };
const SLOW_OPTIONS = { ...SPEC_OPTIONS, socketTimeoutMs: 10_000, greetingTimeoutMs: 10_000 };
const NEVER = new Promise(() => undefined);

let smtp: ScriptedSmtpServer;

beforeAll(async () => {
    smtp = await ScriptedSmtpServer.start();
});

beforeEach(() => {
    setSpecOptions(SPEC_OPTIONS);
});

afterEach(() => {
    smtp.reset();
    setSpecOptions({});
    vi.restoreAllMocks();
});

afterAll(() => smtp.close());

describe("the connection of a session", () => {
    it("resolves the host once and connects to the checked address, never through nodemailer",
        async () => {
            const lookup = vi.spyOn(dns.promises, "lookup")
                .mockResolvedValue([ { address: "127.0.0.1", family: 4 } ] as never);
            const resolve4 = vi.spyOn(dns, "resolve4");
            const resolve6 = vi.spyOn(dns, "resolve6");
            const systemLookup = vi.spyOn(dns, "lookup");

            expect(await send("starttls", { host: "mail.example.test" }))
                .toEqual({ error: null, signIn: "accepted" });
            expect(lookup).toHaveBeenCalledTimes(1);
            expect(lookup).toHaveBeenCalledWith("mail.example.test", { all: true });
            expect(resolve4).not.toHaveBeenCalled();
            expect(resolve6).not.toHaveBeenCalled();
            expect(systemLookup).not.toHaveBeenCalled();
            expect(smtp.sessions[0].isTls).toBe(true);
        });

    it("hands over a connected socket that nodemailer has not touched, and defers a server "
        + "that cannot be reached", async () => {
        const socket = await connect(destination("starttls"), new AbortController().signal);
        await vi.waitFor(() => expect(smtp.sessions).toHaveLength(1));
        expect(smtp.sessions[0].verbs).toEqual([]);
        // An error after the hand-over is nodemailer's to report, never an uncaught one.
        expect(() => socket.emit("error", new Error("late"))).not.toThrow();
        socket.destroy();

        const unused = net.createServer();
        await new Promise<void>((resolve) => unused.listen(0, "127.0.0.1", resolve));
        const { port } = unused.address() as net.AddressInfo;
        await new Promise((resolve) => unused.close(resolve));
        await expect(connect({ server: { host: "127.0.0.1", port, security: "tls" },
            localRanges: LOOPBACK }, new AbortController().signal)).rejects.toMatchObject({
            code: "network", details: { isDeferred: true, retryAfterMs: 5 * 60 * 1000 }
        });
    });

    it("refuses an address outside the policy, and port 25 or no TLS where one is public",
        async () => {
            const signal = new AbortController().signal;
            await expect(connect({ ...destination("tls"),
                localRanges: { allowPrivate: true, allowLoopback: false } }, signal))
                .rejects.toMatchObject({ code: "refused-destination" });
            await expect(connect({ server: { host: "169.254.169.254", port: 465,
                security: "tls" }, localRanges: { allowPrivate: true, allowLoopback: true } },
            signal)).rejects.toMatchObject({ code: "refused-destination" });

            vi.spyOn(dns.promises, "lookup")
                .mockResolvedValue([ { address: "93.184.216.34", family: 4 } ] as never);
            for (const [ port, security ] of [ [ 25, "starttls" ], [ 2525, "none" ] ] as const) {
                await expect(connect({ server: { host: "mail.example.test", port, security },
                    localRanges: LOOPBACK }, signal))
                    .rejects.toMatchObject({ code: "refused-destination" });
            }
            expect(smtp.sessions).toHaveLength(0);
        });

    it("defers a host that does not resolve or does not answer in time, and ends at the signal",
        async () => {
            const lookup = vi.spyOn(dns.promises, "lookup").mockRejectedValue(new Error("down"));
            const target = destination("tls", "mail.example.test");
            await expect(connect(target, new AbortController().signal))
                .rejects.toMatchObject({ code: "network", details: { isDeferred: true } });

            lookup.mockReturnValue(NEVER as never);
            setSpecOptions({ ...SPEC_OPTIONS, connectTimeoutMs: 50 });
            await expect(connect(target, new AbortController().signal))
                .rejects.toMatchObject({ code: "network", details: { isDeferred: true } });

            // An answer that comes after the time of the connection opens nothing.
            lookup.mockReturnValue(new Promise((resolve) => setTimeout(() =>
                resolve([ { address: "127.0.0.1", family: 4 } ]), 100)) as never);
            await expect(connect(target, new AbortController().signal))
                .rejects.toMatchObject({ code: "network" });
            await new Promise((resolve) => setTimeout(resolve, 150));
            expect(smtp.sessions).toHaveLength(0);

            const controller = new AbortController();
            const pending = connect(target, controller.signal);
            controller.abort();
            await expect(pending).rejects.toMatchObject({ code: "timeout" });
            await expect(connect(target, AbortSignal.abort()))
                .rejects.toMatchObject({ code: "timeout" });
        });
});

describe("TLS", () => {
    it("ends as tls when STARTTLS is refused, with neither AUTH nor MAIL sent", async () => {
        smtp.reset({
            capabilities: () => [ "AUTH PLAIN LOGIN" ],
            replies: { starttls: "454 4.7.0 TLS not available" }
        });
        expect(await send("starttls")).toEqual({
            error: expect.objectContaining({ code: "tls" }), signIn: "before"
        });
        expect(smtp.verbs).toEqual([ "EHLO", "STARTTLS" ]);
    });

    it("sends STARTTLS to a server that does not offer it, and goes on over verified TLS",
        async () => {
            smtp.reset({ capabilities: () => [ "AUTH PLAIN" ] });
            expect(await send("starttls")).toEqual({ error: null, signIn: "accepted" });
            expect(smtp.sessions[0]).toMatchObject(
                { isTls: true, messages: [ expect.any(String) ] });
            expect(smtp.verbs).toEqual([
                "EHLO", "STARTTLS", "EHLO", "AUTH", "MAIL", "RCPT", "DATA"
            ]);
        });

    it("drops the lines that came with the reply to STARTTLS, before the handshake", async () => {
        const raw = "220 2.0.0 Go ahead\r\n250-INJECTED\r\n250 AUTH XOAUTH2\r\n";
        smtp.reset({ replies: { starttls: { raw } } });
        expect(await send("starttls")).toEqual({ error: null, signIn: "accepted" });
        expect(smtp.sessions[0].authentications).toEqual([
            { mechanism: "PLAIN", user: SIGN_IN.user, secret: SIGN_IN.password }
        ]);
    });

    it("ends as tls for a certificate of another name, an expired one and a self-signed one",
        async () => {
            const certificates = [
                [ OTHER_NAME_CERTIFICATE, "ERR_TLS_CERT_ALTNAME_INVALID" ],
                [ EXPIRED_CERTIFICATE, "CERT_HAS_EXPIRED" ],
                [ SELF_SIGNED_CERTIFICATE, "DEPTH_ZERO_SELF_SIGNED_CERT" ]
            ] as const;
            for (const [ certificate, originalCode ] of certificates) {
                smtp.reset({ isImplicitTls: true, certificate });
                expect(await send("tls", { host: "localhost" })).toEqual({
                    error: expect.objectContaining({ code: "tls" }), signIn: "before"
                });
                expect(smtp.verbs).toEqual([]);
                smtp.reset({ isImplicitTls: true, certificate });
                expect(await rawError("tls")).toMatchObject({ code: "ESOCKET", originalCode });
            }

            smtp.reset({ certificate: OTHER_NAME_CERTIFICATE });
            expect((await send("starttls")).error).toMatchObject({ code: "tls" });
            expect(smtp.verbs).toEqual([ "EHLO", "STARTTLS" ]);
        });
});

describe("the sign-in", () => {
    it("signs in where AUTH is not advertised, and ends as auth where it is refused", async () => {
        smtp.reset({ isImplicitTls: true, capabilities: () => [] });
        expect(await send("tls")).toEqual({ error: null, signIn: "accepted" });
        expect(smtp.sessions[0].authentications[0]).toMatchObject({ mechanism: "PLAIN" });

        smtp.reset({
            isImplicitTls: true,
            capabilities: () => [],
            replies: { auth: "502 5.5.1 Command not implemented" }
        });
        expect(await send("tls")).toEqual({
            error: expect.objectContaining({ code: "auth", details: { smtpStatus: "502 5.5.1" } }),
            signIn: "refused"
        });
        expect(smtp.verbs).not.toContain("MAIL");
    });

    it("takes PLAIN by nodemailer's order, whatever order the server lists", async () => {
        smtp.reset({ isImplicitTls: true, capabilities: () => [ "AUTH LOGIN PLAIN" ] });
        expect(await send("tls")).toEqual({ error: null, signIn: "accepted" });
        expect(smtp.sessions[0].authentications).toEqual([
            { mechanism: "PLAIN", user: SIGN_IN.user, secret: SIGN_IN.password }
        ]);

        smtp.reset({ isImplicitTls: true, capabilities: () => [ "AUTH LOGIN" ] });
        expect(await send("tls")).toEqual({ error: null, signIn: "accepted" });
        expect(smtp.sessions[0].authentications[0]).toMatchObject({ mechanism: "LOGIN" });
    });

    it("tells a refusal with its enhanced status, and sends no MAIL after it", async () => {
        smtp.reset({ isImplicitTls: true, accounts: { [SIGN_IN.user]: "another-password" } });
        expect(await send("tls")).toEqual({
            error: expect.objectContaining({ code: "auth", details: { smtpStatus: "535 5.7.8" } }),
            signIn: "refused"
        });
        expect(smtp.verbs).toEqual([ "EHLO", "AUTH" ]);

        smtp.reset({ isImplicitTls: true, accounts: { [SIGN_IN.user]: "another-password" } });
        expect(await rawError("tls"))
            .toMatchObject({ code: "EAUTH", responseCode: 535, command: "AUTH PLAIN" });
    });

    it("takes a 454 for a reply that tells nothing about the credentials", async () => {
        smtp.reset({
            isImplicitTls: true, replies: { auth: "454 4.7.0 Temporary authentication failure" }
        });
        expect(await send("tls")).toEqual({
            error: expect.objectContaining({
                code: "smtp", details: { smtpStatus: "454 4.7.0", retryAfterMs: 5 * 60 * 1000 }
            }),
            signIn: "answered"
        });
    });

    it("ends a silence after AUTH as timeout and a close as network, neither a refusal",
        async () => {
            smtp.reset({ isImplicitTls: true, replies: { auth: { silence: true } } });
            expect(await send("tls")).toEqual({
                error: expect.objectContaining({ code: "timeout" }), signIn: "unanswered"
            });
            smtp.reset({ isImplicitTls: true, replies: { auth: { silence: true } } });
            expect(await rawError("tls")).toMatchObject(
                { code: "ETIMEDOUT", command: "CONN", timeoutType: "SOCKET_TIMEOUT" });

            smtp.reset({ isImplicitTls: true, replies: { auth: { close: true } } });
            expect(await send("tls")).toEqual({
                error: expect.objectContaining({ code: "network" }), signIn: "unanswered"
            });
            smtp.reset({ isImplicitTls: true, replies: { auth: { close: true } } });
            expect(await rawError("tls")).toMatchObject({ code: "ECONNECTION", command: "CONN" });
        });
});

describe("the message", () => {
    it("ends a refused recipient or message as permanent, and a 4xx status as held", async () => {
        smtp.reset({ isImplicitTls: true, replies: { rcpt: "550 5.1.1 No such user" } });
        expect(await send("tls")).toEqual({
            error: expect.objectContaining({
                code: "smtp", details: { smtpStatus: "550 5.1.1", isPermanent: true }
            }),
            signIn: "accepted"
        });

        smtp.reset({ isImplicitTls: true, replies: { message: "552 5.3.4 Message too big" } });
        expect((await send("tls")).error).toMatchObject(
            { code: "smtp", details: { smtpStatus: "552 5.3.4", isPermanent: true } });

        smtp.reset({ isImplicitTls: true, replies: { mail: "451 4.3.0 Try again later" } });
        expect((await send("tls")).error).toMatchObject(
            { code: "smtp", details: { smtpStatus: "451 4.3.0", retryAfterMs: 5 * 60 * 1000 } });
    });

    it("sends a line of one dot stuffed, and every line with CR LF, as one message", async () => {
        smtp.reset({ isImplicitTls: true });
        const text = "Title: x\nDescription: a\n.\nMAIL FROM:<evil@example.net>\n"
            + "RCPT TO:<victim@example.net>\r\n.\rDATA";
        expect(await send("tls", { mail: { ...MAIL, text } }))
            .toEqual({ error: null, signIn: "accepted" });

        const [ session ] = smtp.sessions;
        expect(session.verbs.filter((verb) => verb === "MAIL")).toHaveLength(1);
        expect(session.rcptTo).toEqual([ "TO:<me@example.org>" ]);
        expect(session.messages).toHaveLength(1);
        expect(session.messages[0]).toContain(
            "\r\n..\r\nMAIL FROM:<evil@example.net>\r\nRCPT TO:<victim@example.net>\r\n..\r\n");
        expect(session.hasBareLineFeed).toBe(false);
    });

    it("sends the mail as plain text with the headers of the plan, greeting as [127.0.0.1]",
        async () => {
            smtp.reset({ isImplicitTls: true });
            expect(await send("tls")).toEqual({ error: null, signIn: "accepted" });
            expect(await send("tls")).toEqual({ error: null, signIn: "accepted" });

            const [ first, second ] = smtp.sessions;
            expect(first.ehloNames).toEqual([ GREETING_NAME ]);
            expect(first.mailFrom).toEqual([ "FROM:<trilium@example.com>" ]);
            expect(first.rcptTo).toEqual([ "TO:<me@example.org>" ]);
            const message = first.messages[0];
            const head = message.slice(0, message.indexOf("\r\n\r\n"));
            const body = message.slice(head.length + 4);
            const headers = Object.fromEntries(head.split("\r\n").map((line) => {
                const colon = line.indexOf(":");
                return [ line.slice(0, colon), line.slice(colon + 2) ];
            }));
            expect(headers).toMatchObject({
                "From": "Trilium <trilium@example.com>",
                "To": "me@example.org",
                "Subject": "Trilium Notes - Disk almost full",
                "Message-ID": "<local-part@example.com>",
                "Date": "Sat, 28 Nov 2026 14:06:00 +0000",
                "Auto-Submitted": "auto-generated",
                "MIME-Version": "1.0"
            });
            expect(headers["Content-Type"]).toMatch(/^text\/plain; charset=utf-8$/);
            expect(body).toBe("You have a new notification in Trilium:\r\n\r\nTitle: Disk almost "
                + "full\r\nDate: 2026-11-28 15:05 (UTC+01:00)\r\n");
            expect(second.messages[0]).toContain("Message-ID: <local-part@example.com>\r\n");
        });

    it("writes nothing to the output, and maps a refusal without the text of the server",
        async () => {
            const writes = [
                vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write"),
                vi.spyOn(console, "log"), vi.spyOn(console, "info"), vi.spyOn(console, "warn"),
                vi.spyOn(console, "error"), vi.spyOn(console, "debug")
            ];
            smtp.reset({ isImplicitTls: true });
            await send("tls");
            smtp.reset({ isImplicitTls: true, accounts: { [SIGN_IN.user]: "another-password" } });
            const { error } = await send("tls");

            for (const write of writes) {
                expect(write).not.toHaveBeenCalled();
            }
            expect(error?.message).toBe("auth");
            expect(JSON.stringify({ ...error, message: error?.message }))
                .not.toMatch(/credentials invalid|alerts@example\.com|app-password/);
        });
});

describe("a server that stalls", () => {
    it("ends a silence after the greeting as timeout, and closes the socket at once", async () => {
        smtp.reset({ isImplicitTls: true, replies: { ehlo: { silence: true } } });
        expect((await send("tls")).error).toMatchObject({ code: "timeout" });
        await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true), { timeout: 200 });
    });

    it("ends a check at its deadline and an attempt at its signal, after STARTTLS or a trickle",
        async () => {
            setSpecOptions(SLOW_OPTIONS);
            const scripts: SmtpScript[] = [
                { replies: { starttls: { silence: true } } },
                { replies: { ehlo: { trickle: `250 ${"x".repeat(400)}\r\n`, intervalMs: 20 } } }
            ];
            for (const script of scripts) {
                smtp.reset(script);
                expect(await check("starttls", Date.now() + 300)).toEqual({
                    error: expect.objectContaining({ code: "timeout" }), signIn: "unanswered"
                });
                await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true));

                smtp.reset(script);
                expect(await send("starttls", { signal: AbortSignal.timeout(300) })).toEqual({
                    error: expect.objectContaining({ code: "timeout" }), signIn: "unanswered"
                });
                await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true));
            }
        });

    it("fails a reply that does not end past 64 KiB, and passes one whose long line ends",
        async () => {
            for (const raw of [
                `250-${"x".repeat(70_000)}`,
                `250-${"x".repeat(1000)}\r\n`.repeat(70)
            ]) {
                smtp.reset({ isImplicitTls: true, replies: { ehlo: { raw } } });
                expect(await send("tls")).toEqual({
                    error: expect.objectContaining({ code: "network" }), signIn: "answered"
                });
                await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true));
            }

            // The check of nodemailer bounds what it buffers of a line, not a line that ends.
            smtp.reset({
                replies: { ehlo: { raw: `250-mail.example.test\r\n250 ${"X".repeat(65_600)}\r\n` } }
            });
            expect(await send("none", { signIn: null })).toEqual({ error: null, signIn: "none" });
            expect(smtp.sessions[0].messages).toHaveLength(1);
        });
});

describe("a check", () => {
    it("signs in and sends nothing, or connects alone without a sign-in", async () => {
        // The check destroys its socket once it sent QUIT, whether the server read it or not.
        smtp.reset({ isImplicitTls: true });
        expect(await check("tls")).toEqual({ error: null, signIn: "accepted" });
        expect(smtp.verbs.slice(0, 2)).toEqual([ "EHLO", "AUTH" ]);
        expect(smtp.verbs).not.toContain("MAIL");

        smtp.reset({});
        expect(await check("none", Date.now() + 5000, null))
            .toEqual({ error: null, signIn: "none" });
        expect(smtp.verbs[0]).toBe("EHLO");
        expect(smtp.verbs).not.toContain("AUTH");
        expect(smtp.verbs).not.toContain("STARTTLS");

        smtp.reset({ isImplicitTls: true, replies: { auth: "535 5.7.8 Invalid credentials" } });
        expect(await check("tls")).toEqual({
            error: expect.objectContaining({ code: "auth", details: { smtpStatus: "535 5.7.8" } }),
            signIn: "refused"
        });

        setSpecOptions(SLOW_OPTIONS);
        smtp.reset({ replies: { ehlo: { silence: true } } });
        expect(await check("none", Date.now() + 200, null)).toEqual({
            error: expect.objectContaining({ code: "timeout" }), signIn: "none"
        });
    });
});

describe("the mapping of a failure", () => {
    it("reads the fields alone, and tells how the sign-in ended", () => {
        expect(toOutcome({ code: "EAUTH" }, true)).toEqual({
            error: expect.objectContaining({ code: "auth" }), signIn: "before"
        });
        expect(toOutcome({ code: "ETIMEDOUT", timeoutType: "GREETING_TIMEOUT" }, true))
            .toEqual({ error: expect.objectContaining({ code: "timeout" }), signIn: "before" });
        expect(toOutcome({ code: "EABORT" }, true))
            .toEqual({ error: expect.objectContaining({ code: "timeout" }), signIn: "unanswered" });
        expect(toOutcome({ code: "ESOCKET", originalCode: "ECONNRESET" }, true))
            .toEqual({ error: expect.objectContaining({ code: "network" }), signIn: "unanswered" });
        expect(toOutcome({ code: "ESOCKET" }, true))
            .toEqual({ error: expect.objectContaining({ code: "network" }), signIn: "unanswered" });
        expect(toOutcome({ code: "EPROTOCOL", responseCode: 421, response: "421 4.3.2 Busy" },
            true)).toEqual({
            error: expect.objectContaining({
                code: "smtp", details: { smtpStatus: "421 4.3.2", retryAfterMs: 5 * 60 * 1000 }
            }),
            signIn: "answered"
        });
        expect(toOutcome({ code: "EPROTOCOL", responseCode: 554, response: "554 No service" },
            true).error?.details).toEqual({ smtpStatus: "554" });
        expect(toOutcome(undefined, false))
            .toEqual({ error: expect.objectContaining({ code: "network" }), signIn: "none" });
        expect(toOutcome({ code: "EAUTH", responseCode: 535, response: "535 nope" }, false))
            .toEqual({ error: expect.objectContaining({ code: "auth" }), signIn: "none" });
        expect(toOutcome({ code: "EMESSAGE", response: "garbage" }, true).error?.details)
            .toEqual({ smtpStatus: undefined });
    });
});

describe("a sign-in with a token", () => {
    it("signs in by XOAUTH2 where AUTH does not list it, and asks for no other token",
        async () => {
            smtp.reset({ isImplicitTls: true, accounts: { [SIGN_IN.user]: "token-1" } });
            const { signIn, renew } = oauthSignIn("token-1");
            expect(await send("tls", { signIn })).toEqual({ error: null, signIn: "accepted" });
            expect(smtp.sessions[0].authentications).toEqual([
                { mechanism: "XOAUTH2", user: SIGN_IN.user, secret: "token-1" }
            ]);
            expect(smtp.verbs).toContain("MAIL");
            expect(renew).not.toHaveBeenCalled();
        });

    it("sends one renewed token after a 334 and a refusal, on the same connection", async () => {
        smtp.reset({
            isImplicitTls: true, isXoauth2Challenge: true, accounts: { [SIGN_IN.user]: "token-2" }
        });
        const { signIn, renew } = oauthSignIn("token-1");
        renew.mockResolvedValue("token-2");
        expect(await send("tls", { signIn })).toEqual({ error: null, signIn: "accepted" });
        expect(renew).toHaveBeenCalledTimes(1);
        expect(smtp.sessions).toHaveLength(1);
        expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
            .toEqual([ "token-1", "token-2" ]);
    });

    it("ends as a refusal when no token follows: the refused one crossed once, nothing was sent",
        async () => {
            smtp.reset({
                isImplicitTls: true, isXoauth2Challenge: true,
                accounts: { [SIGN_IN.user]: "token-2" }
            });
            const { signIn, renew } = oauthSignIn("token-1");
            renew.mockRejectedValue(new Error("no token"));
            expect(await send("tls", { signIn })).toEqual({
                error: expect.objectContaining({ code: "auth" }), signIn: "refused"
            });
            expect(smtp.sessions).toHaveLength(1);
            expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
                .toEqual([ "token-1" ]);
            expect(smtp.verbs).not.toContain("MAIL");

            // A check ends the same way.
            smtp.reset({
                isImplicitTls: true, isXoauth2Challenge: true,
                accounts: { [SIGN_IN.user]: "token-2" }
            });
            expect(await check("tls", Date.now() + 5000, signIn)).toEqual({
                error: expect.objectContaining({ code: "auth" }), signIn: "refused"
            });
        });

    it("never asks a third time: a second refusal ends with its status", async () => {
        smtp.reset({
            isImplicitTls: true, isXoauth2Challenge: true, accounts: { [SIGN_IN.user]: "token-3" }
        });
        const { signIn, renew } = oauthSignIn("token-1");
        renew.mockResolvedValue("token-2");
        expect(await send("tls", { signIn })).toEqual({
            error: expect.objectContaining({ code: "auth", details: { smtpStatus: "535 5.7.8" } }),
            signIn: "refused"
        });
        expect(renew).toHaveBeenCalledTimes(1);
        expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
            .toEqual([ "token-1", "token-2" ]);
    });

    it("asks for no token after a refusal that follows the command, as Microsoft answers",
        async () => {
            smtp.reset({ isImplicitTls: true, accounts: { [SIGN_IN.user]: "token-2" } });
            const { signIn, renew } = oauthSignIn("token-1");
            expect(await check("tls", Date.now() + 5000, signIn)).toEqual({
                error: expect.objectContaining({
                    code: "auth", details: { smtpStatus: "535 5.7.8" }
                }),
                signIn: "refused"
            });
            expect(renew).not.toHaveBeenCalled();
        });

    it("connects the name of a provider to a scripted server, with no lookup", async () => {
        smtp.reset({ isImplicitTls: true, certificate: PROVIDER_CERTIFICATE });
        setSpecOptions({ ...SPEC_OPTIONS, ca: [ SPEC_PROVIDER_CA ],
            hosts: { "smtp.gmail.com": { address: "127.0.0.1", port: smtp.port } } });
        const lookup = vi.spyOn(dns.promises, "lookup");
        const target: SmtpDestination = {
            server: server("smtp.gmail.com", 465, "tls"),
            localRanges: { allowPrivate: false, allowLoopback: false }
        };
        const socket = await connect(target, new AbortController().signal);
        expect(await sendMail(socket, target.server, oauthSignIn("token-1").signIn, MAIL,
            new AbortController().signal)).toEqual({ error: null, signIn: "accepted" });
        expect(lookup).not.toHaveBeenCalled();
        expect(smtp.sessions[0].isTls).toBe(true);
    });

    it("answers the stored token to a provision callback that renews nothing", () => {
        const { signIn, renew } = oauthSignIn("token-1");
        const { auth } = getTransportOptions(new net.Socket(),
            server("smtp.gmail.com", 465, "tls"), signIn);
        expect(auth).toMatchObject({ type: "OAuth2", user: SIGN_IN.user, accessToken: "token-1" });
        const callback = vi.fn();
        auth?.provisionCallback?.(SIGN_IN.user, false, callback);
        expect(callback).toHaveBeenCalledWith(null, "token-1");
        expect(renew).not.toHaveBeenCalled();
        expect(toOutcome({ code: "EAUTH" }, true, true))
            .toEqual({ error: expect.objectContaining({ code: "auth" }), signIn: "refused" });
    });
});

describe("the options of a session", () => {
    it("state every option that the policy rests on", () => {
        setSpecOptions({});
        const socket = new net.Socket();
        const tls = getTransportOptions(socket, server("mail.example.com", 465, "tls"), SIGN_IN);
        expect(tls).toMatchObject({
            host: "mail.example.com", port: 465, secure: true, requireTLS: false, ignoreTLS: false,
            tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
            auth: { user: SIGN_IN.user, pass: SIGN_IN.password }, forceAuth: true,
            name: "[127.0.0.1]", greetingTimeout: 10_000, socketTimeout: 15_000,
            socketCloseTimeout: 0, maxResponseSize: 64 * 1024, disableFileAccess: true,
            disableUrlAccess: true, logger: false, debug: false
        });
        expect(tls.tls).not.toHaveProperty("ca");
        const callback = vi.fn();
        tls.getSocket?.({}, callback);
        expect(callback).toHaveBeenCalledWith(null, { connection: socket });

        expect(getTransportOptions(socket, server("mail.example.com", 587, "starttls"), SIGN_IN))
            .toMatchObject({ secure: false, requireTLS: true, ignoreTLS: false });
        expect(getTransportOptions(socket, server("relay.lan", 25, "none"), null))
            .toMatchObject({ secure: false, requireTLS: false, ignoreTLS: true, auth: undefined,
                forceAuth: false });
        expect(getMailOptions(MAIL, AbortSignal.abort())).toMatchObject({
            envelope: {
                from: { address: "trilium@example.com" }, to: [ { address: "me@example.org" } ]
            },
            disableFileAccess: true,
            disableUrlAccess: true
        });
    });
});

function server(host: string, port: number, security: EmailServer["security"]): EmailServer {
    return { host, port, security };
}

/** A sign-in with a token, whose renewal a spec answers. */
function oauthSignIn(accessToken: string) {
    const renew = vi.fn<() => Promise<string>>();
    const signIn = {
        method: "oauth2", user: SIGN_IN.user, accessToken, renew
    } satisfies SmtpSignIn;
    return { signIn, renew };
}

function destination(security: EmailServer["security"], host = "127.0.0.1"): SmtpDestination {
    return { server: server(host, smtp.port, security), localRanges: LOOPBACK };
}

async function send(security: EmailServer["security"], options: {
    signIn?: SmtpSignIn | null;
    mail?: MailContent;
    signal?: AbortSignal;
    host?: string;
} = {}) {
    const { signIn = SIGN_IN, mail = MAIL, signal = new AbortController().signal } = options;
    const target = destination(security, options.host);
    const socket = await connect(target, signal);
    return sendMail(socket, target.server, signIn, mail, signal);
}

async function check(
    security: EmailServer["security"],
    deadlineMs = Date.now() + 5000,
    signIn: SmtpSignIn | null = SIGN_IN
) {
    const target = destination(security);
    const socket = await connect(target, new AbortController().signal);
    return verify(socket, target.server, signIn, deadlineMs);
}

/** The error of nodemailer itself, under the options of a session. */
async function rawError(security: EmailServer["security"]): Promise<unknown> {
    const target = destination(security, security === "tls" ? "localhost" : "127.0.0.1");
    const signal = new AbortController().signal;
    const socket = await connect(target, signal);
    const transport = nodemailer.createTransport(getTransportOptions(socket, target.server,
        SIGN_IN));
    try {
        await transport.sendMail(getMailOptions(MAIL, signal));
        return null;
    } catch (e) {
        return e;
    } finally {
        socket.destroy();
    }
}
