import { Plugin } from 'ckeditor5';

import { getContentEmbedDom } from './content_embed/content_embed.js';

export default class ScrollOnUndoRedoPlugin extends Plugin {
	init() {
		const editor = this.editor;

		const scrollToSelection = () => {
			// Ensure scroll happens in sync with DOM updates
			requestAnimationFrame(() => {
				if (editor.state === 'destroyed') return;
				// While the content of the embed has the focus, it scrolls to its own caret.
				const embed = editor.model.document.selection.getSelectedElement();
				if (getContentEmbedDom(editor, embed)?.contains(document.activeElement)) return;
				editor.editing.view.scrollToTheSelection();
			});
		};

		// Scroll to selection after undo/redo to keep cursor in view
		editor.commands.get('undo')?.on('execute', scrollToSelection);
		editor.commands.get('redo')?.on('execute', scrollToSelection);
	}
}
