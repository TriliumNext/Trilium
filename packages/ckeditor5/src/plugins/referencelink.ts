import {
	ClickObserver, type ClipboardInputTransformationEvent, ClipboardPipeline, Command, type Editor,
	LinkEditing, ModelElement, ModelLivePosition, type ModelPosition, Plugin, toWidget,
	UpcastWriter, type ViewDocumentClickEvent, ViewElement, viewToModelPositionOutsideModelElement,
	Widget
} from "ckeditor5";

import {
	APP_LINK_SCHEME, DEV_APP_LINK_SCHEME, getNoteHashFromAppLink
} from "@triliumnext/commons/src/lib/app_links.js";

import type { LinkedBlockChangedEvent } from "./block_reference/block_reference_editing.js";

export default class ReferenceLink extends Plugin {
	static get requires() {
		return [ ReferenceLinkEditing ];
	}
}

class ReferenceLinkCommand extends Command {

	/**
	 * Inserts a reference to `href` at `position`, or at the selection, or in place of the `replace`
	 * reference.
	 */
	override execute({ href, replace, position }: {
		href: string;
		replace?: ModelElement;
		position?: ModelPosition;
	}) {
		if (!href?.trim()) {
			return;
		}

		const editor = this.editor;

		if (replace) {
			getReferenceTitle(editor, href).then(title => {
				const root = replace.root;
				if (!root.is('rootElement') || root.rootName === '$graveyard') {
					return;
				}

				editor.model.change(writer => {
					const reference = writer.createElement('reference', referenceAttributes(href, title));
					writer.insert(reference, writer.createPositionBefore(replace));
					writer.remove(replace);
					writer.setSelection(reference, 'on');
				});
			});
			return;
		}

		const selectionPosition = position ?? editor.model.document.selection.getFirstPosition();
		/* v8 ignore if -- DocumentSelection falls back to a default range, so it has a position */
		if (!selectionPosition) {
			return;
		}

		// Fetching the title can be a network round trip (froca cache miss), and the
		// user keeps typing while we wait. Anchor the insertion at the position
		// captured here rather than wherever the caret ends up at resolve time (#10663).
		const insertionPosition = ModelLivePosition.fromPosition(selectionPosition, 'toPrevious');

		// make sure the referenced note is in cache before adding the reference element
		getReferenceTitle(editor, href).then(title => {
			if (insertionPosition.root.rootName === '$graveyard') {
				// The context the user picked in was deleted while the title loaded.
				return;
			}

			const currentSelection = editor.model.document.selection;
			const selectionUntouched = currentSelection.isCollapsed
				&& currentSelection.getFirstPosition()?.isEqual(insertionPosition);

			editor.model.change(writer => {
				const placeholder = writer.createElement('reference', referenceAttributes(href, title));

				// ... and insert it into the document.
				editor.model.insertContent(placeholder, insertionPosition);

				// Put the selection on the inserted element, but only if the user hasn't
				// moved on while we were waiting for the title.
				if (selectionUntouched) {
					writer.setSelection(placeholder, 'after');
				}
			});
		}).finally(() => {
			insertionPosition.detach();
		});
	}

	override refresh() {
		const model = this.editor.model;
		const selection = model.document.selection;
        this.isEnabled = selection.focus !== null && model.schema.checkChild(selection.focus.parent as ModelElement, 'reference');
	}
}

/** An attachment that changed, as `ReferenceLinkEditing#updateAttachmentLinks` takes it. */
export interface AttachmentLinkChange {
	attachmentId: string;
	isDeleted: boolean;
}

/** The title of a link to blocks of the note in the editor, as `renderTitle()` drew it. */
interface BlockLinkTitle {
	blockIds: string[];
	redraw(): void;
}

export class ReferenceLinkEditing extends Plugin {
	static get requires() {
		return [ Widget, LinkEditing, ClipboardPipeline ];
	}

	static get pluginName() {
		return 'ReferenceLinkEditing' as const;
	}

	/** The title the data downcast last wrote for each reference. */
	private readonly _savedTitles = new WeakMap<ModelElement, string>();

	/** The title `getReferenceTitleSync()` read when the editing downcast drew each reference. */
	private readonly _drawnTitles = new WeakMap<ModelElement, string>();

	/** The title of each reference to blocks of the note in the editor. */
	private readonly _blockLinkTitles = new WeakMap<ModelElement, BlockLinkTitle>();

	/**
	 * Redraws the reference links to the notes in `noteIds` whose title changed since they were
	 * drawn. Finds the links in the editing DOM rather than walking the model.
	 */
	refreshNoteLinks( noteIds: Iterable<string> ) {
		const editor = this.editor;
		const ids = new Set( noteIds );
		const domRoot = editor.editing.view.getDomRoot();
		if ( !ids.size || !domRoot ) {
			return;
		}

		const changedLinks: ModelElement[] = [];
		for ( const anchor of domRoot.querySelectorAll<HTMLAnchorElement>( 'a.reference-link' ) ) {
			if ( !ids.has( getNoteId( anchor.getAttribute( 'href' ) ) ?? '' ) ) {
				continue;
			}

			const reference = this._getReference( anchor );
			// `_redrawBlockLinks()` draws a link to blocks of this note.
			if ( !reference || this._blockLinkTitles.has( reference ) ) {
				continue;
			}

			const href = reference.getAttribute( 'href' ) as string;
			const storedTitle = reference.getAttribute( 'storedTitle' ) as string | undefined;
			const title = getReferenceTitleSync( editor, href, storedTitle );
			if ( this._drawnTitles.get( reference ) !== title ) {
				changedLinks.push( reference );
			}
		}

		for ( const link of changedLinks ) {
			editor.editing.reconvertItem( link );
		}
	}

	/**
	 * Redraws the links and embeds of changed attachments, so they show the current state, and
	 * removes those of deleted ones.
	 */
	updateAttachmentLinks( changes: AttachmentLinkChange[] ) {
		const editor = this.editor;
		const isDeletedById = new Map(
			changes.map( change => [ change.attachmentId, change.isDeleted ] )
		);
		const changedLinks: ModelElement[] = [];
		const deletedLinks: ModelElement[] = [];

		for ( const root of editor.model.document.getRoots() ) {
			for ( const { item } of editor.model.createRangeIn( root ) ) {
				let attachmentId: unknown;
				if ( item.is( 'element', 'reference' ) ) {
					attachmentId = getAttachmentId( item.getAttribute( 'href' ) );
				} else if ( item.is( 'element', 'contentEmbed' ) ) {
					attachmentId = item.getAttribute( 'attachmentId' );
				} else {
					continue;
				}

				const isDeleted = typeof attachmentId === 'string'
					? isDeletedById.get( attachmentId )
					: undefined;
				if ( isDeleted !== undefined ) {
					( isDeleted ? deletedLinks : changedLinks ).push( item );
				}
			}
		}

		for ( const link of changedLinks ) {
			editor.editing.reconvertItem( link );
		}

		if ( deletedLinks.length ) {
			// The attachment changed outside this editor, so undo does not bring its link back.
			editor.model.enqueueChange( { isUndoable: false }, writer => {
				for ( const link of deletedLinks ) {
					writer.remove( link );
				}
			} );
		}
	}

	init() {
		this._defineSchema();
		this._defineConverters();

		this.editor.commands.add( 'referenceLink', new ReferenceLinkCommand( this.editor ) );

		this.editor.editing.mapper.on(
			'viewToModelPosition',
			viewToModelPositionOutsideModelElement( this.editor.model,
					viewElement => viewElement.hasClass( 'reference-link' ) )
		);

        this.editor.plugins.get("LinkEditing")._registerLinkOpener(() => {
            // Prevent reference links from being opened in a new browser tab.
            // This works even if the link is not a reference link, since it is handled by Trilium.
            return true;
        });

		const view = this.editor.editing.view;

		// `high`, so that the link and reference converters read the rewritten `href`.
		this.listenTo<ClipboardInputTransformationEvent>(
			this.editor.plugins.get( ClipboardPipeline ), 'inputTransformation', ( _evt, data ) => {
				const writer = new UpcastWriter( view.document );
				for ( const { item } of view.createRangeIn( data.content ) ) {
					if ( !item.is( 'element', 'a' ) ) {
						continue;
					}
					const pastedHref = item.getAttribute( 'href' );
					const href = getCopiedNoteLinkHref( pastedHref, document.baseURI )
						?? getAppLinkHref( pastedHref );
					if ( href ) {
						writer.setAttribute( 'href', href, item );
					}
				}
			}, { priority: 'high' } );

		view.addObserver( ClickObserver );
		this.listenTo<ViewDocumentClickEvent>( view.document, 'click', ( _evt, data ) => {
			this._fixMissingReference( data.domTarget );
		} );
	}

	afterInit() {
		const plugins = this.editor.plugins;
		if ( plugins.has( 'BlockReferenceEditing' ) ) {
			this.listenTo<LinkedBlockChangedEvent>(
				plugins.get( 'BlockReferenceEditing' ), 'linkedBlockChanged',
				( _evt, blockIds ) => this._redrawBlockLinks( blockIds )
			);
		}
	}

	/**
	 * Draws the title of the links to `blockIds` of this note again, or of all the links to its
	 * blocks for `null`. Changes the DOM of the titles only, so the note is not saved again.
	 */
	private _redrawBlockLinks( blockIds: ReadonlySet<string> | null ) {
		const domRoot = this.editor.editing.view.getDomRoot() as HTMLElement;
		for ( const anchor of domRoot.querySelectorAll<HTMLAnchorElement>( 'a.reference-link' ) ) {
			const reference = this._getReference( anchor );
			const title = reference && this._blockLinkTitles.get( reference );
			if ( title && ( !blockIds || title.blockIds.some( id => blockIds.has( id ) ) ) ) {
				title.redraw();
			}
		}
	}

	/**
	 * Asks the editor component to fix the reference link around `domTarget` when
	 * `loadReferenceLinkTitle()` rendered it as one to a missing note.
	 */
	private _fixMissingReference( domTarget: HTMLElement | undefined ) {
		const editor = this.editor;
		const anchor = domTarget?.closest<HTMLAnchorElement>( 'a.reference-link' );
		if ( editor.isReadOnly || !anchor?.querySelector( '.reference-link-missing' ) ) {
			return;
		}

		const reference = this._getReference( anchor );
		if ( !reference ) {
			return;
		}

		const storedTitle = String( reference.getAttribute( 'storedTitle' ) ?? '' );
		editor.config.get( 'referenceLink' )?.fixLink?.( storedTitle, href => {
			editor.execute( 'referenceLink', { href, replace: reference } );
			editor.editing.view.focus();
		} );
	}

	/** The `reference` the editing view draws as `anchor`, or `undefined` for any other link. */
	private _getReference( anchor: HTMLAnchorElement ) {
		const editor = this.editor;
		const viewElement = editor.editing.view.domConverter.mapDomToView( anchor );
		const reference = viewElement?.is( 'element' )
			? editor.editing.mapper.toModelElement( viewElement )
			: undefined;
		return reference?.is( 'element', 'reference' ) ? reference : undefined;
	}

	_defineSchema() {
		const schema = this.editor.model.schema;

		schema.register( 'reference', {
			// Allow wherever a text is allowed:
			allowWhere: '$text',

			isInline: true,

			// The inline widget is self-contained, so it cannot be split by the caret, and it can be selected:
			isObject: true,

			// `storedTitle` is the title the loaded content holds, shown when the note is missing.
			allowAttributes: [ 'href', 'storedTitle', 'uploadId', 'uploadStatus', 'uploadFileName' ]
		} );
	}

	_defineConverters() {
		const editor = this.editor;
		const conversion = editor.conversion;

		conversion.for( 'upcast' ).elementToElement( {
			view: {
				name: 'a',
				classes: [ 'reference-link' ]
			},
			model: ( viewElement, { writer: modelWriter } ) => {
				const href = viewElement.getAttribute('href');
				const storedTitle = getText( viewElement );

				return modelWriter.createElement( 'reference', referenceAttributes( href, storedTitle ) );
			}
		} );

		conversion.for( 'editingDowncast' ).elementToElement( {
			// Redraws a placeholder when its upload sets `href` and clears `uploadFileName`.
			model: { name: 'reference', attributes: [ 'href', 'uploadFileName' ] },
			view: ( modelItem, { writer: viewWriter } ) => {
				const href = modelItem.getAttribute('href') as string;
				const storedTitle = modelItem.getAttribute('storedTitle') as string | undefined;
				const uploadFileName = String(modelItem.getAttribute('uploadFileName') ?? '');
				const drawnTitle = getReferenceTitleSync( editor, href, storedTitle );
				this._drawnTitles.set( modelItem, drawnTitle );
				const blockLinkTitles = this._blockLinkTitles;

				const referenceLinkView = viewWriter.createContainerElement( 'a', {
						href,
						class: 'reference-link'
					},
					{
						renderUnsafeAttributes: [ 'href' ]
					} );

				const noteTitleView = viewWriter.createUIElement('span', {}, function( domDocument ) {
					const domElement = this.toDomElement( domDocument );

					if (uploadFileName) {
						const spinner = domDocument.createElement("span");
						spinner.className = "bx bx-loader-alt bx-spin";
						domElement.append(spinner, uploadFileName);
						return domElement;
					}

					const renderTitle = editor.config.get( 'referenceLink' )?.renderTitle;
					if ( renderTitle ) {
						const blockIds = getOwnBlockIds( editor, href );
						const content = blockIds ? editor.editing.view.getDomRoot() : undefined;
						const draw = () => renderTitle( domElement, href, storedTitle, content );
						draw();
						if ( blockIds ) {
							blockLinkTitles.set( modelItem, { blockIds, redraw: draw } );
						}
					} else {
						domElement.textContent = getReferenceTitleSync( editor, href, storedTitle );
					}

					return domElement;
				});

				viewWriter.insert( viewWriter.createPositionAt( referenceLinkView, 0 ), noteTitleView );

				// Enable widget handling on a reference element inside the editing view.
				return toWidget( referenceLinkView, viewWriter );
			}
		} );

		conversion.for( 'dataDowncast' ).elementToElement( {
			model: 'reference',
			view: ( modelItem, { writer: viewWriter } ) => {
				const href = modelItem.getAttribute('href') as string;

				const referenceLinkView = viewWriter.createContainerElement( 'a', {
					href: href,
					class: 'reference-link'
				} );

				// A note deleted while the editor is open keeps the title saved last, not the loaded one.
				const storedTitle = this._savedTitles.get( modelItem )
					?? modelItem.getAttribute('storedTitle') as string | undefined;
				const title = getReferenceTitleSync(editor, href, storedTitle, 'getSavedTitle');
				this._savedTitles.set( modelItem, title );

				const innerText = viewWriter.createText(title);
				viewWriter.insert(viewWriter.createPositionAt(referenceLinkView, 0), innerText);

				return referenceLinkView;
			}
		} );
	}
}

/**
 * The title of the note or attachment `href` points to, as `referenceLink.getTitle` resolves it.
 * Without that config entry, the title is `href` itself.
 */
export function getReferenceTitle( editor: Editor, href: string ): Promise<string> {
	const getTitle = editor.config.get( 'referenceLink' )?.getTitle;
	return getTitle ? getTitle( href ) : Promise.resolve( href );
}

/**
 * The title of the note or attachment `href` points to, as `referenceLink.getTitleSync` reads
 * it, or as `getSavedTitle` does for `method`. Without that config entry, the title is
 * `storedTitle`, or else `href`.
 */
export function getReferenceTitleSync(
	editor: Editor, href: string, storedTitle?: string,
	method: 'getTitleSync' | 'getSavedTitle' = 'getTitleSync'
): string {
	const host = editor.config.get( 'referenceLink' );
	const getTitleSync = host?.[ method ] ?? host?.getTitleSync;
	if ( !getTitleSync ) {
		return storedTitle ?? href;
	}

	const content = getOwnBlockIds( editor, href ) ? editor.editing.view.getDomRoot() : undefined;
	return getTitleSync( href, storedTitle, content );
}

/** The ids of the blocks of the note in `editor` that `href` links to, or else `null`. */
function getOwnBlockIds( editor: Editor, href: string ) {
	const block = new URLSearchParams( href.split( '?' )[ 1 ] ).get( 'block' );
	return block && getNoteId( href ) === editor.config.get( 'getNoteId' )?.()
		? block.split( ':' )
		: null;
}

/** The selected reference link, or `null` when the selection holds none. */
export function getSelectedReference( editor: Editor ): ModelElement | null {
	const element = editor.model.document.selection.getSelectedElement();
	return element?.is( 'element', 'reference' ) ? element : null;
}

/** The attributes of a `reference` to `href`, with `storedTitle` when there is one to keep. */
export function referenceAttributes( href: string | undefined, storedTitle: string | undefined ) {
	return storedTitle ? { href, storedTitle } : { href };
}

/** The text inside `element` and its descendants. */
function getText( element: ViewElement ): string {
	let text = '';
	for ( const child of element.getChildren() ) {
		text += child.is( '$text' ) ? child.data : getText( child as ViewElement );
	}
	return text;
}

/** A link to a note or to an attachment of one, as opposed to a web address or an anchor. */
export const NOTE_LINK = /^#root(?:[/?]|$)/;

/** The attachment a reference link points to, or `null` for a link to a note. */
export function getAttachmentId( href: unknown ) {
	const query = typeof href === 'string' ? href.split( '?' )[ 1 ] : undefined;
	return query ? new URLSearchParams( query ).get( 'attachmentId' ) : null;
}

/**
 * The note a reference link points to, the last segment of its note path. For a link to an
 * attachment, the note that owns it.
 */
export function getNoteId( href: unknown ) {
	const notePath = typeof href === 'string' ? href.split( '?' )[ 0 ].replace( /^#/, '' ) : '';
	return notePath.split( '/' ).at( -1 ) || null;
}

/**
 * `href` as a `#root/…` link when it points to a note through the address of `pageUrl`, else
 * `null`. Chromium writes the links of a page it copies from as absolute addresses, so a link
 * copied out of a read-only note reads `http://host/#root/abc`.
 */
function getCopiedNoteLinkHref( href: unknown, pageUrl: string ) {
	if ( typeof href !== 'string' ) {
		return null;
	}

	const hashIndex = href.indexOf( '#' );
	const hash = href.slice( hashIndex );
	if ( hashIndex <= 0 || !NOTE_LINK.test( hash ) ) {
		return null;
	}

	try {
		const page = new URL( pageUrl );
		page.hash = '';
		return new URL( href.slice( 0, hashIndex ), page ).href === page.href ? hash : null;
	} catch {
		return null;
	}
}

/**
 * `href` as a `#root/…` link, with its query, when it is an app link (`trilium://notes/…`), else
 * `null`. A copied note or block gets an app link in the desktop app, so that the link also works
 * when pasted into another application.
 */
function getAppLinkHref( href: unknown ) {
	return typeof href === 'string'
		? getNoteHashFromAppLink( href, [ APP_LINK_SCHEME, DEV_APP_LINK_SCHEME ] )
		: null;
}

declare module "ckeditor5" {
	interface PluginsMap {
		[ReferenceLinkEditing.pluginName]: ReferenceLinkEditing;
	}

	interface EditorConfig {
		referenceLink?: {
			/** Resolves the title of the note or attachment `href` points to, loading it if needed. */
			getTitle?( href: string ): Promise<string>;
			/**
			 * The title of the note or attachment `href` points to, from what is already loaded.
			 * `storedTitle` is the title the saved content holds, for a note that is not loaded.
			 * For a link to blocks of the note in the editor, `content` is the editing view's
			 * content, which holds their current text.
			 */
			getTitleSync?(
				href: string, storedTitle?: string, content?: HTMLElement | null
			): string;
			/**
			 * The title to write into the saved content, which users who cannot read the target
			 * can read. Without it, the content gets what `getTitleSync()` reads.
			 */
			getSavedTitle?(
				href: string, storedTitle?: string, content?: HTMLElement | null
			): string;
			/**
			 * Fills `element` with the label of the link to `href`, which the host can load, and
			 * with `content` as `getTitleSync()` takes it. Without it, the link shows what
			 * `getTitleSync()` reads.
			 */
			renderTitle?(
				element: HTMLElement, href: string, storedTitle?: string,
				content?: HTMLElement | null
			): void;
			/**
			 * Lets the user pick the note a reference link to a missing note should point at
			 * instead, starting from `storedTitle`, and calls `fix()` with the new href.
			 */
			fixLink?( storedTitle: string, fix: ( href: string ) => void ): void;
		};
	}
}
