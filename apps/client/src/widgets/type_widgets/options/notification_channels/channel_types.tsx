/**
 * @module
 *
 * The built-in types of channel that the channels card knows: per type, its name, its add button,
 * its hint where it cannot run, its sentences about the address, and its dialog. A channel of a
 * type that this table lacks comes from a newer version, and the card offers no dialog for it.
 */
import type { NotificationChannelView, NotificationForwardingState } from "@triliumnext/commons";
import type { ComponentType } from "preact";

import { getEmail, getSecret } from "../../../../services/notification_channels";
import EmailDialog from "./EmailDialog";
import WebhookDialog from "./WebhookDialog";

/** What the card gives the dialog of a built-in type. */
export interface BuiltInDialogProps {
    /** The channel to edit, or none to add one. */
    channel?: NotificationChannelView;
    forwarding: NotificationForwardingState;
    onChanged(): void;
    onClosed(): void;
}

/** What the forwarding instance keeps of the address of a channel, as its type reads it. */
export interface AddressDetails {
    /** When the address last changed. */
    changedAt?: string;
    /** Whether the channel uses OAuth 2.0 and is not signed in, refused tokens included. */
    isSignedOut?: boolean;
}

/** What the card knows of a built-in type. The texts are keys of the translation catalogue. */
export interface BuiltInChannelType {
    /** The name of the type, in the first status line of a channel's row. */
    nameKey: string;
    /** The `name` of the type's add button. */
    addButtonName: string;
    /** The icon class of the type's add button, `bx` prefix included. */
    addIcon: string;
    addLabelKey: string;
    /** The hint where this instance cannot run the type. */
    unavailableKey: string;
    /** The line of a channel without an address, on the forwarding instance. */
    addressUnsetKey: string;
    /** The line of a channel without an address, on an instance that does not forward. */
    addressUnsetElsewhereKey: string;
    /** What the forwarding instance keeps of the address of a channel. */
    readAddressDetails(channelId: string): Promise<AddressDetails>;
    Dialog: ComponentType<BuiltInDialogProps>;
}

const BUILT_IN_CHANNEL_TYPES = new Map<string, BuiltInChannelType>([
    [ "webhook", {
        nameKey: "notification_channels.types.webhook",
        addButtonName: "add-webhook",
        addIcon: "bx bx-broadcast",
        addLabelKey: "notification_channels.add_webhook",
        unavailableKey: "notification_channels.webhooks_need_sync_server",
        addressUnsetKey: "notification_channels.address_unset",
        addressUnsetElsewhereKey: "notification_channels.address_unset_elsewhere",
        readAddressDetails: async (channelId) => ({
            changedAt: (await getSecret(channelId)).changedAt
        }),
        Dialog: WebhookDialog
    } ],
    [ "email", {
        nameKey: "notification_channels.types.email",
        addButtonName: "add-email",
        addIcon: "bx bx-envelope",
        addLabelKey: "notification_channels.add_email",
        unavailableKey: "notification_channels.email_needs_sync_server",
        addressUnsetKey: "notification_channels.email_unset",
        addressUnsetElsewhereKey: "notification_channels.email_unset_elsewhere",
        readAddressDetails: async (channelId) => {
            const { changedAt, signIn } = await getEmail(channelId);
            return { changedAt, isSignedOut: signIn?.method === "oauth2" && !signIn.isSignedIn };
        },
        Dialog: EmailDialog
    } ]
]);

/** The entry of a built-in type, or `null` for a type that this version does not know. */
export function getBuiltInChannelType(type: string | undefined): BuiltInChannelType | null {
    return type === undefined ? null : BUILT_IN_CHANNEL_TYPES.get(type) ?? null;
}
