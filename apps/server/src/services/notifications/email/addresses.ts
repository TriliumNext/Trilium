/**
 * @module
 *
 * The forms of the host of a mail server, of an email address and of the relays that the host's
 * switch names. Each check returns the one form that is stored and compared, or `null` for a
 * value that has none. Nothing here imports core, since the configuration reads relays at start.
 */
import {
    EMAIL_ADDRESS_MAX_LENGTH,
    EMAIL_HOST_MAX_LENGTH,
    EMAIL_MAX_RELAYS,
    type EmailRelay
} from "@triliumnext/commons";
import ipaddr from "ipaddr.js";
import net from "net";
import { domainToASCII } from "url";

/** A label of a DNS name: letters, digits and `-`, neither first nor last. */
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
/** A last label that the URL standard parses as a number: digits, or `0x` with hex digits. */
const NUMERIC_LABEL = /^(?:\d+|0x[0-9a-f]*)$/;
/** The local part of a valid email address of the HTML standard. */
const LOCAL_PART = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
/** A label of the domain of a valid email address of the HTML standard. */
const DOMAIN_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
/** A relay of the host's switch: a host, an IPv6 address in brackets among them, and a port. */
const RELAY = /^(\[[^\]]*\]|[^:[\]]+):(\d{1,5})$/;

/** The relays of the host's switch, and how many of its pairs were left out. */
export interface MailRelays {
    relays: EmailRelay[];
    leftOut: number;
}

/**
 * The one form of the host of a mail server: a DNS name in lower case and ASCII form without a
 * dot at its end, an IPv4 address as four decimal numbers, or an IPv6 address as RFC 5952 writes
 * it, without brackets. A name whose last label is a number has no form: `127.1` is refused.
 */
export function normalizeHost(value: string): string | null {
    const isBracketed = value.startsWith("[") && value.endsWith("]");
    const text = isBracketed ? value.slice(1, -1) : value;
    if (net.isIPv6(text)) {
        return text.includes("%") ? null : ipaddr.IPv6.parse(text).toRFC5952String();
    }
    if (isBracketed) {
        return null;
    }
    if (net.isIPv4(text)) {
        return text;
    }

    const ascii = domainToASCII(text);
    const labels = ascii.split(".");
    const lastLabel = labels[labels.length - 1];
    if (!ascii || ascii.length > EMAIL_HOST_MAX_LENGTH
        || !labels.every((label) => LABEL.test(label)) || NUMERIC_LABEL.test(lastLabel)) {
        return null;
    }
    return ascii;
}

/**
 * The one form of an email address: a valid email address of the HTML standard, its domain in
 * lower case and ASCII form, 254 characters at most. A local part outside ASCII is refused.
 */
export function normalizeAddress(value: string): string | null {
    const at = value.lastIndexOf("@");
    const localPart = value.slice(0, at);
    const domain = at > 0 ? domainToASCII(value.slice(at + 1)) : "";
    if (!LOCAL_PART.test(localPart) || !domain
        || !domain.split(".").every((label) => DOMAIN_LABEL.test(label))) {
        return null;
    }
    const address = `${localPart}@${domain}`;
    return address.length <= EMAIL_ADDRESS_MAX_LENGTH ? address : null;
}

/** The domain of an address in its one form. */
export function getDomain(address: string) {
    return address.slice(address.lastIndexOf("@") + 1);
}

/** Whether a number is a port of TCP. */
export function isPort(value: unknown): value is number {
    return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535;
}

/**
 * The relays of the host's switch: `host:port` pairs separated by commas, an IPv6 address in
 * brackets. A pair without a form, and every pair after the tenth, is left out and counted.
 */
export function parseRelays(text: string): MailRelays {
    const relays: EmailRelay[] = [];
    let leftOut = 0;
    for (const pair of text.split(",").map((part) => part.trim()).filter(Boolean)) {
        const relay = parseRelay(pair);
        if (relay && relays.length < EMAIL_MAX_RELAYS) {
            relays.push(relay);
        } else {
            leftOut++;
        }
    }
    return { relays, leftOut };
}

/** Whether the host's switch names a mail server, by its host in its one form and its port. */
export function isNamedRelay(server: EmailRelay, relays: EmailRelay[]) {
    return relays.some((relay) => relay.host === server.host && relay.port === server.port);
}

function parseRelay(pair: string): EmailRelay | null {
    const match = RELAY.exec(pair);
    const host = match ? normalizeHost(match[1]) : null;
    const port = Number(match?.[2]);
    return host && isPort(port) ? { host, port } : null;
}
