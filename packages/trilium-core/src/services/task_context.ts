"use strict";

import type { AccessRefusal, ProgressPhase, TaskData, TaskResult, TaskType, WebSocketMessage } from "@triliumnext/commons";
import { getUserId } from "./context.js";
import ws from "./ws.js";

/** The contexts by user and task ID, since the client chooses the task ID. */
const taskContexts: Record<string, TaskContext<any>> = {};

class TaskContext<T extends TaskType> {
    private taskId: string;
    private taskType: TaskType;
    /** Who started the task and is told about it, or `undefined` for a task of the instance. */
    private readonly userId = getUserId();
    private progressCount: number;
    private totalCount: number | null;
    private phase: ProgressPhase | null;
    private lastSentCountTs: number;
    private scheduledEraseDeleteIds: string[];
    data: TaskData<T>;
    noteDeletionHandlerTriggered: boolean;

    constructor(taskId: string, taskType: T, data: TaskData<T>) {
        this.taskId = taskId;
        this.taskType = taskType;
        this.data = data;
        this.noteDeletionHandlerTriggered = false;
        this.scheduledEraseDeleteIds = [];
        this.totalCount = null;
        this.phase = null;

        // progressCount is meant to represent just some progress - to indicate the task is not stuck
        this.progressCount = -1; // we're incrementing immediately
        this.lastSentCountTs = 0; // 0 will guarantee the first message will be sent

        // just the fact this has been initialized is a progress which should be sent to clients
        // this is esp. important when importing big files/images which take a long time to upload/process
        // which means that first "real" increaseProgressCount() will be called quite late and user is without
        // feedback until then
        this.increaseProgressCount();
    }

    static getInstance<T extends TaskType>(taskId: string, taskType: T, data: TaskData<T>): TaskContext<T> {
        const key = `${getUserId() ?? ""}/${taskId}`;
        if (!taskContexts[key]) {
            taskContexts[key] = new TaskContext(taskId, taskType, data);
        }

        return taskContexts[key];
    }

    /**
     * Sets the total expected units of work, so progress messages can carry a denominator and the
     * client can show a progress bar instead of a bare count. Optional — tasks that don't know their
     * total up front simply never call this.
     */
    setTotalCount(totalCount: number) {
        this.totalCount = totalCount;
    }

    /**
     * Labels the phase the subsequent progress counts belong to, so the client can render a phase-specific
     * message (e.g. "Extracted X items" vs "Processed X notes"). Typically paired with resetProgressCount()
     * and setTotalCount() at a phase boundary so each phase drives its own 0→100% bar. Forces the next
     * progress message to send immediately (bypassing the throttle) so the label switches without delay.
     */
    setPhase(phase: ProgressPhase) {
        this.phase = phase;
        this.lastSentCountTs = 0;
    }

    /**
     * Resets the running progress count back to zero. Useful for multi-phase tasks (e.g. zip export,
     * which first walks the tree to build metadata and then walks it again to write content) so a later
     * phase can drive a 0→100% progress bar from scratch instead of continuing the earlier phase's count.
     */
    resetProgressCount() {
        this.progressCount = 0;
    }

    /**
     * Sets the phase and pushes the current progress immediately, without waiting for the next unit of
     * work. For phases entered while no counts are flowing — e.g. the OneNote importer waiting out Graph
     * throttling, where the next increaseProgressCount() may be an hour away — setPhase() alone would
     * leave the client showing the previous label (and a seemingly hung count) the whole time.
     */
    reportPhase(phase: ProgressPhase) {
        this.phase = phase;
        this.sendProgressMessage();
    }

    /**
     * Clears the phase so subsequent progress messages drop the label. Does not send by itself: callers
     * clear right before counting the unit of work that ended the phase, and the forced flush here makes
     * that very next increaseProgressCount() deliver the corrected label and count in one message.
     */
    clearPhase() {
        if (this.phase !== null) {
            this.phase = null;
            this.lastSentCountTs = 0;
        }
    }

    /**
     * Records a deleteId whose entities are to be erased once the task group ends. Erasing flags
     * entity changes as erased, which makes every connected client reload; a delete-notes group
     * spans one request per branch, so erasing before the last one cuts off the requests the client
     * has yet to send.
     */
    scheduleErase(deleteId: string) {
        this.scheduledEraseDeleteIds.push(deleteId);
    }

    /** Returns the deleteIds collected by {@link scheduleErase} and clears them. */
    takeScheduledErases(): string[] {
        const deleteIds = this.scheduledEraseDeleteIds;
        this.scheduledEraseDeleteIds = [];
        return deleteIds;
    }

    increaseProgressCount() {
        this.progressCount++;

        if (Date.now() - this.lastSentCountTs >= 300) {
            this.sendProgressMessage();
        }
    }

    private sendProgressMessage() {
        if (this.taskId === "no-progress-reporting") {
            return;
        }
        this.lastSentCountTs = Date.now();

        ws.sendMessageToUser(this.userId, {
            type: "taskProgressCount",
            taskId: this.taskId,
            taskType: this.taskType,
            data: this.data,
            progressCount: this.progressCount,
            ...(this.totalCount !== null ? { totalCount: this.totalCount } : {}),
            ...(this.phase !== null ? { phase: this.phase } : {})
        } as WebSocketMessage);
    }

    reportError(message: string, refusal?: AccessRefusal) {
        ws.sendMessageToUser(this.userId, {
            type: "taskError",
            taskId: this.taskId,
            taskType: this.taskType,
            data: this.data,
            message,
            ...(refusal ? { refusal } : {})
        } as WebSocketMessage);
    }

    taskSucceeded(result: TaskResult<T>) {
        ws.sendMessageToUser(this.userId, {
            type: "taskSucceeded",
            taskId: this.taskId,
            taskType: this.taskType,
            data: this.data,
            result
        } as WebSocketMessage);
    }
}

export default TaskContext;
