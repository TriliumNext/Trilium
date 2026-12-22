import scissorsIcon from '../icons/scissors.svg?raw';
import { ButtonView, HtmlDataProcessor, Plugin } from 'ckeditor5';
import type { ViewDocumentFragment } from 'ckeditor5';

import { viewToIndentedPlainText } from './clipboard_plain_text_indent.js';

export default class CutToNotePlugin extends Plugin {

    private htmlDataProcessor!: HtmlDataProcessor;

	init() {
		const t = this.editor.t;

		this.htmlDataProcessor = new HtmlDataProcessor(this.editor.editing.view.document);

		this.editor.ui.componentFactory.add( 'cutToNote', locale => {
			const view = new ButtonView( locale );

			view.set( {
				label: t('Cut selection into a sub-note'),
				icon: scissorsIcon,
				tooltip: true
			} );

			view.on('execute', () => {
				this.editor.config.get('cutToNote')?.cut();
			});

			return view;
		} );

		this.editor.getSelectedHtml = () => this.getSelectedHtml();
		this.editor.getSelectedPlainText = () => this.getSelectedPlainText();
		this.editor.removeSelection = () => this.removeSelection();
	}

	getSelectedHtml() {
		return this.htmlDataProcessor.toData(this.getSelectedViewFragment());
	}

	/**
	 * Returns the selected content as plain text, through the same `viewToIndentedPlainText()` the
	 * native copy uses for the `text/plain` clipboard flavor.
	 */
	getSelectedPlainText() {
		return viewToIndentedPlainText(this.editor, this.getSelectedViewFragment());
	}

	/**
	 * Returns the selected content as a view fragment.
	 *
	 * A multi-cell table selection goes through `TableSelection#getSelectionAsFragment()`, the
	 * same crop the native table copy uses, so it serializes as a table of just the selected
	 * cells. The downcast runs through the clipboard pipeline so editor-only list bookkeeping
	 * (data-list-item-id) is skipped, matching what a native copy produces.
	 */
	private getSelectedViewFragment(): ViewDocumentFragment {
		const model = this.editor.model;
		const tableFragment = this.editor.plugins.has("TableSelection")
			? this.editor.plugins.get("TableSelection").getSelectionAsFragment()
			: null;

		return this.editor.data.toView(
			tableFragment ?? model.getSelectedContent(model.document.selection),
			{ isClipboardPipeline: true }
		);
	}

	async removeSelection() {
		const model = this.editor.model;

		model.deleteContent(model.document.selection);
		this.editor.execute("paragraph");

		await this.editor.config.get('cutToNote')?.saveNow();
	}
}

declare module 'ckeditor5' {
	interface EditorConfig {
		cutToNote?: {
			/** Moves the selection into a new child note of the note the editor holds. */
			cut(): void;
			/** Saves the note now, once the selection is removed, rather than after the usual delay. */
			saveNow(): Promise<void>;
		};
	}
}
