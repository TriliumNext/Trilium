import { useEffect, useRef } from "preact/hooks";
import content_renderer from "../../../services/content_renderer";
import froca from "../../../services/froca";
import "./NoteEmbeddable.css";

/**
 * Renders an arbitrary Trilium note inside an Excalidraw embeddable element, reusing the shared
 * {@link content_renderer}. Excalidraw hands us a sized box (via its `renderEmbeddable` prop); we
 * mount the rendered note content into it, opting into `interactive` so live note types
 * (collections, web views) behave the same as they do in an included note. With `isReadOnly`, a
 * collection takes no changes and has no controls to switch its view or set its options.
 */
export default function NoteEmbeddable({ noteId, isReadOnly }: { noteId: string, isReadOnly?: boolean }) {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let cancelled = false;
        const container = ref.current;
        if (!container) {
            return;
        }

        // Holds the rendered content while it is mounted so the cleanup can unmount any interactive
        // widgets it carries (collections, web views) — their standalone Preact roots would otherwise
        // leak, keeping event subscriptions, maps and Bootstrap dropdowns alive after the embed is gone.
        let rendered: JQuery<HTMLElement> | undefined;

        (async () => {
            const note = await froca.getNote(noteId);
            if (!note || cancelled) {
                return;
            }

            const { $renderedContent } = await content_renderer.getRenderedContent(note, {
                interactive: true, mediaEnvironment: "embedded", isCollectionReadOnly: isReadOnly
            });
            if (cancelled) {
                // We were unmounted while rendering; tear down what was just mounted.
                content_renderer.disposeInteractiveContent($renderedContent);
                return;
            }

            rendered = $renderedContent;
            container.replaceChildren(...$renderedContent.toArray());
        })();

        return () => {
            cancelled = true;
            if (rendered) {
                content_renderer.disposeInteractiveContent(rendered);
            }
        };
    }, [ noteId, isReadOnly ]);

    return <div ref={ref} className="canvas-note-embeddable ck-content" />;
}
