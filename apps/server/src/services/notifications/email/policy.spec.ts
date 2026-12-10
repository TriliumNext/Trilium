import {
    EMAIL_OAUTH_PROVIDERS, EMAIL_OAUTH_SERVERS, type EmailOAuthProvider, type EmailServer
} from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import {
    type DestinationSettings,
    getLocalRanges,
    isAllowedCombination,
    isAllowedOnAddresses,
    isProviderServer
} from "./policy.js";

const RELAYS = [ { host: "relay.lan", port: 25 } ];
const NONE = { allowPrivate: false, allowLoopback: false };
const ALL = { allowPrivate: true, allowLoopback: true };
const PRIVATE = { allowPrivate: true, allowLoopback: false };
const LOOPBACK = { allowPrivate: false, allowLoopback: true };

describe("the destination rules of an email channel", () => {
    it("takes a plain connection only without a sign-in, and no sign-in only for a named relay",
        () => {
            const cases: [ EmailServer, boolean, boolean ][] = [
                [ server("mail.example.com", 465, "tls"), true, true ],
                [ server("mail.example.com", 587, "starttls"), true, true ],
                [ server("relay.lan", 25, "none"), true, false ],
                [ server("relay.lan", 25, "none"), false, true ],
                [ server("relay.lan", 25, "starttls"), false, true ],
                [ server("relay.lan", 2525, "none"), false, false ],
                [ server("other.lan", 25, "none"), false, false ],
                [ server("mail.example.com", 587, "starttls"), false, false ]
            ];
            for (const [ mailServer, hasSignIn, isAllowed ] of cases) {
                expect(isAllowedCombination({ server: mailServer, network: NONE, hasSignIn },
                    RELAYS), JSON.stringify([ mailServer, hasSignIn ])).toBe(isAllowed);
            }
        });

    it("allows local ranges by the entry under the host's switch, and a named relay all of them",
        () => {
            const entry = (hasSignIn: boolean, network = PRIVATE): DestinationSettings => ({
                server: server("relay.lan", 25, "none"), network, hasSignIn
            });
            const on = { isNetworkAllowed: true, relays: RELAYS };
            const off = { isNetworkAllowed: false, relays: RELAYS };

            expect(getLocalRanges(entry(true), on)).toEqual(PRIVATE);
            expect(getLocalRanges(entry(true), off)).toEqual(NONE);
            // The naming is the relay's allowance, whatever the switch and the entry say.
            expect(getLocalRanges(entry(false, NONE), off)).toEqual(ALL);
            expect(getLocalRanges(entry(false, NONE), { isNetworkAllowed: false, relays: [] }))
                .toEqual(NONE);
        });

    it("refuses port 25 and a plain connection where any address is public", () => {
        const publicAddress = { address: "93.184.216.34", family: 4 };
        const privateAddress = { address: "192.168.1.5", family: 4 };
        const loopback = { address: "::1", family: 6 };
        const mapped = { address: "::ffff:93.184.216.34", family: 6 };

        expect(isAllowedOnAddresses([ publicAddress ], server("m", 465, "tls"))).toBe(true);
        expect(isAllowedOnAddresses([ publicAddress ], server("m", 587, "starttls"))).toBe(true);
        expect(isAllowedOnAddresses([ publicAddress ], server("m", 25, "starttls"))).toBe(false);
        expect(isAllowedOnAddresses([ publicAddress ], server("m", 2525, "none"))).toBe(false);
        expect(isAllowedOnAddresses([ mapped ], server("m", 25, "none"))).toBe(false);
        // One public address among private ones is enough to refuse.
        expect(isAllowedOnAddresses([ privateAddress, publicAddress ], server("m", 25, "none")))
            .toBe(false);
        expect(isAllowedOnAddresses([ privateAddress, loopback ], server("m", 25, "none")))
            .toBe(true);
    });
});

describe("the mail servers of an OAuth sign-in", () => {
    it("takes a token only to a mail server of its provider, and never into a local range",
        () => {
            for (const provider of EMAIL_OAUTH_PROVIDERS) {
                for (const mailServer of EMAIL_OAUTH_SERVERS[provider]) {
                    expect(isAllowedCombination(oauth(provider, mailServer), RELAYS),
                        JSON.stringify(mailServer)).toBe(true);
                    for (const network of [ PRIVATE, LOOPBACK, ALL ]) {
                        expect(isAllowedCombination(oauth(provider, mailServer, network), RELAYS))
                            .toBe(false);
                    }
                }
            }
            // The host, the port and the security each count, and so does the provider.
            for (const mailServer of [
                server("smtp.gmail.com", 465, "starttls"),
                server("smtp.gmail.com", 587, "tls"),
                server("smtp.gmail.com", 25, "none"),
                server("smtp.office365.com", 587, "starttls"),
                server("mail.example.com", 465, "tls"),
                server("relay.lan", 25, "none")
            ]) {
                expect(isAllowedCombination(oauth("google", mailServer), RELAYS),
                    JSON.stringify(mailServer)).toBe(false);
            }
            expect(isAllowedCombination(oauth("microsoft", server("smtp.gmail.com", 465, "tls")),
                RELAYS)).toBe(false);
        });

    it("names the mail servers of each provider in their one form", () => {
        expect(isProviderServer("google", server("smtp.gmail.com", 465, "tls"))).toBe(true);
        expect(isProviderServer("google", server("smtp.gmail.com", 587, "starttls"))).toBe(true);
        expect(isProviderServer("microsoft", server("smtp.office365.com", 587, "starttls")))
            .toBe(true);
        expect(isProviderServer("microsoft", server("smtp-mail.outlook.com", 587, "starttls")))
            .toBe(true);
        expect(isProviderServer("microsoft", server("smtp.office365.com", 465, "tls")))
            .toBe(false);
        expect(isProviderServer("google", server("SMTP.GMAIL.COM", 465, "tls"))).toBe(false);
    });

    it("gives an OAuth sign-in no local range, whatever the host and the entry allow", () => {
        const settings = oauth("google", server("smtp.gmail.com", 465, "tls"), ALL);
        expect(getLocalRanges(settings, { isNetworkAllowed: true, relays: RELAYS }))
            .toEqual(NONE);
        expect(getLocalRanges(settings, { isNetworkAllowed: false, relays: [] })).toEqual(NONE);
    });
});

function server(host: string, port: number, security: EmailServer["security"]): EmailServer {
    return { host, port, security };
}

function oauth(
    provider: EmailOAuthProvider,
    mailServer: EmailServer,
    network = NONE
): DestinationSettings {
    return { server: mailServer, network, hasSignIn: true, provider };
}
