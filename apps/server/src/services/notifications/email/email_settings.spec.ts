import { EMAIL_OAUTH_PROVIDERS, EMAIL_OAUTH_SERVERS } from "@triliumnext/commons";
import { cls, getConfig } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import config from "../../config.js";
import {
    clearItems,
    formatVersion,
    loadItems,
    SECRETS_OWNER,
    updateItem
} from "../channel_secrets.js";
import {
    applyEmailPut,
    changeEmailEntry,
    EMAIL_TYPE,
    type EmailEntry,
    type EmailTokens,
    getEmailEntry,
    getEmailView,
    getGrantId,
    getKeyringCode,
    getRelays,
    getSignInUser,
    parseEmailDelete,
    parseEmailPut,
    toDestinationSettings,
    toEntry,
    toStoredEntry
} from "./email_settings.js";

const CHANNEL = "mailChannel";
const REPLACEMENT = {
    server: { host: "smtp.example.com", port: 465, security: "tls" },
    signIn: { method: "password", user: "alerts@example.com", password: "secret-one" },
    message: { fromAddress: "trilium@example.com", to: "me@example.org" }
};
const GOOGLE = {
    method: "oauth2", provider: "google", user: "alerts@gmail.com",
    clientId: "client-1.apps.googleusercontent.com", clientSecret: "client-secret-one"
};
const MICROSOFT = {
    method: "oauth2", provider: "microsoft", user: "alerts@contoso.com",
    clientId: "0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d"
};
const GMAIL = { host: "smtp.gmail.com", port: 465, security: "tls" };
const OAUTH_MESSAGE = { fromAddress: "alerts@gmail.com", to: "me@example.org" };
const TOKENS: EmailTokens = {
    grantId: "grant-1",
    refreshToken: "refresh-token-one",
    accessToken: "access-token-one",
    accessTokenExpiresAt: Date.UTC(2026, 10, 29, 13, 0, 0),
    signedInAt: "2026-11-29 12:00:00.000Z",
    refreshedAt: "2026-11-29 12:00:00.000Z"
};
const RELAYS = [ { host: "relay.lan", port: 25 }, { host: "fd00::1", port: 25 } ];
const ALWAYS = () => true;

let keyring: MemoryKeyring;
const notifications = { ...config.Notifications };
const coreSecurity = { ...getConfig().Security };

beforeEach(async () => {
    keyring = new MemoryKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    clearItems();
    await loadItems();
    addRecord(CHANNEL);
});

afterEach(() => {
    Object.assign(config.Notifications, notifications);
    Object.assign(getConfig().Security, coreSecurity);
    clearItems();
    initKeyring(createUnavailableKeyring());
});

describe("a PUT of the mail settings", () => {
    it("replaces the whole entry with a server, and keeps nothing of the stored one", async () => {
        const first = await put({ ...REPLACEMENT, expected: version(0),
            network: { allowPrivate: true, allowLoopback: false },
            message: { ...REPLACEMENT.message, fromName: "Trilium", subjectLine: "Alerts" } });
        expect(first).toEqual({
            server: { host: "smtp.example.com", port: 465, security: "tls" },
            network: { allowPrivate: true, allowLoopback: false },
            signIn: { method: "password", user: "alerts@example.com", password: "secret-one" },
            message: { fromAddress: "trilium@example.com", fromName: "Trilium",
                to: "me@example.org", subjectLine: "Alerts" },
            configurationId: expect.stringMatching(/^[A-Za-z0-9]{16}$/),
            changedAt: expect.any(String),
            messageIdDomain: "example.com",
            messageIdKey: expect.stringMatching(/^[A-Za-z0-9+/]{43}=$/),
            settingsRevision: 1
        });

        const second = await put({ ...REPLACEMENT, expected: version(1),
            server: { host: "mail.example.net", port: 587, security: "starttls" },
            signIn: { method: "password", user: "alerts@example.com", password: "secret-two" } });
        expect(second).toMatchObject({
            server: { host: "mail.example.net", port: 587, security: "starttls" },
            network: { allowPrivate: false, allowLoopback: false },
            signIn: { password: "secret-two" },
            message: { subjectLine: "Trilium Notes" },
            settingsRevision: 2
        });
        expect(second?.message.fromName).toBeUndefined();
        expect(JSON.stringify(await keyring.get(SECRETS_OWNER, CHANNEL))).not.toContain(
            "secret-one");
    });

    it("needs a password, a sender and a recipient to replace an entry", async () => {
        for (const body of [
            { ...REPLACEMENT, signIn: undefined },
            { ...REPLACEMENT, signIn: { method: "password", user: "alerts@example.com" } },
            { ...REPLACEMENT, message: { to: "me@example.org" } },
            { ...REPLACEMENT, message: { fromAddress: "trilium@example.com" } },
            { server: REPLACEMENT.server, signIn: REPLACEMENT.signIn }
        ]) {
            await expect(put({ ...body, expected: version(0) })).rejects.toMatchObject(
                { code: "invalid-input" });
        }
        expect(await keyring.has(SECRETS_OWNER, CHANNEL)).toBe(false);
    });

    it("edits the network, the sender, the subject line and the password of the same account",
        async () => {
            const first = await put({ ...REPLACEMENT, expected: version(0),
                message: { ...REPLACEMENT.message, fromName: "Old name" } });
            const edited = await put({
                expected: version(1),
                network: { allowPrivate: false, allowLoopback: true },
                signIn: { method: "password", user: "alerts@example.com", password: "secret-two" },
                message: { fromAddress: "new@other.example", fromName: "", subjectLine: "Pager" }
            });
            expect(edited).toEqual({
                ...first,
                network: { allowPrivate: false, allowLoopback: true },
                signIn: { method: "password", user: "alerts@example.com", password: "secret-two" },
                message: { fromAddress: "new@other.example", to: "me@example.org",
                    subjectLine: "Pager" },
                settingsRevision: 2
            });
            // The base of the `Message-ID` follows the recipient alone.
            expect(edited?.messageIdDomain).toBe("example.com");

            const unchanged = await put({ expected: version(2),
                signIn: { method: "password", user: "alerts@example.com" } });
            expect(unchanged?.signIn).toEqual(edited?.signIn);
        });

    it("refuses another recipient or another account without a server, and an edit of nothing",
        async () => {
            await expect(put({ expected: version(0), message: { subjectLine: "x" } }))
                .rejects.toMatchObject({ code: "not-found" });
            await put({ ...REPLACEMENT, expected: version(0) });
            for (const body of [
                { message: { to: "someone@example.net" } },
                { signIn: { method: "password", user: "other@example.com", password: "p" } },
                { signIn: { method: "password", user: "Alerts@example.com" } },
                { signIn: { method: "none" } }
            ]) {
                await expect(put({ ...body, expected: version(1) }), JSON.stringify(body))
                    .rejects.toMatchObject({ code: "address-required" });
            }
            expect(await put({ expected: version(1), message: { to: "me@example.org" } }))
                .toMatchObject({ settingsRevision: 2 });
        });

    it("keeps the IDs of the recipient across a replacement with the same one, and only then",
        async () => {
            const first = await put({ ...REPLACEMENT, expected: version(0) }) as EmailEntry;
            const same = await put({ ...REPLACEMENT, expected: version(1),
                message: { fromAddress: "x@other.example", to: "me@example.org" } });
            expect(same).toMatchObject({
                configurationId: first.configurationId, changedAt: first.changedAt,
                messageIdDomain: "example.com", messageIdKey: first.messageIdKey
            });

            const other = await put({ ...REPLACEMENT, expected: version(2),
                message: { fromAddress: "x@other.example", to: "you@example.org" } });
            expect(other?.configurationId).not.toBe(first.configurationId);
            expect(other?.messageIdKey).not.toBe(first.messageIdKey);
            expect(other?.messageIdDomain).toBe("other.example");
        });

    it("takes the sign-in none only for a relay that the host names, in its one form", async () => {
        config.Notifications.mailRelaysWithoutSignIn = { relays: RELAYS, leftOut: 0 };
        const none = { method: "none" };
        expect(await put({ ...REPLACEMENT, expected: version(0), signIn: none,
            server: { host: "RELAY.LAN", port: 25, security: "none" } }))
            .toMatchObject({ server: { host: "relay.lan" }, signIn: none });
        expect((await getEmailView(CHANNEL, ALWAYS)).signIn).toEqual(none);
        expect(await put({ ...REPLACEMENT, expected: version(1), signIn: none,
            server: { host: "[FD00:0::1]", port: 25, security: "starttls" } }))
            .toMatchObject({ server: { host: "fd00::1" } });

        for (const server of [
            { host: "relay.lan", port: 2525, security: "none" },
            { host: "other.lan", port: 25, security: "none" }
        ]) {
            await expect(put({ ...REPLACEMENT, expected: version(2), signIn: none, server }))
                .rejects.toMatchObject({ code: "invalid-input" });
        }
        // No password goes over a plain connection.
        await expect(put({ ...REPLACEMENT, expected: version(2),
            server: { host: "relay.lan", port: 25, security: "none" } }))
            .rejects.toMatchObject({ code: "invalid-input" });

        // A relay that the host no longer names takes no edit either.
        config.Notifications.mailRelaysWithoutSignIn = { relays: [], leftOut: 0 };
        await expect(put({ expected: version(2), message: { subjectLine: "Pager" } }))
            .rejects.toMatchObject({ code: "invalid-input" });
        expect(getRelays()).toEqual([]);
    });

    it("clears isAccepted at every PUT, while a write of it keeps the version", async () => {
        await put({ ...REPLACEMENT, expected: version(0) });
        expect(await updateItem(CHANNEL, EMAIL_TYPE, (current) =>
            toStoredEntry({ ...toEntry(current) as EmailEntry, isAccepted: true }))).toBe(true);
        const view = await getEmailView(CHANNEL, (_, entry) => entry.isAccepted === true);
        expect(view).toMatchObject({ isAccepted: true, version: version(1) });

        // A save that read the view before the write still lands, and clears the flag.
        const edited = await put({ expected: version(1), message: { subjectLine: "Pager" } });
        expect(edited).toMatchObject({ settingsRevision: 3 });
        expect(edited?.isAccepted).toBeUndefined();
    });

    it("refuses a save from a view of another installation, also at one revision", async () => {
        const before = version(0);
        await keyring.reset(keyring.getStatus().installation);
        await expect(put({ ...REPLACEMENT, expected: before }))
            .rejects.toMatchObject({ code: "stale-revision" });
        expect(await put({ ...REPLACEMENT, expected: version(0) }))
            .toMatchObject({ settingsRevision: 1 });
    });

    it("leaves no item behind a PUT that a deletion of the channel overlaps", async () => {
        const saving = put({ ...REPLACEMENT, expected: version(0) });
        addRecord(CHANNEL, EMAIL_TYPE, true);
        await expect(saving).rejects.toMatchObject({ code: "not-found" });
        expect(await keyring.has(SECRETS_OWNER, CHANNEL)).toBe(false);

        addRecord("hookChannel", "webhook");
        await expect(put({ ...REPLACEMENT, expected: version(0) }, "hookChannel"))
            .rejects.toMatchObject({ code: "not-found" });
    });

    it("removes the entry with a DELETE", async () => {
        await put({ ...REPLACEMENT, expected: version(0) });
        const { expected } = parseEmailDelete({ expected: version(1) });
        expect(await changeEmailEntry(CHANNEL, expected, () => null)).toBeNull();
        expect(getEmailEntry(CHANNEL)).toBeNull();
        expect(await getEmailView(CHANNEL, ALWAYS)).toMatchObject(
            { isSet: false, version: version(2) });
    });
});

describe("the fields of a request", () => {
    it("refuses a field that no part knows, and a value of another kind", () => {
        for (const body of [
            null, [], "text", { expected: version(0), extra: 1 }, { expected: "nope" },
            { expected: version(0), server: { ...REPLACEMENT.server, tls: true } },
            { expected: version(0), server: { ...REPLACEMENT.server, host: "127.1" } },
            { expected: version(0), server: { ...REPLACEMENT.server, host: 7 } },
            { expected: version(0), server: { ...REPLACEMENT.server, port: 0 } },
            { expected: version(0), server: { ...REPLACEMENT.server, security: "ssl" } },
            { expected: version(0), network: { allowPrivate: "yes", allowLoopback: false } },
            { expected: version(0), signIn: { method: "oauth2", user: "a" } },
            { expected: version(0), signIn: { method: "none", user: "a" } },
            { expected: version(0), signIn: { method: "password", user: "" } },
            { expected: version(0), signIn: { method: "password", user: "a\x00b" } },
            { expected: version(0), signIn: { method: "password", user: "a", password: "p\x01" } },
            { expected: version(0), message: { to: "not an address" } },
            { expected: version(0), message: { fromName: "Two\nlines" } },
            { expected: version(0), message: { subjectLine: "   " } },
            { expected: version(0), message: { subjectLine: 5 } },
            { expected: version(0), message: { cc: "x@example.com" } }
        ]) {
            expect(codeOf(() => parseEmailPut(body)), JSON.stringify(body)).toBe("invalid-input");
        }
        expect(codeOf(() => parseEmailDelete({ expected: version(0), url: "x" })))
            .toBe("invalid-input");
    });

    it("refuses what is too long, and an allowance where the host closes the network", () => {
        for (const body of [
            { signIn: { method: "password", user: "u".repeat(321) } },
            { signIn: { method: "password", user: "u", password: "p".repeat(4097) } },
            { message: { fromName: "n".repeat(101) } },
            { message: { subjectLine: "s".repeat(101) } },
            { server: { ...REPLACEMENT.server, host: "h".repeat(1025) } },
            { message: { to: "a".repeat(1025) } }
        ]) {
            expect(codeOf(() => parseEmailPut({ ...body, expected: version(0) })),
                JSON.stringify(body).slice(0, 80)).toBe("too-large");
        }
        expect(parseEmailPut({ expected: version(0), message: { subjectLine: "s".repeat(100) } })
            .change.message?.subjectLine).toHaveLength(100);

        config.Notifications.allowLocalNetworkWebhooks = false;
        expect(codeOf(() => parseEmailPut({ expected: version(0),
            network: { allowPrivate: false, allowLoopback: true } }))).toBe("invalid-input");
        expect(parseEmailPut({ expected: version(0),
            network: { allowPrivate: false, allowLoopback: false } }).change.network)
            .toEqual({ allowPrivate: false, allowLoopback: false });
    });
});

describe("the view of the settings", () => {
    it("shows the settings, the named relays and whether backend scripts run, and no secret",
        async () => {
            config.Notifications.mailRelaysWithoutSignIn = { relays: RELAYS, leftOut: 1 };
            getConfig().Security.backendScriptingEnabled = true;
            expect(await getEmailView(CHANNEL, ALWAYS)).toEqual({
                isSet: false, version: version(0), network: { allowPrivate: false,
                    allowLoopback: false }, isAccepted: false, isNetworkAllowed: true,
                relays: RELAYS, runsBackendScripts: true
            });

            await put({ ...REPLACEMENT, expected: version(0) });
            const view = await getEmailView(CHANNEL, () => false);
            expect(view).toMatchObject({
                isSet: true,
                server: REPLACEMENT.server,
                signIn: { method: "password", user: "alerts@example.com", hasPassword: true },
                message: { ...REPLACEMENT.message, subjectLine: "Trilium Notes" },
                changedAt: expect.any(String),
                isAccepted: false
            });
            expect(JSON.stringify(view)).not.toContain("secret-one");
            expect(JSON.stringify(view)).not.toContain("messageIdKey");
        });

    it("refuses a channel of another type, and answers the code of a locked keyring", async () => {
        addRecord("hookChannel", "webhook");
        await expect(getEmailView("hookChannel", ALWAYS)).rejects.toMatchObject(
            { code: "not-found" });

        await put({ ...REPLACEMENT, expected: version(0) });
        clearItems();
        keyring.lock("password-missing");
        await expect(loadItems()).rejects.toMatchObject({ code: "keyring-locked" });
        expect(getEmailEntry(CHANNEL)).toBe("unknown");
        await expect(getEmailView(CHANNEL, ALWAYS)).rejects.toMatchObject(
            { code: "keyring-locked" });
        expect(getKeyringCode()).toBe("keyring-locked");
        keyring.unlock();
        expect(getKeyringCode()).toBe("internal");
        initKeyring(createUnavailableKeyring());
        expect(getKeyringCode()).toBe("keyring-unavailable");
    });

    it("reads no entry from an item that does not hold one in the form of this version",
        async () => {
            const stored = toStoredEntry(await put({ ...REPLACEMENT, expected: version(0) })
                ?? fail());
            for (const value of [
                { ...stored, v: 2 },
                { ...stored, isAccepted: "yes" },
                { ...stored, messageIdKey: "short" },
                { ...stored, settingsRevision: 1.5 },
                { ...stored, signIn: { method: "password", user: "a" } },
                { ...stored, message: { to: "me@example.org", subjectLine: "x" } },
                { ...stored, configurationId: 7 },
                { ...stored, server: { host: "127.1", port: 25, security: "tls" } }
            ]) {
                await keyring.set(SECRETS_OWNER, CHANNEL,
                    JSON.stringify({ ...value, type: "email" }));
                clearItems();
                await loadItems();
                expect(getEmailEntry(CHANNEL), JSON.stringify(value).slice(0, 60)).toBeNull();
            }
            // Without an entry the version names the revision of the item.
            expect((await getEmailView(CHANNEL, ALWAYS)).version).toBe(version(9));
        });
});

describe("a sign-in with OAuth 2.0", () => {
    it("replaces an entry on each mail server of its provider, without tokens", async () => {
        for (const provider of EMAIL_OAUTH_PROVIDERS) {
            const signIn = provider === "google" ? GOOGLE : MICROSOFT;
            for (const server of EMAIL_OAUTH_SERVERS[provider]) {
                const entry = await put({ server, signIn, message: OAUTH_MESSAGE,
                    expected: await currentVersion() });
                expect(entry?.server, JSON.stringify(server)).toEqual(server);
                expect(entry?.signIn).toEqual(signIn);
            }
        }
    });

    it("refuses a server outside its provider's, the local network, and a tenant for Google",
        async () => {
            for (const body of [
                { server: { ...GMAIL, security: "starttls" }, signIn: GOOGLE },
                { server: { ...GMAIL, port: 587 }, signIn: GOOGLE },
                { server: { ...GMAIL, host: "smtp.office365.com" }, signIn: GOOGLE },
                {
                    server: { host: "mail.example.com", port: 465, security: "tls" },
                    signIn: GOOGLE
                },
                { server: GMAIL, signIn: MICROSOFT },
                { server: GMAIL, signIn: GOOGLE,
                    network: { allowPrivate: true, allowLoopback: false } },
                { server: GMAIL, signIn: GOOGLE,
                    network: { allowPrivate: false, allowLoopback: true } }
            ]) {
                await expect(put({ ...body, message: OAUTH_MESSAGE, expected: version(0) }),
                    JSON.stringify(body)).rejects.toMatchObject({ code: "invalid-input" });
            }
            expect(codeOf(() => parseEmailPut({ expected: version(0),
                signIn: { ...GOOGLE, tenant: "organizations" } }))).toBe("invalid-input");
            expect(await keyring.has(SECRETS_OWNER, CHANNEL)).toBe(false);

            // An edit cannot open the local network to the token either.
            await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE,
                expected: version(0) });
            await expect(put({ expected: await currentVersion(),
                network: { allowPrivate: false, allowLoopback: true } }))
                .rejects.toMatchObject({ code: "invalid-input" });
        });

    it("checks the grammar and the size of each field of the client", () => {
        const expected = version(0);
        for (const signIn of [
            { ...MICROSOFT, tenant: "contoso.com/evil" },
            { ...MICROSOFT, tenant: "contoso.com?x" },
            { ...MICROSOFT, tenant: "contoso.com#x" },
            { ...MICROSOFT, tenant: "contoso..com" },
            { ...MICROSOFT, tenant: "10.0.0.1" },
            { ...MICROSOFT, tenant: "contoso" },
            { ...MICROSOFT, tenant: "contoso.123" },
            { ...MICROSOFT, tenant: "" },
            { ...MICROSOFT, tenant: 7 },
            { ...MICROSOFT, clientId: "client id" },
            { ...MICROSOFT, clientId: "client/id" },
            { ...MICROSOFT, clientId: "" },
            { ...MICROSOFT, clientId: 5 },
            { ...MICROSOFT, user: "" },
            { ...MICROSOFT, user: "alerts\x00@contoso.com" },
            { ...MICROSOFT, user: "alerts\x01@contoso.com" },
            { ...MICROSOFT, clientSecret: "secret\x00" },
            { ...MICROSOFT, clientSecret: "secret\x01" },
            { ...MICROSOFT, clientSecret: "" },
            { ...MICROSOFT, provider: "yahoo" },
            { ...MICROSOFT, provider: undefined },
            { ...MICROSOFT, scope: "Mail.Send" },
            { ...MICROSOFT, tokens: TOKENS }
        ]) {
            expect(codeOf(() => parseEmailPut({ expected, signIn })), JSON.stringify(signIn))
                .toBe("invalid-input");
        }
        // A method that is none of the three.
        expect(codeOf(() => parseEmailPut({ expected, signIn: { method: "xoauth2", user: "a" } })))
            .toBe("invalid-input");
        for (const signIn of [
            { ...MICROSOFT, clientId: "c".repeat(257) },
            { ...MICROSOFT, tenant: "t".repeat(257) },
            { ...MICROSOFT, clientSecret: "s".repeat(4097) },
            { ...MICROSOFT, user: "u".repeat(321) }
        ]) {
            expect(codeOf(() => parseEmailPut({ expected, signIn })),
                JSON.stringify(signIn).slice(0, 80)).toBe("too-large");
        }
        const longest = [ "a".repeat(63), "b".repeat(63), "c".repeat(63), "d".repeat(61) ]
            .join(".");
        const largest = {
            ...MICROSOFT, clientId: "c".repeat(256), clientSecret: "s".repeat(4096), tenant: longest
        };
        expect(parseEmailPut({ expected, signIn: largest }).change.signIn).toEqual(largest);
    });

    it("keeps a tenant in lower case, and the tenant common as none", () => {
        const tenantOf = (tenant: string) => {
            const { signIn } = parseEmailPut({ expected: version(0),
                signIn: { ...MICROSOFT, tenant } }).change;
            return signIn?.method === "oauth2" ? signIn.tenant : null;
        };
        expect(tenantOf("common")).toBeUndefined();
        expect(tenantOf("COMMON")).toBeUndefined();
        expect(tenantOf("Organizations")).toBe("organizations");
        expect(tenantOf("consumers")).toBe("consumers");
        expect(tenantOf("0A1B2C3D-4E5F-6A7B-8C9D-0E1F2A3B4C5D"))
            .toBe("0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d");
        expect(tenantOf("Contoso.OnMicrosoft.com")).toBe("contoso.onmicrosoft.com");
        expect(parseEmailPut({ expected: version(0), signIn: { ...MICROSOFT, tenant: "common" } })
            .change.signIn).toEqual(MICROSOFT);
    });

    it("drops the tokens with a new client secret, and keeps them through another edit",
        async () => {
            await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE,
                expected: version(0) });
            await signInWith(TOKENS);
            const kept = await put({ expected: await currentVersion(),
                signIn: { ...GOOGLE, clientSecret: undefined },
                message: { subjectLine: "Pager" } });
            expect(kept?.signIn).toEqual({ ...GOOGLE, tokens: TOKENS });
            expect(kept?.isAccepted).toBeUndefined();

            const renewed = await put({ expected: await currentVersion(),
                signIn: { ...GOOGLE, clientSecret: "client-secret-two" } });
            expect(renewed?.signIn).toEqual({ ...GOOGLE, clientSecret: "client-secret-two" });
            const stored = await keyring.get(SECRETS_OWNER, CHANNEL) ?? "";
            expect(stored).toContain("client-secret-two");
            for (const secret of [ GOOGLE.clientSecret, TOKENS.refreshToken, TOKENS.accessToken ]) {
                expect(stored).not.toContain(secret);
            }
        });

    it("asks for the address with another provider, user, client or tenant", async () => {
        await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE, expected: version(0) });
        for (const signIn of [
            { ...GOOGLE, provider: "microsoft" },
            { ...GOOGLE, user: "other@gmail.com" },
            { ...GOOGLE, clientId: "client-2.apps.googleusercontent.com" },
            REPLACEMENT.signIn,
            { method: "none" }
        ]) {
            await expect(put({ expected: version(1), signIn }), JSON.stringify(signIn))
                .rejects.toMatchObject({ code: "address-required" });
        }

        const outlook = EMAIL_OAUTH_SERVERS.microsoft[1];
        await put({ server: outlook, signIn: { ...MICROSOFT, tenant: "organizations" },
            message: OAUTH_MESSAGE, expected: version(1) });
        for (const signIn of [
            { ...MICROSOFT, tenant: "consumers" }, { ...MICROSOFT, tenant: "common" }, MICROSOFT
        ]) {
            await expect(put({ expected: version(2), signIn }), JSON.stringify(signIn))
                .rejects.toMatchObject({ code: "address-required" });
        }
        expect(await put(
            { expected: version(2), signIn: { ...MICROSOFT, tenant: "ORGANIZATIONS" } }))
            .toMatchObject({ settingsRevision: 3 });

        // A password entry takes no OAuth client without a server either.
        await put({ ...REPLACEMENT, expected: version(3) });
        await expect(put({ expected: version(4), signIn: GOOGLE }))
            .rejects.toMatchObject({ code: "address-required" });
    });

    it("shows a sign-in without its secret or a token", async () => {
        await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE, expected: version(0) });
        const google = {
            method: "oauth2", provider: "google", user: GOOGLE.user, clientId: GOOGLE.clientId
        };
        expect((await getEmailView(CHANNEL, ALWAYS)).signIn).toEqual(
            { ...google, hasClientSecret: true, isSignedIn: false, isRefused: false });

        await signInWith(TOKENS);
        const view = await getEmailView(CHANNEL, ALWAYS);
        expect(view.signIn).toEqual({ ...google, hasClientSecret: true, isSignedIn: true,
            isRefused: false, signedInAt: TOKENS.signedInAt });
        const text = JSON.stringify(view);
        for (const secret of [ GOOGLE.clientSecret, TOKENS.refreshToken, TOKENS.accessToken,
            TOKENS.grantId ]) {
            expect(text).not.toContain(secret);
        }

        await signInWith({ ...TOKENS, isRefused: true });
        expect((await getEmailView(CHANNEL, ALWAYS)).signIn).toEqual({ ...google,
            hasClientSecret: true, isSignedIn: false, isRefused: true,
            signedInAt: TOKENS.signedInAt });

        await put({ server: EMAIL_OAUTH_SERVERS.microsoft[0],
            signIn: { ...MICROSOFT, tenant: "organizations" }, message: OAUTH_MESSAGE,
            expected: await currentVersion() });
        expect((await getEmailView(CHANNEL, ALWAYS)).signIn).toEqual({
            method: "oauth2", provider: "microsoft", user: MICROSOFT.user,
            clientId: MICROSOFT.clientId, tenant: "organizations", hasClientSecret: false,
            isSignedIn: false, isRefused: false
        });
    });

    it("reads the tokens of a stored entry back, and no entry from malformed ones", async () => {
        await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE, expected: version(0) });
        await signInWith({ ...TOKENS, isRefused: false });
        clearItems();
        await loadItems();
        expect(getEmailEntry(CHANNEL)).toMatchObject({
            signIn: { ...GOOGLE, tokens: { ...TOKENS, isRefused: false } }, isAccepted: true
        });

        const stored = toStoredEntry(getEmailEntry(CHANNEL) as EmailEntry);
        const signIn = stored.signIn as Record<string, unknown>;
        for (const value of [
            { ...signIn, tokens: { ...TOKENS, grantId: undefined } },
            { ...signIn, tokens: { ...TOKENS, grantId: "" } },
            { ...signIn, tokens: { ...TOKENS, grantId: 1 } },
            { ...signIn, tokens: { ...TOKENS, refreshToken: undefined } },
            { ...signIn, tokens: { ...TOKENS, refreshToken: "" } },
            { ...signIn, tokens: { ...TOKENS, signedInAt: 5 } },
            { ...signIn, tokens: { ...TOKENS, refreshedAt: undefined } },
            { ...signIn, tokens: { ...TOKENS, accessToken: 7 } },
            { ...signIn, tokens: { ...TOKENS, accessTokenExpiresAt: 1.5 } },
            { ...signIn, tokens: { ...TOKENS, accessTokenExpiresAt: "soon" } },
            { ...signIn, tokens: { ...TOKENS, isRefused: "yes" } },
            { ...signIn, tokens: { ...TOKENS, scope: "x" } },
            { ...signIn, tokens: "tokens" },
            { ...signIn, tenant: "organizations" },
            "oauth2"
        ]) {
            await keyring.set(SECRETS_OWNER, CHANNEL,
                JSON.stringify({ ...stored, signIn: value, type: "email" }));
            clearItems();
            await loadItems();
            expect(getEmailEntry(CHANNEL), JSON.stringify(value).slice(0, 80)).toBeNull();
        }
    });

    it("keeps the version across writes of tokens, so that a save read before them lands",
        async () => {
            await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE,
                expected: version(0) });
            const before = await currentVersion();
            await signInWith(TOKENS);
            await signInWith({ ...TOKENS, accessToken: "access-token-two" });
            expect(await currentVersion()).toBe(before);

            const edited = await put({ expected: before, message: { subjectLine: "Pager" } });
            expect(edited).toMatchObject({
                settingsRevision: 4, signIn: { tokens: { accessToken: "access-token-two" } }
            });
            expect(edited?.isAccepted).toBeUndefined();
        });

    it("names the destination, the user and the grant of an entry", async () => {
        const network = { allowPrivate: false, allowLoopback: false };
        const server = { host: "smtp.gmail.com", port: 465, security: "tls" as const };
        const oauth = {
            method: "oauth2" as const, provider: "google" as const, user: "alerts@gmail.com",
            clientId: "client-1"
        };
        const password = { method: "password" as const, user: "u", password: "p" };
        expect(toDestinationSettings({ server, network, signIn: { method: "none" } }))
            .toEqual({ server, network, hasSignIn: false, provider: undefined });
        expect(toDestinationSettings({ server, network, signIn: password }))
            .toEqual({ server, network, hasSignIn: true, provider: undefined });
        expect(toDestinationSettings({ server, network, signIn: oauth }))
            .toEqual({ server, network, hasSignIn: true, provider: "google" });

        expect(getSignInUser({ method: "none" })).toBeNull();
        expect(getSignInUser(password)).toBe("u");
        expect(getSignInUser(oauth)).toBe("alerts@gmail.com");

        const entry = await put({ server: GMAIL, signIn: GOOGLE, message: OAUTH_MESSAGE,
            expected: version(0) });
        expect(entry && getGrantId(entry)).toBeUndefined();
        await signInWith(TOKENS);
        expect(getGrantId(getEmailEntry(CHANNEL) as EmailEntry)).toBe("grant-1");
        const replaced = await put({ ...REPLACEMENT, expected: await currentVersion() });
        expect(replaced && getGrantId(replaced)).toBeUndefined();
    });
});

/** Writes tokens into the OAuth entry of the channel as a sign-in does, with `isAccepted`. */
async function signInWith(tokens: EmailTokens) {
    expect(await updateItem(CHANNEL, EMAIL_TYPE, (current) => {
        const entry = toEntry(current) as EmailEntry;
        const signIn = { ...entry.signIn, tokens } as EmailEntry["signIn"];
        return toStoredEntry({ ...entry, signIn, isAccepted: true });
    })).toBe(true);
}

/** The version that the view of the channel names now. */
async function currentVersion() {
    return (await getEmailView(CHANNEL, ALWAYS)).version;
}

function addRecord(channelId: string, type = EMAIL_TYPE, isDeleted = false) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type, title: "Mail", config: {}, ...(isDeleted ? { isDeleted: true } : {})
    }));
}

/** A `PUT` as the route makes it. */
function put(body: Record<string, unknown>, channelId = CHANNEL) {
    const { expected, change } = parseEmailPut(body);
    return changeEmailEntry(channelId, expected,
        (current, revision) => applyEmailPut(current, change, { revision, relays: getRelays() }),
        { isReplaced: change.server !== undefined });
}

/** The version of an item at a number, in the current installation of the keyring. */
function version(number: number) {
    return formatVersion(keyring.getStatus().installation, number);
}

function codeOf(run: () => unknown) {
    try {
        run();
    } catch (e) {
        return e instanceof NotificationError ? e.code : String(e);
    }
    return null;
}

function fail(): never {
    throw new Error("No entry was written.");
}
