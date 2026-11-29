import { assignHeadingIds, getBlobTag, type TocOutlineItem } from "@triliumnext/commons";

/**
 * The ids of `outline`, headings with normalized titles in document order, read from the blob
 * `blobId`. The cache and the marking of a preview compute them alike.
 */
export function getHeadingIds(
    outline: TocOutlineItem[], blobId: string, isProtected: boolean, isCut: boolean
) {
    return assignHeadingIds(outline, getBlobTag(blobId), isProtected, { isCut });
}

/**
 * Turns the nesting depths of the entries that an outline keeps, passed in document order, into
 * levels: an entry is one level below the nearest kept entry before it with a smaller depth. An
 * entry that is not kept is never passed, so the entries under it nest as if it were absent. The
 * generators and the reference listing compute levels alike.
 */
export function createLevelTracker() {
    const depths: number[] = [];
    return (depth: number) => {
        while ((depths.at(-1) ?? -Infinity) >= depth) {
            depths.pop();
        }
        depths.push(depth);
        return depths.length;
    };
}
