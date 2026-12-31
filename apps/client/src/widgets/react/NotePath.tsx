import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";

import type FNote from "../../entities/fnote";
import tree from "../../services/tree";

/**
 * The ancestor path of a note, marked up like `tree.formatNotePath()` so the shared stylesheet
 * hides the brackets and draws the separators as arrows, as the note list's search results do.
 * `path` is a title of `tree.getNotePathTitle()`, with its parts apart by " › ".
 */
export default function NotePath({ path }: { path: string }) {
    const segments = path.split(" › ");

    return (
        <small>
            <span className="note-path">
                <span className="path-bracket"> (</span>
                {segments.map((segment, index) => (
                    <Fragment key={index}>
                        <span>{segment}</span>
                        {index < segments.length - 1 && <span className="path-delimiter"> / </span>}
                    </Fragment>
                ))}
                <span className="path-bracket">)</span>
            </span>
        </small>
    );
}

/**
 * The titles of the ancestors of the note's best path, without the root and the note itself, as
 * `tree.getNotePathTitle()` writes them: `undefined` while they load, for a note right under the
 * root, and while `enabled` is false.
 */
export function useNoteAncestorsTitle(note: FNote | null | undefined, enabled = true) {
    const [ title, setTitle ] = useState<string>();

    useEffect(() => {
        if (!enabled) {
            setTitle(undefined);
            return;
        }

        const ancestorIds = note?.getBestNotePath()?.slice(1, -1) ?? [];
        if (ancestorIds.length === 0) {
            setTitle(undefined);
            return;
        }

        let cancelled = false;
        void tree.getNotePathTitle(ancestorIds.join("/")).then((pathTitle) => {
            if (!cancelled) setTitle(pathTitle);
        });
        return () => {
            cancelled = true;
        };
    }, [ note, enabled ]);

    return title;
}
