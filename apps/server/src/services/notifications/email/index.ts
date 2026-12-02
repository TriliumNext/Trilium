/**
 * @module
 *
 * The registration of the email channel type on a Node host. The type loads when the channels
 * start, once the entries and the counts of the limits are in memory.
 */
// Registers the item type of the email channels before any read of the items.
import "./email_settings.js";

import { getLog } from "@triliumnext/core";
import {
    registerChannelTypeLoader
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

import config from "../../config.js";
import { isReadable, loadItems, startItemReloads } from "../channel_secrets.js";

/**
 * Registers the email type through a loader, so that its module loads when the channels start. A
 * database that opens later and a new installation of the keyring have the entries read again.
 */
export function registerEmailChannelType() {
    startItemReloads();
    registerChannelTypeLoader(async () => {
        const { leftOut } = config.Notifications.mailRelaysWithoutSignIn;
        if (leftOut > 0) {
            getLog().info(`The switch mailRelaysWithoutSignIn names relays that were left out: `
                + `${leftOut}.`);
        }
        if (!isReadable()) {
            try {
                await loadItems();
            } catch (e) {
                getLog().error("The addresses of the email channels are unknown: their settings "
                    + `cannot be read from the keyring: ${describeError(e)}.`);
            }
        }
        const { emailChannelType, startEmailChannels } = await import("./email_channel.js");
        await startEmailChannels();
        return [ emailChannelType ];
    });
}

function describeError(error: unknown) {
    return error instanceof NotificationError ? error.code : "internal";
}
