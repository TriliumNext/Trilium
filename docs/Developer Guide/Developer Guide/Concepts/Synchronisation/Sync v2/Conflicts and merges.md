# Conflicts and merges
A conflict in Sync v2 is found by the relay and resolved by the device whose change was rejected. What was accepted is never undone. A merge, which combines both edits, is one way to resolve a conflict, but not the only one.

## Accepting and rejecting

The relay keeps two sequence numbers for each register key: its head, the last accepted write, and its last read, the last accepted change that had the register in its base, whether it wrote it or not. When a device pushes a change, the relay first looks whether it has already accepted this change, as the device sends it again if the answer was lost. If so, it repeats its answer. See _Retries_ in <a class="reference-link" href="Transport.md">Transport</a>. Otherwise, it checks that the `counter` of the change is higher than that of the last accepted change of this device, that the device [can name](#which-registers-a-change-can-name) each register in it, and that:

1.  Every entry of `base` is the head of its register, as a sequence number or as the name of an earlier change of the same device. Otherwise, another device wrote a register that the change depends on.
2.  For every register that the change writes, the last read by another device isn't later than `seen`. Otherwise, another device made a change that depends on the old value, and this device didn't know about it.

The relay also refuses a change whose `seen` is later than the end of the log, as it would pass the second check without knowing the reads. This isn't a conflict, as no correct device sends such a change.

The reads of the device itself don't count in the second check, as a device knows its own changes. To leave them out, the relay keeps two values for each register: the last read with its device, and the last read by any other device. Without this, editing a note and then deleting it offline would always be rejected.

A write also counts as a read, as one change can restore a note and write its content. A device can know the restored note while an edit of its own hides the new content. If it then deletes the note, its base is right, and only the second check finds that the user never saw this content.

The relay then checks that the change has a key for every scope that holds what it writes. See _Keys for every scope_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.

If all of this holds, the relay accepts the whole change, gives it the next sequence number, updates the heads and the last reads, and sends the change to the other devices. Otherwise, it rejects the whole change, and answers with the current heads and last reads, and with the last sequence number of its log.

After a rejection, the device receives the changes it missed up to this number, finds out which [type of conflict](#types-of-conflicts) it has, and [resolves](#resolving-a-conflict) it. If there is something left to push, it pushes it based on the new heads.

### Which registers a change can name

Everybody who receives a scope has the name key, and can compute the key of any register whose name they know. Without a rule, a device could name registers of scopes that it doesn't hold. The rejection would tell it their heads, and so when they were last written. If the change was accepted, its reads would count as last reads, and a later write of the owner would be rejected.

The relay therefore looks at the rights first, and compares heads only after that:

| The change | The device needs | If it doesn't have it |
| --- | --- | --- |
| Writes a register | The right to write in one of the scopes of the entity | The change is refused. |
| Reads a register | The right to read one of the scopes of the entity | The change is refused. |
| Reads a register that the device can't write | The same | The read isn't refused, but it doesn't count as a last read. |

*   **No register is an exception**, apart from `tree`, which every device that can write a scope reads and writes. A relation to a note outside the scopes needs none, as the change doesn't read its target. See _What a change reads_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **A refusal gives no heads.** It names the entries that aren't allowed, and is the same for a register that exists and for one that doesn't. Otherwise, it would tell whether somebody made a bookmark of a note, for example.
*   **Only who can write a register can block it.** Otherwise, a person who can only read a note could stop its owner from deleting it, by naming it again and again in changes to notes of their own. A person who can write it gains nothing from this, as they can already replace the value.
*   **The price is small.** If somebody links to a note that they can only read, and its owner deletes it at the same time, both are accepted. The relation then points to a deleted note.

An honest device can be refused too, if it was offline while a note left its scopes. It first receives the stream, which removes the note, and then makes the change again. A read of the target of a relation is left out, and the relation stays. If the change can't do without the note, such as a new child of it, it is resolved as described under [Changes that aren't allowed](#changes-that-arent-allowed).

The relay sends a change with its whole `base`, as the signature covers it. A person who receives a note with a relation therefore sees the key and the head of the target, also if they don't hold it. They know its ID from the relation anyway. The head adds when the note was created, or last restored.

### Finding a conflict without reading it

The relay compares register keys and sequence numbers only. It finds a conflict without reading any value, so the same rules work in blind mode. Only the resolution needs the values, and it runs on a device that holds the keys.

For example, two devices rename the same note, both based on the title at 41:

```
A: base {K: 41} ──▶ relay: heads[K] = 41, accepted as 42, heads[K] = 42 ──▶ B
B: base {K: 41} ──▶ relay: heads[K] = 42, rejected: K is at 42
```

Device B then:

1.  Decrypts change 42 with the key of its scope, and verifies the signature of device A against the list of paired devices.
2.  Takes the base value from its outbox, the accepted value from change 42, and its own value.
3.  Merges them, as described below.
4.  Encrypts the result with a new change key, and pushes it based on 42, if it differs from the accepted value.

## Types of conflicts

A conflict always involves two changes: one that is already accepted, and one that the relay rejects. The type depends on how the two are related.

| Type | What happened | Example | Found by |
| --- | --- | --- | --- |
| **Edit conflict** | Both changes write the same register. | Two devices rename the same note. | The first check, on that register |
| **Dependency conflict** | One change writes a register that the other only reads. | One device deletes a note, the other edits it. | The first check if the write was accepted first, and the second check if the read was |
| **Tree conflict** | Both changes write `tree`, as either could close a cycle with the other. | One device moves _A_ under _B_, the other moves _B_ under _A_. | The first check, on `tree` |

*   **An edit conflict is about a value.** Both devices hold a version of the same thing, so the versions can be compared, and often merged.
*   **A dependency conflict is about whether a change still makes sense.** There are no two versions to compare: one device edited a note that no longer exists for the other. Nothing can be merged, so one of the two changes gives way, or the user decides.
*   **A tree conflict is about a possible danger.** Most moves have nothing to do with each other, and the relay can't tell, as it doesn't know the tree. The device checks, and usually pushes its move again.

A change can have several conflicts at once. Two moves of the same note, for example, are a tree conflict, and also an edit conflict on the `existence` of the branch that both delete. As a change is accepted or rejected as a whole, the device resolves all of its conflicts before it pushes the change again.

### What isn't a conflict

*   **Changes of different registers**, such as the title and the content of the same note. Both are accepted.
*   **Two new notes under the same parent**, as each writes its own branch.
*   **A change that is rejected with an earlier one.** A change that names a rejected change in its base is rejected too, but has no conflict of its own. See [Changes while offline](#changes-while-offline).
*   **Other reasons for a rejection**, such as a missing chunk, a missing or outdated key for a scope, an invalid signature, a scope that the device can't write to, or a stale device. Nobody else changed anything, so there is nothing to resolve.

## Resolving a conflict

A device resolves a conflict in one of these ways:

| Resolution | When | Example |
| --- | --- | --- |
| **Merge** both edits | Edit conflict, if the edits don't overlap | A word added at the end of a title, and another at the start |
| **Keep the accepted version** | Edit conflict, if a merge isn't possible | Two different titles. The rejected one becomes a revision. |
| **Push again** | The conflict has no effect on the change | A move that forms no cycle |
| **Drop the change** | The change no longer makes sense, or would undo an edit | A move that forms a cycle, or the deletion of a note that was edited |
| **Ask the user** | Only the user can know | An edit of a note that was deleted |

If both devices made the same change, such as deleting the same note, nothing is left to push, and nobody is told. Two deletions count as the same change, although their `deleteId` differs.

### How a merge works

A merge compares three versions of a register:

*   **The base**: the value from which both devices started. It comes from the outbox.
*   **The accepted version**: the value that the other device wrote.
*   **The local version**: the value that this device wrote.

The base is what makes a merge possible. With only the two new versions, a word that is in one of them and not in the other could have been added on one device or deleted on the other. Compared with the base, each device's own edit is visible, and both can be applied. This is called a three-way merge.

Two edits **overlap** if they change the same part of the base. They can't both be applied then, so a merge isn't possible for that part.

## Consequences

*   **One device resolves each conflict.** The resolution doesn't have to give the same result on every device or version of Trilium, so its code can change freely.
*   **Applying needs no decision.** A device checks accepted changes, and writes them in their order. See <a class="reference-link" href="Checks.md">Checks</a>.
*   **The clock doesn't decide.** The one exception is the state of reminders and notifications, which Trilium writes by itself. See [Reminders and notifications](#reminders-and-notifications). Dates are used for more than conflicts. See _What uses the dates_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
*   **No repairs are needed to agree.** Devices still compare hashes with each change, but a difference is a bug, damaged data or a relay in bad faith. See <a class="reference-link" href="Checks.md">Checks</a>.

## Edit conflicts

Two devices wrote the same register. The resolution depends on the register:

| Register | Resolution |
| --- | --- |
| `title` | A three-way merge by characters if the two edits don't overlap, such as a typo fixed at the end and a prefix added at the start. Otherwise, the accepted title stays, the other one becomes a revision marked as a conflict, and the user is told. |
| `content` | By note type, in the next table |
| The value of a label or a relation, and the other names, prefixes and descriptions | The accepted value stays, and the user is told which value was dropped. |
| The value of `#reminder:state` or `#reminder:activated` | The later answer or record stays. See [Reminders and notifications](#reminders-and-notifications). |
| The erased generations of a notification | Those of both are kept. See [Reminders and notifications](#reminders-and-notifications). |
| An option with a single value | The same as for a label |
| An option with a list, such as `languages` | A three-way merge by element: what each device added or removed is applied. |
| Several options that belong together, such as those of the password | The change is dropped as a whole, and the user is told. |
| `existence`, if both deleted the entity | The accepted deletion stays, with its `deleteId`. Nobody is told. See [Two deletions of the same note](#two-deletions-of-the-same-note). |
| Any register, if only a data migration wrote one of the two values | The edit stays, and is migrated. Nobody is told. See _Edits during a migration_ in <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>. |
| `position`, `dates` and `scheduledErasure` | The accepted value stays. Nobody is told, as the user didn't write it or wouldn't miss it. |
| `extractedText` | The text that belongs to the current `content` stays, or the accepted one if both do. Nobody is told. |

### Content

The value of `content` holds the local blob ID, a hash of the content. If both devices wrote the same blob ID, the contents are equal, and nothing is left to push. Otherwise, the outbox names the blob that the edit is based on, which makes three-way merges possible:

| Note type | Merge |
| --- | --- |
| Code, Markdown and other plain text | A three-way merge by lines (diff3), then by characters inside the lines that both devices changed |
| Text | A three-way merge of blocks, on the model of CKEditor or on the HTML tree. This is the hardest case. |
| Canvas, mind map, handwriting and other notes with JSON content | By the ID of each element. The elements of Excalidraw already have an ID and a version. |
| File, image | No merge: both versions are kept. |

A merge also isn't possible if the accepted version needs a newer version of Trilium. See <a class="reference-link" href="Compatibility%20between%20versions.md">Compatibility between versions</a>.

If a merge isn't possible, nothing is lost. The accepted version stays in the note, the other one becomes a revision marked as a conflict, and the user gets a notification to compare them.

### Attributes with the same name

An edit conflict needs the same register, and the register of a label or a relation is named by its attribute ID, which is random. If two devices each add `#status` to a note, they create two attributes, and the relay accepts both. A note can have several labels with the same name on purpose, so this isn't always wrong, and an ID made of the note and the name isn't possible.

The device whose attribute was accepted second compares it with those that the note already has:

*   **The same type, name, value and inheritance.** It deletes its own, without asking.
*   **An attribute that takes a single value.** It treats the two as an edit conflict: the accepted attribute stays, its own is deleted, and the user is told which value was dropped. An attribute takes a single value if a promoted attribute defines it so, or if it is a built-in one of this kind, such as `#viewType`. `builtin_attributes.ts` doesn't say yet which ones these are, and must be extended.
*   **Anything else.** Both are kept.

Only this device cleans up, so two devices can't delete each other's attribute.

### Reminders and notifications

These values are written by the code of reminders and notifications, so nobody is told about a conflict.

**The labels of reminders** have an attribute ID made from the note and the reminder, so two devices write the same register. The accepted value can't simply stay, as a snooze that was accepted first would beat a later dismissal. The device that resolves the conflict compares the two values in the same way as v1, with `mergeServiceLabel()`:

*   **`#reminder:state`**, the answer to a reminder: the one for the later occurrence wins, then the one that was given later (`compareStates()`).
*   **`#reminder:activated`**, the time since which reminders are on again: the later time wins (`compareRecords()`).
*   **A value that can't be parsed** loses against one that can.

If its own value wins, the device pushes it again. Otherwise, it drops it. It then evaluates the notifications of the reminder again. The order comes from the time inside the value, and therefore from the clocks of the devices. An answer given offline can arrive after a later one, and the order of the relay doesn't tell which of the two the user meant.

**The erased generations of a notification** are a register with its newest erased generations, at most five. It stops a notification from being raised again, as described in <a class="reference-link" href="Compaction%20and%20erasure.md">Compaction and erasure</a>. The device that resolves a conflict joins both lists, and keeps the five newest. An older dismissal therefore never replaces a newer one.

The register holds more than one because of wrong clocks. `classifyRaise()` ignores a generation that is dated more than an hour ahead. If the register held only the highest one, a single notification dated next year would hide the real ones, and everything dismissed before could be raised again.

### Protected notes

A protected note can only be merged while the protected session is open. A device edits a protected note only in that session, but the session can end between the edit and the rejection. The change then stays in the outbox, marked as needing a merge, until the session opens again. Later changes to the same registers wait with it, and the others are pushed. A private note needs the key of its scope in the same way.

## Dependency conflicts

One change writes a register that the other one reads. In practice, this register is nearly always `existence`: one device deletes a note, and the other changes something in it. The result depends on which of the two was accepted first, as the device that comes second resolves the conflict:

| Accepted first | Rejected | Resolution |
| --- | --- | --- |
| The deletion of a note | An edit of the note, a move of it, or something new in it, such as a child, an attribute or an attachment | The device asks the user whether to restore the note or discard the change. |
| An edit of a note, a move of it, or something new in it | The deletion of the note | The edit wins. The device drops the deletion and tells the user, who can delete the note again. |
| The deletion of a branch of a note | The deletion of another branch of it | If a third branch is left, the device pushes its deletion again, without asking. Otherwise, it drops the deletion and tells the user. See [Clones](#clones). |
| A change that the user wouldn't miss, such as a new position or a data migration | The deletion of the note | The device pushes the deletion again, without asking. |
| The deletion of an entity | A data migration of it | The device drops the migration. Nobody is told. |
| The deletion of a note | A new relation to the note | The device drops the relation and tells the user. A link in the text stays, and is shown as broken. |
| A new relation to a note | The deletion of the note | The device deletes the relation too, and pushes the deletion again, without asking. |
| The deletion of an attribute or an attachment | A new value or a new title of it | The device drops the edit and tells the user. |
| The deletion of an attachment | New content of it | The device asks the user, as for a note. |
| The protection of a note | Its title or content, or a new revision or attachment | The device encrypts its values with the key of protected notes, and pushes the change again, without asking. This needs the protected session. |
| A new value of an attribute, or a new title or content of an attachment | The deletion of it | The edit wins, and the user is told. |
| The deletion of a label of a reminder | A new value of it | The device drops its value. Nobody is told, as the reminder was changed or removed. |
| The dismissal of a notification, or another erasure of it | A mark of it, or the same notification raised again | The device drops its change. Nobody is told. |
| A mark of a notification | Its dismissal | The device pushes the dismissal again, without asking. |
| The dismissal of a notification | A newer generation of it | The device checks with `classifyRaise()` whether the notification is still new, and pushes it again. |
| The deletion of an ETAPI token, or a new name of it | The other of the two | The deletion wins, as it revokes access. |
| A new position of a note | A note placed next to it, or the other way round | The device chooses the position again if it is needed, and pushes the change again, without asking. |
| A new scope for a note | Something new in the note | The device adds the scope to its change, and pushes it again, without asking. |

In both orders, the edit isn't lost without the user knowing.

### An edit of a deleted note

The edit has the `existence` of the note in its base, and the deletion wrote that register. The base is therefore old, and the first check rejects the edit. _Restore_ brings the note back together with the edit, and with everything that was deleted with it below the note, as _Recent changes_ does. If its parent was deleted too, the user chooses a new place for it. _Discard my changes_ keeps the note deleted, and saves the edit in a revision of it.

### A deletion of an edited note

Deleting a note writes only `existence` registers: those of the note, its branches, attributes and attachments, and of the notes below it. An edit writes other registers, and only reads `existence`. The first check would therefore accept a deletion after an edit that the deleting device never saw, and the edit would disappear with the note. The second check prevents this, also for a new child, attribute or attachment, whose register keys the deleting device can't know.

After such a rejection, the device applies the changes it missed, and looks at what changed after `seen` in the notes that it wanted to delete:

*   **Nothing the user would miss**, such as a new position, or a note that was moved out of the deleted subtree. The device builds the deletion again from the current tree, and pushes it without asking.
*   **An edit, a move of the deleted note itself, a new note, attribute or attachment, or a clone in the deleted subtree that has become the last one.** The device drops the whole deletion, which restores the notes on it, and tells the user what changed. _Delete anyway_ makes a new deletion, which has seen the edit.

The edit wins because a deletion can be repeated with one click, and because a server or a script that deletes notes has nobody to ask.

`seen` is recorded when the change enters the outbox, not when it is pushed. A device that was offline receives the missed changes before it pushes, so a `seen` from the time of the push would claim that the user knew about them.

For the same reason, `seen` can be lower than the cursor. If the user has changed a title, and another device changes it too, the user still sees their own title until the conflict is resolved. A deletion made in this time must not claim to know the other title. As long as a waiting change writes a register that another device has written in the meantime, a new change therefore takes the `seen` of this waiting change.

### Two deletions of the same note

Each deletion gives one `deleteId` to everything that it deletes, and restoring a note brings back what has the same ID. See _Deletions_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>. If two deletions overlap, the one that is accepted first keeps its ID, and the second device deletes only what is left:

| Accepted first | Rejected | Result |
| --- | --- | --- |
| The deletion of _Groceries_ | The deletion of _Home_, which contains it | The device pushes the deletion of _Home_ again, with the same `deleteId`, but without _Groceries_. Restoring _Home_ doesn't bring _Groceries_ back. It can be restored by itself afterwards. |
| The deletion of _Home_ | The deletion of _Groceries_ | Nothing is left to push. Restoring _Home_ brings _Groceries_ back too. |

The second device also takes over the accepted `deleteId` in its own database. Every device therefore restores the same notes.

## The note tree

### Positions

A position stays an integer, as in the `notePosition` column, in ETAPI and in scripts. What changes is that only the branches that move are written:

*   **At the end**, a note gets the position of the last one plus 10, as today.
*   **Between two notes**, it gets a position in the middle, such as 15 between 10 and 20. Today, all notes after it move by 10.
*   **Before the first one**, it gets the position of the first one minus 10.
*   **If there is no space**, such as between 11 and 12, the device spreads as few of the neighbors as needed, and writes their positions in the same change.
*   **Sorting** a parent writes only the positions of the notes that are out of order. A new note in a sorted parent is therefore one write.

Two devices can therefore add notes under the same parent, or reorder different ones, without a conflict. `note_reordering`, which writes the positions of all children, goes away.

A new position only makes sense between its neighbors. The change therefore reads their `position` registers, or that of the last note if the note is added at the end. If another device moved or spread one of the neighbors in the meantime, the change is rejected. The device then chooses a position between the neighbors as they are now, next to the same note if it is still there, and pushes the change again. Nobody is asked or told.

The other order works in the same way: if a device moves a note next to which another device has just put one, the move is rejected once, and pushed again.

A position set by ETAPI or by a script is written as it is, and reads nothing.

Two devices that insert at the same place can choose the same position. Branches with the same position are ordered by their note ID, so all devices show the same order.

*   **Today, the order of such branches depends on the device.** The code compares only positions, so they stay in the order in which they were loaded, which is usually the order in which the device received them.
*   **The note ID has no meaning for the user**, but every device has it, and it never changes. A creation date depends on the clock, and isn't the date at which a clone was placed. The order of the relay isn't known yet for a branch that waits in the outbox, so the note would jump once it is accepted.
*   **Nothing is written.** A user who wants another order moves one of the notes, which gives it a position of its own.

This needs a change of the code, which is listed under _In the meantime_ in <a class="reference-link" href="Development%20plan.md">Development plan</a>.

### Moves

A move deletes one branch and creates another, as described in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>. A move is part of a tree conflict if the other change also writes `tree`, and can have an edit or a dependency conflict as well. A move that meets another change of the same note is resolved as follows:

| The other change | Result |
| --- | --- |
| A move to another parent | The accepted move stays. The second device drops its own, and tells the user where the note is. |
| A move to the same parent | The second move has nothing left to do, and is dropped without a message. |
| A clone to another parent | Both are kept. |
| A new prefix of the old branch | The note moves, and the new branch gets the new prefix. |
| A new position of the old branch | The note moves, and the position is dropped, as it only had a meaning under the old parent. |
| The deletion of the old branch of a note with several parents | The note is removed from the old parent, and placed under the new one. |
| The deletion of the note | A dependency conflict, as for an edit. If the deletion was accepted first, the user is asked whether to restore the note. If the move was accepted first, the note stays, and the user is told. |

Only two of these depend on the order: for two moves to different parents, the first one stays, and for the deletion of the note, the second device is the one that asks or tells its user.

If the second of two moves only created its new branch, the note would end up under both parents, although each user moved it to one place.

### Clones

Deleting one of several clones removes only its branch, and the note is deleted with its last one. Without a further rule, two devices that each delete a different clone would both be accepted, as they write different branches. The note would then have no parent, although neither user wanted to delete it.

The deletion of a branch therefore reads the `existence` of another branch of the same note that stays. If _Groceries_ is in _Home_ and in _Work_:

1.  The phone removes it from _Home_, and reads the branch in _Work_. The change is accepted.
2.  The desktop removes it from _Work_, and reads the branch in _Home_. The relay rejects this, as the branch in _Home_ was deleted, and the one in _Work_ was read.
3.  The desktop finds that its branch is now the last one. It keeps the note in _Work_, and tells the user that it was removed from _Home_ on another device. _Delete anyway_ deletes the note.

*   **One branch is enough**, also with more than two clones. Whoever deletes the branch that was read must first have received the change that read it, and then reads another one.
*   **Only a branch that counts as a clone is read.** A bookmark or a published note (`BBranch.isWeak`) doesn't keep a note, as today.
*   **A move reads no other branch**, as the one that it creates keeps the note.
*   **The deletion of a subtree** reads one branch for each note in it that has a clone elsewhere, and stays.
*   **The other branch can be in a scope that the device doesn't hold.** See _Notes in several scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>.

### Cycles

Moving a note under another and moving the other under the first write different registers, so the heads alone would accept both and create a cycle. A change that could close a cycle therefore also writes one register for the whole document, `tree`, so that these changes take turns. If two devices write it at the same time, the second has a tree conflict:

| Change | Writes `tree` | Reason |
| --- | --- | --- |
| Moving a note to another parent, or cloning it | Yes | It puts a note that can have children under another one. |
| Restoring a deleted note or branch | Yes | The notes around it can have moved since the deletion. |
| Creating a note | No | A new note has no children, so nothing below it can lead back to its parent. |
| Changing a position under the same parent | No | The parent stays the same. |
| Deleting a note or a branch | No, unless it takes a note out of a scope | It only removes links. For the exception, see _Notes in several scopes_ in <a class="reference-link" href="Scopes%20and%20partial%20sync.md">Scopes and partial sync</a>. |

A change that creates a whole subtree, such as an import, doesn't write `tree` either, unless it also places a note that already exists.

A device with a tree conflict applies the changes it missed, and checks its own change for a cycle again. Without a cycle, which is the common case, it pushes the change again without asking. With a cycle, it drops the change and tells the user.

Creating and reordering notes are the most common changes of the tree, also because `sortNotesIfNeeded()` changes positions when a title or a label changes. If they wrote `tree`, any two devices that add notes at the same time would conflict, and every note created offline would be rejected once.

## Changes that aren't allowed

A relay can refuse a change because the user doesn't have the right to make it. A trusted server checks this for each note and attribute, and a blind relay for each scope. A device checks the same rules before it saves, so this happens mainly to a change made offline, when the rights were changed in the meantime. A device with an older version can also have older rules.

This isn't a conflict. The answer names the writes that aren't allowed. Sending the change again can't help, so the device resolves it at once, after it received the stream:

| The refused change wrote | What the device does |
| --- | --- |
| The title or the content of a note | It saves the version of the user as a new note in the home of the user, with a link to the original if they can still see it. |
| A new note | It places the note, with everything below it, in the home of the user. |
| Anything else, such as a label, a move or a deletion | It undoes the write. |

*   **The note itself gets the accepted value back**, from the base values in the outbox, or from the stream if it is newer. If the user can't see the note any more, it is removed from the device.
*   **A revision isn't possible**, unlike in a conflict, as it belongs to the note that the user can't write.
*   **The change is dropped as a whole**, as its writes belong together. Allowed writes in it are undone too, and the user can repeat them. Later changes that name it in their base are resolved in the same way.
*   **The user is told once**, with a list: _You can no longer edit "Groceries". Your changes were saved as a copy in your notes._

A refused read is handled first. See [Which registers a change can name](#which-registers-a-change-can-name).

A person who received a scope from somebody else has no home in that document. The copy is then a note in their own.

## Livelock

Two devices that keep editing the same register can keep rejecting each other. Changes reach the other device within a second, which makes this rare. A device waits longer after each rejection, and in the worst case keeps both versions.

## Changes while offline

A device that was offline for a long time can have hundreds of changes in its outbox. The interface shows the progress.

1.  The device first receives the changes it missed. This also confirms its own changes whose acceptance was lost, so that it doesn't push them again. See _Retries_ in <a class="reference-link" href="Transport.md">Transport</a>.
2.  It pushes the changes of its outbox in order, several at a time, without waiting for each answer.
3.  The relay checks each change by itself. If it rejects one, it also rejects the later ones that name it in their base, and still accepts those that don't depend on it.
4.  The device resolves the conflicts of the rejected changes, and pushes what is left of them again in the same order.

The result doesn't depend on how many changes the device sends at a time, as the base of each change names everything it depends on.

### Reminders while changes wait

A change that doesn't depend on a blocked one overtakes it. For most data, this is harmless. Reminders, however, depend on several values together: the labels of a note, those of its parents and templates, and its place in the tree. Another device could receive the new date of a task, but not yet that it was done, and notify the user.

The other devices can't see what is still missing. In v1, the sync server tells them, with the `reminderHolds` in its answers, but a relay can't read the notes. In Sync v2, the device that pushes therefore writes the list itself:

1.  Before it pushes the changes that waited while it was offline, or a change that overtakes a blocked one, it writes a **list of waiting notes**. It holds the notes that the waiting changes touch, by the rules of `getTouchedNotes()`, so most changes add none.
2.  When changes were accepted, and others are still blocked, it writes the list again with the notes of the blocked ones.
3.  When nothing is left, it empties the list.

A device that receives the list raises no reminder for these notes, or for the notes that depend on them, as `isNoteWaiting()` decides today.

*   **The list is a register of its own** for each device and scope, in that scope. It names only notes of the scope. No other device writes it, so it never has a conflict.
*   **It is the first change of the push.** The relay handles the changes of a push in order, so the list arrives before the changes that it is about.
*   **A single change needs no list**, as it is accepted as a whole. Neither do changes that are made while the device is connected and accepted in order.
*   **A wait ends after an hour**, as in v1, counted from when the receiving device first saw the note in the list. Otherwise, a device that never returns, or a conflict that waits for the user, would stop a reminder for good. A new list doesn't extend the wait of a note that was already in the last one.
*   **The list and the stream are separate reasons to wait.** A device that is behind also waits for the notes that the stream changed, until it is up to date. See _When a device is up to date_ in <a class="reference-link" href="Transport.md">Transport</a>.

For example, Alice moves _Dentist_ from Monday to Friday on her phone, offline, and attaches a large photo to it. She then marks it as done:

| Change | On the relay |
| --- | --- |
| The list with _Dentist_ | Accepted first |
| The new date | Accepted. The desktop shows Friday, and raises no reminder. |
| The photo | Waits for its upload |
| The state _done_ | Accepted, as it doesn't depend on the photo |
| The empty list | Accepted. The desktop evaluates the reminders of _Dentist_, and finds it done. |

The last list doesn't wait for the photo, as an attachment doesn't touch reminders.

### Merging a chain of changes

When several rejected changes write the same register, the device doesn't merge each of them. It joins them into one change, and merges once:

| Version | Taken from |
| --- | --- |
| Base | The first change of the chain |
| Accepted | The change of the other device |
| Local | The last change of the chain |

The user wrote only the last version to be kept, and a merge for each step could save every version in between as a conflict. If changes between the first and the last depend on one and are needed by the other, they are joined too, so that the order stays valid.

The joined change must not claim to know more than the relay checked:

*   **Its `seen` is where the relay looked**, the lowest end of the log among the rejections of the chain. The cursor can already be later, but the device doesn't know which registers were read since then. If a change of the chain wasn't rejected, or the result writes registers that the chain didn't write, its own `seen` counts instead. The relay then finds these reads, and the device resolves them in a second exchange.
*   **It reads every register that the chain read or wrote**, and that it doesn't write itself. For example, the user restores a note, edits it and deletes it again, while another device deletes it. If the result kept the edit without naming `existence`, the relay would accept an edit of a deleted note.
*   **Edits don't outlive their deletion.** If the note stays deleted because both devices deleted it, the edits that the chain made before go into a revision.

The `tree` register has no value to merge, so moves aren't joined because of it. If another device moved a note in the meantime, all waiting moves are rejected at once. The device checks each of them for a cycle against the new tree, and pushes them again in order. This costs one more exchange, not one for each move.

### A change that waits for the user

A rejected change can need an answer of the user, such as whether to restore a deleted note, or the protected session. The changes that depend on it wait with it, and all others are pushed. Dropping the change also drops the writes that make no sense without it, such as a label on a note that stays deleted.