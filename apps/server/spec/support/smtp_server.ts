/**
 * A scripted SMTP server for specs: a greeting, the capabilities that a spec chooses, STARTTLS
 * and implicit TLS with a certificate of the spec authority, AUTH with PLAIN, LOGIN and XOAUTH2,
 * and the envelope and the data of each session for assertions. At any step it can reply, wait,
 * trickle its reply, stay silent or close the connection.
 */
import net from "net";
import tls from "tls";

import { MAIL_SERVER_CERTIFICATE } from "./smtp_certificates.js";

export type SmtpStep = "greeting" | "ehlo" | "starttls" | "auth" | "mail" | "rcpt" | "data"
    | "message" | "quit";

/** What the server does at a step. A string is a reply, sent with its line end. */
export type SmtpAction =
    | string
    | { wait: number | Promise<unknown>; then: SmtpAction }
    | { raw: string }
    | { trickle: string; intervalMs: number }
    | { silence: true }
    | { close: true }
    | ((session: SmtpSession) => SmtpAction);

export interface SmtpScript {
    /** TLS from the first byte, instead of a plain connection that STARTTLS upgrades. */
    isImplicitTls?: boolean;
    certificate?: { key: string; cert: string };
    /** The capabilities of the EHLO answer; by default AUTH, and STARTTLS before TLS. */
    capabilities?: (isTls: boolean) => string[];
    replies?: Partial<Record<SmtpStep, SmtpAction>>;
    /** The users and the passwords or tokens of their sign-ins; without, every one is taken. */
    accounts?: Record<string, string>;
    /**
     * Refuses a token of XOAUTH2 as Gmail does: `334` with an error in base64, then the refusal
     * after the empty line of the client. Without, the refusal follows the command at once, as
     * Microsoft answers.
     */
    isXoauth2Challenge?: boolean;
}

export interface SmtpAuthentication {
    mechanism: string;
    user: string;
    /** The password of PLAIN and LOGIN, the token of XOAUTH2. */
    secret: string;
}

export interface SmtpSession {
    /** Every line that the client sent, as it sent it. */
    lines: string[];
    /** The verbs of the commands: `EHLO`, `STARTTLS`, `AUTH`, `MAIL`, `RCPT`, `DATA`, `QUIT`. */
    verbs: string[];
    ehloNames: string[];
    isTls: boolean;
    authentications: SmtpAuthentication[];
    mailFrom: string[];
    rcptTo: string[];
    /** The data of each message as received: dot-stuffed, its lines joined by CR LF. */
    messages: string[];
    /** Whether a line arrived that ended with a line feed alone. */
    hasBareLineFeed: boolean;
    isClosed: boolean;
}

const NAME = "mail.example.test";
const DEFAULT_REPLIES: Record<Exclude<SmtpStep, "ehlo" | "auth">, string> = {
    greeting: `220 ${NAME} ESMTP scripted`,
    starttls: "220 2.0.0 Ready to start TLS",
    mail: "250 2.1.0 Sender OK",
    rcpt: "250 2.1.5 Recipient OK",
    data: "354 Go ahead",
    message: "250 2.0.0 Queued",
    quit: "221 2.0.0 Bye"
};

export class ScriptedSmtpServer {

    readonly sessions: SmtpSession[] = [];
    private readonly sockets = new Set<net.Socket>();

    private constructor(public script: SmtpScript, private readonly server: net.Server) {}

    static async start(script: SmtpScript = {}): Promise<ScriptedSmtpServer> {
        let created: ScriptedSmtpServer | null = null;
        const server = net.createServer((socket) => created?.accept(socket));
        created = new ScriptedSmtpServer(script, server);
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        return created;
    }

    get port() {
        return (this.server.address() as net.AddressInfo).port;
    }

    /** The verbs of every session, in order. */
    get verbs() {
        return this.sessions.flatMap((session) => session.verbs);
    }

    /** Forgets the sessions and sets another script, for the next test. */
    reset(script: SmtpScript = {}) {
        this.sessions.length = 0;
        this.script = script;
    }

    async close() {
        for (const socket of this.sockets) {
            socket.destroy();
        }
        await new Promise((resolve) => this.server.close(resolve));
    }

    private accept(plain: net.Socket) {
        this.sockets.add(plain);
        plain.on("error", () => undefined);
        const session: SmtpSession = {
            lines: [], verbs: [], ehloNames: [], isTls: false, authentications: [],
            mailFrom: [], rcptTo: [], messages: [], hasBareLineFeed: false, isClosed: false
        };
        plain.on("close", () => {
            session.isClosed = true;
            this.sockets.delete(plain);
        });
        this.sessions.push(session);
        const connection = new ScriptedConnection(this.script, session, plain);
        if (this.script.isImplicitTls) {
            connection.upgrade(() => connection.greet());
        } else {
            connection.greet();
        }
    }

}

class ScriptedConnection {

    private buffer = "";
    private queue: Promise<void> = Promise.resolve();
    /** What the next line of the client is: a command, a line of data or a part of a sign-in. */
    private mode: "command" | "data" | "plain" | "login-user" | "login-password"
        | "xoauth2-error" = "command";
    private data: string[] = [];
    private loginUser = "";

    constructor(
        private readonly script: SmtpScript,
        private readonly session: SmtpSession,
        private socket: net.Socket
    ) {
        this.listen();
    }

    greet() {
        void this.reply("greeting");
    }

    /** Takes TLS over the connection as a server, then runs `then`. */
    upgrade(then: () => void) {
        const plain = this.socket;
        plain.removeAllListeners("data");
        const secure = new tls.TLSSocket(plain, {
            isServer: true, ...(this.script.certificate ?? MAIL_SERVER_CERTIFICATE)
        });
        secure.on("error", () => undefined);
        secure.once("secure", () => {
            this.session.isTls = true;
            then();
        });
        this.socket = secure;
        this.buffer = "";
        this.listen();
    }

    private listen() {
        const socket = this.socket;
        socket.on("data", (chunk: Buffer) => {
            if (socket !== this.socket) {
                return;
            }
            this.buffer += chunk.toString("latin1");
            let end = this.buffer.indexOf("\n");
            while (end >= 0) {
                const withEnd = this.buffer.slice(0, end);
                const line = withEnd.replace(/\r$/, "");
                this.session.hasBareLineFeed ||= line === withEnd;
                this.buffer = this.buffer.slice(end + 1);
                this.queue = this.queue.then(() => this.onLine(line)).catch(() => undefined);
                end = this.buffer.indexOf("\n");
            }
        });
    }

    private async onLine(line: string) {
        this.session.lines.push(line);
        if (this.mode === "data") {
            return this.onData(line);
        }
        if (this.mode !== "command") {
            return this.onSignInLine(line);
        }
        const [ verb = "", ...rest ] = line.split(" ");
        const command = verb.toUpperCase();
        const argument = rest.join(" ");
        this.session.verbs.push(command);
        switch (command) {
            case "EHLO":
            case "HELO":
                this.session.ehloNames.push(argument);
                return this.run(this.script.replies?.ehlo ?? this.getEhloReply());
            case "STARTTLS": {
                const action = this.script.replies?.starttls ?? DEFAULT_REPLIES.starttls;
                await this.run(action);
                // A reply of 220, also one that more lines follow in the same write, starts TLS.
                const text = typeof action === "string" ? action
                    : typeof action === "object" && "raw" in action ? action.raw : "";
                if (text.startsWith("220")) {
                    this.upgrade(() => undefined);
                }
                return;
            }
            case "AUTH":
                return this.onAuth(argument);
            case "MAIL":
                this.session.mailFrom.push(argument);
                return this.reply("mail");
            case "RCPT":
                this.session.rcptTo.push(argument);
                return this.reply("rcpt");
            case "DATA":
                this.mode = "data";
                this.data = [];
                return this.reply("data");
            case "QUIT":
                await this.reply("quit");
                this.socket.end();
                return;
            case "RSET":
            case "NOOP":
                return this.run("250 2.0.0 OK");
            default:
                return this.run("502 5.5.2 Command not recognized");
        }
    }

    private onData(line: string) {
        if (line !== ".") {
            this.data.push(line);
            return;
        }
        this.mode = "command";
        this.session.messages.push(`${this.data.join("\r\n")}\r\n`);
        return this.reply("message");
    }

    private onAuth(argument: string) {
        const [ mechanism = "", initial ] = argument.split(" ");
        switch (mechanism.toUpperCase()) {
            case "PLAIN":
                if (initial === undefined) {
                    this.mode = "plain";
                    return this.run("334 ");
                }
                return this.signInPlain(initial);
            case "LOGIN":
                this.mode = "login-user";
                return this.run("334 VXNlcm5hbWU6");
            case "XOAUTH2": {
                const [ user = "", auth = "" ] = decode(initial ?? "").split("\x01");
                return this.signIn({
                    mechanism: "XOAUTH2", user: user.replace(/^user=/, ""),
                    secret: auth.replace(/^auth=Bearer /, "")
                });
            }
            default:
                return this.run("504 5.5.4 Unrecognized authentication type");
        }
    }

    private onSignInLine(line: string) {
        if (this.mode === "plain") {
            return this.signInPlain(line);
        }
        if (this.mode === "xoauth2-error") {
            this.mode = "command";
            return this.run(this.script.replies?.auth
                ?? "535-5.7.8 Username and Password not accepted.\r\n535 5.7.8 Learn more");
        }
        if (this.mode === "login-user") {
            this.loginUser = decode(line);
            this.mode = "login-password";
            return this.run("334 UGFzc3dvcmQ6");
        }
        return this.signIn({ mechanism: "LOGIN", user: this.loginUser, secret: decode(line) });
    }

    private signInPlain(encoded: string) {
        const [ , user = "", secret = "" ] = decode(encoded).split("\x00");
        return this.signIn({ mechanism: "PLAIN", user, secret });
    }

    private signIn(authentication: SmtpAuthentication) {
        this.mode = "command";
        this.session.authentications.push(authentication);
        const { accounts } = this.script;
        const isAccepted = !accounts || accounts[authentication.user] === authentication.secret;
        if (!isAccepted && authentication.mechanism === "XOAUTH2"
            && this.script.isXoauth2Challenge) {
            this.mode = "xoauth2-error";
            const error = Buffer.from(JSON.stringify({ status: "400", schemes: "Bearer" }));
            return this.run(`334 ${error.toString("base64")}`);
        }
        return this.run(this.script.replies?.auth ?? (isAccepted
            ? "235 2.7.0 Authentication successful"
            : "535 5.7.8 Authentication credentials invalid"));
    }

    private getEhloReply() {
        const capabilities = this.script.capabilities?.(this.session.isTls)
            ?? (this.session.isTls ? [ "AUTH PLAIN LOGIN" ] : [ "AUTH PLAIN LOGIN", "STARTTLS" ]);
        const lines = [ `${NAME} greets you`, ...capabilities ];
        return lines.map((line, index) => `250${index === lines.length - 1 ? " " : "-"}${line}`)
            .join("\r\n");
    }

    private reply(step: Exclude<SmtpStep, "ehlo" | "auth">) {
        return this.run(this.script.replies?.[step] ?? DEFAULT_REPLIES[step]);
    }

    private async run(action: SmtpAction): Promise<void> {
        if (typeof action === "function") {
            return this.run(action(this.session));
        }
        if (typeof action === "string") {
            this.write(`${action}\r\n`);
        } else if ("wait" in action) {
            await (typeof action.wait === "number"
                ? new Promise((resolve) => setTimeout(resolve, action.wait as number))
                : action.wait);
            return this.run(action.then);
        } else if ("raw" in action) {
            this.write(action.raw);
        } else if ("trickle" in action) {
            for (const character of action.trickle) {
                if (this.socket.destroyed) {
                    return;
                }
                this.write(character);
                await new Promise((resolve) => setTimeout(resolve, action.intervalMs));
            }
        } else if ("close" in action) {
            this.socket.destroy();
        }
    }

    private write(text: string) {
        if (!this.socket.destroyed) {
            this.socket.write(text, "latin1");
        }
    }

}

function decode(base64: string) {
    return Buffer.from(base64, "base64").toString("utf-8");
}
