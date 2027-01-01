# Compatibility between versions
In Sync v2, devices with different versions of Trilium synchronize the same document. This replaces the same `syncVersion` that v1 requires of every device.

## The relay doesn't look at the content

A blind relay can't read the values of a change, so it never refuses a change because of its format. A trusted relay refuses a change only for the rules of the server, never for an unknown field.

## Replicas keep what they can't apply

A change with a kind or a field that the device doesn't know isn't dropped. The device keeps it, and applies it after an update. In v1, a skipped change causes a permanent mismatch.

## Minimum reader version

Every change has `minReaderVersion`, the oldest version of Trilium that can apply it. A device older than that knows that it is behind, and asks the user to update it.

## Merges

A merge runs on one device only, the one whose change was rejected. Its result is an ordinary change. Merge code can therefore differ between versions without making devices differ.