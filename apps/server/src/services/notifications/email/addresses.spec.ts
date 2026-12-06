import { describe, expect, it } from "vitest";

import {
    getDomain,
    isNamedRelay,
    isPort,
    normalizeAddress,
    normalizeHost,
    parseRelays
} from "./addresses.js";

describe("the one form of a host", () => {
    it("keeps a DNS name in lower case and ASCII, an IPv4 address as four numbers", () => {
        expect(normalizeHost("Mail.Example.COM")).toBe("mail.example.com");
        expect(normalizeHost("smtp.gmail.com")).toBe("smtp.gmail.com");
        expect(normalizeHost("localhost")).toBe("localhost");
        expect(normalizeHost("xn--espaol-zwa.com")).toBe("xn--espaol-zwa.com");
        expect(normalizeHost("español.com")).toBe("xn--espaol-zwa.com");
        expect(normalizeHost("192.168.1.10")).toBe("192.168.1.10");
    });

    it("writes an IPv6 address as RFC 5952 does, without brackets", () => {
        expect(normalizeHost("0:0:0:0:0:0:0:1")).toBe("::1");
        expect(normalizeHost("[::1]")).toBe("::1");
        expect(normalizeHost("2001:DB8:0:0:0:0:0:1")).toBe("2001:db8::1");
        expect(normalizeHost("fe80::1%eth0")).toBeNull();
    });

    it("refuses every other spelling of an IPv4 address", () => {
        for (const host of [ "127.1", "0177.0.0.1", "0x7f.0.0.1", "0x7f000001", "2130706433",
            "127.000.0.1", "mail.123", "a.0x" ]) {
            expect(normalizeHost(host), host).toBeNull();
        }
    });

    it("refuses a name that is not a host name", () => {
        for (const host of [ "mail.example.com.", "", "a..b", "-a.com", "a-.com", "ex_ample.com",
            " spaced.com", "[mail.example.com]", "user@mail.example.com", `${"a".repeat(64)}.com`,
            `${"abcdefghi.".repeat(26)}com` ]) {
            expect(normalizeHost(host), host).toBeNull();
        }
    });
});

describe("the one form of an email address", () => {
    it("keeps the local part and writes the domain in lower case and ASCII", () => {
        expect(normalizeAddress("Alerts@Example.COM")).toBe("Alerts@example.com");
        expect(normalizeAddress("first.last+tag@mail.example.com")).toBe(
            "first.last+tag@mail.example.com");
        expect(normalizeAddress("user@español.com")).toBe("user@xn--espaol-zwa.com");
        expect(normalizeAddress("root@localhost")).toBe("root@localhost");
        expect(getDomain("first.last@mail.example.com")).toBe("mail.example.com");
    });

    it("refuses comments, quotes, brackets, a second address and a local part outside ASCII",
        () => {
            for (const address of [ "user", "@example.com", "user@", "\"user\"@example.com",
                "user(comment)@example.com", "<user@example.com>",
                "user@example.com, b@example.com", "user@a@example.com", "üser@example.com",
                "user@[127.0.0.1]", "user@example.com.", "user@-example.com",
                "user name@example.com", "user@ex_ample.com", `${"a".repeat(250)}@example.com` ]) {
                expect(normalizeAddress(address), address).toBeNull();
            }
        });
});

describe("the relays of the host's switch", () => {
    it("reads host and port pairs, an IPv6 address in brackets, each host in its one form", () => {
        expect(parseRelays("relay.lan:25, [FD00::1]:2525,192.168.1.5:587")).toEqual({
            relays: [
                { host: "relay.lan", port: 25 },
                { host: "fd00::1", port: 2525 },
                { host: "192.168.1.5", port: 587 }
            ],
            leftOut: 0
        });
        expect(parseRelays("")).toEqual({ relays: [], leftOut: 0 });
        expect(parseRelays(" , ")).toEqual({ relays: [], leftOut: 0 });
    });

    it("leaves out and counts a pair without a form, and every pair after the tenth", () => {
        const valid = Array.from({ length: 11 }, (_, index) => `relay${index}.lan:25`);
        expect(parseRelays(valid.join(","))).toMatchObject({ leftOut: 1 });
        expect(parseRelays(valid.join(",")).relays).toHaveLength(10);
        expect(parseRelays("fd00::1:25,relay.lan,relay.lan:0,relay.lan:70000,127.1:25,[x]:25"))
            .toEqual({ relays: [], leftOut: 6 });
    });

    it("names a mail server by its host and port", () => {
        const relays = [ { host: "relay.lan", port: 25 } ];
        expect(isNamedRelay({ host: "relay.lan", port: 25 }, relays)).toBe(true);
        expect(isNamedRelay({ host: "relay.lan", port: 587 }, relays)).toBe(false);
        expect(isNamedRelay({ host: "other.lan", port: 25 }, relays)).toBe(false);
    });

    it("tells a port of TCP", () => {
        expect([ 1, 25, 65535 ].every(isPort)).toBe(true);
        expect([ 0, 65536, 2.5, "25", null ].some(isPort)).toBe(false);
    });
});
