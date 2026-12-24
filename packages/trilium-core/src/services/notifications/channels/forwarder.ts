/**
 * @module
 *
 * The forwarder: which instance forwards, the deliveries of the ledger and their attempts with the
 * checks before each, the frontend deliveries that tabs claim, the switchings of channels that the
 * delivery record takes, the pause after a restore, a move or a rollback, the status of channels
 * and the notices of a channel that stops.
 */
import {
    getTestDiagnostic,
    isBuiltInNotificationProducer,
    NOTIFICATION_DELIVERY_DEADLINE_MS,
    NOTIFICATION_FRONTEND_MAX_PROFILES,
    REMINDER_PRODUCER_NAME,
    type EntityChangeRecord,
    type NotificationCategory,
    type NotificationChannelPayload,
    type NotificationChannelsOff,
    type NotificationChannelStatus,
    type NotificationChannelTestAnswer,
    type NotificationChannelTestResponse,
    type NotificationDeliveryClaimResponse,
    type NotificationDeliveryErrorCode,
    type NotificationDeliverySkipReason,
    type NotificationPauseCause,
    type WebSocketMessage
} from "@triliumnext/commons";
import { t } from "i18next";

import type BNotification from "../../../becca/entities/bnotification.js";
import config from "../../config.js";
import * as cls from "../../context.js";
import events from "../../events.js";
import { getLog } from "../../log.js";
import optionService from "../../options.js";
import { getPlatform } from "../../platform.js";
import { runBundle } from "../../script.js";
import { isScriptingEnabled } from "../../scripting_guard.js";
import { getSql } from "../../sql/index.js";
import { isIncomingChangeTaken } from "../../sync_update.js";
import { randomString } from "../../utils/index.js";
import {
    type ActivationRecord,
    checkChannelRecordRow,
    formatUtcDateTime,
    getNotificationErrorCode,
    getTimeOfNotificationId,
    isDatedAhead,
    isShownRow,
    NotificationError,
    parseChannelRecord
} from "../model.js";
import type { RecipientId } from "../recipients.js";
import * as store from "../store.js";
import { hashTemplate } from "./body_template.js";
import {
    type Channel,
    getChannel,
    getChannels,
    getChannelUserId,
    getCurrentRevision,
    isChannelHeld,
    isForwardedBy
} from "./catalog.js";
import {
    type DeliveryEntry,
    DeliveryRecord,
    endChannel,
    getEntry,
    getHighestRecordSequence,
    type RecordState,
    seeSequence,
    takeRevocation,
    takeSwitching,
    type Switching
} from "./delivery_record.js";
import * as ledger from "./ledger.js";
import type { Delivery } from "./ledger.js";
import { buildPayload, getDeliveryKey } from "./payload.js";
import {
    getActivation,
    getHeldSettings,
    getHighestSequence,
    getLiveActivationId,
    getRecords,
    getStatus,
    isRevoked,
    writeDefinition,
    writeStatus
} from "./records.js";
import {
    type AddressChange,
    getChannelGeneration,
    getChannelType,
    loadChannelTypes,
    onAddressChanged
} from "./registry.js";
import { getBackendBundle, getFrontendBundle } from "./script_channels.js";
import { type ChannelDelivery, ChannelHandoffRefusal, ChannelSendError } from "./types.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** An attempt that has not settled in this time is aborted through its signal. */
export const ATTEMPT_TIMEOUT_MS = 30 * SECOND;
/** The waits before the second, third and fourth attempt. */
const RETRY_DELAYS_MS = [ MINUTE, 5 * MINUTE, 30 * MINUTE ];
/** The attempts of a backend delivery at most: the first and its three retries. */
const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const RETRY_AFTER_MAX_MS = HOUR;
/** The shortest hold of a channel after a deferred attempt. */
const DEFERRED_HOLD_MIN_MS = MINUTE;
/** The hold of a channel whose address is unknown, which a read of the address ends sooner. */
const UNKNOWN_ADDRESS_HOLD_MS = 5 * MINUTE;
/** A run of failed tries of a channel raises the notice `failing` after this time. */
const FAILING_AFTER_MS = HOUR;
/** The failures that raise the notice `failing` at once. */
const FAILING_CODES: ReadonlySet<NotificationDeliveryErrorCode> = new Set([ "auth", "tls" ]);
/** The instance has settled once no synced batch was applied for this time. */
const SETTLE_MS = 10 * SECOND;
/** Deliveries wait for the instance to settle at most this long. */
const SETTLE_LIMIT_MS = 2 * MINUTE;
/** A channel sends at most this many deliveries an hour. */
const CHANNEL_BUDGET = 30;
/** What a producer that is not built in sends through one channel in an hour, at most. */
const PRODUCER_SHARE = 10;
/** What all producers that are not built in send through one channel in an hour, at most. */
const COMMON_SHARE = 20;
const ENABLINGS_PER_HOUR = 10;
const SETTINGS_CHANGES_PER_HOUR = 10;
const TEST_SENDS_PER_MINUTE = 5;
/** A confirmed sync cursor pauses nothing again for this time. */
const CONFIRMED_CURSOR_MS = 48 * HOUR;
const RECORD_RETRY_MS = MINUTE;
/** The checks of channels wait this long after a change, so that a batch of changes runs one. */
const CHECK_DELAY_MS = SECOND;
const NOTICE_INTERVAL_MS = HOUR;
const SETTINGS_LINK = "#root/_hidden/_options/_optionsNotifications";
/** The longest wait of the timer of due deliveries. */
const DUE_TIMER_MAX_MS = HOUR;

/** Why a delivery ends before its attempt. `sent` is an end that the record already holds. */
type DeliveryEnd = ChannelEnd | { status: "sent"; isPublic: boolean } | { status: "expired" };

/**
 * The outcome of the checks of a delivery: go on, end it, wait for its address, or wait while the
 * gate of its producer holds it.
 */
type DeliveryCheck = CheckedAttempt | { end: DeliveryEnd } | { wait: true } | { hold: true };

/** The code of the answer of a test send. */
type TestCode = NotificationChannelTestResponse["code"];

/** What a test send runs, once its checks passed. */
interface CheckedTest {
    channel: Channel;
    template: string | undefined;
    channelSettings: Record<string, string>;
}

/** What an attempt sends, once its checks passed. */
interface CheckedAttempt extends CheckedTest {
    notification: BNotification;
    isSensitive: boolean;
}

/** A built-in notice of a channel that stops, or of the forwarding of this instance. */
export interface ChannelNotice {
    id: string;
    /** The user of the channel; `null` for a notice about the instance, which the admins get. */
    recipientId: RecipientId;
    title: string;
    description: string;
    link: string;
    /** `general` when absent. */
    category?: NotificationCategory;
}

/** The built-in notices that the forwarder raises and dismisses. */
export interface NoticePort {
    raise(notice: ChannelNotice): void;
    dismiss(id: string): void;
    /** Whether the notice has a current generation. */
    isShown(id: string): boolean;
    /** The newest time of a stored or erased generation of the notice. */
    getNewestTime(id: string): number | null;
}

export interface ForwarderTransport {
    /** Sends a message to the clients of a user. */
    send(message: WebSocketMessage, userId: string): void;
    /** The connected clients of a user. */
    getClientCount(userId: string): number;
}

export interface ForwarderDependencies {
    record: DeliveryRecord;
    transport: ForwarderTransport;
    notices: NoticePort;
    /** When this instance last applied a batch of sync, in milliseconds. */
    getLastSyncedBatchTime(): number;
    /** Whether the gate of a generation's producer holds its sends. Nothing is held without it. */
    isHeld?(notification: BNotification): boolean;
}

/** What the last attempt of a channel did, for its status. */
interface ChannelRun {
    lastInvokedAtMs?: number;
    lastCompletedAtMs?: number;
    durationMs?: number;
    lastErrorCode?: NotificationDeliveryErrorCode;
    lastHttpStatus?: number;
    lastSmtpStatus?: string;
}

/** The failed tries of a channel since its last sent delivery, for the notice `failing`. */
interface FailureRun {
    sinceMs: number;
    /** Whether a failure raises the notice at once, as `auth` and `tls` do. */
    isAtOnce: boolean;
}

/**
 * Whether this instance runs the backend channels: one that has no sync server host set at all,
 * the sync server of a cluster or the only instance.
 */
export function isForwardingInstance() {
    return !getSyncServerHost();
}

/**
 * Why no channel runs on this instance: safe mode, the configuration switch, or a sync server host
 * overridden as `disabled`, the documented way to run a copy of production data.
 */
export function getChannelsOff(): NotificationChannelsOff | null {
    if (getPlatform().getEnv("TRILIUM_SAFE_MODE")) {
        return "safe-mode";
    }
    if (config.Notifications?.channelsDisabled) {
        return "configuration";
    }
    return getSyncServerHost() === "disabled" ? "sync-disabled" : null;
}

/** The high-water mark of the entity change IDs, which no deletion lowers. */
export function getEntityChangeMark() {
    return getSql().getValue<number | null>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'entity_changes'") ?? 0;
}

export default class NotificationForwarder {

    readonly record: DeliveryRecord;
    private readonly transport: ForwarderTransport;
    private readonly notices: NoticePort;
    private readonly getLastSyncedBatchTime: () => number;
    private readonly isHeld: (notification: BNotification) => boolean;
    /** The causes of a pause from the moment this instance took them. */
    private readonly pauseCauses = new Set<NotificationPauseCause>();
    /** The channels whose attempt has not ended, with the delivery that it runs and its run. */
    private readonly running = new Map<string, {
        deliveryKey: string;
        startedAtMs: number;
        run: ChannelRun;
    }>();
    /** The channels that a receiver asked to wait, until when. */
    private readonly heldUntil = new Map<string, number>();
    /** The first attempts of each channel in the last hour, with their producers. */
    private readonly sends = new Map<string, { atMs: number; producer: string }[]>();
    /** The producers in the order in which they last had a place of the common share. */
    private readonly lastShareAt = new Map<string, number>();
    /** Sent deliveries whose end the record does not hold yet: this process sends none again. */
    private readonly unrecordedEnds = new Map<string, Delivery>();
    /** The grants of claims that failed on this side, released before the next announcement. */
    private readonly failedClaims = new Map<string, string[]>();
    /** The end of the last switching that `runSwitching()` queued. */
    private switchings: Promise<unknown> = Promise.resolve();
    private readonly runs = new Map<string, ChannelRun>();
    private readonly rates = new Map<string, number[]>();
    private readonly raisedNotices = new Set<string>();
    /** The current start: `stop()` ends it, and an attempt of an ended one writes nothing. */
    private lifetime = 0;
    /** The signals of the attempts and test sends in progress, which `stop()` aborts. */
    private readonly controllers = new Set<AbortController>();
    private readonly failures = new Map<string, FailureRun>();
    /** The timers that raise `failing` at the hour of a run of failures. */
    private readonly failingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    /** The deleted channels whose `forget()` ran in this lifetime. */
    private readonly forgotten = new Set<string>();
    /** The highest sync cursor that paused forwarding, which a confirmation covers. */
    private highestCursor = 0;
    /** When due deliveries began to wait for the instance to settle. */
    private settleWaitSinceMs: number | null = null;
    private isStarted = false;
    private isSubscribed = false;
    /** Whether `openRecord()` reads the record or waits to read it again. */
    private isOpening = false;
    private dueTimer: ReturnType<typeof setTimeout> | null = null;
    private recordTimer: ReturnType<typeof setTimeout> | null = null;
    private checkTimer: ReturnType<typeof setTimeout> | null = null;
    /** Whether a channel record changed since the record was last written. */
    private isMarkDue = false;
    private unsubscribeAddresses: (() => void) | null = null;

    constructor(dependencies: ForwarderDependencies) {
        this.record = dependencies.record;
        this.transport = dependencies.transport;
        this.notices = dependencies.notices;
        this.getLastSyncedBatchTime = dependencies.getLastSyncedBatchTime;
        this.isHeld = dependencies.isHeld ?? (() => false);
    }

    /**
     * Loads the types of channel and the delivery record, takes the pause that a restore or a move
     * left, takes what the database holds beyond the record, scans and arms the timer.
     */
    async start() {
        if (this.isStarted) {
            return;
        }

        this.isStarted = true;
        this.lifetime++;
        this.subscribe();
        await loadChannelTypes();
        await this.openRecord();
    }

    /**
     * Stops the timers and the listeners, and ends the lifetime of the start: the attempts in
     * progress are aborted, and write nothing when they end. Deliveries and the record stay as
     * the last write left them, as after a crash.
     */
    stop() {
        this.isStarted = false;
        this.lifetime++;
        for (const controller of this.controllers) {
            controller.abort();
        }
        this.controllers.clear();
        for (const timer of [
            this.dueTimer, this.recordTimer, this.checkTimer, ...this.failingTimers.values()
        ]) {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }
        this.dueTimer = this.recordTimer = this.checkTimer = null;
        this.failingTimers.clear();
        this.failures.clear();
        this.forgotten.clear();
        this.unsubscribeAddresses?.();
        this.unsubscribeAddresses = null;
        this.pauseCauses.clear();
        this.running.clear();
        this.heldUntil.clear();
        this.sends.clear();
        this.lastShareAt.clear();
        this.unrecordedEnds.clear();
        this.failedClaims.clear();
        this.runs.clear();
        this.rates.clear();
        this.raisedNotices.clear();
        this.highestCursor = 0;
        this.settleWaitSinceMs = null;
        this.isMarkDue = false;
        this.isOpening = false;
    }

    /** The causes of the pause, of the record and of this process. */
    getPauseCauses(): NotificationPauseCause[] {
        const causes = new Set(this.pauseCauses);
        for (const cause of this.record.getState()?.pause?.causes ?? []) {
            causes.add(cause);
        }
        return [ ...causes ];
    }

    getPauseSince(): number | null {
        const sinceMs = this.record.getState()?.pause?.sinceMs;
        return sinceMs ?? (this.pauseCauses.size > 0 ? Date.now() : null);
    }

    isPaused() {
        return this.pauseCauses.size > 0 || !!this.record.getState()?.pause;
    }

    /** The first attempts of a channel that are due and wait for a free send of their budget. */
    getWaitingForBudget(channelId: string) {
        const nowMs = Date.now();
        return ledger.getOpenDeliveries().filter((delivery) => delivery.channelId === channelId
            && delivery.status === "waiting" && delivery.attempts === 0
            && this.getDueAt(delivery) <= nowMs && this.getFreeSendAt(delivery) > nowMs
            && !this.isHeldByGate(delivery)).length;
    }

    /** Since when the send of a channel has run without settling. */
    getRunningSince(channelId: string) {
        const running = this.running.get(channelId);
        return running && running.run.lastCompletedAtMs === undefined ? running.startedAtMs : null;
    }

    /**
     * Writes the deliveries of a forwarded generation that is younger than 23 hours, one for each
     * channel that runs here, unless the record holds it as ended. Runs inside the transaction
     * that stored the generation.
     */
    onGenerationStored(notificationId: string) {
        if (!this.isStarted || this.isPaused() || !this.record.getState()) {
            return;
        }

        const notification = store.getNotification(notificationId);
        if (notification && isForwarded(notification)) {
            cls.runAsSystem(() => this.writeDeliveries([ notification ], Date.now()));
            this.armDueTimer();
        }
    }

    /**
     * Writes the deliveries that are missing for the forwarded generations of the last 23 hours,
     * as at start, when a channel comes on and when a pause ends.
     */
    scan() {
        if (!this.isStarted || this.isPaused() || !this.record.getState()) {
            return;
        }

        const nowMs = Date.now();
        const context = store.getViewContext(nowMs);
        const notifications = store.getStoredNotifications().filter((notification) =>
            isForwarded(notification) && isShownRow(notification, context));
        this.writeDeliveries(notifications, nowMs);
        this.armDueTimer();
    }

    /** Goes on with the waiting deliveries of generations that their gate released. */
    onReleased() {
        this.armDueTimer();
    }

    /**
     * Ends the pause that the user confirmed. The scan of a start runs first, and with the choice
     * to skip, each delivery that waits and each one that the scan finds missing ends as skipped,
     * in the ledger and in the record. Once the record no longer holds the pause, forwarding opens
     * with a second scan.
     *
     * @throws NotificationError `record` when the record cannot be written.
     */
    async resume(sendDue: boolean) {
        const confirmed = this.getPauseCauses();
        if (confirmed.length === 0) {
            return;
        }

        const nowMs = Date.now();
        const result = await this.record.run((draft) => {
            const found = cls.initAsSystem(() => this.findMissingDeliveries(nowMs));
            const waiting = ledger.getOpenDeliveries().map(({ deliveryKey }) => deliveryKey);
            const owed = [ ...waiting, ...found.map(({ deliveryKey }) => deliveryKey) ];
            // What the user skips ends as skipped, and what went out before stays sent.
            const ends = new Map<string, DeliveryEnd>();
            if (!sendDue) {
                for (const deliveryKey of owed) {
                    const entry = getEntry(draft, deliveryKey, nowMs);
                    entry.endedAtMs ??= nowMs;
                    entry.endedAs ??= "skipped";
                    ends.set(deliveryKey, getRecordedEnd(entry));
                }
            }
            if (confirmed.includes("move")) {
                cls.initAsSystem(() => this.takeDatabase(draft, true));
            }
            if (confirmed.includes("restore")) {
                // The restored database is the new baseline, so the next start does not pause.
                draft.mark = getEntityChangeMark();
            }
            if (confirmed.includes("rollback")) {
                draft.confirmedCursor = {
                    cursor: this.highestCursor,
                    untilMs: nowMs + CONFIRMED_CURSOR_MS
                };
            }
            const causes = (draft.pause?.causes ?? [])
                .filter((cause) => !confirmed.includes(cause));
            draft.pause = causes.length > 0 && draft.pause ? { ...draft.pause, causes } : null;
            return { ends, found };
        });
        if (!result.isWritten || !result.value) {
            throw new NotificationError("internal");
        }

        const { ends, found } = result.value;
        for (const cause of confirmed) {
            /* v8 ignore else -- the step above dropped them, and the next step starts after this */
            if (!this.record.getState()?.pause?.causes.includes(cause)) {
                this.pauseCauses.delete(cause);
            }
        }
        this.runTimed("resume", () => getSql().transactional(() => {
            for (const delivery of found) {
                ledger.insertDelivery(delivery, nowMs);
            }
            for (const [ deliveryKey, end ] of ends) {
                finishWithEnd(deliveryKey, end, nowMs);
            }
        }));
        if (!this.isPaused()) {
            this.dismissNotice(getInstanceNoticeId("paused"));
            this.runTimed("scan", () => this.scan());
        }
    }

    /**
     * Pauses forwarding for a cause: from now in this process, and in the record once it is
     * written.
     */
    async pauseFor(cause: NotificationPauseCause) {
        this.pauseCauses.add(cause);
        this.runTimed("notice", () => this.raiseInstanceNotice("paused"));
        const nowMs = Date.now();
        await this.record.run((draft) => {
            const causes = new Set(draft.pause?.causes ?? []);
            causes.add(cause);
            draft.pause = { causes: [ ...causes ], sinceMs: draft.pause?.sinceMs ?? nowMs };
        });
    }

    /**
     * Pauses forwarding when a sync client logs in with a pull cursor beyond the newest entity
     * change of this instance: the data directory was rolled back. A cursor that a confirmation
     * covered pauses nothing for 48 hours.
     */
    onSyncLogin(cursor: unknown) {
        if (!this.isStarted || !Number.isSafeInteger(cursor)) {
            return;
        }

        const newest = getSql().getValue<number>(
            "SELECT COALESCE(MAX(id), 0) FROM entity_changes WHERE isSynced = 1");
        const confirmed = this.record.getState()?.confirmedCursor;
        const isCovered = !!confirmed && (cursor as number) <= confirmed.cursor
            && Date.now() < confirmed.untilMs;
        if ((cursor as number) <= newest || isCovered) {
            return;
        }

        this.highestCursor = Math.max(this.highestCursor, cursor as number);
        void this.pauseFor("rollback");
    }

    /**
     * Takes a batch of sync into the record before it is applied: the switchings that the batch
     * will commit, by their sequences, the sequences of the rows that lose, the revocations and the
     * channels that end. The batch is applied in the synchronous step after the write, whether or
     * not the write succeeded.
     */
    async takeSyncBatch(entityChanges: EntityChangeRecord[], nowMs: number, apply: () => void) {
        const plan = this.isStarted
            ? this.runTimed("sync", () => planBatch(entityChanges, nowMs))
            : undefined;
        if (!plan || (plan.switchings.length === 0 && plan.seen.length === 0
            && plan.revocations.length === 0 && plan.ended.length === 0)) {
            apply();
            this.scheduleChecks();
            return;
        }

        await this.record.run((draft) => {
            for (const { channelId, sequence } of plan.seen) {
                seeSequence(draft, channelId, sequence);
            }
            for (const activationId of plan.revocations) {
                takeRevocation(draft, activationId);
            }
            for (const channelId of plan.ended) {
                endChannel(draft, channelId);
            }
        }, plan.switchings);
        apply();
        this.runTimed("status", () => {
            for (const { channelId } of plan.switchings) {
                this.writeRecordSequence(channelId);
            }
        });
        this.scheduleChecks();
    }

    /**
     * Enables a channel at its reviewed revision: the switching reaches the record first, then the
     * transaction writes the activation, and `writeActivation` builds the rest of the row.
     * `check` runs in the queue before the record write, so its throw refuses with nothing written.
     *
     * @returns whether the record holds the switching.
     */
    async switchOn(
        channelId: string,
        writeActivation: (activationId: string, sequence: number) => void,
        check?: () => void
    ) {
        this.checkRate(`enable:${channelId}`, ENABLINGS_PER_HOUR, HOUR);
        return this.runSwitching(async () => {
            if (check) {
                cls.initAsSystem(check);
            }
            const activationId = randomString(16);
            const sequence = this.getNextSequence();
            const result = await this.record.run(() => undefined,
                [ { channelId, activationId, sequence, isRevoked: false } ]);

            cls.initAsSystem(() => getSql().transactional(() => writeActivation(activationId, sequence)));
            this.runTimed("notice",
                () => this.dismissNotice(getChannelNoticeId(channelId, "disabled")));
            this.afterSwitch(channelId);
            return result.isWritten;
        });
    }

    /**
     * Disables a channel. Never refused: the record takes the switching and the revocation first,
     * then the transaction writes the cleared activation and the revocation.
     *
     * @returns whether the record holds the switching.
     */
    async switchOff(channelId: string, writeDisabling: (sequence: number) => void) {
        return this.runSwitching(async () => {
            const activationId = getActivation(channelId)?.activationId ?? null;
            const sequence = this.getNextSequence();
            const result = await this.record.run((draft) => {
                if (activationId !== null) {
                    takeRevocation(draft, activationId);
                }
            }, [ { channelId, activationId: null, sequence, isRevoked: true } ]);

            cls.initAsSystem(() => getSql().transactional(() => writeDisabling(sequence)));
            if (activationId !== null && isForwardingInstance()) {
                this.runTimed("notice", () => this.raiseChannelNotice(channelId, "disabled"));
            }
            this.afterSwitch(channelId);
            return result.isWritten;
        });
    }

    /**
     * Runs the switchings of this instance one at a time, from the choice of the sequence to the
     * transaction, so that each one gets a sequence above the one before.
     */
    private runSwitching<T>(run: () => Promise<T>) {
        const result = this.switchings.then(run);
        this.switchings = result.catch(() => undefined);
        return result;
    }

    /** What the record holds of an enabled channel, for its card. */
    getRecordHold(channelId: string, activationId: string) {
        if (this.record.isPending(channelId)) {
            return "pending";
        }
        if (this.record.isLive(channelId, activationId)) {
            return "live";
        }
        const state = this.record.getState();
        return state && state.channels.size >= 1000 && !state.channels.has(channelId)
            ? "full"
            : "missing";
    }

    /** @throws NotificationError `rate-limit` past ten changes of the settings in an hour. */
    checkSettingsRate(activationId: string) {
        this.checkRate(`settings:${activationId}`, SETTINGS_CHANGES_PER_HOUR, HOUR);
    }

    /**
     * Sends a made-up notification through a backend channel, under the checks of a delivery. A
     * type that reports its handoff gets one that counts nothing: it runs the checks of the test
     * again and requires the address that the test began with. The test of a frontend channel runs
     * in the window that asked, which gets the bundle and the payload once the checks passed.
     *
     * @returns the code of the outcome, the statuses of a failure, and a script's message, or what
     *          the window runs.
     */
    async sendTest(channelId: string): Promise<NotificationChannelTestAnswer> {
        this.checkRate(`test:${channelId}`, TEST_SENDS_PER_MINUTE, MINUTE);
        const nowMs = Date.now();
        const checked = this.runTimed("test", () => this.checkTest(channelId));
        if (!checked || "end" in checked) {
            return { code: checked?.end ?? "disabled" };
        }

        const { channel } = checked;
        const payload: NotificationChannelPayload = {
            key: `test-${randomString(16)}`,
            title: t("notifications.payload-title-general"),
            category: "general",
            attentionLevel: "high",
            raisedAt: formatUtcDateTime(nowMs)
        };
        if (channel.runsOn === "frontend") {
            const answer = this.runTimed("test", () => getTestRun(checked, payload));
            /* v8 ignore next -- getTestRun() catches its own errors */
            return answer ?? { code: "disabled" };
        }

        const lifetime = this.lifetime;
        const configurationId = getConfigurationIdOf(channel);
        const controller = new AbortController();
        this.controllers.add(controller);
        const timer = setTimeout(() => controller.abort(), ATTEMPT_TIMEOUT_MS);
        // `undefined` until the handoff, then `null` or the code of the check that refused it.
        let refusal: TestCode | null | undefined;
        const delivery: ChannelDelivery = {
            key: payload.key,
            attempt: 1,
            signal: controller.signal,
            generation: getChannelGeneration(channelId),
            isTest: true,
            startHandoff: () => {
                if (!channel.type?.reportsHandoff) {
                    return;
                }
                if (refusal === undefined) {
                    refusal = this.checkTestHandoff(channelId, configurationId, lifetime);
                }
                if (refusal !== null) {
                    throw new ChannelHandoffRefusal();
                }
            }
        };
        try {
            await this.startSend(channel, checked.template, payload, delivery,
                checked.channelSettings);
            return { code: refusal ?? "sent" };
        } catch (e) {
            return refusal ? { code: refusal } : toTestFailure(e, channel, controller.signal);
        } finally {
            clearTimeout(timer);
            this.controllers.delete(controller);
        }
    }

    /**
     * A tab asks for a frontend delivery that was announced. It is granted once per browser
     * profile, and at most to 16 profiles, after the checks of an attempt; the grant reaches the
     * record before the answer, and the checks run again after the write.
     */
    async claim(
        deliveryKey: string,
        profileId: string
    ): Promise<NotificationDeliveryClaimResponse> {
        const refused = { granted: false };
        if (!this.isStarted || this.isPaused() || !this.record.getState()) {
            return refused;
        }

        const nowMs = Date.now();
        const delivery = ledger.getDelivery(deliveryKey);
        if (!delivery || delivery.status !== "announced") {
            return refused;
        }
        const first = this.runTimed("claim", () => this.checkDelivery(delivery, nowMs));
        if (!first || !isChecked(first)) {
            this.endIfDecided(delivery, first);
            return refused;
        }

        const claimId = randomString(16);
        const isPublic = first.isSensitive;
        const result = await this.record.run((draft) => {
            const entry = getEntry(draft, deliveryKey, nowMs);
            if (entry.endedAtMs !== undefined
                || entry.grants.length >= NOTIFICATION_FRONTEND_MAX_PROFILES
                || entry.grants.some((grant) => grant.profileId === profileId)) {
                return false;
            }
            entry.grants.push({ profileId, claimId, atMs: nowMs, isPublic });
            if (isPublic) {
                entry.publicAtMs ??= nowMs;
            }
            return true;
        });
        if (!result.isWritten) {
            this.scheduleAnnouncement(delivery, claimId);
            return refused;
        }
        if (!result.value) {
            return refused;
        }

        const answer = this.runTimed("claim",
            () => this.answerClaim(delivery, profileId, isPublic));
        if (answer && answer.granted) {
            this.runTimed("claim", () => ledger.setNextAnnouncement(deliveryKey, null));
            return answer;
        }
        if (!answer) {
            // The payload could not be built: the grant is released and the tabs claim again.
            this.scheduleAnnouncement(delivery, claimId);
        } else {
            void this.releaseGrant(deliveryKey, claimId);
        }
        return refused;
    }

    /** The outcome of a granted run in a tab. The first result ends the delivery. */
    reportResult(
        deliveryKey: string,
        profileId: string,
        errorCode?: NotificationDeliveryErrorCode
    ) {
        const delivery = ledger.getDelivery(deliveryKey);
        const grants = this.record.getState()?.entries.get(deliveryKey)?.grants ?? [];
        if (!delivery || !grants.some((grant) => grant.profileId === profileId)) {
            throw new NotificationError("not-found");
        }

        const nowMs = Date.now();
        if (delivery.status === "announced") {
            if (errorCode) {
                ledger.finishDelivery(deliveryKey, "failed", errorCode, nowMs);
            } else {
                ledger.finishDelivery(deliveryKey, "sent", null, nowMs);
                if (grants.some((grant) => grant.isPublic)) {
                    ledger.markPublicOnly(deliveryKey);
                }
            }
        }
    }

    /**
     * Writes the highest sequence of the record into the status of a channel, so that the next
     * enabling from any device that has synced passes here. The forwarding instance only.
     */
    writeRecordSequence(channelId: string) {
        if (!isForwardingInstance() || !isChannelHeld(channelId)) {
            return;
        }
        this.writeChannelStatus(channelId);
    }

    private subscribe() {
        this.unsubscribeAddresses ??= onAddressChanged((channelId, change) =>
            this.runTimed("address", () => this.onAddressChanged(channelId, change)));
        if (this.isSubscribed) {
            return;
        }

        this.isSubscribed = true;
        events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
            if (entityName === "notifications" && this.isStarted) {
                this.runListener(() => this.onGenerationStored(
                    (entity as BNotification).notificationId));
            }
            this.onEntityChange(entityName);
        });
        events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
            if (entityName === "notifications" && this.isStarted) {
                this.runListener(() => this.onGenerationStored(
                    (entityRow as { notificationId: string }).notificationId));
            }
            this.onEntityChange(entityName);
        });
        events.subscribe(events.ENTITY_DELETED,
            ({ entityName }) => this.onEntityChange(entityName));
        events.subscribe(events.ENTITY_DELETE_SYNCED, ({ entityName }) =>
            this.onEntityChange(entityName));
    }

    /**
     * The address of a channel changed or was read again: its hold and its run of failures end,
     * its record follows the address, and what is due starts at once. A replaced destination of
     * an enabled built-in channel raises the notice `replaced`.
     */
    private onAddressChanged(channelId: string, { isReplaced }: AddressChange) {
        this.heldUntil.delete(channelId);
        this.endFailures(channelId);
        this.reconcileAddress(channelId);
        const channel = getChannel(channelId);
        if (isReplaced && channel?.kind === "built-in" && getLiveActivationId(channelId) !== null
            && isForwardingInstance()) {
            this.raiseReplacedNotice(channel);
        }
        this.scheduleChecks();
        this.armDueTimer();
    }

    private onEntityChange(entityName: string) {
        if (!this.isStarted || !CHECKED_ENTITIES.has(entityName)) {
            return;
        }
        if (entityName === "notification_channel_records") {
            this.isMarkDue = true;
        }
        this.scheduleChecks();
    }

    /**
     * Reads the record, retrying every minute while it cannot be read, and opens forwarding: at
     * start, and again once `processDue()` finds the record unreadable.
     */
    private async openRecord() {
        if (!this.isStarted) {
            return;
        }

        this.isOpening = true;
        if (!await this.record.load()) {
            this.runTimed("notice", () => {
                this.raiseInstanceNotice("record");
                for (const channel of getChannels()) {
                    if (channel.runsOn === "backend") {
                        this.writeChannelStatus(channel.channelId, { lastErrorCode: "record" });
                    }
                }
            });
            // Cancels the retry of the pending switchings, which the open writes once it succeeds.
            clearTimeout(this.recordTimer ?? undefined);
            this.recordTimer = setTimeout(() => {
                this.recordTimer = null;
                void this.openRecord();
            }, RECORD_RETRY_MS);
            return;
        }
        this.isOpening = false;
        this.runTimed("notice", () => this.dismissNotice(getInstanceNoticeId("record")));

        const state = this.record.getState();
        const isMissing = this.record.wasMissing();
        const isBehind = !isMissing && !!state && getEntityChangeMark() < state.mark;
        const causes: NotificationPauseCause[] = [];
        if (isMissing) {
            if (this.runTimed("start", () => holdsDeliveryState())) {
                causes.push("move");
            }
        } else if (isBehind && (this.runTimed("start", () => holdsDeliveryState()) ?? true)) {
            // Forwarding also pauses when the check fails and returns `undefined`.
            causes.push("restore");
        }
        for (const cause of causes) {
            this.pauseCauses.add(cause);
        }

        const nowMs = Date.now();
        await this.record.run((draft) => {
            if (causes.length > 0) {
                const merged = new Set([ ...draft.pause?.causes ?? [], ...causes ]);
                draft.pause = { causes: [ ...merged ], sinceMs: draft.pause?.sinceMs ?? nowMs };
            } else if (isBehind) {
                // Without a cause, this database is the baseline of the next restore check.
                draft.mark = getEntityChangeMark();
            }
            if (!isMissing) {
                cls.initAsSystem(() => this.takeDatabase(draft, false));
            }
        });
        if (this.isPaused()) {
            this.runTimed("notice", () => this.raiseInstanceNotice("paused"));
        }

        this.runTimed("start", () => {
            for (const channel of getChannels()) {
                this.reconcileAddress(channel.channelId);
            }
            this.scan();
        });
        this.scheduleChecks();
        this.armDueTimer();
        this.armPendingRetry();
    }

    /**
     * Takes into the record what the database holds beyond it: an activation numbered above its
     * entry, or above the floor, is a switching that reached the database and not the record. An
     * activation that a revocation names, or whose channel is gone, is live no longer. With
     * `isConfirmation`, the activations that no revocation names join whatever their sequence.
     */
    private takeDatabase(draft: RecordState, isConfirmation: boolean) {
        for (const { channelId, content } of getRecords("activation")) {
            const isHeld = isChannelHeld(channelId);
            const revoked = content.activationId !== null && isRevoked(content.activationId);
            if (!isHeld) {
                endChannel(draft, channelId);
                continue;
            }
            takeSwitching(draft, toSwitching(channelId, content, revoked));
            if (revoked && content.activationId !== null) {
                takeRevocation(draft, content.activationId);
            }
        }
    }

    /** The deliveries that the generations of the last 23 hours owe and that the ledger lacks. */
    private findMissingDeliveries(nowMs: number) {
        const context = store.getViewContext(nowMs);
        const found: Parameters<typeof ledger.insertDelivery>[0][] = [];
        const channels = this.getActiveChannels(true);
        for (const notification of store.getStoredNotifications()) {
            if (!isForwarded(notification) || !isShownRow(notification, context)
                || !isWithinDeadline(notification.notificationId, nowMs)) {
                continue;
            }
            for (const active of channels) {
                if (!isForwardedBy(active.channel, notification.userId)) {
                    continue;
                }
                const delivery = this.toDelivery(notification, active);
                const entry = this.record.getState()?.entries.get(delivery.deliveryKey);
                if (!ledger.getDelivery(delivery.deliveryKey) && entry?.endedAtMs === undefined) {
                    found.push(delivery);
                }
            }
        }
        return found;
    }

    private writeDeliveries(notifications: BNotification[], nowMs: number) {
        const candidates = notifications.filter((notification) =>
            isForwarded(notification)
            && isWithinDeadline(notification.notificationId, nowMs)
            && !isDatedAhead(getTimeOfNotificationId(notification.notificationId), nowMs));
        if (candidates.length === 0) {
            return;
        }

        const channels = this.getActiveChannels(false);
        const entries = this.record.getState()?.entries;
        for (const notification of candidates) {
            for (const active of channels) {
                if (!isForwardedBy(active.channel, notification.userId)) {
                    continue;
                }
                const delivery = this.toDelivery(notification, active);
                if (entries?.get(delivery.deliveryKey)?.endedAtMs === undefined) {
                    ledger.insertDelivery(delivery, nowMs);
                }
            }
        }
    }

    private toDelivery(notification: BNotification, active: ActiveChannel) {
        const timeMs = getTimeOfNotificationId(notification.notificationId);
        return {
            deliveryKey: getDeliveryKey(notification.id, notification.raisedAt,
                active.channel.channelId),
            notificationId: notification.notificationId,
            channelId: active.channel.channelId,
            activationId: active.activationId,
            revision: active.activation.revision ?? "",
            configurationId: active.channel.definition?.configurationId ?? null,
            graceTime: active.graceTime,
            dueAtMs: timeMs + active.graceTime * SECOND
        };
    }

    /**
     * The channels that run here: not off, a backend one on the forwarding instance only, with a
     * live activation that the record holds as live. With `isTakingDatabase`, during a
     * confirmation, the record's hold is not asked: the confirmation takes those activations.
     */
    private getActiveChannels(isTakingDatabase: boolean): ActiveChannel[] {
        if (getChannelsOff()) {
            return [];
        }

        const isForwarding = isForwardingInstance();
        const active: ActiveChannel[] = [];
        for (const channel of getChannels()) {
            if (channel.runsOn === "backend" && !isForwarding) {
                continue;
            }
            const held = getHeldSettings(channel.channelId);
            const activation = getActivation(channel.channelId);
            const isLive = !!held && this.record.isLive(channel.channelId, held.activationId);
            if (!held || !activation || (!isTakingDatabase && !isLive)) {
                continue;
            }
            active.push({
                channel, activation, activationId: held.activationId,
                graceTime: held.settings.graceTime
            });
        }
        return active;
    }

    private armDueTimer() {
        if (!this.isStarted) {
            return;
        }
        if (this.dueTimer !== null) {
            clearTimeout(this.dueTimer);
            this.dueTimer = null;
        }

        const nowMs = Date.now();
        let nextMs = nowMs + DUE_TIMER_MAX_MS;
        const open = this.runTimed("due", () => ledger.getOpenDeliveries()) ?? [];
        for (const delivery of open) {
            const deadlineMs = getTimeOfNotificationId(delivery.notificationId)
                + NOTIFICATION_DELIVERY_DEADLINE_MS;
            const isRecordedEnd = this.record.getState()?.entries
                .get(delivery.deliveryKey)?.endedAtMs !== undefined;
            // An end in the record is due at once. A waiting delivery counts by its deadline alone.
            const dueMs = isRecordedEnd
                ? nowMs
                : this.isWaiting(delivery) ? null : this.getNextTime(delivery);
            nextMs = Math.min(nextMs, deadlineMs, dueMs ?? deadlineMs);
        }
        const aheadMs = this.runTimed("due", () => store.getEarliestTimeAhead(nowMs));
        if (aheadMs !== null && aheadMs !== undefined) {
            nextMs = Math.min(nextMs, aheadMs - HOUR);
        }
        this.dueTimer = setTimeout(() => this.processDue(), Math.max(0, nextMs - nowMs));
    }

    private getDueAt(delivery: Delivery) {
        return Math.max(delivery.dueAtMs, delivery.nextAttemptAtMs ?? 0,
            this.heldUntil.get(delivery.channelId) ?? 0);
    }

    /**
     * When a delivery next needs the forwarder: its due time, for a first attempt once each limit
     * that binds it has a free send, or for one announced to the tabs the time of a new
     * announcement, `null` without one.
     */
    private getNextTime(delivery: Delivery) {
        if (delivery.status === "announced") {
            return delivery.nextAttemptAtMs;
        }
        const dueMs = this.getDueAt(delivery);
        return delivery.attempts === 0 ? Math.max(dueMs, this.getFreeSendAt(delivery)) : dueMs;
    }

    /**
     * When the channel of a delivery has a free send under each limit that binds its first
     * attempt: the 30 of the channel, the 20 of the common share for a producer that draws from
     * it, and the 10 of a producer that is not built in. `0` when it has one now.
     */
    private getFreeSendAt(delivery: Delivery) {
        const nowMs = Date.now();
        const sends = (this.sends.get(delivery.channelId) ?? [])
            .filter(({ atMs }) => nowMs - atMs < HOUR);
        const producer = getProducerOf(delivery);
        let freeAtMs = getFreeAt(sends, CHANNEL_BUDGET);
        if (drawsFromCommonShare(producer)) {
            const common = sends.filter((send) => drawsFromCommonShare(send.producer));
            freeAtMs = Math.max(freeAtMs, getFreeAt(common, COMMON_SHARE));
        }
        if (!isBuiltInNotificationProducer(producer)) {
            const own = sends.filter((send) => send.producer === producer);
            freeAtMs = Math.max(freeAtMs, getFreeAt(own, PRODUCER_SHARE));
        }
        return freeAtMs;
    }

    /** Whether the channel of a delivery runs an attempt, or the record lacks its sent end. */
    private isBusy(delivery: Delivery) {
        return this.running.has(delivery.channelId)
            || this.unrecordedEnds.has(delivery.deliveryKey);
    }

    /** Whether the gate of the producer of a delivery's generation holds it. */
    private isHeldByGate(delivery: Delivery) {
        const notification = store.getNotification(delivery.notificationId);
        return !!notification && this.isHeld(notification);
    }

    /** Whether a delivery waits whatever its time: busy, or held by the gate of its producer. */
    private isWaiting(delivery: Delivery) {
        return this.isBusy(delivery) || this.isHeldByGate(delivery);
    }

    /**
     * Ends the deliveries past their deadline and starts what is due, at most one per channel. A
     * record that can no longer be read is opened again, as at start.
     */
    private processDue() {
        this.dueTimer = null;
        /* v8 ignore if -- stop() clears the timer, which only a started forwarder arms */
        if (!this.isStarted) {
            return;
        }

        if (!this.record.getState()) {
            if (!this.isOpening) {
                void this.openRecord();
            }
            return;
        }
        const nowMs = Date.now();
        if (this.isPaused()) {
            return;
        }
        const quietMs = nowMs - this.getLastSyncedBatchTime();
        if (quietMs < SETTLE_MS) {
            this.settleWaitSinceMs ??= nowMs;
            const waitedMs = nowMs - this.settleWaitSinceMs;
            if (waitedMs < SETTLE_LIMIT_MS) {
                const delayMs = Math.min(SETTLE_MS - quietMs, SETTLE_LIMIT_MS - waitedMs);
                this.dueTimer = setTimeout(() => this.processDue(), delayMs);
                return;
            }
        }
        this.settleWaitSinceMs = null;

        this.runTimed("due", () => {
            this.scan();
            ledger.purgeFinished(nowMs);
            const due = new Map<string, Delivery[]>();
            for (const delivery of ledger.getOpenDeliveries()) {
                const entry = this.record.getState()?.entries.get(delivery.deliveryKey);
                if (entry?.endedAtMs !== undefined) {
                    this.endIfDecided(delivery, { end: getRecordedEnd(entry) });
                } else if (!this.isBusy(delivery) && delivery.status === "waiting"
                    && delivery.attempts >= MAX_ATTEMPTS) {
                    // Only a last attempt that the process lost leaves a delivery waiting so.
                    this.endIfDecided(delivery, { end: { status: "failed", reason: "timeout" } });
                } else if (!isWithinDeadline(delivery.notificationId, nowMs)) {
                    ledger.finishDelivery(delivery.deliveryKey, "expired", null, nowMs);
                } else if (!this.isWaiting(delivery)
                    && (this.getNextTime(delivery) ?? Infinity) <= nowMs) {
                    due.set(delivery.channelId, [ ...due.get(delivery.channelId) ?? [], delivery ]);
                }
            }
            for (const [ channelId, deliveries ] of due) {
                this.startNext(channelId, deliveries, nowMs);
            }
        });
        void this.recordUnrecordedEnds();
        this.armDueTimer();
    }

    /** Starts the next delivery of a channel that its budget allows. */
    private startNext(channelId: string, deliveries: Delivery[], nowMs: number) {
        const announced = deliveries.filter(({ status }) => status === "announced");
        for (const delivery of announced) {
            void this.announceAgain(delivery);
        }

        const waiting = deliveries.filter(({ status }) => status === "waiting");
        if (waiting.length === 0) {
            return;
        }
        const picked = this.pickNext(channelId, waiting, nowMs);

        if (getChannel(channelId)?.runsOn === "frontend") {
            this.announce(picked, nowMs);
            // The next waiting delivery of the channel is picked at once, within the budget.
            this.armDueTimer();
            return;
        }
        void this.attempt(picked);
    }

    /**
     * The delivery that a channel starts next, of those due, which its limits allow: a retry,
     * which draws nothing from the budget, then a notice of Trilium, then of the producers that
     * draw from the common share the one whose turn comes first, each with its oldest delivery.
     */
    private pickNext(channelId: string, deliveries: Delivery[], nowMs: number) {
        const retry = deliveries.find(({ attempts }) => attempts > 0);
        if (retry) {
            return retry;
        }

        const candidates = deliveries.map((delivery) =>
            ({ delivery, producer: getProducerOf(delivery) }));
        const turnOf = (producer: string) => this.lastShareAt.get(producer) ?? 0;
        const picked = candidates.find(({ producer }) => !drawsFromCommonShare(producer))
            ?? candidates.sort((a, b) => turnOf(a.producer) - turnOf(b.producer))[0];
        const sends = (this.sends.get(channelId) ?? []).filter(({ atMs }) => nowMs - atMs < HOUR);
        sends.push({ atMs: nowMs, producer: picked.producer });
        this.sends.set(channelId, sends);
        this.lastShareAt.set(picked.producer, nowMs);
        return picked.delivery;
    }

    /**
     * Announces a frontend delivery to the tabs, or skips it when no client is connected. Until a
     * tab claims it, it is announced again after 1 and 5 minutes, then every 30 minutes.
     */
    private announce(delivery: Delivery, nowMs: number) {
        const checked = this.checkDelivery(delivery, nowMs);
        if ("hold" in checked) {
            // An announced delivery is announced again once its gate releases it.
            ledger.setNextAnnouncement(delivery.deliveryKey, nowMs);
            return;
        }
        if (!isChecked(checked)) {
            this.endIfDecided(delivery, checked);
            return;
        }
        const userId = getChannelUserId(checked.channel);
        if (this.transport.getClientCount(userId) === 0) {
            ledger.finishDelivery(delivery.deliveryKey, "skipped", "no-client", nowMs);
            return;
        }
        // `attempts` counts the announcements of a frontend delivery.
        const delayMs = RETRY_DELAYS_MS[Math.min(delivery.attempts, RETRY_DELAYS_MS.length - 1)];
        ledger.markAnnounced(delivery.deliveryKey, nowMs + delayMs);
        this.transport.send({
            type: "notification-forward",
            deliveryKey: delivery.deliveryKey,
            channelId: delivery.channelId
        }, userId);
    }

    /**
     * Announces a delivery again after a claim failed on this side: the grants that the failed
     * claims left are released first, and when that fails, the next time is tried instead.
     */
    private async announceAgain(delivery: Delivery) {
        const claimIds = this.failedClaims.get(delivery.deliveryKey) ?? [];
        if (claimIds.length > 0) {
            const result = await this.record.run((draft) => {
                const entry = draft.entries.get(delivery.deliveryKey);
                if (entry) {
                    entry.grants = entry.grants
                        .filter((grant) => !claimIds.includes(grant.claimId));
                }
            });
            if (!result.isWritten) {
                this.runTimed("announce", () => this.scheduleNextAnnouncement(delivery));
                return;
            }
            this.failedClaims.delete(delivery.deliveryKey);
        }
        this.runTimed("announce", () => {
            ledger.setNextAnnouncement(delivery.deliveryKey, null);
            this.announce({ ...delivery, status: "waiting" }, Date.now());
        });
        this.armDueTimer();
    }

    private scheduleAnnouncement(delivery: Delivery, claimId: string) {
        this.failedClaims.set(delivery.deliveryKey,
            [ ...this.failedClaims.get(delivery.deliveryKey) ?? [], claimId ]);
        this.runTimed("announce", () => this.scheduleNextAnnouncement(delivery));
    }

    private scheduleNextAnnouncement(delivery: Delivery) {
        const failures = this.failedClaims.get(delivery.deliveryKey)?.length ?? 1;
        const delayMs = RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1];
        ledger.setNextAnnouncement(delivery.deliveryKey, Date.now() + delayMs);
        this.armDueTimer();
    }

    private async releaseGrant(deliveryKey: string, claimId: string) {
        await this.record.run((draft) => {
            const entry = draft.entries.get(deliveryKey);
            /* v8 ignore else -- an entry stays 48 hours, longer than a delivery can be claimed */
            if (entry) {
                entry.grants = entry.grants.filter((grant) => grant.claimId !== claimId);
            }
        });
    }

    /** The answer of a claim after its grant was written, or `null` when building it failed. */
    private answerClaim(
        delivery: Delivery,
        profileId: string,
        isPublic: boolean
    ): NotificationDeliveryClaimResponse | null {
        const nowMs = Date.now();
        if (this.isPaused()) {
            return { granted: false };
        }
        const checked = this.checkDelivery(delivery, nowMs);
        if (!isChecked(checked) || (checked.isSensitive && !isPublic)) {
            this.endIfDecided(delivery, checked);
            return { granted: false };
        }

        try {
            const { collected } = getCurrentRevision(checked.channel);
            const bundle = collected && getFrontendBundle(collected, "script");
            /* v8 ignore if -- checkChannel() required a revision, so the script was collected */
            if (!bundle) {
                return null;
            }
            const { payload } = buildPayload(checked.notification, delivery.deliveryKey,
                store.getViewContext(nowMs), isPublic);
            ledger.addProfile(delivery.deliveryKey, profileId);
            return {
                granted: true,
                bundle,
                payload,
                attempt: 1,
                channelSettings: checked.channelSettings
            };
        } catch {
            return null;
        }
    }

    /**
     * One attempt of a backend delivery. A public payload reaches the record before it is handed
     * over, the checks run again after each write in the step that starts the send, and the channel
     * takes no other attempt until the send settles. An attempt of an ended lifetime writes
     * nothing, and one of an older generation of its channel touches its delivery alone.
     */
    private async attempt(delivery: Delivery) {
        const { channelId, deliveryKey } = delivery;
        const startedAtMs = Date.now();
        const controller = new AbortController();
        const state: AttemptState = {
            delivery,
            attempt: delivery.attempts + 1,
            run: { lastInvokedAtMs: startedAtMs },
            startedAtMs,
            signal: controller.signal,
            lifetime: this.lifetime,
            generation: getChannelGeneration(channelId),
            isCounted: false,
            isRefused: false
        };
        this.running.set(channelId, { deliveryKey, startedAtMs, run: state.run });
        this.controllers.add(controller);
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
            const send = await this.prepareAttempt(state);
            if (!send) {
                return;
            }

            timer = setTimeout(() => {
                controller.abort();
                if (this.isCurrent(state)) {
                    state.run.lastErrorCode = "timeout";
                    this.runTimed("status", () => this.writeChannelStatus(channelId, state.run));
                }
            }, ATTEMPT_TIMEOUT_MS);
            const outcome = await send.promise.then(
                () => ({ isSent: true, error: undefined }),
                (error: unknown) => ({ isSent: false, error }));
            // A refused handoff is the outcome of the attempt, however the send then settled.
            if (!this.isAlive(state) || state.isRefused) {
                return;
            }
            if (outcome.isSent) {
                await this.recordSent(state, send.isPublic);
            } else {
                this.runTimed("attempt",
                    () => this.endFailedAttempt(state, send.channel, outcome.error));
            }
        } finally {
            if (timer !== null) {
                clearTimeout(timer);
            }
            this.controllers.delete(controller);
            if (this.isAlive(state)) {
                this.running.delete(channelId);
                this.armDueTimer();
            }
        }
    }

    /**
     * Starts the send of an attempt, once the public text reached the record where the payload
     * must carry it alone.
     *
     * @returns the send, or `null` when the attempt ends before one.
     */
    private async prepareAttempt(state: AttemptState): Promise<StartedSend | null> {
        for (let pass = 0; pass < 2; pass++) {
            const step = this.runTimed("attempt", () => this.startAttempt(state));
            if (!step || "done" in step) {
                return null;
            }
            if (!("needsPublic" in step)) {
                return step;
            }
            const { deliveryKey } = state.delivery;
            const written = await this.record.run((draft) => {
                getEntry(draft, deliveryKey, Date.now()).publicAtMs ??= Date.now();
            }, [], () => this.isAlive(state));
            if (!this.isAlive(state)) {
                return null;
            }
            if (!written.isWritten) {
                this.runTimed("attempt", () => this.failAttempt(state, "record"));
                return null;
            }
        }
        return null;
    }

    /**
     * The synchronous step that starts a send: the checks, the payload and the call. Asks for the
     * public fact to be written first when the payload must carry the public text alone and the
     * record does not hold that yet. The attempt is counted here, unless its type reports its
     * handoff.
     */
    private startAttempt(state: AttemptState): { done: true } | { needsPublic: true } | StartedSend {
        const { delivery } = state;
        const nowMs = Date.now();
        if (this.isPaused() || !this.record.getState()) {
            return { done: true };
        }
        const checked = this.checkDelivery(delivery, nowMs);
        if (!isChecked(checked)) {
            this.endIfDecided(delivery, checked);
            return { done: true };
        }

        const entry = this.record.getState()?.entries.get(delivery.deliveryKey);
        const isPublic = entry?.publicAtMs !== undefined;
        if (checked.isSensitive && !isPublic) {
            return { needsPublic: true };
        }

        const { payload } = buildPayload(checked.notification, delivery.deliveryKey,
            store.getViewContext(nowMs), isPublic);
        const reportsHandoff = !!checked.channel.type?.reportsHandoff;
        if (!reportsHandoff) {
            this.countAttempt(state);
        }
        const promise = this.startSend(checked.channel, checked.template, payload, {
            key: delivery.deliveryKey,
            attempt: state.attempt,
            signal: state.signal,
            generation: state.generation,
            startHandoff: () => {
                if (reportsHandoff) {
                    this.takeHandoff(state, isPublic);
                }
            }
        }, checked.channelSettings);
        return { promise, channel: checked.channel, isPublic };
    }

    /**
     * The handoff of a type that reports it, in one synchronous step: the checks of the start
     * run again, and the attempt is counted with the time that a retry gets. A refused handoff
     * counts nothing: the delivery ends, waits or is due again by the check that refused it.
     *
     * @throws ChannelHandoffRefusal
     */
    private takeHandoff(state: AttemptState, isPublic: boolean) {
        if (state.isCounted) {
            return;
        }
        if (!state.isRefused && this.isAlive(state)) {
            const isPassed = this.runTimed("handoff", () => this.passHandoff(state, isPublic));
            if (isPassed) {
                return;
            }
            if (isPassed === undefined) {
                // The count could not be written.
                this.holdChannel(state.delivery.channelId, DEFERRED_HOLD_MIN_MS);
            }
        }
        state.isRefused = true;
        throw new ChannelHandoffRefusal();
    }

    /** The checks of a handoff, then the count of its attempt. Returns whether it counted. */
    private passHandoff(state: AttemptState, isPublic: boolean) {
        const { delivery } = state;
        if (this.isPaused() || !this.record.getState()) {
            return false;
        }
        const checked = this.checkDelivery(delivery, Date.now());
        if (!isChecked(checked)) {
            this.endIfDecided(delivery, checked);
            return false;
        }
        // Changed settings, or a notification that needs its public text now: due again at once.
        if (getChannelGeneration(delivery.channelId) !== state.generation
            || (checked.isSensitive && !isPublic)) {
            return false;
        }
        this.countAttempt(state);
        return true;
    }

    /** Counts an attempt before it can reach the receiver, with the time that a retry gets. */
    private countAttempt(state: AttemptState) {
        const delayMs = RETRY_DELAYS_MS[state.attempt - 1];
        ledger.recordAttempt(state.delivery.deliveryKey, state.attempt,
            delayMs === undefined ? null : Date.now() + delayMs, null);
        state.isCounted = true;
    }

    /**
     * Ends an attempt whose send failed. A deferred one that was not counted writes nothing to
     * its delivery and holds its channel; any other counts. Only an attempt of the current
     * generation holds its channel and changes its notices and last error.
     */
    private endFailedAttempt(state: AttemptState, channel: Channel, error: unknown) {
        const { channelId } = state.delivery;
        const code = toErrorCode(error, channel, state.signal);
        const details = error instanceof ChannelSendError ? error.details : {};
        const isCurrent = this.isCurrent(state);
        if (details.isDeferred && !state.isCounted) {
            if (isCurrent) {
                completeRun(state, code, details);
                this.holdChannel(channelId,
                    Math.max(details.retryAfterMs ?? 0, DEFERRED_HOLD_MIN_MS));
                this.writeChannelStatus(channelId, state.run);
                this.noteTry(channelId, code);
            }
            return;
        }

        this.failAttempt(state, code, details);
        if (isCurrent) {
            if (details.retryAfterMs !== undefined) {
                this.holdChannel(channelId, details.retryAfterMs);
            }
            this.noteTry(channelId, code);
        }
    }

    /** Holds the attempts of a channel for a time, an hour at most. */
    private holdChannel(channelId: string, durationMs: number) {
        this.heldUntil.set(channelId, Date.now() + Math.min(durationMs, RETRY_AFTER_MAX_MS));
    }

    private isAlive(state: AttemptState) {
        return this.lifetime === state.lifetime;
    }

    /** Whether the attempt's lifetime is current, and its channel in the generation it began in. */
    private isCurrent(state: AttemptState) {
        return this.isAlive(state)
            && getChannelGeneration(state.delivery.channelId) === state.generation;
    }

    /** Starts the send of a channel: a built-in type's, or the bundle of a backend script. */
    private startSend(
        channel: Channel,
        template: string | undefined,
        payload: NotificationChannelPayload,
        delivery: ChannelDelivery,
        channelSettings: Record<string, string>
    ): Promise<unknown> {
        if (channel.type) {
            return channel.type.send({ channelId: channel.channelId, template, payload, delivery });
        }

        const current = getCurrentRevision(channel);
        /* v8 ignore if -- checkChannel() required a revision, so the script was collected */
        if (!current.collected) {
            return Promise.reject(new ChannelSendError("policy"));
        }
        const bundle = getBackendBundle(current.collected);
        const { key, attempt, signal } = delivery;
        try {
            const result: unknown = cls.initAsSystem(() => runBundle(bundle, {
                notification: payload,
                delivery: { key, attempt, signal },
                channelSettings
            }));
            return Promise.resolve(result).catch((e: unknown) => {
                throw new ScriptFailure(e);
            });
        } catch (e) {
            return Promise.reject(new ScriptFailure(e));
        }
    }

    /**
     * The checks before every attempt and every grant. A delivery whose end the record has ends
     * with that end, before any other rule. A delivery ends when its generation is
     * erased or past its deadline, when its channel no longer has the recorded activation,
     * revision, address and template or the record does not hold that activation as live, when
     * the policy of the runtime does not let the channel run, when a mark came before its first
     * attempt, and when it is sensitive and the channel sends nothing about protected notes. It
     * waits while the address of its channel is unknown, and while the gate of its producer holds
     * it.
     */
    private checkDelivery(delivery: Delivery, nowMs: number): DeliveryCheck {
        const entry = this.record.getState()?.entries.get(delivery.deliveryKey);
        if (entry?.endedAtMs !== undefined) {
            return { end: getRecordedEnd(entry) };
        }
        const notification = store.getNotification(delivery.notificationId);
        if (!notification || !isShownRow(notification, store.getViewContext(nowMs))) {
            return { end: { status: "skipped", reason: "erased" } };
        }
        if (!isWithinDeadline(delivery.notificationId, nowMs)) {
            return { end: { status: "expired" } };
        }
        if (this.isHeld(notification)) {
            return { hold: true };
        }

        const channel = getChannel(delivery.channelId);
        const activation = channel ? getActivation(channel.channelId) : null;
        if (!channel || !activation || activation.activationId !== delivery.activationId
            || !isForwardedBy(channel, notification.userId)
            || isRevoked(delivery.activationId)
            || !this.record.isLive(channel.channelId, delivery.activationId)) {
            return { end: { status: "skipped", reason: "disabled" } };
        }
        const check = this.checkChannel(channel, activation, delivery);
        if ("end" in check || "wait" in check) {
            return check;
        }

        const held = getHeldSettings(channel.channelId);
        if (delivery.attempts === 0 && delivery.graceTime > 0
            && (store.hasMark(notification.notificationId, "seen")
                || store.hasMark(notification.notificationId, "read"))) {
            return { end: { status: "skipped", reason: "marked" } };
        }
        const isSensitive = entry?.publicAtMs !== undefined
            || isNotificationSensitive(notification, nowMs);
        if (isSensitive && held?.settings.protectedNotes !== "public") {
            return { end: { status: "skipped", reason: "protected" } };
        }
        return {
            notification,
            channel,
            isSensitive,
            template: check.template,
            channelSettings: getChannelSettings(activation)
        };
    }

    /**
     * The checks of a channel's revision, address, template and policy. A delivery of a backend
     * channel runs only on the forwarding instance, and a test send (`delivery` is `null`)
     * anywhere. While the address of a built-in channel is unknown, its deliveries wait.
     */
    private checkChannel(
        channel: Channel,
        activation: ActivationRecord,
        delivery: { revision: string; configurationId: string | null } | null
    ): { template: string | undefined } | { end: ChannelEnd } | { wait: true } {
        const isForwardedElsewhere = delivery !== null && channel.runsOn === "backend"
            && !isForwardingInstance();
        if (getChannelsOff() || isForwardedElsewhere) {
            return { end: { status: "failed", reason: "policy" } };
        }

        const revision = getCurrentRevision(channel).revision;
        const expectedRevision = delivery?.revision ?? activation.revision;
        if (revision === null || revision !== expectedRevision
            || revision !== activation.revision) {
            return { end: { status: "skipped", reason: "changed" } };
        }

        if (channel.kind === "built-in") {
            const type = channel.type;
            if (!type || !type.isAvailable()) {
                return { end: { status: "failed", reason: "policy" } };
            }
            const address = type.getAddressState(channel.channelId);
            if (address === "unknown") {
                return { wait: true };
            }
            const configurationId = delivery?.configurationId
                ?? channel.definition?.configurationId ?? null;
            if (!address || address.configurationId !== configurationId) {
                return { end: { status: "skipped", reason: "address" } };
            }
            const template = channel.definition?.config.template;
            if (hashTemplate(template) !== address.templateHash) {
                return { end: { status: "skipped", reason: "template" } };
            }
            return { template };
        }

        if (channel.runsOn === "backend" && !isScriptingEnabled()) {
            return { end: { status: "failed", reason: "policy" } };
        }
        return { template: undefined };
    }

    /**
     * The checks of a test send, which has no delivery of the ledger. While the address is
     * unknown, a test ends as `secret`.
     */
    private checkTest(channelId: string): CheckedTest | { end: TestCode } {
        const channel = getChannel(channelId);
        const activation = channel ? getActivation(channelId) : null;
        if (!channel || !activation || activation.activationId === null
            || isRevoked(activation.activationId)) {
            return { end: "disabled" };
        }
        const check = this.checkChannel(channel, activation, null);
        if ("wait" in check) {
            return { end: "secret" };
        }
        if ("end" in check) {
            return { end: check.end.reason };
        }
        return {
            channel,
            template: check.template,
            channelSettings: getChannelSettings(activation)
        };
    }

    /**
     * The checks of the handoff of a test: those of its start, and the address that it began
     * with.
     *
     * @returns the code that refuses the handoff, or `null` to go on.
     */
    private checkTestHandoff(
        channelId: string,
        configurationId: string | null,
        lifetime: number
    ): TestCode | null {
        if (this.lifetime !== lifetime) {
            return "timeout";
        }
        const checked = this.runTimed("test", () => this.checkTest(channelId));
        if (!checked) {
            return "disabled";
        }
        if ("end" in checked) {
            return checked.end;
        }
        return getConfigurationIdOf(checked.channel) === configurationId ? null : "address";
    }

    /**
     * Ends a delivery whose checks decided its end, or holds its channel while its address is
     * unknown, until a read of the address. A delivery that its gate holds waits alone.
     */
    private endIfDecided(delivery: Delivery, checked: DeliveryCheck | undefined) {
        if (!checked || isChecked(checked) || "hold" in checked) {
            return;
        }
        if ("wait" in checked) {
            this.holdChannel(delivery.channelId, UNKNOWN_ADDRESS_HOLD_MS);
            return;
        }
        finishWithEnd(delivery.deliveryKey, checked.end, Date.now());
        if (getChannel(delivery.channelId)?.runsOn === "backend") {
            this.writeChannelStatus(delivery.channelId);
        }
    }

    /**
     * Counts a failed attempt: a retry waits 1, 5 or 30 minutes; the fourth failure, a permanent
     * one and `policy` end the delivery. The status takes the run in the current generation only.
     */
    private failAttempt(
        state: AttemptState,
        code: NotificationDeliveryErrorCode,
        details: ChannelSendError["details"] = {}
    ) {
        const { delivery, attempt, run } = state;
        const nowMs = Date.now();
        completeRun(state, code, details);
        const isFinal = code === "policy" || !!details.isPermanent;
        const delayMs = isFinal ? undefined : RETRY_DELAYS_MS[attempt - 1];
        if (delayMs === undefined || !isWithinDeadline(delivery.notificationId, nowMs + delayMs)) {
            ledger.recordAttempt(delivery.deliveryKey, attempt, null, code);
            ledger.finishDelivery(delivery.deliveryKey, "failed", code, nowMs);
        } else {
            ledger.recordAttempt(delivery.deliveryKey, attempt, nowMs + delayMs, code);
        }
        state.isCounted = true;
        this.writeChannelStatus(delivery.channelId, this.isCurrent(state) ? run : undefined);
    }

    /**
     * Ends a sent delivery: the record first, then the ledger. When the record is not written, this
     * process keeps the end in memory and sends the delivery no more. A step of an ended lifetime
     * writes nothing, but a write that began before the stop finishes.
     */
    private async recordSent(state: AttemptState, isPublic: boolean) {
        const delivery = { ...state.delivery, isPublicOnly: isPublic };
        completeRun(state, undefined);
        const nowMs = Date.now();
        const result = await this.record.run((draft) => {
            const entry = getEntry(draft, delivery.deliveryKey, nowMs);
            entry.endedAtMs ??= nowMs;
            entry.endedAs ??= "sent";
        }, [], () => this.isAlive(state));
        if (!this.isAlive(state)) {
            return;
        }
        if (!result.isWritten) {
            this.unrecordedEnds.set(delivery.deliveryKey, delivery);
            return;
        }
        const isCurrent = this.isCurrent(state);
        this.runTimed("sent", () => {
            this.finishSent(delivery, isCurrent ? state.run : undefined);
            if (isCurrent) {
                this.noteTry(delivery.channelId, null);
            }
        });
    }

    private finishSent(delivery: Delivery, run?: ChannelRun) {
        const nowMs = Date.now();
        if (delivery.isPublicOnly) {
            ledger.markPublicOnly(delivery.deliveryKey);
        }
        ledger.finishDelivery(delivery.deliveryKey, "sent", null, nowMs);
        this.unrecordedEnds.delete(delivery.deliveryKey);
        this.writeChannelStatus(delivery.channelId, run);
    }

    /** Writes the ends that the record does not hold yet, before the channel's next attempt. */
    private async recordUnrecordedEnds() {
        const lifetime = this.lifetime;
        for (const delivery of [ ...this.unrecordedEnds.values() ]) {
            const result = await this.record.run((draft) => {
                const entry = getEntry(draft, delivery.deliveryKey, Date.now());
                entry.endedAtMs ??= Date.now();
                entry.endedAs ??= "sent";
            }, [], () => this.lifetime === lifetime);
            if (this.lifetime !== lifetime) {
                return;
            }
            if (result.isWritten) {
                this.runTimed("sent", () => this.finishSent(delivery));
            }
        }
    }

    /** Writes the status of a channel. The forwarding instance only. */
    private writeChannelStatus(channelId: string, run?: ChannelRun) {
        if (!isForwardingInstance() || !getChannel(channelId)) {
            return;
        }
        if (run) {
            this.runs.set(channelId, { ...this.runs.get(channelId), ...run });
        }

        const last = this.runs.get(channelId) ?? {};
        const activationId = getActivation(channelId)?.activationId ?? null;
        const recordState = this.record.getState();
        const stored = getStatus(channelId);
        const status: NotificationChannelStatus = {
            counts: {
                ...ledger.countDeliveries(channelId),
                waitingForBudget: this.getWaitingForBudget(channelId)
            },
            runsBackendScripts: isScriptingEnabled(),
            recordHoldsActivation: activationId !== null
                && this.record.isLive(channelId, activationId),
            recordSequence: recordState ? getHighestRecordSequence(recordState) : 0
        };
        if (last.lastInvokedAtMs !== undefined) {
            status.lastInvokedAt = formatUtcDateTime(last.lastInvokedAtMs);
        }
        if (last.lastCompletedAtMs !== undefined) {
            status.lastCompletedAt = formatUtcDateTime(last.lastCompletedAtMs);
        }
        if (last.durationMs !== undefined) {
            status.durationMs = last.durationMs;
        }
        if (last.lastErrorCode) {
            status.lastErrorCode = last.lastErrorCode;
        }
        if (last.lastHttpStatus !== undefined) {
            status.lastHttpStatus = last.lastHttpStatus;
        }
        if (last.lastSmtpStatus !== undefined) {
            status.lastSmtpStatus = last.lastSmtpStatus;
        }
        const runningSince = this.getRunningSince(channelId);
        if (runningSince !== null) {
            status.runningSince = formatUtcDateTime(runningSince);
        }
        const address = getChannel(channelId)?.type?.getAddressState(channelId);
        // While the address is unknown, the status keeps the time that it last showed.
        const addressChangedAt = address === "unknown"
            ? stored?.addressChangedAt
            : address?.changedAt;
        if (addressChangedAt !== undefined) {
            status.addressChangedAt = addressChangedAt;
        }

        if (JSON.stringify(stored) !== JSON.stringify(status)) {
            getSql().transactional(() => writeStatus(channelId, status));
        }
    }

    /**
     * Brings the `channel` record of a built-in channel into line with the address that this
     * instance holds: its configuration ID follows the host's file. The forwarding instance only.
     * A record stays as it is while the address is unknown.
     */
    private reconcileAddress(channelId: string) {
        const channel = getChannel(channelId);
        if (!isForwardingInstance() || !channel?.definition || !channel.type) {
            return;
        }
        const address = channel.type.getAddressState(channelId);
        if (address === "unknown") {
            return;
        }
        const configurationId = address?.configurationId;
        if (channel.definition.configurationId === configurationId) {
            return;
        }

        const definition = { ...channel.definition };
        if (configurationId === undefined) {
            delete definition.configurationId;
        } else {
            definition.configurationId = configurationId;
        }
        getSql().transactional(() => writeDefinition(channelId, definition));
    }

    private afterSwitch(channelId: string) {
        this.endFailures(channelId);
        this.runTimed("switch", () => {
            this.writeRecordSequence(channelId);
            this.scan();
        });
        this.scheduleChecks();
        this.armPendingRetry();
    }

    /**
     * Runs the checks of every channel a moment after a change, and after a change of a channel
     * record writes the record, which then holds the new high-water mark. The types of deleted
     * channels forget them, on every instance.
     */
    private scheduleChecks() {
        if (!this.isStarted || this.checkTimer !== null) {
            return;
        }
        this.checkTimer = setTimeout(() => {
            this.checkTimer = null;
            this.runTimed("checks", () => this.checkChannels());
            this.runTimed("forget", () => this.forgetDeletedChannels());
            if (this.isMarkDue) {
                this.isMarkDue = false;
                void this.record.run(() => undefined);
            }
        }, CHECK_DELAY_MS);
    }

    /** Calls `forget()` of the type of each deleted built-in channel, once a lifetime. */
    private forgetDeletedChannels() {
        for (const { channelId, content } of getRecords("channel")) {
            if (!content.isDeleted || this.forgotten.has(channelId)) {
                continue;
            }
            this.forgotten.add(channelId);
            getChannelType(content.type)?.forget?.(channelId);
        }
    }

    /**
     * Retries a pending switching every minute until a write carries it, then scans for the
     * deliveries that a channel enabled meanwhile owes.
     */
    private armPendingRetry() {
        if (!this.record.hasPending() || this.recordTimer !== null || !this.isStarted) {
            return;
        }
        this.recordTimer = setTimeout(async () => {
            this.recordTimer = null;
            if (this.record.hasPending()) {
                await this.record.run(() => undefined);
            }
            if (this.record.hasPending()) {
                this.armPendingRetry();
            } else {
                this.runTimed("scan", () => this.scan());
            }
        }, RECORD_RETRY_MS);
    }

    /**
     * Raises or dismisses the notice of each channel that stops: one changed since it was enabled,
     * one whose activation the record does not hold, a backend one that cannot run with backend
     * scripting off, and a built-in one without an address. Raises the notice of one that fails.
     * The forwarding instance only.
     */
    private checkChannels() {
        if (!isForwardingInstance() || getChannelsOff()) {
            return;
        }

        for (const channel of getChannels()) {
            const { channelId } = channel;
            const activation = getActivation(channelId);
            const activationId = activation?.activationId ?? null;
            const isLive = activation !== null && activationId !== null && !isRevoked(activationId);
            if (!isLive || !activation) {
                for (const cause of STOPPED_CAUSES) {
                    this.dismissNotice(getChannelNoticeId(channelId, cause));
                }
                continue;
            }

            const revision = getCurrentRevision(channel).revision;
            this.toggleNotice(channel, "changed", revision !== activation.revision);
            const isRecordMissing = !!this.record.getState() && !this.record.isPending(channelId)
                && !this.record.isLive(channelId, activationId);
            this.toggleNotice(channel, "record", isRecordMissing);
            if (isRecordMissing) {
                this.writeRecordSequence(channelId);
            }
            this.toggleNotice(channel, "scripting",
                channel.kind === "script" && channel.runsOn === "backend" && !isScriptingEnabled());
            this.checkAddressNotice(channel);
            this.refreshFailing(channelId, false);
            this.dismissNotice(getChannelNoticeId(channelId, "disabled"));
        }
    }

    /**
     * The notice of an enabled built-in channel whose type runs here and that has no address
     * here. It stays as it is while the address is unknown: a locked keyring has its own.
     */
    private checkAddressNotice(channel: Channel) {
        const { type } = channel;
        if (channel.kind !== "built-in" || !type?.isAvailable()) {
            this.dismissNotice(getChannelNoticeId(channel.channelId, "address"));
            return;
        }
        const address = type.getAddressState(channel.channelId);
        if (address !== "unknown") {
            this.toggleNotice(channel, "address", address === null);
        }
    }

    /**
     * Notes how a try of a channel ended, for the notice `failing`: a sent delivery ends the run
     * of failures, and a failure starts one or adds to it.
     */
    private noteTry(channelId: string, code: NotificationDeliveryErrorCode | null) {
        if (code === null) {
            this.endFailures(channelId);
            return;
        }
        const run = this.failures.get(channelId) ?? { sinceMs: Date.now(), isAtOnce: false };
        run.isAtOnce ||= FAILING_CODES.has(code);
        this.failures.set(channelId, run);
        if (!run.isAtOnce && !this.failingTimers.has(channelId)) {
            const delayMs = Math.max(0, run.sinceMs + FAILING_AFTER_MS - Date.now());
            this.failingTimers.set(channelId, setTimeout(() => {
                this.failingTimers.delete(channelId);
                this.runTimed("notice", () => this.refreshFailing(channelId, false));
            }, delayMs));
        }
        this.refreshFailing(channelId, false);
    }

    /** Ends the run of failures of a channel, and the notice `failing` unless its type has one. */
    private endFailures(channelId: string) {
        this.failures.delete(channelId);
        const timer = this.failingTimers.get(channelId);
        if (timer !== undefined) {
            clearTimeout(timer);
            this.failingTimers.delete(channelId);
        }
        this.refreshFailing(channelId, true);
    }

    /**
     * Raises the notice `failing` of an enabled channel that fails: an `auth` or `tls` failure, a
     * problem that its type reports, or failed tries for an hour. With `isEnded`, dismisses it
     * otherwise. The forwarding instance only.
     */
    private refreshFailing(channelId: string, isEnded: boolean) {
        const run = this.failures.get(channelId);
        const isLong = !!run && Date.now() - run.sinceMs >= FAILING_AFTER_MS;
        const problem = getChannel(channelId)?.type?.getProblem?.(channelId) ?? null;
        const isFailing = !!run?.isAtOnce || isLong || problem !== null;
        const isEnabled = getLiveActivationId(channelId) !== null;
        if (isFailing && isEnabled && isForwardingInstance() && !getChannelsOff()) {
            this.raiseChannelNotice(channelId, "failing");
        } else if (isEnded || !isEnabled) {
            this.dismissNotice(getChannelNoticeId(channelId, "failing"));
        }
    }

    private toggleNotice(channel: Channel, cause: ChannelNoticeCause, isOn: boolean) {
        if (isOn) {
            this.raiseChannelNotice(channel.channelId, cause);
        } else {
            this.dismissNotice(getChannelNoticeId(channel.channelId, cause));
        }
    }

    private raiseChannelNotice(channelId: string, cause: ChannelNoticeCause) {
        const channel = getChannel(channelId);
        const link = channel?.kind === "script" ? `#root/${channelId}` : SETTINGS_LINK;
        const title = cause === "failing"
            ? t("notifications.channel-failing-title")
            : t("notifications.channel-stopped-title");
        // Through `link`, a protected channel note makes the notice sensitive, which seals its text.
        const description = t(`notifications.channel-${cause}-description`,
            { title: channel?.title ?? channelId });
        this.raiseNotice({
            id: getChannelNoticeId(channelId, cause),
            recipientId: channel ? getChannelUserId(channel) : null,
            title, description, link
        });
    }

    /**
     * Raises the notice that the destination of a channel was replaced, with the channel's title:
     * once for each replacement, while no earlier one is shown, and once an hour at most.
     */
    private raiseReplacedNotice(channel: Channel) {
        const id = getChannelNoticeId(channel.channelId, "replaced");
        const newestMs = this.notices.getNewestTime(id);
        if (this.notices.isShown(id)
            || (newestMs !== null && Date.now() - newestMs < NOTICE_INTERVAL_MS)) {
            return;
        }
        this.notices.raise({
            id,
            recipientId: getChannelUserId(channel),
            title: t("notifications.channel-replaced-title"),
            description: t("notifications.channel-replaced-description", { title: channel.title }),
            link: SETTINGS_LINK,
            category: "security"
        });
    }

    /** Raises a notice about the forwarding of the instance, for the admins. */
    private raiseInstanceNotice(cause: "paused" | "record") {
        this.raiseNotice({
            id: getInstanceNoticeId(cause),
            recipientId: null,
            title: t(`notifications.forwarding-${cause}-title`),
            description: t(`notifications.forwarding-${cause}-description`),
            link: SETTINGS_LINK
        });
    }

    /**
     * Raises a notice once while its cause lasts, and a new generation of it once an hour at most.
     */
    private raiseNotice(notice: ChannelNotice) {
        const { id } = notice;
        if (this.raisedNotices.has(id) || this.notices.isShown(id)) {
            this.raisedNotices.add(id);
            return;
        }
        const newestMs = this.notices.getNewestTime(id);
        if (newestMs !== null && Date.now() - newestMs < NOTICE_INTERVAL_MS) {
            return;
        }
        this.raisedNotices.add(id);
        this.notices.raise(notice);
    }

    private dismissNotice(id: string) {
        this.raisedNotices.delete(id);
        if (this.notices.isShown(id)) {
            this.notices.dismiss(id);
        }
    }

    /** The sequence of a new switching: one above the highest that this instance knows. */
    private getNextSequence() {
        const state = this.record.getState();
        const fromRecord = state ? getHighestRecordSequence(state) : 0;
        const next = Math.max(getHighestSequence(), fromRecord) + 1;
        if (!Number.isSafeInteger(next)) {
            throw new NotificationError("invalid-input");
        }
        return next;
    }

    /** @throws NotificationError `rate-limit` once `limit` calls of the key fell in the window. */
    private checkRate(key: string, limit: number, windowMs: number) {
        const nowMs = Date.now();
        const times = (this.rates.get(key) ?? []).filter((timeMs) => nowMs - timeMs < windowMs);
        if (times.length >= limit) {
            this.rates.set(key, times);
            throw new NotificationError("rate-limit");
        }
        times.push(nowMs);
        this.rates.set(key, times);
    }

    /** Runs a listener, which logs its error by a code. */
    private runListener(fn: () => void) {
        try {
            fn();
        } catch (e) {
            const code = getNotificationErrorCode(e);
            getLog().error(`A listener of the notification channels failed: ${code}.`);
        }
    }

    /** Runs work in a CLS context, and logs its error by a code. */
    private runTimed<T>(task: string, fn: () => T): T | undefined {
        try {
            return cls.initAsSystem(fn);
        } catch (e) {
            const code = getNotificationErrorCode(e);
            getLog().error(`Notification channel task ${task} failed: ${code}.`);
            return undefined;
        }
    }

}

/** A send that started, with its channel and whether its payload carries the public text alone. */
interface StartedSend {
    promise: Promise<unknown>;
    channel: Channel;
    isPublic: boolean;
}

/** One attempt of a backend delivery, as its steps share it. */
interface AttemptState {
    delivery: Delivery;
    /** 1 for the first attempt. */
    attempt: number;
    run: ChannelRun;
    startedAtMs: number;
    signal: AbortSignal;
    /** The lifetime of the start that the attempt began in. */
    lifetime: number;
    /** The generation of the channel that the attempt began in. */
    generation: number;
    /** Whether the ledger counts the attempt: from its start, its handoff or its failure. */
    isCounted: boolean;
    /** Whether the handoff was refused, which decided the outcome of the attempt. */
    isRefused: boolean;
}

/** A channel that runs on this instance, with its live activation and grace time. */
interface ActiveChannel {
    channel: Channel;
    activation: ActivationRecord;
    /** The ID of `activation`, which an active channel always has. */
    activationId: string;
    graceTime: number;
}

/** Why a channel cannot take an attempt. */
type ChannelEnd =
    | { status: "skipped"; reason: NotificationDeliverySkipReason }
    | { status: "failed"; reason: NotificationDeliveryErrorCode };

type ChannelNoticeCause =
    "disabled" | "changed" | "record" | "scripting" | "address" | "failing" | "replaced";

/** The notices that end with the enabling of a channel. */
const STOPPED_CAUSES = [ "changed", "record", "scripting", "address", "failing" ] as const;

/** The entities whose change can change a channel's bundle, records or address. */
const CHECKED_ENTITIES = new Set([
    "notes", "attributes", "branches", "blobs", "notification_channel_records"
]);

/** The error of a script channel, which the forwarder records as `script-error`. */
class ScriptFailure extends Error {

    constructor(readonly error: unknown) {
        super(error instanceof Error ? error.message : String(error));
        this.name = "ScriptFailure";
    }

}

/** What the batch carries for the record. */
interface BatchPlan {
    switchings: Switching[];
    seen: { channelId: string; sequence: number }[];
    revocations: string[];
    ended: string[];
}

/**
 * What a batch of sync will commit of the channels: each `activation` row that wins by the
 * comparison of `updateNormalEntity()` at `nowMs`, of a channel that the database holds or the
 * batch brings; the sequences of those that lose; the revocations; the channels whose deletion
 * wins by the same comparison; and, for a channel that arrives, the activation that the database
 * holds for it.
 */
function planBatch(entityChanges: EntityChangeRecord[], nowMs: number): BatchPlan {
    const plan: BatchPlan = { switchings: [], seen: [], revocations: [], ended: [] };
    const now = formatUtcDateTime(nowMs);
    const activations = new Map<string, ActivationRecord>();
    const arrivingChannels = new Set<string>();
    const deletedChannels = new Set<string>();
    const batchRevocations = new Set<string>();

    for (const { entityChange, entity } of entityChanges) {
        if (entityChange.entityName === "attributes" && entity && !entityChange.isErased) {
            const row = entity as {
                noteId?: string; name?: string; type?: string; isDeleted?: number;
            };
            if (row.type === "label" && row.name === "notificationChannel" && row.noteId) {
                if (!row.isDeleted) {
                    arrivingChannels.add(row.noteId);
                } else if (isChangeTaken(entityChange, now)) {
                    deletedChannels.add(row.noteId);
                }
            }
            continue;
        }
        if (entityChange.entityName !== "notification_channel_records" || !entity
            || entityChange.isErased || checkChannelRecordRow(entity) !== null) {
            continue;
        }

        const row = entity as { channelId: string; kind: string; content: string };
        if (row.kind === "revocation") {
            const content = parseChannelRecord("revocation", row.content);
            /* v8 ignore else -- checkChannelRecordRow() skipped a row whose content fails */
            if (content) {
                batchRevocations.add(content.activationId);
            }
        } else if (row.kind === "channel") {
            const content = parseChannelRecord("channel", row.content);
            if (content?.isDeleted && isChangeTaken(entityChange, now)) {
                deletedChannels.add(row.channelId);
            } else if (content && !content.isDeleted) {
                arrivingChannels.add(row.channelId);
            }
        } else if (row.kind === "activation") {
            const content = parseChannelRecord("activation", row.content);
            /* v8 ignore if -- checkChannelRecordRow() skipped a row whose content fails */
            if (!content) {
                continue;
            }
            if (isChangeTaken(entityChange, now)) {
                activations.set(row.channelId, content);
            } else {
                plan.seen.push({ channelId: row.channelId, sequence: content.sequence });
            }
        }
    }

    plan.revocations = [ ...batchRevocations ];
    plan.ended = [ ...deletedChannels ];
    for (const [ channelId, content ] of activations) {
        const isHeld = isChannelHeld(channelId) || arrivingChannels.has(channelId);
        if (deletedChannels.has(channelId) || !isHeld) {
            continue;
        }
        const isActivationRevoked = content.activationId !== null
            && (batchRevocations.has(content.activationId) || isRevoked(content.activationId));
        plan.switchings.push(toSwitching(channelId, content, isActivationRevoked));
    }
    for (const channelId of arrivingChannels) {
        const stored = activations.has(channelId) ? null : getActivation(channelId);
        if (stored && !deletedChannels.has(channelId)) {
            const isActivationRevoked = stored.activationId !== null
                && (batchRevocations.has(stored.activationId) || isRevoked(stored.activationId));
            plan.switchings.push(toSwitching(channelId, stored, isActivationRevoked));
        }
    }
    return plan;
}

/** Whether `updateNormalEntity()` applies an incoming change: it is new here and wins by date. */
function isChangeTaken(entityChange: EntityChangeRecord["entityChange"], now: string) {
    const localEC = getSql().getRowOrNull<{ utcDateChanged: string }>(
        /*sql*/`SELECT utcDateChanged FROM entity_changes WHERE entityName = ? AND entityId = ?`,
        [ entityChange.entityName, entityChange.entityId ]);
    const isAlreadyApplied = !!entityChange.changeId && !!getSql().getValue(
        "SELECT 1 FROM entity_changes WHERE changeId = ?", [ entityChange.changeId ]);
    return !isAlreadyApplied && isIncomingChangeTaken(localEC, entityChange, now);
}

function toSwitching(
    channelId: string,
    content: ActivationRecord,
    isActivationRevoked: boolean
): Switching {
    return {
        channelId,
        activationId: content.activationId,
        sequence: content.sequence,
        isRevoked: isActivationRevoked
    };
}

/** Whether the database holds an activation or a delivery, so that a missing record is a move. */
function holdsDeliveryState() {
    return getRecords("activation").some(({ content }) => content.activationId !== null)
        || ledger.hasAnyDelivery();
}

function isWithinDeadline(notificationId: string, nowMs: number) {
    return nowMs - getTimeOfNotificationId(notificationId) < NOTIFICATION_DELIVERY_DEADLINE_MS;
}

/**
 * Whether channels forward a generation: one of level `high`, or a persistent one of the category
 * `reminder` at any level. The standard entries and notices of that category are not forwarded.
 */
function isForwarded(
    notification: Pick<BNotification, "attentionLevel" | "category" | "type">
) {
    return notification.attentionLevel === "high"
        || (notification.category === "reminder" && notification.type === "persistent");
}

/** The producer of a delivery's generation, `client` for one that is no longer stored. */
function getProducerOf(delivery: Delivery) {
    return store.getNotification(delivery.notificationId)?.producer ?? "client";
}

/**
 * Whether a producer draws from the common share of a channel: one that is not built in, and
 * reminders, whose cards come from labels that a writer without the grant can date.
 */
function drawsFromCommonShare(producer: string) {
    return !isBuiltInNotificationProducer(producer) || producer === REMINDER_PRODUCER_NAME;
}

/** When a limit has a free send again, from the sends of the hour in their order. */
function getFreeAt(sends: { atMs: number }[], limit: number) {
    return sends.length < limit ? 0 : sends[sends.length - limit].atMs + HOUR;
}

function isNotificationSensitive(notification: BNotification, nowMs: number) {
    return buildPayload(notification, "", store.getViewContext(nowMs), false).isSensitive;
}

/** The owned labels of the channel note, as the activation holds them. */
function getChannelSettings(activation: ActivationRecord) {
    const settings: Record<string, string> = {};
    for (const { type, name, value } of activation.ownedAttributes ?? []) {
        if (type === "label" && name !== "notificationChannel" && !Object.hasOwn(settings, name)) {
            settings[name] = value;
        }
    }
    return settings;
}

function toErrorCode(
    e: unknown,
    channel: Channel,
    signal: AbortSignal
): NotificationDeliveryErrorCode {
    if (signal.aborted) {
        return "timeout";
    }
    if (e instanceof ChannelSendError) {
        return e.code;
    }
    return channel.kind === "script" ? "script-error" : "network";
}

/** Whether the checks of a delivery let it go on. */
function isChecked(check: DeliveryCheck): check is CheckedAttempt {
    return !("end" in check) && !("wait" in check) && !("hold" in check);
}

/** The end that the record holds of a delivery: sent, or skipped when forwarding resumed. */
function getRecordedEnd(entry: DeliveryEntry): DeliveryEnd {
    return entry.endedAs === "skipped"
        ? { status: "skipped", reason: "resume" }
        : { status: "sent", isPublic: entry.publicAtMs !== undefined };
}

/** Ends a delivery in the ledger. */
function finishWithEnd(deliveryKey: string, end: DeliveryEnd, nowMs: number) {
    if (end.status === "expired") {
        ledger.finishDelivery(deliveryKey, "expired", null, nowMs);
    } else if (end.status === "sent") {
        if (end.isPublic) {
            ledger.markPublicOnly(deliveryKey);
        }
        ledger.finishDelivery(deliveryKey, "sent", null, nowMs);
    } else {
        ledger.finishDelivery(deliveryKey, end.status, end.reason, nowMs);
    }
}

/** Ends the run of an attempt: with the code and the statuses of a failure, or as sent. */
function completeRun(
    { run, startedAtMs }: AttemptState,
    code: NotificationDeliveryErrorCode | undefined,
    details: ChannelSendError["details"] = {}
) {
    const nowMs = Date.now();
    run.lastCompletedAtMs = nowMs;
    run.durationMs = nowMs - startedAtMs;
    run.lastErrorCode = code;
    run.lastHttpStatus = details.httpStatus;
    run.lastSmtpStatus = details.smtpStatus;
}

/** The answer of a failed test send: its code, the statuses of the failure, a script's message. */
function toTestFailure(
    error: unknown,
    channel: Channel,
    signal: AbortSignal
): NotificationChannelTestResponse {
    const answer: NotificationChannelTestResponse = { code: toErrorCode(error, channel, signal) };
    if (error instanceof ChannelSendError) {
        if (error.details.httpStatus !== undefined) {
            answer.httpStatus = error.details.httpStatus;
        }
        if (error.details.smtpStatus !== undefined) {
            answer.smtpStatus = error.details.smtpStatus;
        }
    }
    if (answer.code === "script-error") {
        answer.diagnostic = getTestDiagnostic(error);
    }
    return answer;
}

/**
 * What the window that asked runs for the test of a frontend channel. A bundle that cannot be
 * built, such as JSX with a syntax error, answers `script-error` with the message.
 */
function getTestRun(
    { channel, channelSettings }: CheckedTest,
    payload: NotificationChannelPayload
): NotificationChannelTestAnswer {
    const { collected } = getCurrentRevision(channel);
    try {
        const bundle = collected && getFrontendBundle(collected, "script");
        /* v8 ignore next -- checkTest() required a revision, so the script was collected */
        return bundle ? { run: { bundle, payload, channelSettings } } : { code: "changed" };
    } catch (e) {
        return { code: "script-error", diagnostic: getTestDiagnostic(e) };
    }
}

/** The configuration ID of a built-in channel's address, `null` without one or for a script. */
function getConfigurationIdOf(channel: Channel) {
    const address = channel.type?.getAddressState(channel.channelId);
    return address && address !== "unknown" ? address.configurationId : null;
}

function getChannelNoticeId(channelId: string, cause: ChannelNoticeCause) {
    return `trilium:channel:${channelId.substring(0, 60)}:${cause}`;
}

function getInstanceNoticeId(cause: "paused" | "record") {
    return `trilium:forwarding:${cause}`;
}

function getSyncServerHost() {
    return config.Sync?.syncServerHost || optionService.getOptionOrNull("syncServerHost") || "";
}
