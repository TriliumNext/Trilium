---
type: warning
---

**Docker users: check your volume path before pulling this image.** If your volume is mounted at `/home/node/.local/share/trilium-data` and you have run v0.106 to v0.108, those versions did not use your volume: they stored the notes you wrote since that upgrade inside the container, and pulling a new image deletes them. Before pulling, stop the container (without removing it) and copy its whole data directory out with `docker stop <container>` and `docker cp <container>:/home/node/trilium-data ./trilium-data-recent`, then change the path after the colon in your volume mount to `/home/node/trilium-data`. Since v0.108.1, Trilium refuses to start when your notes are at the old path and there are none at the new one, instead of opening an empty document.
