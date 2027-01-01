# Collaborative editing
Several users can edit a note at the same time and see each other's cursors. This works for text notes, and for code notes including Markdown and Mermaid diagrams, on a server with several users. For the features, see [Editing notes together](https://docs.triliumnotes.org/user-guide/setup/server/multi-user/editing-together) in the User Guide.

It doesn't work for protected notes, in the desktop app or in the standalone version. In the other note types, the last save wins.

## The idea

The editors send each other their **operations**, such as "insert `a` at position 5". If two users type at once, each editor adapts the operations of the other to its own text. This is called _operational transformation_.

The server only puts the operations into one order and passes them on. It doesn't understand them, and doesn't know the text. The note is saved as before, as HTML or text in a blob.

```mermaid
sequenceDiagram
    participant A as Editor of Alice
    participant S as Server
    participant B as Editor of Bob
    A->>S: operations, based on version 7
    B->>S: operations, based on version 7
    S->>A: version 8 (Alice's own, as a confirmation)
    S->>B: version 8
    S->>B: rejected, version 7 is old
    Note over B: Adapts his operations<br>to version 8
    B->>S: operations, based on version 8
    S->>A: version 9
    S->>B: version 9 (confirmation)
```

### Why not Yjs

CKEditor contains the functions for operational transformation, also for difficult cases such as splitting and merging paragraphs. Yjs, the common alternative, would need a second stored version of each note, which every other way to change a note would have to update: ETAPI, scripts, import and synchronization. Its advantage is that it needs no server, but here there is always one.

## The code

| Part | File |
| --- | --- |
| Messages | `packages/commons/src/lib/collaboration.ts` |
| Sessions, without any dependency | `packages/commons/src/lib/collaboration_sessions.ts` |
| Connection with the WebSocket and the access rules | `packages/trilium-core/src/services/collaboration.ts` |
| Text editor | `collaboration.ts` and `collaboration_cursors.ts` in `packages/ckeditor5/src/plugins/` |
| Code editor | `collaboration.ts` and `collaboration_cursors.ts` in `packages/codemirror/src/` |
| Client: joins sessions, and decides who saves | `apps/client/src/services/collaboration.ts` |

`collaboration_sessions.ts` isn't exported from the index of `commons`, which the client loads. Import it from its own file. It is in `commons` so that the specs of the editors can run against the real sessions.

## How a session works

There is one session for each note that is open in an editor. It exists only in the memory of the server.

*   **Version and epoch.** The version counts the accepted batches of operations. The epoch changes when the session starts over, so that the editors ignore older messages.
*   **One batch at a time.** An editor sends its next batch only after the last one was accepted. If a batch is based on an old version, the server rejects it, and the editor adapts it and sends it again.
*   **Joining.** The first editor uses the content that it loaded. Every later one gets a **snapshot** from an editor that is already in the session, and the batches since then. For text notes, this is the model of CKEditor and not HTML, because two editors that load the same HTML give list items different IDs.
*   **Saving.** Only one editor saves: that of the user with write access who has been in the session the longest. When they leave, the next one takes over.
*   **Cursors.** An editor sends its selection together with its version, since a position has a meaning only in the same text.

### When the editors differ

The transformations of CKEditor don't always lead to the same result, mostly after many operations at once. Half a second after the last change, each editor sends a hash of its content, and the server compares them. If the content of an editor with write access differs, or an operation fails in it, the session starts over with the content of the editor that saves. The others lose the changes that weren't accepted yet, and all lose their undo history. If this happens in a read-only editor, only that editor joins again.

This is rare for text notes. For code notes, it didn't happen in the random tests, because plain text is much simpler.

## Access

*   To join, a user needs read access. Without write access, they follow the changes in a read-only editor, and the server ignores their operations and snapshots.
*   The server checks the access when a user joins, and again when `ws.reloadFrocaForUser()` is called. It also checks at the next message of a session after `getNoteVisibilityVersion()` changed, for example because a note was deleted. A user who lost access is removed. One whose right to write changed joins again.
*   Protecting a note or changing its type doesn't cause a check. The session goes on until something else causes one.

## Limits

| Limit | Value | Then |
| --- | --- | --- |
| Batches since the last snapshot | 500, or 8 MiB | The server asks for a new snapshot |
| Editors of a connection in one session | 20 | The next one can't join |
| Editors of a connection | 500 | The next one can't join |

## Changes from elsewhere

ETAPI, a script, an import or a restored revision changes the note without the session. The editor that saves gets this change and adds it for everybody. If it has unsaved changes at that moment, its next save overwrites the change from outside.

## Not built yet

*   Canvas, mind maps, spreadsheets, relation maps and the other note types.
*   Changes of attachments by an editor that doesn't save. They get lost.
*   Every editor of a Mermaid note saves the picture of the diagram, so the same picture is saved several times.

The skill `.claude/skills/multi-user/collaborative-editing.md` has more details for work on the protocol, with the measurements behind these decisions.