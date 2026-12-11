---
type: overview
---

This is a maintenance release of 0.108, mostly for the mobile app that 0.108.0 introduced. The app now sets up sync with a server password that contains accented letters, a note created inside a protected note on a phone is protected as well, and repairing a sync mismatch from a phone can no longer erase large files on the sync server.

It also fixes two security issues of limited reach, in shared notes and in safe import. Updating is recommended for an instance that shares notes or imports archives from others.

The other fixes cover a server that crashed at startup when unpacked over an older installation, Docker containers that opened an empty document after an upgrade, and freezes in the tree, in revisions and in collections. Devices on 0.108.0 keep syncing with this version, so they can be updated in any order.
