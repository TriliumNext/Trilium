---
type: fix
area: Import and export
---

Markdown export escapes a paragraph or line that is only a list or heading marker, such as `2024.`, `1)`, `+` or `#`. Before, importing the file back turned it into an empty list item or heading.
