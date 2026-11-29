/**
 * @module
 *
 * The built-in types of channel. Internal code registers a type, and a Node-only type registers
 * a loader, so that its code loads only when the channels start. Scripts have no access here.
 */
import { NotificationError } from "../model.js";
import { ChannelSendError, type NotificationChannelType } from "./types.js";

export type ChannelTypeLoader = () => Promise<NotificationChannelType[]>;

/** What changed of the address of a built-in channel. */
export interface AddressChange {
    /** Whether the destination was replaced as a whole, as by a new URL of a webhook. */
    isReplaced: boolean;
}

export type AddressListener = (channelId: string, change: AddressChange) => void;

/**
 * The webhook where no host registers it: in standalone and on mobile the page's `fetch` cannot
 * keep to its policy, so the type is listed and not available.
 */
const UNAVAILABLE_WEBHOOK: NotificationChannelType = {
    type: "webhook",
    title: "Webhook",
    icon: "bx bx-link-external",
    isAvailable: () => false,
    checkConfig: () => {
        throw new NotificationError("type-unavailable");
    },
    getAddressState: () => null,
    send: () => Promise.reject(new ChannelSendError("policy"))
};

const types = new Map<string, NotificationChannelType>([
    [ UNAVAILABLE_WEBHOOK.type, UNAVAILABLE_WEBHOOK ]
]);
const loaders: ChannelTypeLoader[] = [];
const addressListeners = new Set<AddressListener>();
/** The generation of each channel, in this process. */
const generations = new Map<string, number>();
let loading: Promise<void> | null = null;

export function registerChannelType(type: NotificationChannelType) {
    types.set(type.type, type);
}

/** Registers types that load on the first `loadChannelTypes()`. */
export function registerChannelTypeLoader(loader: ChannelTypeLoader) {
    loaders.push(loader);
}

/** Loads the types of every registered loader. Concurrent callers share one load. */
export function loadChannelTypes(): Promise<void> {
    loading ??= (async () => {
        while (loaders.length > 0) {
            const loader = loaders.shift();
            for (const type of loader ? await loader() : []) {
                registerChannelType(type);
            }
        }
        loading = null;
    })();
    return loading;
}

export function getChannelType(type: string): NotificationChannelType | null {
    return types.get(type) ?? null;
}

export function getChannelTypes(): NotificationChannelType[] {
    return [ ...types.values() ];
}

/**
 * Tells the channels that the address of a built-in channel changed on this instance, or was
 * read again: its `channel` record follows it, the deliveries queued for an old address end, and
 * the hold of the channel ends. Advances the generation of the channel.
 */
export function notifyAddressChanged(
    channelId: string,
    change: AddressChange = { isReplaced: false }
) {
    generations.set(channelId, getChannelGeneration(channelId) + 1);
    for (const listener of addressListeners) {
        listener(channelId, change);
    }
}

/**
 * The generation of a channel: one higher at every `notifyAddressChanged()` of this process. The
 * result of an attempt of an older generation touches its delivery alone.
 */
export function getChannelGeneration(channelId: string) {
    return generations.get(channelId) ?? 0;
}

/** @returns a function that removes the listener. */
export function onAddressChanged(listener: AddressListener) {
    addressListeners.add(listener);
    return () => addressListeners.delete(listener);
}

/** Forgets every type, loader and generation but the unavailable webhook, for specs. */
export function clearChannelTypes() {
    types.clear();
    types.set(UNAVAILABLE_WEBHOOK.type, UNAVAILABLE_WEBHOOK);
    loaders.length = 0;
    loading = null;
    generations.clear();
}
