# Compaction and erasure
Every register write holds the whole new value, so the current state of a document is the latest write of each register. The relay compacts its log with this rule, without reading anything.

## Compaction

The relay keeps, for each register key, only the latest accepted write, and drops older changes once no device needs them. A change whose writes are all superseded disappears.

Compaction happens for each scope, and after a rotation of keys, a device uploads the compacted state encrypted with the new keys.

## A new device

A new device downloads the compacted state of its scopes, which is about what `entity_changes` is today, and then follows the live changes from the sequence number of the state.

The compacted state is downloaded over HTTP, as a snapshot. In the <a class="reference-link" href="Cloudflare%20relay.md">Cloudflare relay</a>, the snapshot is a file in R2.

## Deletions

A deletion is a write of the `existence` register, a tombstone. The relay keeps it until the cursors of all registered devices have passed it, then drops it.

## Erasure

Erasing a note deletes its writes and its blobs on the relay. In v1, the erasure of blobs isn't synchronized at all.

## The hash of the log

The relay keeps a running hash of the accepted changes. A device compares its state with it at any point. A difference means corruption or a bug, and is reported, not repaired in a loop.