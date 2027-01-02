# Examples
These scenarios follow changes through Sync v2 step by step, with the values that each part sees. All of them use the same setup:

*   Alice has a desktop app (device `D`) and the mobile app (device `P`).
*   Her document is on the <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>, in blind mode, with a single scope.
*   The note `Kx8mW2pQr4Tn` has the title _Groceries_. The last write of its title has the sequence number 118.

## A single change

Alice renames the note to _Groceries for Saturday_ on her desktop, while her phone is connected.

### 1\. The desktop saves the note

`BNote.save()` writes the row and its entity change, as today. When the transaction commits, Sync v2 compares the old and the new row, finds that only the title differs, and adds a change to the outbox in the same transaction:

| Field | Value |
| --- | --- |
| `clientChangeId` | `c_7Hq2vLm0` |
| Register | `note:Kx8mW2pQr4Tn/title` |
| Base | 118 |
| Base value | _Groceries_ |
| New value | _Groceries for Saturday_ |

### 2\. The desktop builds the envelope

A few seconds after the last local change, the desktop prepares the push:

1.  The register key consists of the handle of the note and an HMAC of `note:Kx8mW2pQr4Tn/title`, 40 bytes in all. It is shortened to `a41f…` here. See _Register keys_ in <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.
2.  A random change key encrypts the value with the name of the register, its time and its `minReaderVersion`, padded to 128 bytes, with the register key, `D` and `c_7Hq2vLm0` as associated data.
3.  The change key is encrypted with the public half of the scope key of `root`, which is in its first generation.
4.  The device key of `D` signs the metadata and the hash of the segment.

The push is shown as JSON here. It is sent as CBOR, in less than 700 bytes. See <a class="reference-link" href="Wire%20format.md">Wire format</a>.

```json
{
    "type": "push",
    "deviceId": "D",
    "clientChangeId": "c_7Hq2vLm0",
    "counter": 57,
    "log": "L1",
    "base": { "a41f…": 118, "e02c…": 7 },
    "seen": 341,
    "writes": [ "a41f…" ],
    "scopes": [ "root" ],
    "changeKeyHashes": [ "91be…" ],
    "changeKeys": [ { "root": { "generation": 1, "ephemeralKey": "…", "key": "…" } } ],
    "segments": [ { "registerKey": "a41f…", "changeKey": 0, "nonce": "…", "ciphertext": "…" } ],
    "checks": { "root": { "log": "5c1e…", "state": "d07a…" } },
    "dataVersion": 251,
    "signature": "…"
}
```

`e02c…` is the `existence` register of the note, and starts with the same handle. The change reads it, but doesn't write it. See [Deleted while edited](#deleted-while-edited) below.

### 3\. The relay accepts it

The Durable Object of the document:

1.  Checks the signature with the public key of `D`, that `D` can write to the scope `root`, which holds both registers, and that the counter 57 is higher than the last one of `D`.
2.  Compares the base with its heads: `a41f…` is at 118 and `e02c…` at 7, as the change expects. No change after 341, the `seen` of the change, has read `a41f…`. The change also has a key for `root`, the only scope of the note, in its current generation.
3.  Gives the change the sequence number 342, stores it, and sets the head of `a41f…` and the last read of `e02c…` to 342.
4.  Adds the change to the log hash of the scope `root`.
5.  Answers `D` with `{ "type": "accepted", "clientChangeId": "c_7Hq2vLm0", "seq": 342 }`, and sends the change to the other devices of the scope, here `P`. In the stream of changes of `D`, it puts only the sequence number and the `clientChangeId`.

The relay never saw the title, the note ID or the field. It compared two register keys and two numbers. This costs one incoming message, a 20th of a request, and a few milliseconds.

### 4\. The desktop confirms

`D` marks the change in its outbox as accepted at 342, and doesn't send it again. The acceptance doesn't move its cursor. When `D` reaches 342 in its stream of changes, after any earlier change of another device, it checks the entry against its copy, records 342 as the head of the title, sets its cursor to 342, and removes the change from its outbox. See _The cursor_ in <a class="reference-link" href="Transport.md">Transport</a>.

### 5\. The phone applies it

`P` receives change 342:

1.  Verifies the signature of `D` against the list of paired devices.
2.  Checks that the relay was right to accept the change: 57 is higher than the last counter of `D`, and the title is at 118 and `existence` at 7 on the phone too.
3.  Decrypts the change key with the private half of the scope key, compares it with its hash, and decrypts the segment. A wrong register key in the associated data would make this fail.
4.  Writes the title to the note, records the head and sets its cursor to 342.
5.  Emits `ENTITY_CHANGE_SYNCED`, so that Froca and the note tree show the new title.
6.  Compares the hashes in the change with its own at 341, the `seen` of the change. Both are the same, so the phone and the desktop received the same log and hold the same data.

This takes less than a second after the push.

### If the phone was offline

When `P` connects again, it sends its cursor, for example `L1` and 330. The relay sends the changes 331 to 342, and `P` applies them in order.

If the title was also written at 335, and then replaced at 342, the relay has dropped the value of 335, but not the signed part of this change. `P` records 335 as the head without a value, and then applies 342, which is based on 335.

### If the answer is lost

The connection of the desktop breaks after step 3: the relay accepted the change as 342, but `D` doesn't receive the answer. Its cursor is at 341, and `c_7Hq2vLm0` is still in its outbox, marked as sent.

Meanwhile, Alice changes the title again, to _Groceries for Sunday_. As the first change was sent, the new one isn't joined with it. It is a change of its own, `c_9Tz4kRw1`, which names `c_7Hq2vLm0` in its base.

1.  `D` connects and sends its cursor, 341.
2.  The relay sends the part of the stream from 341 to 342. It holds only the entry `{ "seq": 342, "clientChangeId": "c_7Hq2vLm0" }`, as the change comes from `D` itself.
3.  `D` checks the entry against its copy of `c_7Hq2vLm0`, records 342 as the head of the title, and removes the change from its outbox. The database keeps _Groceries for Sunday_.
4.  `D` pushes `c_9Tz4kRw1`, now based on 342. It is accepted as 343.

If the relay had never received the first push, the stream would be empty, and `D` would send both changes, with the same `clientChangeId` as before. If the first push then arrived twice, the relay would answer the second one with 342 again.

### If the relay sends an old change again

The relay is run by somebody else, and tries to bring back an old title. It takes the change that wrote _Groceries_ as 118, and sends it to all devices as 343.

The signature is valid, as the desktop really made this change. However, its counter is 12, and the phone already received 57 from the desktop. Its base for the title is 64, and the title is at 342. The phone doesn't apply it, stops at 342, and tells Alice that the relay sent an invalid change. The desktop finds the same, as the change isn't in its outbox.

### If a device was revoked in the meantime

Alice loses her tablet, and revokes it from the phone while the desktop is offline with a change in its outbox.

1.  Alice types her password on the phone, which opens the owner key and signs the revocation.
2.  The phone creates the second generation of the scope key of `root`, a new pair, with its private half encrypted for the phone, for the desktop and for the recovery key, and the first generation encrypted with the second. The owner key signs this too.
3.  The desktop connects, finds the new key on the relay, and opens it with its encryption key.
4.  It encrypts the change key of its waiting change with the public half of the second generation, signs the change and pushes it. The register key `a41f…` and the base 118 are still valid, as the name key didn't change.

The tablet can't connect any more. If it got the new change in another way, it couldn't open it. Whoever found it can't revoke the phone or the desktop either, without Alice's password.

## A conflict on the title that merges

This is an edit conflict, resolved with a merge.

The desktop is offline on a train. Both devices start from the title _Groceries for Saturday_, at 342.

*   On the phone, Alice writes _Groceries for Saturday (market)_. The relay accepts it as 343.
*   On the desktop, she writes _Shared groceries for Saturday_. The change waits in the outbox, based on 342.

When the desktop connects again:

1.  It receives 343 and pushes its change, based on 342.
2.  The relay rejects it: the head of the title is 343.
3.  The desktop has three versions:

| Version | Title |
| --- | --- |
| Base (from the outbox) | _Groceries for Saturday_ |
| Accepted (343) | _Groceries for Saturday (market)_ |
| Local | _Shared groceries for Saturday_ |

4.  The phone added text at the end, and the desktop changed the start. The edits don't overlap, so the merge by characters gives _Shared groceries for Saturday (market)_.
5.  The desktop writes the merged title locally, and pushes it based on 343. It is accepted as 344, and the phone shows the merged title.

Nobody is asked anything, and nothing is lost.

## A conflict on the title that doesn't merge

This is an edit conflict too, but the edits overlap, so the accepted version stays.

Both devices start from _Groceries_, at 118.

*   The phone writes _Groceries for Saturday_, accepted as 119.
*   The desktop, offline, writes _Shopping list_.

Both edits replace the same word, so they overlap. The desktop:

1.  Keeps _Groceries for Saturday_ as the title, as it was accepted first.
2.  Saves _Shopping list_ in a revision of the note, marked as a conflict. Revisions are only added, so this is an ordinary change, accepted at once.
3.  Shows a notification: _The title of "Groceries for Saturday" was changed on another device. Your version is kept in the revisions._

## A conflict in the content of a code note

A script note of more than 4 KB has these lines in its content, the blob `B1`, at 500:

```javascript
const total = items.length;
log(`Items: ${total}`);
return total;
```

*   The phone changes the second line to ``log(`Shopping items: ${total}`);``. It uploads the blob `B2`, and the change of `content` to `B2` is accepted as 501.
*   The desktop, offline, changes the first line to `const total = items.filter(i => !i.done).length;`, with the blob `B3`.

The desktop's change, based on 500, is rejected. The desktop:

1.  Downloads `B2`, and takes `B1` as the base, as the outbox names it.
2.  Merges by lines: the phone changed line 2, the desktop line 1.

```javascript
const total = items.filter(i => !i.done).length;
log(`Shopping items: ${total}`);
return total;
```

3.  Uploads the merged content as the blob `B4`, and pushes the change of `content` to `B4`, based on 501. The relay accepts it only once `B4` is stored.

`B3` is never referenced by an accepted change, so the relay erases it.

If both devices had changed the same line, the merge would keep the accepted content, and save the desktop's version as a revision marked as a conflict.

## Deleted while edited

This is a dependency conflict: the edit depends on a note that no longer exists.

The phone deletes the note. The desktop, offline, edits its content.

The deletion writes the `existence` register, and the edit writes `content`. Different registers don't conflict, so the heads alone would accept both, and the edit would go to a deleted note. For this reason, a change also has the `existence` register of every entity it writes in its base, even when it doesn't write that register. The same applies to the notes that the entity depends on, such as the parent of a new note. See <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a>.

1.  The deletion is accepted as 610, and the head of `existence` becomes 610.
2.  The desktop's edit has `existence` at 7 in its base, so the relay rejects it.
3.  The desktop shows: _"Groceries for Saturday" was deleted on another device._ with _Restore_ and _Discard my changes_.
4.  _Restore_ pushes a change that writes `existence` and `content`, based on 610, and `tree`, as the note returns to its place in the tree. _Discard my changes_ keeps the note deleted, and saves the edit in a revision of the deleted note, which can still be restored from _Recent changes_.

## Edited while deleted

This is the same dependency conflict, found from the other side.

The same two changes, in the other order: the phone edits the content of the note, and the desktop, offline, deletes it. Both devices start from 605, and `existence` is at 7.

1.  The phone's edit writes `content` and reads `existence`. It is accepted as 610, which becomes the head of `content` and the last read of `existence`.
2.  The desktop connects, applies 610, and pushes its deletion. The change writes `existence`, with 7 in its base and 605 as `seen`.
3.  The base is current, as nothing wrote `existence` after 7. But the last read, 610, is later than 605, so the relay rejects the deletion.
4.  The desktop finds that the content changed after 605. It restores the note with the new content, and shows: _"Groceries for Saturday" wasn't deleted, as it was edited on another device._ with _Delete anyway_.
5.  _Delete anyway_ pushes a new deletion with 610 as `seen`, which is accepted.

The relay rejects the deletion in the same way if the phone added a note under _Groceries for Saturday_, as a new note reads the `existence` of its parent. The desktop couldn't have listed that note in its deletion, because it didn't know about it.

## Restored on another device

The phone deletes the folder _Trips_, which contains _Lisbon_ and _Packing list_. Both have a label `#done`.

1.  The phone writes the `existence` of the three notes, of their branches and of the two labels, in one change. Each value is `{ "deleted": true, "deleteId": "kX3vQ9aLm2" }`. It is accepted as 620.
2.  The desktop applies it, and stores the ID in the `deleteId` column of each row.
3.  The user restores _Trips_ from _Recent changes_ on the desktop. `restoreNoteAndDescendants()` finds the other rows by this ID, as if the desktop had deleted them itself.
4.  The desktop pushes one change that writes the `existence` of all of them, based on 620, and `tree`.

_Porto_, which was deleted from the folder a week earlier, has another ID, and stays deleted.

## Several changes made offline

The desktop is offline at 900. Alice creates the note _Recipes_, adds the label `#food` to it, and renames the note _Groceries_ to _Shopping_ and then to _Shopping list_. Meanwhile, the phone renames _Groceries_ to _Weekly groceries_, accepted as 901.

The outbox of the desktop holds three changes, as the second new title was joined with the first:

| Change | Writes | Base |
| --- | --- | --- |
| `c1` | The note _Recipes_ and its branch | 0 for the new registers, and the `existence` of the root |
| `c2` | The label `#food` | 0 for the new registers, and `c1` for the `existence` of _Recipes_ |
| `c3` | The title _Shopping list_ | 118 for the title of _Groceries_, and 7 for its `existence` |

When the desktop connects:

1.  It receives 901. As the title has a write in the outbox, it keeps _Shopping list_ in the database, and stores _Weekly groceries_ for the merge.
2.  It sends `c1`, `c2` and `c3` in one push.
3.  The relay accepts `c1` as 902. For `c2`, it finds that the head of the `existence` of _Recipes_ is 902, which is `c1` of the same device, and accepts it as 903.
4.  It rejects `c3`, as the title is at 901. `c1` and `c2` don't depend on it and stay accepted.
5.  The desktop merges once, with _Groceries_ as the base, _Weekly groceries_ as the accepted title and _Shopping list_ as its own. They overlap, so _Weekly groceries_ stays and _Shopping list_ becomes a revision. _Shopping_ was never sent, and nobody is asked about it.

## Two moves that would form a cycle

This is a tree conflict.

The notes _Projects_ and _Archive_ are both children of the root. At the same time, the phone moves _Archive_ under _Projects_, and the desktop moves _Projects_ under _Archive_.

Each move deletes the branch under the root, creates one under the new parent, and writes the `tree` register of the document. Creating a note or changing its position doesn't write `tree`, so only moves, clones and restored notes wait for each other.

1.  The phone's move is accepted as 700, and the head of `tree` becomes 700.
2.  The desktop's move, with `tree` at 699 in its base, is rejected.
3.  The desktop applies 700, and checks its move again: _Projects_ under _Archive_, which is now under _Projects_, would be a cycle.
4.  The desktop drops its move, and shows: _"Projects" wasn't moved, as "Archive" was moved under it on another device._

## Two moves of the same note

This is a tree conflict, and also an edit conflict on the branch that both moves delete.

_Groceries_ is under _Inbox_. The phone moves it to _Home_, and the desktop, offline, moves it to _Shopping_. Both devices start from 800.

|  | Phone | Desktop |
| --- | --- | --- |
| Deletes the branch | _Inbox_ → _Groceries_ | _Inbox_ → _Groceries_ |
| Creates the branch | _Home_ → _Groceries_ | _Shopping_ → _Groceries_ |

1.  The phone's move is accepted as 801. It becomes the head of `tree`, and of the `existence` of both of its branches.
2.  The desktop's move is rejected: `tree` and the `existence` of _Inbox_ → _Groceries_ are at 801.
3.  The desktop applies 801, and finds that the branch it wanted to move was moved to _Home_.
4.  It drops its move, so that the note isn't in two places, and shows: _"Groceries" was moved to "Home" on another device._ with _Move to "Shopping"_.
5.  _Move to "Shopping"_ pushes a new move, from _Home_ to _Shopping_, based on 801.

## Other entities

The scenarios above are about notes and branches. The tables below show the same rules for the other entities. In each row, both devices start from the same state, the change of the phone is accepted first, and the desktop resolves the conflict. See <a class="reference-link" href="Conflicts%20and%20merges.md">Conflicts and merges</a> for the types, and <a class="reference-link" href="Changes%20and%20registers.md">Changes and registers</a> for the registers.

### Labels

The note _Groceries_ has the label `#status=todo`, unless the row says otherwise.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| `#status=doing` | `#status=done` | Edit conflict on `value` | _doing_ stays. The user is told that _done_ was dropped. |
| `#status=doing` | Adds `#priority=high` | None | Both are kept. |
| `#status=doing` | Moves `#status` to the top of the list | None, as `value` and `position` are two registers | Both are kept. |
| `#status=doing` | Deletes `#status` | Dependency conflict | The edit wins: `#status=doing` stays, and the user is told. |
| Deletes `#status` | `#status=done` | Dependency conflict | The label stays deleted. The user is told that _done_ was dropped. |
| Makes `#status` inheritable, which deletes it and creates another label | `#status=done` | Dependency conflict, as the old label is deleted | As above. The new label keeps _todo_. |
| Adds `#status=doing` to a note without the label | Adds `#status=done` | None for the relay, as the two labels have different IDs | If `#status` is defined with a single value, _doing_ stays and the user is told. Otherwise, the note has both. |
| Adds `#archived` | Adds `#archived` | None for the relay | The desktop deletes its own, as both are the same. |

### Relations

The note _Groceries_ has the relation `~template` to the note _List_.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Sets `~template` to _Checklist_ | Sets `~template` to _Table_ | Edit conflict on `value` | _Checklist_ stays. The user is told that _Table_ was dropped. |
| Deletes the note _Table_ | Sets `~template` to _Table_ | Dependency conflict, as the relation reads the `existence` of its target | The relation stays on _List_, and the user is told. |
| Sets `~template` to _Table_ | Deletes the note _Table_ | Dependency conflict | The desktop pushes the deletion again, and deletes the relation with it. Nobody is asked. |

### Clones

The note _Groceries_ is in _Home_ and in _Work_.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Removes it from _Home_ | Removes it from _Work_ | Dependency conflict, as each deletion reads the other branch | The note stays in _Work_, and the user of the desktop is told. |
| Removes it from _Home_ | Removes it from _Home_ | Edit conflict, with the same value on both sides | Nothing is left to push. |
| Removes it from _Home_ | Deletes _Work_, with everything in it | Dependency conflict | The desktop drops the whole deletion, as it would now delete _Groceries_ too. The user is told, and can delete it anyway. |
| Removes it from _Home_ | Moves it from _Work_ to _Shop_ | Dependency conflict | The desktop pushes the move again, without asking. The note is only in _Shop_. |

### Attachments

The note _Groceries_ has the attachment _receipt.png_.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Renames it to _market.png_ | Replaces the image | None, as `title` and `content` are two registers | Both are kept. |
| Replaces the image | Replaces the image with another one | Edit conflict on `content`, which can't be merged | The image of the phone stays. That of the desktop becomes a new attachment, and the user is told. |
| Removes the image from the text, so that the attachment is scheduled for erasure | Adds the image to the text again elsewhere, so that it isn't scheduled any more | Edit conflict on the `content` of the note, and on `scheduledErasure` of the attachment | The desktop merges the text, and then sets `scheduledErasure` by whether the merged text still uses the image. Nobody is told. |

### Options

Only synchronized options are shown. An option of the device, such as the theme, never leaves it.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Sets the language of the interface to German | Sets it to French | Edit conflict on `value` of `locale` | German stays. The user is told that French was dropped. |
| Adds Romanian to the content languages | Adds Italian | Edit conflict on `value` of `languages`, a list | The lists are merged, with both languages. |
| Changes the password | Changes the password to another one | Edit conflict on four options | The password of the phone stays. The desktop drops its whole change, and tells the user that the password set on the other device is the valid one. |

A new password writes two salts, a hash and the encrypted data key, in one transaction. They are one change, so they can't mix: a hash of one password with the salt of the other would lock the user out. The new owner key is in the same change, so the password that stays also opens the owner key that stays.

### ETAPI tokens

The token _Home Assistant_ was created on the desktop.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Creates the token _Backup script_ | Creates the token _Calendar_ | None | Both are kept. |
| Renames it to _HA_ | Renames it to _Smart home_ | Edit conflict on `name` | _HA_ stays, and the user is told. Both names work with the same token. |
| Renames it to _HA_ | Deletes it | Dependency conflict | The token is deleted. Here, the edit doesn't win: somebody who deletes a token wants to revoke access. |
| Deletes it | Renames it | Dependency conflict | The token stays deleted, and nobody is asked. |

### Revisions

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Saves a revision of _Groceries_ | Saves another revision | None, as each has its own ID | Both are kept. |
| Describes a revision as _Before the party_ | Describes it as _Full list_ | Edit conflict on `description` | _Before the party_ stays, and the user is told. |
| Protects the note, which encrypts its revisions | Saves a revision, which isn't encrypted | See below | The desktop encrypts its revision, and pushes it again. |

The last row needs a rule of its own. The revision is new, so it writes no register that the phone wrote, and the relay would accept it, readable in a protected note. A new revision therefore also reads the `protection` of its note, which makes this a dependency conflict. An edit of the title or the content of the note reads it too.

### Extracted text

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Extracts the text of an image by OCR | Extracts the text of the same image | Edit conflict on `extractedText` | The text of the phone stays. Nobody is told, as the desktop can extract it again. |

### Positions

_Groceries_ is at 10 and _Recipes_ at 20, under the same parent.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Adds _Holiday_ between them, at 15 | Adds _Ideas_ between them, at 15 too | None | Both are at 15, and ordered by their note ID on every device. |
| Adds _Holiday_ at the end, at 30 | Adds _Ideas_ at the end, at 30 | None | The same |
| Moves _Recipes_ to the top, at 0 | Adds _Ideas_ between them, at 15 | Dependency conflict on the `position` of _Recipes_ | The desktop puts _Ideas_ after _Groceries_ again, and pushes it without asking. |

### Erasures

_Old list_ was deleted a month ago, and is due to be erased.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Erases it | Erases it | The `existence` in the base is gone | The desktop drops its change, as nothing is left to erase. |
| Restores it from _Recent changes_ | Erases it | `existence` was written | The note stays. Nobody is told. |
| Erases it | Restores it, offline | The `existence` in the base is gone | The desktop still holds the note, and asks whether to create it again. |

### Notifications

Both devices show a reminder for _Groceries_ at 18:00. The ID of a notification is made of its name and its time, so both create the same one.

| Phone, accepted first | Desktop, second | Conflict | Result |
| --- | --- | --- | --- |
| Raises the reminder of 18:00 | Raises it too | Edit conflict, with the same value on both sides | Nothing is left to push. There is one notification. |
| Marks it as read | Marks it as read | Edit conflict, with the same value on both sides | Nothing is left to push. |
| Dismisses it | Marks it as read | Dependency conflict | The notification stays dismissed, and nobody is told. |
| Marks it as read | Dismisses it | Dependency conflict | The desktop pushes the dismissal again. A dismissal always wins. |
| Dismisses the one of 18:00 | Raises the next one, of 19:00 | Dependency conflict, as raising reads the erased generations | The desktop pushes the notification again, as 19:00 is later. It is shown. |
| Dismisses the one of 19:00 | Dismisses the one of 18:00, offline | Edit conflict on the erased generations | Both are kept, so neither is raised again. |
| Trims the one of 18:00, as there are more than 200 | Was off, and raises it now | Dependency conflict | The desktop drops it, as 18:00 is erased. |
| Snoozes the reminder at 18:01 | Dismisses it at 18:05 | Edit conflict on `#reminder:state` | The desktop pushes the dismissal again, as it is the later answer. |
| Dismisses the reminder at 18:05 | Snoozed it at 18:01, offline | Edit conflict on `#reminder:state` | The dismissal stays. Nobody is told. |