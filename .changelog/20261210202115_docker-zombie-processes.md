---
type: fix
area: Server
closes: [13110]
---

The Docker container piled up defunct processes left behind by the host's health checks until it was restarted.
