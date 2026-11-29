import type { EmailServer } from "@triliumnext/commons";
import { describe, expect, it } from "vitest";

import {
    type DestinationSettings,
    getLocalRanges,
    isAllowedCombination,
    isAllowedOnAddresses
} from "./policy.js";

const RELAYS = [ { host: "relay.lan", port: 25 } ];
const NONE = { allowPrivate: false, allowLoopback: false };
const ALL = { allowPrivate: true, allowLoopback: true };
const PRIVATE = { allowPrivate: true, allowLoopback: false };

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

function server(host: string, port: number, security: EmailServer["security"]): EmailServer {
    return { host, port, security };
}
