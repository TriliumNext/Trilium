/**
 * @module
 *
 * The destination rules of an email channel, as pure functions of its settings, the host's
 * switches and the addresses that an attempt resolved. The resolution itself refuses an address
 * outside the local ranges that `getLocalRanges()` allows, and link-local and metadata addresses
 * under every policy (`resolveDestination()` of `safe_fetch.ts`).
 */
import {
    EMAIL_OAUTH_SERVERS,
    type EmailNetwork,
    type EmailOAuthProvider,
    type EmailRelay,
    type EmailServer
} from "@triliumnext/commons";
import type { LookupAddress } from "dns";

import { isPublicAddress } from "../../safe_fetch.js";
import { isNamedRelay } from "./addresses.js";

/** Port 25 is where mail servers take mail from each other without a sign-in. */
const RELAY_PORT = 25;
const NO_LOCAL_RANGES: EmailNetwork = { allowPrivate: false, allowLoopback: false };
const ALL_LOCAL_RANGES: EmailNetwork = { allowPrivate: true, allowLoopback: true };

/** What the rules read of an entry. */
export interface DestinationSettings {
    server: EmailServer;
    network: EmailNetwork;
    hasSignIn: boolean;
    /** The provider of an OAuth sign-in, whose tokens go to its own mail servers alone. */
    provider?: EmailOAuthProvider;
}

/** The host's switches that the rules follow. */
export interface HostSwitches {
    /** `allowLocalNetworkWebhooks`: whether an entry can allow local ranges at all. */
    isNetworkAllowed: boolean;
    /** `mailRelaysWithoutSignIn`: the mail servers that take mail without a sign-in. */
    relays: EmailRelay[];
}

/**
 * Whether the security and the sign-in of an entry go together: a plain connection only without
 * a sign-in, no sign-in only for a relay that the host names, and an OAuth sign-in only for a mail
 * server of its provider, without an allowance for the local network.
 */
export function isAllowedCombination(settings: DestinationSettings, relays: EmailRelay[]) {
    const { server, network, provider } = settings;
    if (provider) {
        return isProviderServer(provider, server) && !network.allowPrivate
            && !network.allowLoopback;
    }
    if (server.security === "none" && settings.hasSignIn) {
        return false;
    }
    return settings.hasSignIn || isNamedRelay(server, relays);
}

/** Whether a mail server is one of a provider's, by its host, port and security. */
export function isProviderServer(provider: EmailOAuthProvider, server: EmailServer) {
    return EMAIL_OAUTH_SERVERS[provider].some(({ host, port, security }) =>
        host === server.host && port === server.port && security === server.security);
}

/**
 * The local ranges that the addresses of the mail server can be in. A relay that the host names
 * for mail without a sign-in can be in any of them; an OAuth sign-in in none; other entries in
 * those that they allow while the host's switch allows local ranges.
 */
export function getLocalRanges(settings: DestinationSettings, switches: HostSwitches) {
    if (!settings.hasSignIn && isNamedRelay(settings.server, switches.relays)) {
        return ALL_LOCAL_RANGES;
    }
    return switches.isNetworkAllowed && !settings.provider ? settings.network : NO_LOCAL_RANGES;
}

/** Whether the resolved addresses allow the connection: a public one needs TLS and not port 25. */
export function isAllowedOnAddresses(addresses: LookupAddress[], server: EmailServer) {
    return !addresses.some(isPublicAddress)
        || (server.security !== "none" && server.port !== RELAY_PORT);
}
