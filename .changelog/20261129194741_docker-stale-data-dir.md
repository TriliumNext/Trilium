---
type: fix
area: Server
---

Docker containers whose volume was mounted at `/home/node/.local/share/trilium-data` opened a new, empty document after an upgrade instead of the existing notes.
