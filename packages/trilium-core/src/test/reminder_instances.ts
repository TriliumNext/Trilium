/**
 * @module
 *
 * Instances that sync inside one process with what the wait of reminders adds to sync (plan 3.8):
 * a push through `applyPushBatch()`, a pull through `applyPullBatch()` that gives the client the
 * list of held notes of each answer, a pull in pages that a spec can stop between the arrival of a
 * page and the commit of its rows, a converged run with its completion, and a wait of its own for
 * each instance, which `restart()` empties.
 */
import {
    type EntityChangeRecord,
    REMINDER_PRODUCER_NAME,
    type WebSocketMessage
} from "@triliumnext/commons";

import events from "../services/events.js";
import NotificationService from "../services/notifications/service.js";
import * as store from "../services/notifications/store.js";
import reminderHooks, { type ReminderHolds } from "../services/reminders/hooks.js";
import { isReminderCategoryOff, setReminderService } from "../services/reminders/index.js";
import {
    readAnnounced, readHeldSince, writeAnnounced, writeHeldSince
} from "../services/reminders/local_records.js";
import ReminderService, { MARK_QUIET_MS } from "../services/reminders/service.js";
import { getSyncWait, setSyncWait, SyncWait } from "../services/reminders/sync_wait.js";
import { getSql } from "../services/sql/index.js";
import syncUpdateService from "../services/sync_update.js";
import SyncInstances, { type SyncInstance, type TransferOptions } from "./sync_instances.js";

/** One answer of a pull: its rows and the list of held notes that the server adds. */
export interface PulledPage {
    records: EntityChangeRecord[];
    /** The ID of the last change that the answer covers, `null` for an answer without changes. */
    lastId: number | null;
    holds: ReminderHolds | undefined;
}

/** The most rounds of `converge()`. */
const MAX_ROUNDS = 10;
/** The most changes that a selected transfer reads. */
const SELECTED_LIMIT = 100_000;
/** The most timers that one tick runs: more means a timer that arms itself again at once. */
const MAX_TIMER_RUNS = 10_000;

/** The services of one instance: its notifications with the messages they sent, its reminders. */
export interface InstanceServices {
    notifications: NotificationService;
    reminders: ReminderService;
    sent: WebSocketMessage[];
}

export default class ReminderInstances extends SyncInstances {

    private readonly waits = new Map<SyncInstance, SyncWait>();
    private readonly services = new Map<SyncInstance, InstanceServices>();
    private readonly timers = new Map<SyncInstance, InstanceTimers>();
    private readonly processWait = getSyncWait();

    /**
     * Runs `fn` on the instance, with the wait, the reminder service and the timers of the
     * instance as those of the process, so that the listeners and the services reach them. Each
     * commit tells the notification service at once, as the hook of a host does.
     */
    override run<T>(instance: SyncInstance, fn: () => T): T {
        setSyncWait(this.getWait(instance));
        setReminderService(this.services.get(instance)?.reminders ?? null);
        const restoreTimers = this.getTimers(instance).install();
        const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
        const { onTransactionCommit } = params;
        params.onTransactionCommit = () =>
            this.services.get(instance)?.notifications.notifyChanged();
        try {
            return super.run(instance, fn);
        } finally {
            params.onTransactionCommit = onTransactionCommit;
            restoreTimers();
        }
    }

    /**
     * Builds the services of an instance and starts them: the service reads every note. The
     * listeners of the notification service hear only the events of the instance.
     */
    startServices(instance: SyncInstance): InstanceServices {
        const sent: WebSocketMessage[] = [];
        const notifications = new NotificationService({
            store,
            transport: { send: (message) => sent.push(message), getClientCount: () => 1 },
            // Only the reminder producer raises on these instances.
            settings: { isCategoryOff: () => isReminderCategoryOff() },
            getLastSyncedBatchTime: () => 0
        });
        const reminders = new ReminderService({
            notifications,
            getSyncWait: () => this.getWait(instance),
            hasSyncServer: () => instance !== this.server,
            isCategoryOff: () => isReminderCategoryOff(),
            readHeldSince,
            writeHeldSince,
            readAnnounced,
            writeAnnounced,
            sendToClients: (message) => sent.push(message),
            getClientCount: () => 1
        });
        notifications.registerProducerGate(REMINDER_PRODUCER_NAME, reminders.getGate());
        const services = { notifications, reminders, sent };
        this.services.set(instance, services);
        this.run(instance, () => {
            this.subscribeAsInstance(instance, () => notifications.start());
            reminders.start();
            reminders.runDue();
        });
        return services;
    }

    /** The services of an instance, which `startServices()` built. */
    getServices(instance: SyncInstance): InstanceServices {
        const services = this.services.get(instance);
        /* v8 ignore next 3 -- a spec that asks before it starts the services */
        if (!services) {
            throw new Error(`The instance ${instance.name} has no services.`);
        }
        return services;
    }

    /**
     * A tick of an instance a second later: the reminder service runs what is due, and so do the
     * timers of the instance.
     */
    tick(instance: SyncInstance) {
        this.advance(MARK_QUIET_MS);
        const { reminders } = this.getServices(instance);
        this.run(instance, () => {
            reminders.runDue();
            this.getTimers(instance).runDue();
        });
    }

    /**
     * A tick of an instance that slept since its last tick: its timers run first and find the
     * clock moved on, as after a suspend, and then the reminder service runs what is due.
     */
    wakeUp(instance: SyncInstance) {
        const { reminders } = this.getServices(instance);
        this.run(instance, () => {
            this.getTimers(instance).runDue();
            reminders.runDue();
        });
    }

    /** Stops the services of an instance and builds them again with an empty memory. */
    restartServices(instance: SyncInstance) {
        this.stopServices(instance);
        this.restart(instance);
        return this.startServices(instance);
    }

    /** Stops the services of an instance, as a process that ends. */
    stopServices(instance: SyncInstance) {
        const { notifications, reminders } = this.getServices(instance);
        this.run(instance, () => {
            reminders.stop();
            notifications.stop();
        });
        this.services.delete(instance);
    }

    /** The wait of an instance. */
    getWait(instance: SyncInstance): SyncWait {
        let wait = this.waits.get(instance);
        if (!wait) {
            wait = new SyncWait();
            this.waits.set(instance, wait);
        }
        return wait;
    }

    /** Starts the instance again: its wait forgets what it kept in memory, and its timers go. */
    restart(instance: SyncInstance) {
        this.waits.set(instance, new SyncWait());
        this.timers.delete(instance);
    }

    /** Pushes the changes of a client, each batch through `applyPushBatch()` on the server. */
    override push(
        client: SyncInstance, { batchSize = 1000, maxBatches = Infinity }: TransferOptions = {}
    ) {
        let sent = 0;
        for (let batch = 0; batch < maxBatches; batch++) {
            const read = this.readBatch(client, this.server, client.lastSyncedPush, batchSize);
            if (!read) {
                break;
            }
            client.lastSyncedPush = read.lastId;

            this.run(this.server, () => getSql().transactional(() =>
                syncUpdateService.applyPushBatch(read.records, client.name)));
            sent += read.records.length;
        }
        return sent;
    }

    /** Pulls in pages: the list of each answer arrives before its rows, also without rows. */
    override pull(
        client: SyncInstance, { batchSize = 1000, maxBatches = Infinity }: TransferOptions = {}
    ) {
        let sent = 0;
        for (let batch = 0; batch < maxBatches; batch++) {
            const page = this.fetchPage(client, batchSize);
            this.arrive(client, page);
            if (page.lastId === null) {
                break;
            }
            this.commit(client, page);
            sent += page.records.length;
        }
        return sent;
    }

    /**
     * Pushes only the changes of a client that `select` takes, in one batch, without moving the
     * cursor: a later push sends the rest, and the server skips what it applied already.
     */
    pushSelected(client: SyncInstance, select: (record: EntityChangeRecord) => boolean) {
        const read = this.readBatch(client, this.server, client.lastSyncedPush, SELECTED_LIMIT);
        const records = read ? read.records.filter(select) : [];
        if (records.length > 0) {
            this.run(this.server, () => getSql().transactional(() =>
                syncUpdateService.applyPushBatch(records, client.name)));
        }
        return records.length;
    }

    /**
     * Pulls only the changes that `select` takes, as one answer with the server's list, without
     * moving the cursor: a later pull brings the rest, and the client skips what it applied.
     */
    pullSelected(client: SyncInstance, select: (record: EntityChangeRecord) => boolean) {
        const page = this.fetchPage(client, SELECTED_LIMIT);
        this.arrive(client, page);
        const records = page.records.filter(select);
        if (records.length > 0) {
            this.run(client, () => getSql().transactional(() =>
                syncUpdateService.applyPullBatch(records, this.server.name)));
        }
        return records.length;
    }

    /** The next answer of a pull, as the server builds it for the version that the client holds. */
    fetchPage(client: SyncInstance, batchSize = 1000): PulledPage {
        const version = this.run(client, () =>
            reminderHooks.getHeldListVersion(this.server.name));
        const read = this.readBatch(this.server, client, client.lastSyncedPull, batchSize);
        const holds = this.run(this.server, () =>
            reminderHooks.getHeldList(client.name, version ?? undefined));
        return { records: read?.records ?? [], lastId: read?.lastId ?? null, holds };
    }

    /** The client takes the list of an answer as it arrives, before the rows of the answer. */
    arrive(client: SyncInstance, { holds }: PulledPage) {
        if (holds) {
            this.run(client, () => reminderHooks.takeHeldList(this.server.name, holds));
        }
    }

    /** The client applies the rows of an answer and moves its cursor, as one transaction does. */
    commit(client: SyncInstance, { records, lastId }: PulledPage) {
        if (lastId === null) {
            return;
        }
        this.run(client, () => getSql().transactional(() =>
            syncUpdateService.applyPullBatch(records, this.server.name)));
        client.lastSyncedPull = lastId;
    }

    /**
     * Syncs a client until nothing moves, then ends the run as a converged run ends: the event on
     * the client, and the completion of its push on the server.
     */
    converge(client: SyncInstance) {
        let round = 0;
        while (round < MAX_ROUNDS && this.sync(client) > 0) {
            round++;
        }
        this.run(client, () => events.emit(events.SYNC_CONVERGED));
        this.run(this.server, () =>
            reminderHooks.releasePush(client.name, client.lastSyncedPush));
    }

    /** Stops every service, puts back the wait of the process, then the database of the spec. */
    override dispose() {
        for (const instance of [ ...this.services.keys() ]) {
            this.stopServices(instance);
        }
        setReminderService(null);
        setSyncWait(this.processWait);
        super.dispose();
    }

    private getTimers(instance: SyncInstance): InstanceTimers {
        let timers = this.timers.get(instance);
        if (!timers) {
            timers = new InstanceTimers();
            this.timers.set(instance, timers);
        }
        return timers;
    }

    /** Runs `start` with the listeners that it subscribes bound to the instance. */
    private subscribeAsInstance(instance: SyncInstance, start: () => void) {
        const { subscribe } = events;
        events.subscribe = (eventTypes, listener) => subscribe(eventTypes, (data) => {
            if (this.active === instance) {
                listener(data);
            }
        });
        try {
            start();
        } finally {
            events.subscribe = subscribe;
        }
    }

}

/** A timer of an instance: when it runs next, and its period if it repeats. */
interface InstanceTimer {
    atMs: number;
    periodMs: number | null;
    callback: () => void;
}

/**
 * The timers of one instance. While the instance runs, they replace those of the process, and
 * only a tick of the instance runs the ones that are due, in the order of their times.
 */
class InstanceTimers {

    private readonly timers = new Map<number, InstanceTimer>();
    private nextId = 1;

    /** Puts these timers in place of those of the process, and returns what puts them back. */
    install() {
        const saved = { setTimeout, clearTimeout, setInterval, clearInterval };
        Object.assign(globalThis, {
            setTimeout: (callback: () => void, delayMs = 0) => this.add(callback, delayMs, null),
            setInterval: (callback: () => void, delayMs = 0) =>
                this.add(callback, delayMs, delayMs),
            clearTimeout: (id: number) => this.timers.delete(id),
            clearInterval: (id: number) => this.timers.delete(id)
        });
        return () => {
            Object.assign(globalThis, saved);
        };
    }

    /**
     * Runs the timers that are due, also those that they arm for now. A repeating timer runs
     * once after a jump of the clock, as after a sleep.
     */
    runDue() {
        for (let runs = 0; runs < MAX_TIMER_RUNS; runs++) {
            const nowMs = Date.now();
            const due = this.findDue(nowMs);
            if (!due) {
                return;
            }
            const [ id, timer ] = due;
            if (timer.periodMs === null) {
                this.timers.delete(id);
            } else {
                timer.atMs = nowMs + Math.max(timer.periodMs, 1);
            }
            timer.callback();
        }
        /* v8 ignore next -- a defect of the code under test: a timer that arms itself for now */
        throw new Error("A timer of the instance arms itself again at once, without end.");
    }

    private add(callback: () => void, delayMs: number, periodMs: number | null) {
        const id = this.nextId++;
        this.timers.set(id, { atMs: Date.now() + Math.max(0, delayMs), periodMs, callback });
        return id;
    }

    private findDue(nowMs: number) {
        let due: [ number, InstanceTimer ] | null = null;
        for (const entry of this.timers) {
            if (entry[1].atMs <= nowMs && (!due || entry[1].atMs < due[1].atMs)) {
                due = entry;
            }
        }
        return due;
    }

}
