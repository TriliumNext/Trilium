import type { CollabClientMessage, CollabServerMessage } from "./collaboration.js";
import { beforeEach, describe, expect, it } from "vitest";

import { CollaborationSessions, LOG_LIMIT } from "./collaboration_sessions.js";

type Sent = CollabServerMessage & { clientId: string };

describe("CollaborationSessions", () => {
    let sent: Sent[];
    let sessions: CollaborationSessions;
    /** Whether each user can write; a user that is not listed cannot join. */
    let access: Record<string, { canWrite: boolean }>;
    let accessVersion = 0;

    beforeEach(() => {
        sent = [];
        access = { writer: { canWrite: true }, other: { canWrite: true }, reader: { canWrite: false } };
        sessions = new CollaborationSessions({
            send: (clientId, message) => sent.push({ ...message, clientId }),
            getAccessVersion: () => accessVersion,
            getAccess: (_noteId, userId, kind) => {
                const userAccess = userId && kind !== "code" ? access[userId] : undefined;
                return userId && userAccess
                    ? { ...userAccess, user: { userId, username: userId.toUpperCase(), avatarHue: 7 } }
                    : null;
            }
        });
    });

    /**
     * Sends a message of the client, whose user has the same name, and returns what it caused.
     * The lists of peers, which follow every join and leave, are left to the spec about them.
     */
    function send(clientId: string, message: Record<string, unknown> & { type: CollabClientMessage["type"] }) {
        const before = sent.length;
        const userId = clientId.replace(/\d+$/, "");
        sessions.handleMessage(
            clientId, userId, { noteId: "note", memberId: "m", kind: "text", ...message } as CollabClientMessage
        );
        return withoutPeers(sent.slice(before)).map(({ noteId: _noteId, memberId: _memberId, ...rest }) => rest);
    }

    function withoutPeers(messages: Sent[]) {
        return messages.filter((message) => message.type !== "collab-peers");
    }

    const snapshot = { main: [ { name: "paragraph" } ], graveyard: [ { data: "x" } ] };

    /** Puts `writer` and `other` in the session, the latter from the snapshot of the former. */
    function joinTwoWriters() {
        send("writer", { type: "collab-join" });
        send("other", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
    }

    it("lets the first editor keep its content and makes it the saver", () => {
        expect(send("writer", { type: "collab-join" })).toEqual([
            { clientId: "writer", type: "collab-joined", epoch: 1, version: 0, batches: [], canWrite: true },
            { clientId: "writer", type: "collab-saver", isSaver: true }
        ]);
        expect(send("stranger", { type: "collab-join" })).toEqual([ { clientId: "stranger", type: "collab-denied" } ]);
        // The host turns down an editor of a kind the note is not edited with.
        expect(send("other", { type: "collab-join", kind: "code" })).toEqual([ { clientId: "other", type: "collab-denied" } ]);
        expect(sent.every((message) => message.noteId === "note" && message.memberId === "m")).toBe(true);
    });

    it("joins a later editor from a snapshot and the batches accepted after it", () => {
        send("writer", { type: "collab-join" });
        expect(send("other", { type: "collab-join" })).toEqual([
            { clientId: "writer", type: "collab-snapshot-request", epoch: 1, authoritative: false }
        ]);

        // A batch accepted between the snapshot and its arrival reaches the new editor with it.
        send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] });
        expect(send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot })).toEqual([
            { clientId: "other", type: "collab-joined", epoch: 1, version: 1, snapshot, batches: [ [ "a" ] ], canWrite: true }
        ]);

        // A snapshot from a reader is refused, since its model would become the content of others.
        send("reader", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 1, authoritative: false, snapshot });
        send("stranger", { type: "collab-join" });
        const forged = { main: [ "forged" ], graveyard: [] };
        send("reader", { type: "collab-snapshot", epoch: 1, version: 1, authoritative: false, snapshot: forged });
        send("another1", { type: "collab-join" });
        expect(sent.some((message) => "snapshot" in message && message.snapshot === forged)).toBe(false);
    });

    it("orders the batches, rejects a stale one and ignores a reader and an old epoch", () => {
        joinTwoWriters();
        send("reader", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });

        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] })).toEqual([
            { clientId: "writer", type: "collab-ops", epoch: 1, version: 1, isOwn: true, ops: [ "a" ] },
            { clientId: "other", type: "collab-ops", epoch: 1, version: 1, isOwn: false, ops: [ "a" ] },
            { clientId: "reader", type: "collab-ops", epoch: 1, version: 1, isOwn: false, ops: [ "a" ] }
        ]);
        expect(send("other", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "b" ] })).toEqual([
            { clientId: "other", type: "collab-rejected", epoch: 1 }
        ]);
        expect(send("reader", { type: "collab-ops", epoch: 1, baseVersion: 1, ops: [ "c" ] })).toEqual([]);
        expect(send("other", { type: "collab-ops", epoch: 0, baseVersion: 1, ops: [ "d" ] })).toEqual([]);
    });

    it("resets the session from the saver when the hashes differ or an editor fails", () => {
        joinTwoWriters();
        send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] });

        expect(send("writer", { type: "collab-hash", epoch: 1, version: 1, hash: "one" })).toEqual([]);
        expect(send("other", { type: "collab-hash", epoch: 1, version: 1, hash: "one" })).toEqual([]);
        expect(send("other", { type: "collab-hash", epoch: 1, version: 1, hash: "two" })).toEqual([
            { clientId: "writer", type: "collab-snapshot-request", epoch: 1, authoritative: true }
        ]);

        // Until the saver answers, nothing is accepted, and only its answer counts.
        expect(send("other", { type: "collab-ops", epoch: 1, baseVersion: 1, ops: [ "b" ] })).toEqual([]);
        expect(send("other", { type: "collab-snapshot", epoch: 1, version: 1, authoritative: true, snapshot })).toEqual([]);
        expect(send("writer", { type: "collab-snapshot", epoch: 1, version: 1, authoritative: true, snapshot })).toEqual([
            { clientId: "writer", type: "collab-reset", epoch: 2 },
            { clientId: "other", type: "collab-reset", epoch: 2, snapshot }
        ]);
        expect(send("other", { type: "collab-ops", epoch: 2, baseVersion: 0, ops: [ "c" ] })).toHaveLength(2);

        expect(send("other", { type: "collab-error", epoch: 2 })).toEqual([
            { clientId: "writer", type: "collab-snapshot-request", epoch: 2, authoritative: true }
        ]);
    });

    it("passes the saving on when the saver leaves, and asks the next one for a pending reset", () => {
        joinTwoWriters();
        send("other", { type: "collab-error", epoch: 1 });

        const before = sent.length;
        sessions.handleDisconnect("writer");
        expect(withoutPeers(sent.slice(before)).map(({ clientId, type }) => ({ clientId, type }))).toEqual([
            { clientId: "other", type: "collab-saver" },
            { clientId: "other", type: "collab-snapshot-request" }
        ]);

        // The session ends with its last editor, so the next one starts a new one.
        send("other", { type: "collab-leave" });
        expect(send("writer", { type: "collab-join" })[0]).toMatchObject({ type: "collab-joined", epoch: 1, version: 0 });
    });

    it("tells the editors who the others are, and relays a selection made in the current version", () => {
        const peersOf = (clientId: string) => {
            const last = sent.findLast((message) => message.clientId === clientId && message.type === "collab-peers");
            return last?.type === "collab-peers" ? last.peers : undefined;
        };
        const writer = { peerId: "1", userId: "writer", username: "WRITER", avatarHue: 7 };
        const other = { peerId: "2", userId: "other", username: "OTHER", avatarHue: 7 };

        send("writer", { type: "collab-join" });
        expect(peersOf("writer")).toEqual([]);
        send("other", { type: "collab-join" });
        // An editor that waits for a snapshot is not in the session yet.
        expect(peersOf("writer")).toEqual([]);
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
        expect(peersOf("writer")).toEqual([ other ]);
        expect(peersOf("other")).toEqual([ writer ]);

        const selection = { ranges: [ { start: [ 0, 1 ], end: [ 0, 2 ] } ], isBackward: false };
        send("reader", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
        expect(send("reader", { type: "collab-selection", epoch: 1, version: 0, selection })).toEqual([
            { clientId: "writer", type: "collab-selection", epoch: 1, peerId: "3", selection },
            { clientId: "other", type: "collab-selection", epoch: 1, peerId: "3", selection }
        ]);

        // The others no longer hold the model an older selection was made in.
        send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] });
        expect(send("other", { type: "collab-selection", epoch: 1, version: 0, selection })).toEqual([
            { clientId: "other", type: "collab-selection-rejected", epoch: 1 }
        ]);

        send("other", { type: "collab-leave" });
        expect(peersOf("writer")).toEqual([ { peerId: "3", userId: "reader", username: "READER", avatarHue: 7 } ]);
        expect(peersOf("reader")).toEqual([ writer ]);
    });

    it("turns out an editor whose user lost access, and has one whose right to write changed join again", () => {
        joinTwoWriters();
        send("reader", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
        const recheck = (userId: string) => {
            const before = sent.length;
            sessions.recheckUser(userId);
            return withoutPeers(sent.slice(before)).map(({ clientId, type }) => ({ clientId, type }));
        };

        expect(recheck("other")).toEqual([]);
        expect(recheck("nobody")).toEqual([]);

        access.other = { canWrite: false };
        expect(recheck("other")).toEqual([ { clientId: "other", type: "collab-rejoin" } ]);
        // The editor is out of the session until it joins again, so what it still sends is dropped.
        expect(send("other", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "late" ] })).toEqual([]);
        send("other", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
        expect(send("other", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "as reader" ] })).toEqual([]);

        // The saver that loses its access hands the saving on with it.
        access.other = { canWrite: true };
        recheck("other");
        send("other", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });
        Reflect.deleteProperty(access, "writer");
        expect(recheck("writer")).toEqual([
            { clientId: "writer", type: "collab-denied" },
            { clientId: "other", type: "collab-saver" }
        ]);
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "gone" ] })).toEqual([]);
    });

    it("reads the rights of every editor again before a message once the access version changes", () => {
        joinTwoWriters();
        send("reader", { type: "collab-join" });
        send("writer", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot });

        Reflect.deleteProperty(access, "reader");
        access.other = { canWrite: false };
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "seen" ] })).toHaveLength(3);
        accessVersion++;
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 1, ops: [ "a" ] })
            .map(({ clientId, type }) => ({ clientId, type }))).toEqual([
            { clientId: "other", type: "collab-rejoin" },
            { clientId: "reader", type: "collab-denied" },
            { clientId: "writer", type: "collab-ops" }
        ]);
        // The last editor of a session is turned out of it as well.
        Reflect.deleteProperty(access, "writer");
        accessVersion++;
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 2, ops: [ "b" ] }))
            .toEqual([ { clientId: "writer", type: "collab-denied" } ]);
    });

    it("asks for a snapshot once it holds many batches, and drops the ones before it", () => {
        send("writer", { type: "collab-join" });
        const requests = () => sent.filter((message) => message.type === "collab-snapshot-request").length;
        for (let version = 0; version < LOG_LIMIT + 2; version++) {
            send("writer", { type: "collab-ops", epoch: 1, baseVersion: version, ops: [ version ] });
        }
        // The request is made once, and again only after it was answered.
        expect(requests()).toBe(1);

        send("writer", {
            type: "collab-snapshot", epoch: 1, version: LOG_LIMIT + 1, authoritative: false, snapshot
        });
        send("other", { type: "collab-join" });
        expect(requests()).toBe(2);
        const joined = send("writer", {
            type: "collab-snapshot", epoch: 1, version: LOG_LIMIT + 1, authoritative: false, snapshot
        });
        expect(joined).toEqual([ {
            clientId: "other", type: "collab-joined", epoch: 1, version: LOG_LIMIT + 2, snapshot,
            batches: [ [ LOG_LIMIT + 1 ] ], canWrite: true
        } ]);
    });

    it("asks the writers that are left when the one that was asked for a snapshot leaves", () => {
        joinTwoWriters();
        send("reader", { type: "collab-join" });
        const before = sent.length;
        sessions.handleDisconnect("writer");
        expect(withoutPeers(sent.slice(before)).map(({ clientId, type }) => ({ clientId, type }))).toEqual([
            { clientId: "other", type: "collab-saver" },
            { clientId: "other", type: "collab-snapshot-request" }
        ]);
    });

    it("ignores malformed messages, messages for notes without a session and unknown types", () => {
        sessions.handleMessage("writer", "writer", { type: "collab-join", noteId: 1, memberId: "m" } as unknown as CollabClientMessage);
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] })).toEqual([]);
        expect(sent).toEqual([]);

        send("writer", { type: "collab-join" });
        expect(send("writer", { type: "collab-unknown" as CollabClientMessage["type"], epoch: 1 })).toEqual([]);
        // A reset with no writer to answer it does nothing.
        send("reader", { type: "collab-join" });
        sessions.handleDisconnect("writer");
        expect(send("reader", { type: "collab-error", epoch: 2 })).toEqual([]);
    });

    it("leaves the sessions of other connections alone when one disconnects", () => {
        send("writer", { type: "collab-join" });
        sessions.handleMessage("other", "other", { type: "collab-join", noteId: "note2", memberId: "m", kind: "text" });
        const before = sent.length;
        sessions.handleDisconnect("other");
        expect(sent.slice(before)).toEqual([]);
        expect(send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] })).toHaveLength(1);
    });

    it("restarts the session for the waiting readers once its last member leaves", () => {
        send("writer", { type: "collab-join" });
        send("writer", { type: "collab-ops", epoch: 1, baseVersion: 0, ops: [ "a" ] });
        send("reader", { type: "collab-join" });
        const before = sent.length;
        sessions.handleDisconnect("writer");
        expect(withoutPeers(sent.slice(before))).toMatchObject([
            { clientId: "reader", type: "collab-joined", epoch: 2, version: 0, batches: [] }
        ]);
    });

    it("drops a snapshot while a reset is pending and one it cannot start a joining editor from", () => {
        joinTwoWriters();
        send("writer", { type: "collab-error", epoch: 1 });
        expect(send("other", { type: "collab-snapshot", epoch: 1, version: 0, authoritative: false, snapshot })).toEqual([]);

        // Version 5 was never reached, so the snapshot is not kept and the reader keeps waiting.
        const note2 = { noteId: "note2" };
        send("writer", { type: "collab-join", ...note2 });
        send("reader", { type: "collab-join", ...note2 });
        expect(send("writer", {
            type: "collab-snapshot", epoch: 1, version: 5, authoritative: false, snapshot, ...note2
        })).toEqual([]);
    });

    it("keeps the hashes of the latest versions only", () => {
        joinTwoWriters();
        for (let version = 0; version <= 20; version++) {
            send("writer", { type: "collab-hash", epoch: 1, version, hash: "one" });
        }
        // The hash of version 0 was dropped, so a differing one is taken as the first.
        expect(send("other", { type: "collab-hash", epoch: 1, version: 0, hash: "two" })).toEqual([]);
        expect(send("other", { type: "collab-hash", epoch: 1, version: 20, hash: "two" })).toEqual([
            { clientId: "writer", type: "collab-snapshot-request", epoch: 1, authoritative: true }
        ]);
    });

    it("tells the saver it no longer saves when it joins again without the right to write", () => {
        send("writer", { type: "collab-join" });
        access.writer = { canWrite: false };
        expect(send("writer", { type: "collab-join" })).toEqual([
            { clientId: "writer", type: "collab-joined", epoch: 1, version: 0, batches: [], canWrite: false },
            { clientId: "writer", type: "collab-saver", isSaver: false }
        ]);
    });

    it("takes the content of a writer that joins readers, and of the saved note once the writers left", () => {
        send("reader", { type: "collab-join" });
        expect(send("writer", { type: "collab-join" })).toEqual([
            { clientId: "writer", type: "collab-joined", epoch: 1, version: 0, batches: [], canWrite: true },
            { clientId: "writer", type: "collab-saver", isSaver: true },
            { clientId: "writer", type: "collab-snapshot-request", epoch: 1, authoritative: true }
        ]);

        // An editor that waits for the snapshot of a writer that left joins without one.
        send("other", { type: "collab-join" });
        const before = sent.length;
        sessions.handleDisconnect("writer");
        expect(withoutPeers(sent.slice(before)).map(({ clientId, type }) => ({ clientId, type }))).toEqual([
            { clientId: "other", type: "collab-joined" },
            { clientId: "other", type: "collab-saver" },
            { clientId: "other", type: "collab-snapshot-request" }
        ]);
    });
});
