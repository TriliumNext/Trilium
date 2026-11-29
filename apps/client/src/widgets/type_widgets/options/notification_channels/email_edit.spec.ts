import type { NotificationEmailView } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import { makeEmailSettings, makeOAuthEmailSettings } from "../../../../test/notification_channels";
import {
    CUSTOM_PRESET, type EmailEdit, formatServer, getDefaultAddress, getEmailChange,
    getInitialEdit, getPresetName, getSecurities, isCheckNeeded, isReplacement, isSignInNeeded,
    isUnsetEdit, withMethod, withOAuthServer, withPreset, withProvider, withRelay, withSecurity
} from "./email_edit";

const RELAYS = [ { host: "relay.lan", port: 25 }, { host: "::1", port: 2525 } ];
/** The view of a channel whose settings are not set. */
const UNSET: NotificationEmailView = makeEmailSettings({
    isSet: false, server: undefined, signIn: undefined, message: undefined, changedAt: undefined
});
const NO_NETWORK = { allowPrivate: false, allowLoopback: false };
/** The view of an OAuth channel at Microsoft 365, for one organization. */
const MICROSOFT = makeOAuthEmailSettings({
    provider: "microsoft", clientId: "app-1", tenant: "contoso.onmicrosoft.com",
    hasClientSecret: false
}, { server: { host: "smtp.office365.com", port: 587, security: "starttls" } });

describe("the fields of the dialog", () => {
    it("come from the settings of a view, and from defaults without them", () => {
        const defaults: EmailEdit = {
            host: "", port: "465", security: "tls",
            network: { allowPrivate: false, allowLoopback: false },
            method: "password", user: "", password: "",
            provider: "google", clientId: "", clientSecret: "", tenant: "",
            fromAddress: "", fromName: "", to: "", subjectLine: "Trilium Notes"
        };
        expect(getInitialEdit(undefined)).toEqual(defaults);
        expect(getInitialEdit(UNSET)).toEqual(defaults);

        expect(getInitialEdit(makeEmailSettings({
            network: { allowPrivate: true, allowLoopback: false },
            message: {
                fromAddress: "alerts@example.com", fromName: "Trilium", to: "me@example.org",
                subjectLine: "Pager"
            }
        }))).toEqual({
            host: "smtp.gmail.com", port: "465", security: "tls",
            network: { allowPrivate: true, allowLoopback: false },
            method: "password", user: "alerts@example.com", password: "",
            provider: "google", clientId: "", clientSecret: "", tenant: "",
            fromAddress: "alerts@example.com", fromName: "Trilium", to: "me@example.org",
            subjectLine: "Pager"
        });
        expect(getInitialEdit(makeEmailSettings({
            server: { host: "relay.lan", port: 25, security: "none" },
            signIn: { method: "none" }
        }))).toMatchObject({ host: "relay.lan", port: "25", method: "none", user: "" });
    });

    it("come from an OAuth sign-in, without its client secret", () => {
        expect(getInitialEdit(MICROSOFT)).toMatchObject({
            host: "smtp.office365.com", port: "587", security: "starttls", method: "oauth2",
            user: "alerts@example.com", password: "", provider: "microsoft", clientId: "app-1",
            clientSecret: "", tenant: "contoso.onmicrosoft.com"
        });
        expect(getInitialEdit(makeOAuthEmailSettings())).toMatchObject({
            provider: "google", clientId: "client-1.apps.googleusercontent.com", tenant: ""
        });
    });
});

describe("a save", () => {
    it("replaces the entry for another server, method, account or recipient, and only then", () => {
        const view = makeEmailSettings();
        const stored = getInitialEdit(view);
        expect(isReplacement(stored, view)).toBe(false);
        expect(isReplacement(stored, undefined)).toBe(true);
        expect(isReplacement(stored, UNSET)).toBe(true);

        // The server stores the host in lower case and the domain of an address in lower case.
        for (const same of [
            { host: " SMTP.Gmail.com " }, { user: " alerts@example.com " },
            { to: "me@EXAMPLE.org" }, { subjectLine: "Pager", fromName: "Trilium" }
        ]) {
            expect(isReplacement({ ...stored, ...same }, view), JSON.stringify(same)).toBe(false);
        }
        for (const other of [
            { host: "smtp.example.com" }, { port: "587" }, { security: "starttls" as const },
            { method: "none" as const }, { user: "other@example.com" }, { to: "Me@example.org" }
        ]) {
            expect(isReplacement({ ...stored, ...other }, view), JSON.stringify(other)).toBe(true);
        }
    });

    it("leaves the settings unset while none are stored and the fields are as they opened", () => {
        const blank = getInitialEdit(UNSET);
        expect(isUnsetEdit(blank, UNSET)).toBe(true);
        expect(isUnsetEdit(getInitialEdit(undefined), undefined)).toBe(true);
        for (const filled of [
            { host: "smtp.example.com" }, { port: "587" }, { method: "oauth2" as const },
            { password: "p" }, { network: { allowPrivate: true, allowLoopback: false } },
            { subjectLine: "" }
        ]) {
            expect(isUnsetEdit({ ...blank, ...filled }, UNSET), JSON.stringify(filled))
                .toBe(false);
        }
        const view = makeEmailSettings();
        expect(isUnsetEdit(getInitialEdit(view), view)).toBe(false);
    });

    it("sends the whole entry with the password for a replacement", () => {
        const edit: EmailEdit = {
            ...getInitialEdit(undefined),
            host: " smtp.gmail.com ", port: "587", security: "starttls",
            network: { allowPrivate: true, allowLoopback: false },
            user: " alerts@example.com ", password: " app password ",
            fromAddress: " alerts@example.com ", fromName: " Trilium ", to: " me@example.org ",
            subjectLine: " Pager "
        };
        const replacement = {
            server: { host: "smtp.gmail.com", port: 587, security: "starttls" },
            network: { allowPrivate: true, allowLoopback: false },
            signIn: { method: "password", user: "alerts@example.com", password: " app password " },
            message: {
                fromAddress: "alerts@example.com", fromName: "Trilium", to: "me@example.org",
                subjectLine: "Pager"
            }
        };
        expect(getEmailChange(edit, undefined, true)).toEqual(replacement);
        // Where the host closes the local network, a replacement allows none of it.
        expect(getEmailChange(edit, UNSET, false)).toEqual({
            ...replacement, network: { allowPrivate: false, allowLoopback: false }
        });

        // A relay takes no sign-in and needs no allowance.
        const relay = { ...edit, host: "relay.lan", port: "25", security: "none" as const };
        expect(getEmailChange({ ...relay, method: "none" }, makeEmailSettings(), true)).toEqual({
            server: { host: "relay.lan", port: 25, security: "none" },
            signIn: { method: "none" },
            message: replacement.message
        });
    });

    it("sends what an edit changed, and nothing without a change", () => {
        const view = makeEmailSettings({
            network: { allowPrivate: true, allowLoopback: false },
            message: {
                fromAddress: "alerts@example.com", fromName: "Trilium", to: "me@example.org",
                subjectLine: "Trilium Notes"
            }
        });
        const stored = getInitialEdit(view);
        const change = (edit: Partial<EmailEdit>, isNetworkAllowed = true) =>
            getEmailChange({ ...stored, ...edit }, view, isNetworkAllowed);

        expect(change({})).toBeNull();
        expect(change({ fromAddress: "alerts@EXAMPLE.com", subjectLine: " Trilium Notes " }))
            .toBeNull();
        expect(change({ password: "new password" })).toEqual({
            signIn: { method: "password", user: "alerts@example.com", password: "new password" }
        });
        expect(change({ fromAddress: "pager@example.com ", fromName: "", subjectLine: "Pager" }))
            .toEqual({
                message: { fromAddress: "pager@example.com", fromName: "", subjectLine: "Pager" }
            });

        const network = { allowPrivate: false, allowLoopback: true };
        expect(change({ network })).toEqual({ network });
        // The fields of the network do not show where the host closes it.
        expect(change({ network }, false)).toBeNull();

        // A relay has no password and no allowance to change.
        const relayView = makeEmailSettings({
            server: { host: "relay.lan", port: 25, security: "none" }, signIn: { method: "none" }
        });
        const relay = { ...getInitialEdit(relayView), password: "left over", network };
        expect(getEmailChange(relay, relayView, true)).toBeNull();
    });

    it("checks the sign-in after a change of the server, the network or the sign-in", () => {
        expect(isCheckNeeded({ server: { host: "smtp.gmail.com", port: 465, security: "tls" } }))
            .toBe(true);
        expect(isCheckNeeded({ network: { allowPrivate: true, allowLoopback: false } }))
            .toBe(true);
        expect(isCheckNeeded({ signIn: { method: "password", user: "u", password: "p" } }))
            .toBe(true);
        expect(isCheckNeeded({ message: { subjectLine: "Pager" } })).toBe(false);

        // A sign-in with OAuth 2.0 runs a check of its own.
        const oauth = {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" as const },
            signIn: {
                method: "oauth2" as const, provider: "google" as const, user: "u", clientId: "c"
            }
        };
        expect(isCheckNeeded(oauth)).toBe(false);
        expect(isSignInNeeded(oauth)).toBe(true);
        expect(isSignInNeeded({ server: oauth.server, signIn: { method: "none" } })).toBe(false);
        expect(isSignInNeeded({ message: { subjectLine: "Pager" } })).toBe(false);
    });

    it("takes the user name as the default address when it is an email address", () => {
        const edit = { ...getInitialEdit(undefined), user: " alerts@example.com " };
        expect(getDefaultAddress(edit)).toBe("alerts@example.com");
        expect(getDefaultAddress({ ...edit, method: "oauth2" })).toBe("alerts@example.com");

        // The server refuses these as addresses, and a relay has no user name.
        for (const other of [
            { user: "alerts" }, { user: "alerts@" }, { user: "alerts@example..com" },
            { user: "älerts@example.com" }, { user: `${"a".repeat(243)}@example.com` },
            { method: "none" as const }
        ]) {
            expect(getDefaultAddress({ ...edit, ...other }), JSON.stringify(other))
                .toBeUndefined();
        }
    });

    it("sends the default address for an empty sender address or recipient", () => {
        const edit: EmailEdit = {
            ...getInitialEdit(undefined),
            host: "smtp.gmail.com", user: "alerts@example.com", password: "p"
        };
        expect(getEmailChange(edit, undefined, true)?.message).toMatchObject({
            fromAddress: "alerts@example.com", to: "alerts@example.com"
        });
        expect(getEmailChange({ ...edit, to: " me@example.org " }, undefined, true)?.message)
            .toMatchObject({ fromAddress: "alerts@example.com", to: "me@example.org" });

        // Emptied fields that take the stored addresses change nothing.
        const view = makeEmailSettings({
            message: {
                fromAddress: "alerts@example.com", fromName: "", to: "alerts@example.com",
                subjectLine: "Trilium Notes"
            }
        });
        const emptied = { ...getInitialEdit(view), fromAddress: "", to: "" };
        expect(isReplacement(emptied, view)).toBe(false);
        expect(getEmailChange(emptied, view, true)).toBeNull();
    });
});

describe("a save with OAuth 2.0", () => {
    it("replaces the entry for another provider, client, tenant or account", () => {
        const google = makeOAuthEmailSettings();
        const stored = getInitialEdit(google);
        expect(isReplacement(stored, google)).toBe(false);
        // Google has no tenant, and a typed client secret is an edit, not a replacement.
        for (const same of [ { tenant: "contoso.com" }, { clientSecret: "new secret" },
            { clientId: " client-1.apps.googleusercontent.com " } ]) {
            expect(isReplacement({ ...stored, ...same }, google), JSON.stringify(same))
                .toBe(false);
        }
        for (const other of [
            { provider: "microsoft" as const }, { clientId: "client-2" },
            { user: "other@example.com" }, { port: "587", security: "starttls" as const },
            { method: "password" as const }
        ]) {
            expect(isReplacement({ ...stored, ...other }, google), JSON.stringify(other))
                .toBe(true);
        }

        const microsoft = getInitialEdit(MICROSOFT);
        expect(isReplacement({ ...microsoft, tenant: " CONTOSO.onmicrosoft.com " }, MICROSOFT))
            .toBe(false);
        expect(isReplacement({ ...microsoft, tenant: "fabrikam.com" }, MICROSOFT)).toBe(true);
        // An empty tenant and `common` are the default tenant, which the view leaves out.
        const common = makeOAuthEmailSettings(
            { provider: "microsoft", clientId: "app-1", hasClientSecret: false },
            { server: MICROSOFT.server });
        expect(isReplacement({ ...microsoft, tenant: "common" }, common)).toBe(false);
        expect(isReplacement({ ...microsoft, tenant: "" }, common)).toBe(false);
        expect(isReplacement({ ...microsoft, tenant: "organizations" }, common)).toBe(true);
    });

    it("sends the whole sign-in for a replacement, with no allowance for the local network",
        () => {
            const edit: EmailEdit = {
                ...getInitialEdit(MICROSOFT),
                user: " alerts@example.com ", clientId: " app-2 ", tenant: " contoso.com ",
                network: { allowPrivate: true, allowLoopback: true }, to: "other@example.org"
            };
            const message = {
                fromAddress: "alerts@example.com", fromName: "", to: "other@example.org",
                subjectLine: "Trilium Notes"
            };
            expect(getEmailChange(edit, MICROSOFT, true)).toEqual({
                server: { host: "smtp.office365.com", port: 587, security: "starttls" },
                signIn: {
                    method: "oauth2", provider: "microsoft", user: "alerts@example.com",
                    clientId: "app-2", tenant: "contoso.com"
                },
                message
            });
            // A typed secret goes with the replacement; the default tenant does not.
            expect(getEmailChange({ ...edit, clientSecret: " secret ", tenant: "  " }, MICROSOFT,
                true)?.signIn).toEqual({
                method: "oauth2", provider: "microsoft", user: "alerts@example.com",
                clientId: "app-2", clientSecret: " secret "
            });
            // Google takes no tenant.
            const google = withProvider({ ...edit, tenant: "contoso.com" }, "google");
            expect(getEmailChange(google, UNSET, true)).toEqual({
                server: { host: "smtp.gmail.com", port: 465, security: "tls" },
                signIn: {
                    method: "oauth2", provider: "google", user: "alerts@example.com",
                    clientId: "app-2"
                },
                message
            });
        });

    it("sends a new client secret with the stored account, and the message as it changed", () => {
        const stored = getInitialEdit(MICROSOFT);
        expect(getEmailChange(stored, MICROSOFT, true)).toBeNull();
        expect(getEmailChange({ ...stored, clientSecret: "new secret", subjectLine: "Pager" },
            MICROSOFT, true)).toEqual({
            signIn: {
                method: "oauth2", provider: "microsoft", user: "alerts@example.com",
                clientId: "app-1", clientSecret: "new secret", tenant: "contoso.onmicrosoft.com"
            },
            message: { subjectLine: "Pager" }
        });

        const google = makeOAuthEmailSettings();
        expect(getEmailChange({ ...getInitialEdit(google), clientSecret: "s" }, google, true))
            .toEqual({
                signIn: {
                    method: "oauth2", provider: "google", user: "alerts@example.com",
                    clientId: "client-1.apps.googleusercontent.com", clientSecret: "s"
                }
            });
        // A typed password is not the secret of an OAuth sign-in.
        expect(getEmailChange({ ...getInitialEdit(google), password: "left over" }, google, true))
            .toBeNull();
    });
});

describe("the moves of the fields", () => {
    it("fill in the mail server of a provider, and clear it for one of the user's", () => {
        const edit = { ...getInitialEdit(undefined), host: "mail.example.com", port: "2525" };
        expect(withPreset(edit, "gmail")).toMatchObject(
            { host: "smtp.gmail.com", port: "465", security: "tls" });
        expect(withPreset(edit, "microsoft365")).toMatchObject(
            { host: "smtp.office365.com", port: "587", security: "starttls" });
        expect(withPreset(edit, "outlook")).toMatchObject(
            { host: "smtp-mail.outlook.com", port: "587", security: "starttls" });
        expect(withPreset(withPreset(edit, "gmail"), CUSTOM_PRESET)).toMatchObject(
            { host: "", port: "465", security: "tls" });

        expect(getPresetName(" SMTP.gmail.com ")).toBe("gmail");
        expect(getPresetName("smtp.office365.com")).toBe("microsoft365");
        expect(getPresetName("mail.example.com")).toBe(CUSTOM_PRESET);
    });

    it("move the port with the security while it is the usual one, but at a relay", () => {
        const edit = getInitialEdit(undefined);
        expect(withSecurity(edit, "starttls")).toMatchObject({ security: "starttls", port: "587" });
        expect(withSecurity({ ...edit, port: "" }, "starttls")).toMatchObject({ port: "587" });
        expect(withSecurity({ ...edit, port: "2525" }, "starttls")).toMatchObject(
            { security: "starttls", port: "2525" });
        expect(withSecurity({ ...edit, method: "none", port: "465" }, "none")).toMatchObject(
            { security: "none", port: "465" });

        expect(getSecurities("password")).toEqual([ "tls", "starttls" ]);
        expect(getSecurities("none")).toEqual([ "tls", "starttls", "none" ]);
    });

    it("take a named relay without a sign-in, and encryption with a password", () => {
        const edit = { ...getInitialEdit(undefined), host: "smtp.example.com", port: "587" };
        expect(withMethod(edit, "none", RELAYS)).toMatchObject(
            { method: "none", host: "relay.lan", port: "25" });
        // A server that the host names stays.
        expect(withMethod({ ...edit, host: "::1", port: "2525" }, "none", RELAYS))
            .toMatchObject({ method: "none", host: "::1", port: "2525" });
        expect(withMethod(edit, "none", [])).toMatchObject(
            { method: "none", host: "smtp.example.com", port: "587" });

        const relay = { ...edit, method: "none" as const, host: "relay.lan", port: "25" };
        expect(withMethod({ ...relay, security: "none" }, "password", RELAYS)).toMatchObject(
            { method: "password", security: "tls", port: "465", host: "relay.lan" });
        expect(withMethod({ ...relay, security: "starttls" }, "password", RELAYS))
            .toMatchObject({ method: "password", security: "starttls", port: "25" });
    });

    it("take a mail server of the provider for OAuth 2.0, with no local network", () => {
        const edit = {
            ...getInitialEdit(undefined), host: "mail.example.com", port: "2525",
            network: { allowPrivate: true, allowLoopback: false }
        };
        expect(withMethod(edit, "oauth2", RELAYS)).toMatchObject({
            method: "oauth2", provider: "google", host: "smtp.gmail.com", port: "465",
            security: "tls", network: NO_NETWORK
        });
        // A server of the provider stays, its security included.
        const gmail587 = {
            ...edit, host: "smtp.gmail.com", port: "587", security: "starttls" as const
        };
        expect(withMethod(gmail587, "oauth2", RELAYS)).toMatchObject(
            { host: "smtp.gmail.com", port: "587", security: "starttls" });
        expect(withMethod({ ...gmail587, security: "tls" }, "oauth2", RELAYS))
            .toMatchObject({ host: "smtp.gmail.com", port: "465", security: "tls" });

        const microsoft = withProvider(withMethod(edit, "oauth2", RELAYS), "microsoft");
        expect(microsoft).toMatchObject({
            provider: "microsoft", host: "smtp.office365.com", port: "587", security: "starttls"
        });
        expect(withOAuthServer(microsoft, "smtp-mail.outlook.com:587")).toMatchObject(
            { host: "smtp-mail.outlook.com", port: "587", security: "starttls" });
        // A server of another provider is no choice of this one.
        expect(withOAuthServer(microsoft, "smtp.gmail.com:465")).toBe(microsoft);

        // Back to a password, the server of the provider stays.
        expect(withMethod(microsoft, "password", RELAYS)).toMatchObject(
            { method: "password", host: "smtp.office365.com", port: "587" });
    });

    it("name a relay as the dialog lists it, with an IPv6 address in brackets", () => {
        expect(formatServer("::1", 2525)).toBe("[::1]:2525");
        expect(formatServer("relay.lan", "25")).toBe("relay.lan:25");

        const edit = { ...getInitialEdit(undefined), method: "none" as const };
        expect(withRelay(edit, RELAYS, "[::1]:2525")).toMatchObject({ host: "::1", port: "2525" });
        expect(withRelay(edit, RELAYS, "")).toBe(edit);
    });
});
