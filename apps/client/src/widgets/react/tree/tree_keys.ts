/** The keys that move through a tree, those of Fancytree. Credits in `tree_model.ts`. */

import type { Tree, TreeNode } from "./tree_model";

/** Runs the action of a key that is pressed in the tree. Returns whether the key has one. */
export function runTreeKey<T>(tree: Tree<T>, key: string) {
    const { rows } = tree;
    const node = tree.currentNode ?? rows[0];
    if (!node) return false;

    switch (key) {
        case "ArrowDown":
            goTo(tree.getRelatedRow(node, 1));
            return true;
        case "ArrowUp":
            goTo(tree.getRelatedRow(node, -1));
            return true;
        case "ArrowRight":
            if (!node.isExpanded()) {
                if (node.isFolder()) void node.setExpanded();
            } else if (node.shownChildren) {
                goTo(tree.getRelatedRow(node, 1));
            }
            return true;
        case "ArrowLeft":
            if ((node.isExpanded() || node.isOpening()) && node.isFolder()) {
                void node.setExpanded(false);
            } else {
                goTo(getParentWithRow(tree, node));
            }
            return true;
        case "Backspace":
            goTo(getParentWithRow(tree, node));
            return true;
        case "Home":
            goTo(rows[0]);
            return true;
        case "End":
            goTo(rows.at(-1));
            return true;
        case "+":
        case "=":
            if (node.isFolder()) void node.setExpanded();
            return true;
        case "-":
            void node.setExpanded(false);
            return true;
        case "Enter":
        case " ":
            node.setActive();
            return true;
        default:
            return false;
    }
}

function goTo<T>(node: TreeNode<T> | null | undefined) {
    if (!node?.isActive()) {
        node?.setActive();
        return;
    }
    // The keyboard can come from another node, as after a click with Alt.
    node.setFocus();
    void node.scrollIntoView(true);
}

function getParentWithRow<T>(tree: Tree<T>, { parent }: TreeNode<T>) {
    return parent && tree.rows[parent.row] === parent ? parent : null;
}
