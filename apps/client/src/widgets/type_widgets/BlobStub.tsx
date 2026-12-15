import "./BlobStub.css";

import type { BlobDownloadStatus, WebSocketMessage } from "@triliumnext/commons";
import { useCallback, useEffect, useState } from "preact/hooks";

import frocaUpdater from "../../services/froca_updater";
import { t } from "../../services/i18n";
import options from "../../services/options";
import server from "../../services/server";
import { subscribeToMessages, unsubscribeToMessage } from "../../services/ws";
import Button from "../react/Button";
import NoItems from "../react/NoItems";
import { TypeWidgetProps } from "./type_widget";

/**
 * Shown in place of the content when a note's blob is a stub: a pull left its content out, to
 * download it afterwards or because it exceeds the device's blob size limit
 * (`syncMaxBlobContentSize`, set on mobile). Opening the note downloads the content from the sync
 * server right away, and the note shows it once `froca_updater.processDownloadedBlob()` reloads it.
 * When the download cannot complete, the widget offers to open the note on the sync server.
 * Rendering this instead of an editor is also a data-safety guard: it prevents the empty stub
 * content from being saved back over the real content on the server.
 */
export default function BlobStub({ note }: TypeWidgetProps) {
    const [ state, setState ] = useState<"downloading" | "unavailable" | "failed">("downloading");
    const { blobId } = note;

    const download = useCallback(async () => {
        setState("downloading");
        try {
            const { status } = await server.post<{ status: BlobDownloadStatus }>(`sync/download-blob/${encodeURIComponent(blobId)}`);
            if (status === "downloaded") {
                await frocaUpdater.processDownloadedBlob(blobId);
            } else if (status === "unavailable") {
                setState("unavailable");
            }
        } catch {
            setState("failed");
        }
    }, [ blobId ]);

    useEffect(() => {
        const onMessage = (message: WebSocketMessage) => {
            if (message.type === "blob-download" && message.blobId === blobId && message.outcome !== "downloaded") {
                setState(message.outcome);
            }
        };
        subscribeToMessages(onMessage);
        void download();
        return () => unsubscribeToMessage(onMessage);
    }, [ blobId, download ]);

    if (state === "downloading") {
        return <NoItems className="note-detail-blob-stub" icon="bx bx-loader bx-spin" text={t("blob_stub.downloading")} />;
    }

    const syncServerHost = options.get("syncServerHost");
    const url = syncServerHost ? `${syncServerHost.replace(/\/+$/, "")}/#root/${note.noteId}` : null;

    return (
        <NoItems className="note-detail-blob-stub" icon="bx bx-cloud-download"
            text={t(state === "failed" ? "blob_stub.download_failed" : "blob_stub.not_synced")}>
            <div className="blob-stub-actions">
                {state === "failed" && <Button text={t("blob_stub.try_again")} onClick={download} />}
                {url && (
                    <Button
                        kind="primary"
                        text={t("blob_stub.open_on_server")}
                        onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                    />
                )}
            </div>
        </NoItems>
    );
}
