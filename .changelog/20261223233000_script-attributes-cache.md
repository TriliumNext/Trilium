---
type: fix
area: Scripting
---

Returning `note.getAttributes()` from `api.runOnBackend()` could break the relations of that note for other backend code.
