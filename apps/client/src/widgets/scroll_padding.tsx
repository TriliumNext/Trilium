import { useEffect, useRef, useState } from "preact/hooks";

import options from "../services/options";
import { useIsNoteReadOnly, useNoteContext } from "./react/hooks/note_context";
import { useTriliumOptionBool } from "./react/hooks/options";
import { WithLazyModule } from "./react/LazyComponent";

export default function ScrollPadding() {
    const { note, noteContext, parentComponent, ntxId, viewScope } = useNoteContext();
    const ref = useRef<HTMLDivElement>(null);
    const [height, setHeight] = useState<number>(10);
    // There is nothing to place the caret at the end of when the note can't be edited. The check is
    // asynchronous, answering `undefined` until it settles; a read-only database is reported as not
    // read-only (there is no editing to switch to), so it has to be ruled out separately.
    const { isReadOnly } = useIsNoteReadOnly(note, noteContext);
    const isEnabled = ["text", "code"].includes(note?.type ?? "")
        && viewScope?.viewMode === "default"
        && note?.isContentAvailable()
        && !note?.isTriliumSqlite()
        && !note?.isMarkdown()
        && !note?.isHandwriting()
        && !note?.isIconPack()
        && isReadOnly === false
        && !options.is("databaseReadonly");

    const refreshHeight = () => {
        if (!ref.current) return;
        const container = ref.current.closest(".scrolling-container") as HTMLElement | null;
        if (!container) return;
        setHeight(Math.round(container.offsetHeight / 2));
    };

    useEffect(() => {
        if (!isEnabled) return;

        const container = ref.current?.closest(".scrolling-container") as HTMLElement | null;
        if (!container) return;

        // Observe container resize
        const observer = new ResizeObserver(() => refreshHeight());
        observer.observe(container);

        // Initial resize
        refreshHeight();

        return () => observer.disconnect();
    }, [ note, isEnabled ]); // re-run when note changes

    return (isEnabled ?
        <div
            ref={ref}
            className="scroll-padding-widget"
            style={{ height: `${height}px` }}
            onClick={() => parentComponent.triggerCommand("scrollToEnd", { ntxId })}
        />
        : <div />
    );
}

const loadPageButtons = () => import("./page_buttons");

/**
 * The page buttons of a scroller, which load only in E-ink mode. Goes last in the scroller.
 * `hasPageKeys` is for the scroller of a note, which Page Up and Page Down also move.
 */
export function EInkPageButtons({ hasPageKeys }: { hasPageKeys?: boolean }) {
    const [ eInkMode ] = useTriliumOptionBool("eInkMode");
    return (
        <div className="page-buttons-host">
            {eInkMode && (
                <WithLazyModule load={loadPageButtons}>
                    {({ default: PageButtons }) => <PageButtons hasPageKeys={hasPageKeys} />}
                </WithLazyModule>
            )}
        </div>
    );
}
