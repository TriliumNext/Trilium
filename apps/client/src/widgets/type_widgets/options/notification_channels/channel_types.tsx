/**
 * @module
 *
 * The built-in types of channel that the channels card knows: per type, its add button, its hint
 * where it cannot run, its sentences about the address, and its dialog. A channel of a type that
 * this table lacks comes from a newer version, and the card offers no dialog for it.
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

/** What the card knows of a built-in type. The texts are keys of the translation catalogue. */
export interface BuiltInChannelType {
    /** The `name` of the type's add button. */
    addButtonName: string;
    addLabelKey: string;
    /** The hint where this instance cannot run the type. */
    unavailableKey: string;
    /** The line of a channel without an address, on the forwarding instance. */
    addressUnsetKey: string;
    /** The line of a channel without an address, on an instance that does not forward. */
    addressUnsetElsewhereKey: string;
    /** When the address of a channel last changed, as the forwarding instance reads it. */
    readAddressChangedAt(channelId: string): Promise<string | undefined>;
    Dialog: ComponentType<BuiltInDialogProps>;
}

const BUILT_IN_CHANNEL_TYPES = new Map<string, BuiltInChannelType>([
    [ "webhook", {
        addButtonName: "add-webhook",
        addLabelKey: "notification_channels.add_webhook",
        unavailableKey: "notification_channels.webhooks_need_sync_server",
        addressUnsetKey: "notification_channels.address_unset",
        addressUnsetElsewhereKey: "notification_channels.address_unset_elsewhere",
        readAddressChangedAt: async (channelId) => (await getSecret(channelId)).changedAt,
        Dialog: WebhookDialog
    } ],
    [ "email", {
        addButtonName: "add-email",
        addLabelKey: "notification_channels.add_email",
        unavailableKey: "notification_channels.email_needs_sync_server",
        addressUnsetKey: "notification_channels.email_unset",
        addressUnsetElsewhereKey: "notification_channels.email_unset_elsewhere",
        readAddressChangedAt: async (channelId) => (await getEmail(channelId)).changedAt,
        Dialog: EmailDialog
    } ]
]);

/** The entry of a built-in type, or `null` for a type that this version does not know. */
export function getBuiltInChannelType(type: string | undefined): BuiltInChannelType | null {
    return type === undefined ? null : BUILT_IN_CHANNEL_TYPES.get(type) ?? null;
}
