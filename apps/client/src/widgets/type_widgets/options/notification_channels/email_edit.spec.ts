import type { NotificationEmailView } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import { makeEmailSettings } from "../../../../test/notification_channels";
import {
    CUSTOM_PRESET, type EmailEdit, formatServer, getEmailChange, getInitialEdit, getPresetName,
    getSecurities, isCheckNeeded, isReplacement, withMethod, withPreset, withRelay, withSecurity
} from "./email_edit";

const RELAYS = [ { host: "relay.lan", port: 25 }, { host: "::1", port: 2525 } ];
/** The view of a channel whose settings are not set. */
const UNSET: NotificationEmailView = makeEmailSettings({
    isSet: false, server: undefined, signIn: undefined, message: undefined, changedAt: undefined
});

describe("the fields of the dialog", () => {
    it("come from the settings of a view, and from defaults without them", () => {
        const defaults: EmailEdit = {
            host: "", port: "465", security: "tls",
            network: { allowPrivate: false, allowLoopback: false },
            method: "password", user: "", password: "",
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
            fromAddress: "alerts@example.com", fromName: "Trilium", to: "me@example.org",
            subjectLine: "Pager"
        });
        expect(getInitialEdit(makeEmailSettings({
            server: { host: "relay.lan", port: 25, security: "none" },
            signIn: { method: "none" }
        }))).toMatchObject({ host: "relay.lan", port: "25", method: "none", user: "" });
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

    it("name a relay as the dialog lists it, with an IPv6 address in brackets", () => {
        expect(formatServer("::1", 2525)).toBe("[::1]:2525");
        expect(formatServer("relay.lan", "25")).toBe("relay.lan:25");

        const edit = { ...getInitialEdit(undefined), method: "none" as const };
        expect(withRelay(edit, RELAYS, "[::1]:2525")).toMatchObject({ host: "::1", port: "2525" });
        expect(withRelay(edit, RELAYS, "")).toBe(edit);
    });
});
