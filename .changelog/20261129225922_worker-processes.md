---
type: improvement
area: Performance
---

Slow searches, imports, exports, office document previews and password checks no longer freeze the app while they run. Searches are answered from a copy of the note cache in a separate process, which uses extra memory; `searchWorker` in `config.ini` (`TRILIUM_GENERAL_SEARCHWORKER`) turns that off.
