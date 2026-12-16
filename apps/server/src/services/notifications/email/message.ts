/**
 * @module
 *
 * The mail of a notification: its subject, body and `Message-ID`, as a pure function of the
 * payload and the settings of the channel. The fixed lines come from the caller, so that no text
 * of a notification ever passes through i18next.
 */
import type { EmailMessageSettings, NotificationChannelPayload } from "@triliumnext/commons";
import crypto from "crypto";

/** The longest title in a subject, in characters. */
const SUBJECT_TITLE_MAX_LENGTH = 200;
const MINUTE_MS = 60 * 1000;
/** Control characters, which a header line shows as a space. */
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f-\x9f]/g;
/** Direction overrides and isolates, and the separators of lines and paragraphs. */
const LINE_CHANGERS = /[\u{202A}-\u{202E}\u{2066}-\u{2069}\u{2028}\u{2029}]/gu;
const PLACEHOLDER = /\{\{(title|description|date)\}\}/g;

/** The settings that a mail reads: those of the message and the base of its `Message-ID`. */
export interface MailSettings extends EmailMessageSettings {
    messageIdDomain: string;
    /** 32 random bytes in base64, the key of the local part of every `Message-ID`. */
    messageIdKey: string;
}

/** The two bodies of the server catalogue, with `{{title}}`, `{{description}}` and `{{date}}`. */
export interface MailBodies {
    withDescription: string;
    withoutDescription: string;
}

export interface MailContext {
    bodies: MailBodies;
    /** The time of sending, for the `Date` header. */
    date: Date;
    /** The offset of the local time of the forwarding instance from UTC, in minutes. */
    offsetMinutes: number;
}

/** A mail as the SMTP client sends it. Each address is in its one form. */
export interface MailContent {
    fromAddress: string;
    fromName: string;
    to: string;
    subject: string;
    text: string;
    /** `<local part@domain>`. */
    messageId: string;
    date: Date;
}

/** The mail of a payload: the same `Message-ID` at every attempt of one delivery. */
export function buildMail(
    settings: MailSettings,
    payload: NotificationChannelPayload,
    context: MailContext
): MailContent {
    const { title, description } = payload;
    const shortTitle = [ ...title ].slice(0, SUBJECT_TITLE_MAX_LENGTH).join("");
    const values: Record<string, string> = {
        title,
        description: description ?? "",
        date: formatMailDate(payload.raisedAt, context.offsetMinutes)
    };
    const body = description === undefined
        ? context.bodies.withoutDescription
        : context.bodies.withDescription;
    return {
        fromAddress: settings.fromAddress,
        fromName: toHeaderText(settings.fromName ?? ""),
        to: settings.to,
        subject: toHeaderText(`${settings.subjectLine} - ${shortTitle}`),
        text: body.replace(PLACEHOLDER, (_, name: string) => values[name]),
        messageId: `<${getMessageIdLocalPart(payload.key, settings.messageIdKey)}@${
            settings.messageIdDomain}>`,
        date: context.date
    };
}

/**
 * A time of the UTC form `YYYY-MM-DD HH:mm:ss.SSSZ` at an offset from UTC, as
 * `2026-11-28 15:05 (UTC+01:00)`: one form for every language.
 */
export function formatMailDate(raisedAt: string, offsetMinutes: number) {
    const local = new Date(Date.parse(raisedAt.replace(" ", "T")) + offsetMinutes * MINUTE_MS);
    const text = local.toISOString();
    const offset = Math.abs(offsetMinutes);
    const hours = String(Math.floor(offset / 60)).padStart(2, "0");
    const minutes = String(offset % 60).padStart(2, "0");
    const sign = offsetMinutes < 0 ? "-" : "+";
    return `${text.slice(0, 10)} ${text.slice(11, 16)} (UTC${sign}${hours}:${minutes})`;
}

/** The local part of a `Message-ID`: the HMAC-SHA256 of the delivery key, in base64url. */
export function getMessageIdLocalPart(deliveryKey: string, messageIdKey: string) {
    return crypto.createHmac("sha256", Buffer.from(messageIdKey, "base64"))
        .update(deliveryKey, "utf-8")
        .digest("base64url");
}

/** One line of a header: control characters as spaces, without the characters that reorder it. */
export function toHeaderText(text: string) {
    return text.replace(CONTROL_CHARACTERS, " ").replace(LINE_CHANGERS, "");
}
