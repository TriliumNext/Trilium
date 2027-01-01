---
type: fix
area: Sync
---

Two devices could keep overwriting each other's version of the same data on the sync server, sending it again with every sync. The sync now stops and reports the problem.
