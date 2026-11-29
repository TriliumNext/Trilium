---
type: improvement
area: Server
---

A Docker or Kubernetes container whose notes are not on a mounted volume now warns about it in its logs at every start, since recreating the container deletes them.
