---
type: improvement
area: Attributes
closes: [11721, 12743]
---

A label definition can now give new notes a default value, set in its new _Default value_ field. The value is evaluated like `#titleTemplate`, so `${now.format('YYYY-MM-DD')}` fills a date field with today's date for every new row of a table or note set. A value set on creation or by a template still wins, and notes created by an import, a script or ETAPI are left unchanged.
