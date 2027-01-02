# Option reference
These tables list every option that Trilium v0.110.0 uses, with its default value. A database can also have [options of plugins](#options-of-plugins) and [options of earlier versions](#older-forms). The page [Options](Options.md) describes how options are stored, synchronized and changed.

## Reading the tables

The page Options describes the [forms of the values](Options.md?bookmark=values), and [Lists and objects](#lists-and-objects) describes the JSON values. For a boolean, the column _Meaning_ describes the value `true`. When a row has several names or values, its meaning describes them in the same order. The column _Kind_ has one of the two kinds of options, _synchronized_ or _device_, and can add the marks _state_ and _secret_:

*   **synchronized**: the option has the same value on all devices. Its `isSynced` is `1`, except for a [few options](Options.md?bookmark=synchronized-options).
*   **device**: the option belongs to one device. Its `isSynced` is `0`.
*   **state**: Trilium sets the option itself while it runs, and the user can't choose it in the settings. A program should leave it unchanged.
*   **secret**: the value gives access to something or is private. A program must not show it. [Giving a copy to somebody else](Database%20file.md?bookmark=giving-a-copy-to-somebody-else) lists these options, and others that a copy must not contain either.

The column _Default_ has the value that Trilium writes into a new document. At each start, Trilium also adds the missing options with these values, unless the row of the option names another value for this case. It adds neither the four password options nor the 15 options that a [new document](Writing%20to%20a%20database.md?bookmark=creating-a-database) must have, except for `syncIncomplete`.

Trilium doesn't check the values when it loads them. A boolean must be exactly `true` or `false`, a number must start with its digits, or with a `-` and its digits, and a word must be one of the listed ones. With another value, the feature that reads the option can fail, stay off, use the default, or work as with one of the other values. A reader takes the default instead.

An option whose name ends with `TimeScale` is only the unit in which the settings show a time: `1` stands for seconds, `60` for minutes, `3600` for hours and `86400` for days. The time itself is always in seconds.

## Identity and versions

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `documentId` | 16 random bytes in Base64 | Random | device, state | The identity of the document. Devices that synchronize have the same one, because they exchange it when a device is set up. Synchronization itself never sends it. |
| `documentSecret` | 16 random bytes in Base64 | Random | device, state, secret | The key with which a device signs in to its synchronization server. Devices exchange it together with `documentId`. |
| `dbVersion` | Integer | `250` | device, state | The [version of the database](../Trilium%20database%20format.md?bookmark=versions) |
| `initialized` | Boolean | `true` | device, state | The setup of the document is finished. With any other value, Trilium starts [its setup](Database%20file.md?bookmark=recognizing-a-trilium-database) again, unless the option `zoomFactor` exists. In that case, it opens the database and writes `true`. |

## Synchronization

The section `[Sync]` of the file `config.ini` in the [data directory](Database%20file.md?bookmark=the-data-directory), or an environment variable such as `TRILIUM_SYNC_SYNCSERVERHOST`, can override `syncServerHost`, `syncProxy` and `syncServerTimeout`, which is in milliseconds there. The database doesn't show this.

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `syncServerHost` | URL, empty, or `disabled` | Empty | device, secret | The synchronization server. An empty value and `disabled` mean that the device doesn't synchronize. The URL can have a user name and a password. |
| `syncServerTimeout` | Integer, seconds | `120` | device | The time after which a request to the server fails. `0` means 120 seconds. |
| `syncServerTimeoutTimeScale` | `1`, `60`, `3600`, `86400` | `60` | device | The unit of `syncServerTimeout` in the settings. When Trilium adds this option and `syncServerTimeout` is 1000 or more, it takes the timeout for milliseconds and changes it to seconds. The unit is then `60` for whole minutes, and `1` otherwise. |
| `syncProxy` | URL, empty, or `noproxy` | Empty | device, secret | The HTTP proxy for synchronization, and for the images that Trilium downloads. With an empty value, a server uses no proxy, and the desktop app uses the proxy of the operating system. `noproxy` means a direct connection. The URL can have a user name and a password. |
| `syncMaxBlobContentSize` | Integer, bytes | `0` | device | The size above which this device doesn't download [content](Content%20storage.md?bookmark=empty-and-missing-content). `0` means no limit. The mobile app writes `20971520`, which is 20 MiB, when it gets a document from a synchronization server during its setup. |
| `syncIncomplete` | Boolean | `false` | device, state | This device doesn't have all the rows of its server yet. The button _Mark as not syncing_ sets the option to `false`, even if rows are missing. |
| `lastSyncedPull` | Integer | `0` | device, state | The `id` of the last [entity change](Entity%20changes.md) that this device received, in the numbering of the server |
| `lastSyncedPush` | Integer | `0` | device, state | The `id` of the last entity change that this device sent |

## Password and signing in

The first four options are described in [Keys](Protected%20notes.md?bookmark=keys). As long as the document has no password, they are absent or empty. An empty password option has `0` in `isSynced`, or `1` after the user reset the password. A program that creates a document without a password leaves them out.

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `passwordVerificationSalt` | 32 random bytes in Base64 | Empty | synchronized, secret | The salt of the verification hash |
| `passwordVerificationHash` | 32 bytes in Base64 | Empty | synchronized, secret | Shows whether a password is right |
| `passwordDerivedKeySalt` | 32 random bytes in Base64 | Empty | synchronized, secret | The salt of the key that encrypts the data key |
| `encryptedDataKey` | 48 bytes in Base64 | Empty | synchronized, secret | The key of the protected notes, encrypted with the password |
| `protectedSessionTimeout` | Integer, seconds | `600` | synchronized | The time without any use after which Trilium locks the protected notes again |
| `protectedSessionTimeoutTimeScale` | `1`, `60`, `3600`, `86400` | `60` | synchronized | Its unit in the settings |

The other options belong to the second factor, with which a user signs in to a server. The key that encrypts the values is outside the database, in a file of the [data directory](Database%20file.md?bookmark=the-data-directory).

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `mfaMethod` | `totp`, `oauth` | `totp` | device | The second factor: one-time codes, or an OpenID account. With another value, the server asks for no second factor. |
| `totpEncryptedSecret` | Empty, or `sealed1:` and Base64 | Empty | device, state, secret | The secret of the one-time codes, encrypted. Without `sealed1:`, it has the form of earlier versions. |
| `totpVerificationHash` | Empty, or 32 bytes in Base64 | Empty | device, state, secret | A hash of this secret. An empty value means that the user hasn't set up one-time codes. |
| `totpLastUsedStep` | Empty, or an integer | Empty | device, state | The time step of the last accepted code: the seconds since 1970, divided by 30 and rounded down |
| `totpWrongCodeCount` | Empty, or a [JSON object](#records-of-a-device) | Empty | device, state | How many wrong one-time codes the server received |
| `encryptedRecoveryCodes` | Boolean | `false` | device, state | The user has recovery codes. The codes themselves are in `recoveryCodesEncrypted`. |
| `recoveryCodesEncrypted` | Empty, or `sealed1:` and Base64 | Empty | device, state, secret | The recovery codes, encrypted. Without `sealed1:`, they have the form of earlier versions. |
| `secondFactorState` | Empty, `legacy`, `blocked`, `removed` | Empty | device, state | `legacy`: the secret comes from an earlier version, which kept its key in the database. `blocked`: Trilium found one of these options marked as synchronized, which only another device can have written, so it accepts no code. `removed`: an administrator removed the second factor. |
| `signInAttemptRecord` | Empty, or a [JSON list](#records-of-a-device) | Empty | device, state | The attempts to sign in with the right password, but without a right code |
| `totpEncryptionSalt`, `recoveryCodeInitialVector`, `recoveryCodeSecurityKey` | Text, only from earlier versions | Empty | device, state, secret | Keys with which earlier versions encrypted the secret and the codes. A server encrypts both again at its start, and then empties these options. |

## Revisions and cleanup

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `eraseEntitiesAfterTimeInSeconds` | Integer, seconds | `604800` | synchronized | The time after which Trilium [erases](Deleting%20and%20erasing.md?bookmark=erasing) deleted rows. The default is 7 days. |
| `eraseEntitiesAfterTimeScale` | `1`, `60`, `3600`, `86400` | `86400` | synchronized | Its unit in the settings |
| `eraseUnusedAttachmentsAfterSeconds` | Integer, seconds | `2592000` | synchronized | The time after which Trilium erases an [attachment that its note no longer uses](Content%20storage.md?bookmark=attachments-that-are-no-longer-used). The default is 30 days. |
| `eraseUnusedAttachmentsAfterTimeScale` | `1`, `60`, `3600`, `86400` | `86400` | synchronized | Its unit in the settings |
| `revisionSnapshotTimeInterval` | Integer, seconds | `600` | synchronized | The shortest time between two automatic [revisions](Content%20storage.md?bookmark=when-trilium-creates-revisions) while the user edits a note |
| `revisionSnapshotTimeIntervalTimeScale` | `1`, `60`, `3600`, `86400` | `60` | synchronized | Its unit in the settings |
| `revisionSnapshotNumberLimit` | Integer | `-1` | synchronized | How many revisions of a note Trilium keeps. A negative number means all of them, and `0` none. The label `#versioningLimit` of a note overrides this option. |
| `revisionIgnoreNamedSnapshots` | Boolean | `true` | synchronized | Revisions with a [description](Content%20storage.md?bookmark=revisions) don't count toward `revisionSnapshotNumberLimit`, and this limit never erases them. |
| `cleanupToolOptions` | [JSON object](#cleanup-and-image-compression) | `{}` | synchronized | What the user chose last in the cleanup tool |

## Language and dates

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `locale` | [Language ID](#language-ids) | `en` | synchronized | The language of Trilium. The titles of the [built-in notes](Built-in%20notes.md) are in this language. |
| `formattingLocale` | Language ID, or empty | Empty | synchronized | The language whose rules Trilium uses to show numbers and dates. An empty value means the language in `locale`. |
| `defaultContentLanguage` | Language ID, or empty | `en` | synchronized | The language of the notes without the label `#language`. An empty value means the language of Trilium. |
| `languages` | JSON list of language IDs, such as `["de"]` | `[]` | synchronized | The languages that Trilium offers for the label `#language` |
| `firstDayOfWeek` | `1` to `7`, or `0` | `1` | synchronized | The first day of a week, from `1` for Monday to `7` for Sunday. `0` also means Sunday: versions up to v0.99.1 wrote it. The option also applies to [week notes](Calendars%2C%20tasks%20and%20reminders.md?bookmark=week-numbers). |
| `firstWeekOfYear` | `0`, `1`, `2` | `0` | synchronized | Which week is the first one of a year: see [Week numbers](Calendars%2C%20tasks%20and%20reminders.md?bookmark=week-numbers) |
| `minDaysInFirstWeek` | `1` to `7` | `4` | synchronized | The minimum number of days that the first week has in the year. Trilium uses it only when `firstWeekOfYear` is `2`. |
| `customDateTimeFormat` | Text, such as `DD.MM.YYYY HH:mm` | Absent | device | The form of a date and time that the user inserts into a note, as a [format of Day.js](https://day.js.org/docs/en/display/format). Trilium creates this option when the user changes it. Until then, the form is `YYYY-MM-DD HH:mm`. |
| `timePickerMinuteStep` | `1`, `5`, `10` | `5` | device | The step of the minutes when the user chooses a time |
| `mobileTimePickerMinuteStep` | `1`, `5`, `10` | `1` | device | The same on a phone |

## Text notes

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `textNoteEditorType` | `ckeditor-classic`, `ckeditor-balloon` | `ckeditor-classic` | synchronized | The toolbar of the editor: fixed, or beside the selected text. When Trilium adds the option to a database that lacks it, the value is `ckeditor-balloon`. |
| `textNoteEditorMultilineToolbar` | Boolean | `false` | synchronized | The fixed toolbar uses several lines when it is too narrow. |
| `textNoteHtmlSupportEnabled` | Boolean | `false` | synchronized | The editor keeps HTML elements that it has no feature for: see [What survives an edit](Note%20types/Text%20notes.md?bookmark=what-survives-an-edit). |
| `allowedHtmlTags` | [JSON list](#html-elements) | [The list](#html-elements) | synchronized | The HTML elements that an import keeps, and that the editor also keeps when `textNoteHtmlSupportEnabled` is on. The editor ignores `div` in this list. |
| `headingStyle` | `plain`, `underline`, `markdown` | `underline` | synchronized | The look of headings. `markdown` shows them with their `#` characters. |
| `highlightsList` | JSON list of `bold`, `italic`, `underline`, `color`, `bgColor` | `["underline","color","bgColor"]` | synchronized | The formatting that the list of highlights collects |
| `textNoteDoubleQuoteStyle` | `auto`, `off`, or a [quotation style](#quotation-styles) | `auto` | synchronized | What a typed `"` becomes. `auto` follows the language of the note, and `off` leaves the `"` as it is. |
| `textNoteSingleQuoteStyle` | `auto`, `off`, or a [quotation style](#quotation-styles) | `auto` | synchronized | The same for a typed `'` |
| `textNotePunctuationReplacementsEnabled` | Boolean | `true` | synchronized | Typed dots and hyphens become an ellipsis and dashes. |
| `textNoteMathReplacementsEnabled` | Boolean | `true` | synchronized | Typed signs such as `1/2`, `!=` and `->` become one character. |
| `textNoteSymbolReplacementsEnabled` | Boolean | `true` | synchronized | `(c)`, `(r)` and `(tm)` become one character. |
| `textNoteCustomReplacements` | [JSON list](#text-replacements) | `[]` | synchronized | The user's own replacements |
| `textNoteEmojiCompletionEnabled` | Boolean | `true` | synchronized | A typed `:` offers emojis. |
| `textNoteCompletionEnabled` | Boolean | `true` | synchronized | A typed `@` offers notes. |
| `textNoteCompletionLinkTargetsEnabled` | Boolean | `true` | synchronized | After the user chose a note, Trilium also offers its headings and anchors. |
| `textNoteSlashCommandsEnabled` | Boolean | `true` | synchronized | A typed `/` offers commands. |
| `mathFieldEnabled` | Boolean | `true` | synchronized | The user can edit a formula visually, and not only as LaTeX. |
| `textNoteContentHintsEnabled` | Boolean | `true` | synchronized | The editor shows hints about the element at the cursor. |
| `textNoteWordCountEnabled` | Boolean | `false` | synchronized | The status bar shows how many words a text, Markdown or plain text note has. |
| `textNoteWordCountUnit` | `words`, `characters` | `words` | synchronized, state | What the status bar counts while `textNoteWordCountEnabled` is on |
| `textNoteAutoLinkPreviewsEnabled` | Boolean | `true` | synchronized | A typed or pasted URL becomes a [link preview](Note%20types/Links%20and%20embeds.md?bookmark=link-previews). |
| `textNoteLinkTitleRetrievalEnabled` | Boolean | `true` | synchronized | The dialog for a link loads the title of the page when the user gives none. |
| `textNoteLinkDetailsRetrievalEnabled` | Boolean | `true` | synchronized | The same for a link that is shown with an icon or as a card, which also has a description. |
| `clipboardImageEmbedEnabled` | Boolean | `true` | synchronized | Copied content includes its images, so that other programs can show them. |
| `editedNotesOpenInRibbon` | Boolean | `true` | synchronized | In a day note, the list of the notes that were edited on this day is open at first. |
| `textNoteScrollRailHighlightsEnabled` | Boolean | `true` | device | The scrollbar shows where the note has colored text. |
| `textNoteStickyTableHeadersEnabled` | Boolean | `true` | device | The header rows of a long table stay visible. |
| `textNoteVimModeEnabled` | Boolean | `false` | device | The keys of Vim work in text notes. |
| `textNoteVimModeNoticeShown` | Boolean | `false` | device, state | The user has seen the explanation of the Vim mode. |
| `textNoteVimInsertKeysEnabled` | Boolean | `false` | synchronized | In the insert mode of Vim, six more shortcuts with Ctrl, such as Ctrl+V, work as in Vim. |
| `textNoteVimStartupCommands` | Text, one command per line | Empty | synchronized | Commands that the Vim mode runs when it starts |
| `vimModeHintsEnabled` | Boolean | `true` | synchronized | The Vim mode shows which keys the user can press next. |
| `vimModeHintStripShown` | Boolean | `true` | synchronized | The Vim mode shows a row with its keys. |

## Code notes and code blocks

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `codeNotesMimeTypes` | [JSON list](#mime-types-of-code-notes) | [The list](#mime-types-of-code-notes) | synchronized | The languages that Trilium offers for code notes |
| `codeNotesMimeTypesSortAlphabetically` | Boolean | `true` | synchronized | Trilium sorts these languages by name, and doesn't show them in the order of the list. |
| `codeNoteTabWidth` | `1` to `16` | `4` | synchronized | The width of a tab in code notes |
| `codeNoteIndentWithTabs` | Boolean | `false` | synchronized | Code notes are indented with tabs instead of spaces. |
| `codeLineWrapEnabled` | Boolean | `true` | device | Code notes wrap long lines. |
| `codeLineNumbersEnabled` | Boolean | `true` | device | Code notes show line numbers. |
| `vimKeymapEnabled` | Boolean | `false` | device | The keys of Vim work in code notes. |
| `codeNoteThemeMatchesApp` | Boolean | `true` | device | The colors of code notes follow the theme of Trilium. With a light theme, `codeNoteThemeLight` applies, and with a dark theme, `codeNoteThemeDark`. |
| `codeNoteThemeLight` | [Code theme](#code-themes) | `default:vs-code-light` | device | See `codeNoteThemeMatchesApp` |
| `codeNoteThemeDark` | [Code theme](#code-themes) | `default:vs-code-dark` | device | See `codeNoteThemeMatchesApp` |
| `codeNoteTheme` | [Code theme](#code-themes) | `default:vs-code-dark` | device | The colors of code notes when `codeNoteThemeMatchesApp` is off. When Trilium adds the option while `theme` is a light theme, the value is `default:vs-code-light`. |
| `codeBlockWordWrap` | Boolean | `false` | synchronized | The code blocks of text notes wrap long lines. |
| `codeBlockLineNumbers` | Boolean | `false` | synchronized | Code blocks show line numbers, unless a block has its own setting. |
| `codeBlockTabWidth` | `1` to `16` | `4` | synchronized | The width of a tab in code blocks |
| `codeBlockThemeMatchesApp` | Boolean | `true` | device | Like `codeNoteThemeMatchesApp`, for code blocks |
| `codeBlockThemeLight` | [Code theme](#code-themes) | `default:vs-code-light` | device | Like `codeNoteThemeLight`, for code blocks |
| `codeBlockThemeDark` | [Code theme](#code-themes) | `default:vs-code-dark` | device | Like `codeNoteThemeDark`, for code blocks |
| `codeBlockTheme` | [Code theme](#code-themes) | `default:vs-code-dark` | device | Like `codeNoteTheme`, for code blocks |

## Handwriting and drawing

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `handwritingInkSettings` | [JSON object](#pens-and-their-colors) | `{}` | device | The color and the size of the pen and of the highlighter |
| `handwritingColors` | Empty, or a [JSON list](#pens-and-their-colors) | Empty | synchronized | The colors that Trilium offers for both. An empty value means the default colors. |
| `handwritingHand` | `right`, `left` | `right` | synchronized | The hand with which the user writes |
| `handwritingEraserMode` | `stroke`, `partial` | `stroke` | device | The eraser removes whole strokes, or only the parts that it touches. |
| `handwritingPressureSensitivity` | `0` to `100` | `60` | device | How much the pressure of a pen changes the width of a stroke |
| `handwritingFingerDrawing` | Boolean | `false` | device | One finger draws, instead of moving the page. |
| `handwritingTwoFingerUndo` | Boolean | `true` | device | A tap with two fingers undoes the last change. |
| `canvasThinStroke` | Boolean | `true` | synchronized | A new pen stroke on a canvas has half the width that the user chose. |
| `pdfSignatures` | [JSON object](#saved-signatures) | `{}` | synchronized, secret | The signatures that the user saved in the PDF viewer |

## Images and extracted text

Most of these options apply when an image or a file comes into the document. When one of the image options has a wrong number or a wrong word, Trilium uses the default. `compressImages` and `imageResize` must be exactly `true` or `false`. With another value in `compressImages`, Trilium stores a new image without its content, and with another value in `imageResize`, it stores the image as it arrived.

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `compressImages` | Boolean | `true` | synchronized | A desktop app and a server compress each new JPEG or PNG image, as the next six options define. The mobile app and the standalone version don't. |
| `imageResize` | Boolean | `true` | synchronized | Trilium scales down an image that is larger than `imageMaxWidthHeight`. |
| `imageMaxWidthHeight` | Integer above 0, pixels | `2000` | synchronized | The highest width and height of an image |
| `imageJpegHandling` | `keep`, `compress` | `compress` | synchronized | What Trilium does with a JPEG image |
| `imageJpegQuality` | `10` to `100` | `75` | synchronized | The quality of a compressed JPEG image |
| `imagePngHandling` | `keep`, `optimize`, `jpeg` | `optimize` | synchronized | What Trilium does with a PNG image. `optimize` reduces its colors, and `jpeg` makes it a JPEG image. |
| `imageConversionQuality` | `10` to `100` | `75` | synchronized | The quality of a PNG image that becomes a JPEG image |
| `imageCompressionToolOptions` | [JSON object](#cleanup-and-image-compression) | `{}` | synchronized | What the user chose last in the tool that compresses existing images |
| `downloadImagesAutomatically` | Boolean | `true` | synchronized | Trilium downloads the images of pasted content and stores them in the document. |
| `ocrAutoProcessImages` | Boolean | `false` | synchronized | Trilium [extracts the text](Content%20storage.md?bookmark=extracted-text) of new images and files. |
| `ocrMinConfidence` | `0` to `1` | `0.75` | synchronized | How sure the recognition must be of a word in an image. Trilium leaves out the other words. |
| `ocrEngine` | `tesseract`, `paddle-self-hosted`, `paddle-hosted`, `openai-compatible` | `tesseract` | device | The engine that extracts text from images and scanned PDF pages. The PaddleOCR and OpenAI-compatible engines send the image to a provider outside this device. |
| `ocrPaddleSelfHostedUrl` | URL | `http://localhost:8080` | device | The base URL of a self-hosted PaddleX v3 serving server used by the `paddle-self-hosted` engine. |
| `ocrPaddleHostedBaseUrl` | URL | `https://paddleocr.aistudio-app.com` | device | The base URL of the hosted PaddleOCR API used by the `paddle-hosted` engine. |
| `ocrPaddleAccessToken` | Text | Empty | device, secret | The access token of the hosted PaddleOCR API. |
| `ocrPaddleHostedModel` | `PP-OCRv5`, `PP-OCRv6` | `PP-OCRv6` | device | The model of the hosted PaddleOCR API. |
| `ocrPaddleTimeoutMs` | Integer, milliseconds | `120000` | device | The time after which one self-hosted recognition request fails. |
| `ocrPaddleHostedPollTimeoutMs` | Integer, milliseconds | `600000` | device | The time after which a hosted job is treated as failed. |
| `ocrAllowProtectedRemoteOcr` | Boolean | `false` | device | Decrypt protected images and PDFs and send them to a remote OCR provider instead of skipping them. |
| `ocrFallbackToTesseract` | Boolean | `false` | device | Retry a failed remote recognition with Tesseract on this device. |
| `ocrOpenAiCompatibleBaseUrl` | URL | `https://api.siliconflow.cn/v1` | device | The base URL of an OpenAI-compatible chat API used by the `openai-compatible` engine. |
| `ocrOpenAiCompatibleAccessToken` | Text | Empty | device, secret | The access token of the OpenAI-compatible API. |
| `ocrOpenAiCompatibleModel` | Text | `Qwen/Qwen3-VL-32B-Instruct` | device | The vision-language model of the OpenAI-compatible API, in the provider's naming. |
| `ocrOpenAiCompatibleTimeoutMs` | Integer, milliseconds | `120000` | device | The time after which one OpenAI-compatible recognition request fails. |

## Look

A font is `theme`, `system`, `serif`, `sans-serif`, `monospace`, the name of a font, or `customFont:` and the ID of a [note with a font](Note%20types/Other%20note%20types.md?bookmark=fonts-and-themes). The font sizes are percentages, and the settings allow 50 to 200 percent:

*   `mainFontSize`, the font size of the interface: 100 percent is 16 pixels.
*   `treeFontSize` and `detailFontSize`: 100 percent is the font size of the interface.
*   `monospaceFontSize` in code notes: 100 percent is the font size of the notes.

The text of text notes is 1.1 times as large as the font size of the notes.

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `theme` | `next`, `next-light`, `next-dark`, `eink`, `auto`, `light`, `dark`, or the value of a label `#appTheme` | `next` | device | The theme. `next` and `auto` follow the light or dark mode of the system. An unknown value gives the look of `light`. |
| `eInkMode` | Boolean | `false` | device | The look for screens with electronic paper, whatever `theme` is. The default is `true` on a device with such a screen. |
| `overrideThemeFonts` | Boolean | `false` | device | The next eight options replace the fonts and the font sizes of the theme. With `false`, Trilium ignores all eight of them. |
| `mainFontFamily`, `treeFontFamily`, `detailFontFamily`, `monospaceFontFamily` | A font | `theme` | device | The font of the interface, of the note tree, of the notes, and of code |
| `mainFontSize`, `treeFontSize` | Integer, percent | `100` | device | The font size of the interface and of the note tree |
| `detailFontSize`, `monospaceFontSize` | Integer, percent | `110` | device | The font size of the notes and of code |
| `monospaceLigaturesEnabled` | Boolean | `false` | device | Code shows ligatures. |
| `zoomFactor` | Number, `1` for 100% | `1.0` | device | The zoom of the desktop app. On Windows, the default is `0.9`. Trilium treats a database with this row as one that it [has opened before](Database%20file.md?bookmark=recognizing-a-trilium-database). |
| `layoutOrientation` | `vertical`, `horizontal` | `vertical` | device | The launch bar is at the left side or at the top. |
| `noteTitleStyle` | `large`, `compact` | `large` | device | The title of a text note is above its content, or only in the title row. |
| `maxContentWidth` | Integer, pixels | `1200` | device | The highest width of the content. The settings allow 640 or more. |
| `centerContent` | Boolean | `false` | device | The content is in the center of a wider window. |
| `treeDensity` | `relaxed`, `dense` | `relaxed` | device | The height of the rows in the note tree |
| `splitEditorOrientation` | `horizontal`, `vertical` | `horizontal` | synchronized | The source and the preview of a note are side by side, or one above the other. |
| `backgroundEffects` | Boolean | `true` | device | The window of the desktop app has a translucent background. |
| `nativeTitleBarVisible` | Boolean | `false` | device | The window of the desktop app has the title bar of the operating system. |
| `motionEnabled` | Boolean | `true` | device | The interface has animations. |
| `shadowsEnabled` | Boolean | `true` | device | The interface has shadows. |
| `backdropEffectsEnabled` | Boolean | `true` | device | The interface has blurred backgrounds. |
| `smoothScrollEnabled` | Boolean | `true` | device | The desktop app scrolls smoothly. |
| `hardwareAccelerationEnabled` | Boolean | `true` | device | The desktop app uses the graphics processor. |

## Window and lists

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `openNoteContexts` | [JSON list](#open-tabs) | `[{"notePath":"root","active":true}]` | device, state | The open tabs |
| `leftPaneVisible` | Boolean | `true` | device, state | The note tree is visible. |
| `leftPaneWidth` | Integer, percent | `25` | device, state | The width of the note tree while `leftPaneWidthInPixels` is `0`. Since v0.110.0, Trilium doesn't write it. |
| `leftPaneWidthInPixels` | Integer, pixels | `0` | device, state | The width of the note tree, since v0.110.0. `0` means that the user hasn't resized it. |
| `mobileLeftPaneWidth` | Integer, pixels | `0` | device, state | The width of the note tree on a tablet. `0` means the default width. |
| `rightPaneVisible` | Boolean | `true` | device, state | The right pane is visible. |
| `rightPaneWidth` | Integer, percent | `25` | device, state | The width of the right pane while `rightPaneWidthInPixels` is `0`. Since v0.110.0, Trilium doesn't write it. |
| `rightPaneWidthInPixels` | Integer, pixels | `0` | device, state | The width of the right pane, since v0.110.0. `0` means that the user hasn't resized it. |
| `rightPaneSelectedTab` | `outline`, `attributes`, `connections`, `chat`, `widgets` | `outline` | device, state | The open tab of the right pane |
| `rightPaneCollapsedItems` | [JSON list](#panels-of-the-right-pane) | `[]` | device, state | The panels of the right pane that the user closed |
| `presentationSidebarVisible` | Boolean | `true` | device, state | A presentation shows the list of its slides. |
| `canvasPropertiesVisible` | Boolean | `true` | device, state | A canvas note shows the properties of the selected shapes or of the current tool. |
| `autoReadonlySizeText` | Integer, characters | `32000` | device | Trilium opens a text note as read-only when its content is longer. `0` means never. |
| `autoReadonlySizeCode` | Integer, characters | `64000` | device | The same for a code note, but not for a handwriting note |
| `hideArchivedNotes_main` | Boolean | `false` | device | The note tree hides archived notes. |
| `autoCollapseNoteTree` | Boolean | `true` | synchronized | After 10 minutes without any activity, the note tree collapses all notes that aren't on the path of an open note. |
| `treeScrollFollowNavigation` | Boolean | `true` | synchronized | The note tree scrolls to the note that the user opens. |
| `recentChangesGrouping` | `day`, `month`, `year` | `day` | synchronized | The groups in the list of recent changes |
| `reminderListGrouping` | `day`, `month`, `year` | `month` | synchronized | The groups in the list of reminders |
| `contentManagerSortOrder` | `title`, `dateCreated` | `title` | synchronized | The order in the content manager |
| `contentManagerViewMode` | `category`, `location` | `category` | synchronized | The groups in the content manager |
| `seenCallToActions` | JSON list of `background_effects`, `scripting_disabled`, `next_theme` | `["background_effects","next_theme"]` | synchronized, state | The announcements that the user has already seen. Earlier versions also wrote `new_layout`. |

## Search and shared pages

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `searchEnableFuzzyMatching` | Boolean | `true` | synchronized | A search also finds similar words. |
| `searchAutocompleteFuzzy` | Boolean | `false` | synchronized | The same while the user types in a search field |
| `searchResultsPageSize` | Integer above 0 | `20` | synchronized | How many results of a search are on one page |
| `customSearchEngineName` | Text | `DuckDuckGo` | synchronized | The name of the search engine for the web |
| `customSearchEngineUrl` | URL with `{keyword}`, or `none` | `https://duckduckgo.com/?q={keyword}` | synchronized | The address of this search engine. `none` turns off the search in the web. When the name or the URL is empty, Trilium uses DuckDuckGo. |
| `redirectBareDomain` | Boolean | `false` | synchronized | A visitor who isn't signed in and opens the address of the server without a path gets the [shared notes](Built-in%20notes.md?bookmark=shared-notes). A note must have the label `#shareRoot` for this. |
| `showLoginInShareTheme` | Boolean | `false` | synchronized | Shared pages have a link for signing in. |

## AI and transcription

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `aiEnabled` | Boolean | `false` | synchronized | Trilium offers its AI features. With `false`, it still shows [AI chats](Note%20types/AI%20chats.md?bookmark=writing-a-chat). When Trilium adds the option to a database in which `experimentalFeatures` contains `"llm"`, the value is `true`. |
| `llmProviders` | [JSON list](#ai-providers) | `[]` | synchronized, secret | The AI and search providers, with their keys in clear text |
| `llmWebSearchProvider` | The `id` of a search provider, or empty | Empty | synchronized | The search provider of AI chats. An empty value means the search that belongs to the model. |
| `llmPermissionMode` | `always_ask`, `ask_before_changes`, `dont_ask` | `ask_before_changes` | synchronized | When a new AI chat asks the user before it uses a tool |
| `aiAssistantModel` | Empty, or a [JSON object](#ai-providers) | Empty | synchronized | The model of the AI assistant in text notes. An empty value means the default model of the first provider. |
| `mcpEnabled` | Boolean | `false` | device | Other AI programs can use the notes through Trilium's server for the Model Context Protocol (MCP). |
| `transcriptionEnabled` | Boolean | `false` | synchronized | The desktop app can record and transcribe meetings. |
| `transcriptionModel` | `parakeet-int8`, `parakeet-fp32` | `parakeet-int8` | device | The model of the speech recognition |
| `transcriptionSpeakersEnabled` | Boolean | `true` | synchronized | A [transcript](Note%20types/Files%20and%20images.md?bookmark=transcripts) distinguishes the speakers. |
| `transcriptCleanupEnabled` | Boolean | `true` | synchronized | Trilium shows a transcript without filler words. The stored text still has them. |
| `transcriptionKeepRecordings` | Boolean | `false` | device | The desktop app keeps the sound recordings in its [data directory](Database%20file.md?bookmark=the-data-directory). |

## Notifications and reminders

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `reminderTimeZone` | IANA time zone, such as `Europe/Berlin`, or empty | Empty | synchronized | The time zone of all [reminders](Calendars%2C%20tasks%20and%20reminders.md?bookmark=reminders). Trilium sets an empty value to the time zone of the first client that connects, such as a browser. |
| `reminderAllDayTime` | `HH:mm` | `09:00` | synchronized | The time of a reminder for a whole day |
| `notificationDisabledCategories` | JSON list of `general`, `reminder`, `security` | `[]` | synchronized | The categories of notifications that the user turned off |
| `notificationSoundEnabled` | Boolean | `true` | synchronized | A notification plays a sound. |
| `notificationsSilent` | Boolean | `false` | device | This device shows no messages for notifications and plays no sound. |
| `systemNotifications` | `on`, `off`, `default` | `default` | device | The desktop app also shows notifications through the operating system. `default` counts as `on`. |
| `reminderHeldSince` | [JSON object](#records-of-a-device) | `{}` | device, state | The notifications whose reminder no longer exists |
| `reminderPullHolds` | [Special form](#records-of-a-device) | Empty | device, state | The notes that changed since the last complete synchronization. When Trilium adds this option while `syncIncomplete` is `true` on a device with a synchronization server, the value is `*`. |
| `reminderServerHolds` | Empty, or a [JSON object](#records-of-a-device) | Empty | device, state | The notes for which the server holds back its reminders |
| `reminderPushHolds` | [Special form](#records-of-a-device) | Empty | device, state | The changes that other devices sent to this one |
| `reminderPushers` | [JSON list](#records-of-a-device) | `[]` | device, state | The starts of Trilium on this device that sent changes since the last complete synchronization |
| `reminderAnnounced` | [JSON list](#records-of-a-device) | `[]` | device, state | The notifications that this device already showed |

## Backups and maintenance

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `dailyBackupEnabled`, `weeklyBackupEnabled`, `monthlyBackupEnabled` | Boolean | `true` | device | Trilium creates a [backup](Database%20file.md?bookmark=backups-and-copies) every day, week or month. |
| `lastDailyBackupDate`, `lastWeeklyBackupDate`, `lastMonthlyBackupDate` | UTC date and time | The time of the setup | device, state | When Trilium created the last of these backups |
| `customDbBackupDir` | Path, or empty | Empty | device | The folder for the backups of the desktop app. An empty value means the folder `backup` of the data directory. |
| `backupEnableCompression` | Boolean | `false` | device | Backups are compressed. |
| `backupEnableEncryption` | Boolean | `false` | device | No effect. The desktop app encrypts backups when the user has set a password for them, and this password isn't in the database. |
| `autoFixConsistencyIssues` | Boolean | `true` | device, state | Trilium [repairs](Writing%20to%20a%20database.md?bookmark=what-trilium-checks-and-repairs) the problems that it finds. Each start sets the value to `true`. |
| `startupRepairRecord` | Empty, or a [JSON list](#records-of-a-device) | Empty | device, state | What Trilium repaired at its starts: wrong `isSynced` values, wrong values of a few options, and stored times that were later than the clock of the device for more than a day |
| `clockAheadMarks` | Empty, or a [JSON object](#records-of-a-device) | Empty | device, state | Which stored times were later than the clock of the device |
| `checkForUpdates` | Boolean | `true` | synchronized | Trilium looks for new versions. |
| `skippedSoftwareUpdateVersion` | A version, or empty | Empty | synchronized, state | The version whose announcement the user dismissed |
| `debugModeEnabled` | Boolean | `false` | device | No effect. The interface checks this option, but Trilium doesn't send it to the interface. |
| `logRetentionDays` | Integer, days | `90` | device | No effect. The configuration file of the installation has this setting. |
| `experimentalFeatures` | JSON list | `[]` | synchronized | The experimental features that the user turned on. Trilium v0.110.0 has none. Earlier versions wrote `new-layout`, `llm`, `extendedCodeBlocks` and `sortSelection`. Only `llm` still has an effect: see `aiEnabled`. |

## Desktop app

| Name | Value | Default | Kind | Meaning |
| --- | --- | --- | --- | --- |
| `spellCheckEnabled` | Boolean | `true` | device | The desktop app checks the spelling. |
| `spellCheckLanguageCode` | Language codes, separated by commas, such as `en-US, de-DE` | `en-US` | device | The languages of the spell check |
| `launchOnStartup` | Boolean | `false` | device | The desktop app starts when the user signs in to the computer. |
| `hideOnAutoStart` | Boolean | `false` | device | When the desktop app starts this way, it stays hidden in the system tray. |
| `disableTray` | Boolean | `false` | device | The desktop app has no icon in the system tray. |
| `closeToTray` | Boolean | `false` | device | Closing the window hides it in the system tray. |

## Keyboard shortcuts

Each shortcut is an option of its own, whose name starts with `keyboardShortcuts`. All of them are device options. The value is a JSON list of shortcuts, and `[]` means that the action has none.

A shortcut has the form `Ctrl+Shift+J`: the modifiers `Ctrl`, `Alt`, `Shift` and `Meta`, and a key, joined by `+`. These keys have names: `Enter`, `Delete`, `Escape`, `Space`, `Tab`, `Backspace`, `Home`, `End`, `PageUp`, `PageDown`, `Up`, `Down`, `Left`, `Right`, `F1` to `F19`, and `Plus` for the plus key. Every other key is written as its character. Upper and lower case don't matter. Without a modifier, only `Enter`, `Delete` and the function keys work. In the desktop app, a shortcut that starts with `global:` also works while another program is active. When a value isn't valid JSON, Trilium uses the default.

| Name | Default | Action |
| --- | --- | --- |
| `keyboardShortcutsBackInNoteHistory` | `["Alt+Left"]` | Go back in the history of the tab |
| `keyboardShortcutsForwardInNoteHistory` | `["Alt+Right"]` | Go forward in the history of the tab |
| `keyboardShortcutsJumpToNote` | `["Ctrl+J"]` | Open the search for a note by its title |
| `keyboardShortcutsOpenTodayNote` | `[]` | Open today's day note |
| `keyboardShortcutsCommandPalette` | `["Ctrl+Shift+J"]` | Open the list of commands |
| `keyboardShortcutsScrollToActiveNote` | `["Ctrl+."]` | Show the open note in the tree |
| `keyboardShortcutsQuickSearch` | `["Ctrl+S"]` | Go to the quick search |
| `keyboardShortcutsSearchInSubtree` | `["Ctrl+Shift+S"]` | Search below the open note |
| `keyboardShortcutsExpandSubtree` | `[]` | Expand everything below the note |
| `keyboardShortcutsCollapseTree` | `["Alt+C"]` | Collapse the whole tree |
| `keyboardShortcutsCollapseSubtree` | `["Alt+-"]` | Collapse everything below the note |
| `keyboardShortcutsSortChildNotes` | `["Alt+S"]` | Sort the children of the note |
| `keyboardShortcutsToggleArchivedNotes` | `["Ctrl+H"]` | Show or hide the archived notes in the tree |
| `keyboardShortcutsCreateNoteAfter` | `["Ctrl+O"]` | Create a note after the open note |
| `keyboardShortcutsCreateNoteInto` | `["Ctrl+P"]` | Create a child of the open note |
| `keyboardShortcutsCreateNoteIntoInbox` | `["global:Ctrl+Alt+P"]` | Create a note in the inbox |
| `keyboardShortcutsDeleteNotes` | `["Delete"]` | Delete the selected notes |
| `keyboardShortcutsMoveNoteUp` | `["Ctrl+Up"]` | Move the note up among its siblings |
| `keyboardShortcutsMoveNoteDown` | `["Ctrl+Down"]` | Move the note down among its siblings |
| `keyboardShortcutsMoveNoteUpInHierarchy` | `["Ctrl+Left"]` | Move the note one level up |
| `keyboardShortcutsMoveNoteDownInHierarchy` | `["Ctrl+Right"]` | Move the note into the note before it |
| `keyboardShortcutsEditNoteTitle` | `["Enter"]` | Go from the tree to the title |
| `keyboardShortcutsEditBranchPrefix` | `["F2"]` | Change the prefix of the branch |
| `keyboardShortcutsCloneNotesTo` | `["Ctrl+Shift+C"]` | Clone the selected notes to another parent |
| `keyboardShortcutsMoveNotesTo` | `["Ctrl+Shift+X"]` | Move the selected notes to another parent |
| `keyboardShortcutsCopyNotesToClipboard` | `["Ctrl+C"]` | Copy the selected notes |
| `keyboardShortcutsPasteNotesFromClipboard` | `["Ctrl+V"]` | Paste notes into the note |
| `keyboardShortcutsCutNotesToClipboard` | `["Ctrl+X"]` | Cut the selected notes |
| `keyboardShortcutsSelectAllNotesInParent` | `["Ctrl+A"]` | Select the note and all its siblings |
| `keyboardShortcutsAddNoteAboveToSelection` | `["Shift+Up"]` | Extend the selection to the note above |
| `keyboardShortcutsAddNoteBelowToSelection` | `["Shift+Down"]` | Extend the selection to the note below |
| `keyboardShortcutsDuplicateSubtree` | `[]` | Duplicate the note with everything below it |
| `keyboardShortcutsDuplicateNote` | `[]` | Duplicate the note without its children |
| `keyboardShortcutsOpenNewTab` | `[]` | Open an empty tab |
| `keyboardShortcutsCloseActiveTab` | `[]` | Close the tab |
| `keyboardShortcutsReopenLastTab` | `[]` | Open the tab again that was closed last |
| `keyboardShortcutsActivateNextTab` | `[]` | Go to the next tab |
| `keyboardShortcutsActivatePreviousTab` | `[]` | Go to the previous tab |
| `keyboardShortcutsMoveActiveTabLeft` | `[]` | Move the tab to the left |
| `keyboardShortcutsMoveActiveTabRight` | `[]` | Move the tab to the right |
| `keyboardShortcutsOpenNewWindow` | `[]` | Open an empty window |
| `keyboardShortcutsToggleTray` | `[]` | Hide the desktop app in the system tray, or show it |
| `keyboardShortcutsToggleZenMode` | `["F9"]` | Turn the zen mode on or off |
| `keyboardShortcutsFirstTab` | `["Ctrl+1"]` | Go to the first tab |
| `keyboardShortcutsSecondTab` | `["Ctrl+2"]` | Go to the second tab |
| `keyboardShortcutsThirdTab` | `["Ctrl+3"]` | Go to the third tab |
| `keyboardShortcutsFourthTab` | `["Ctrl+4"]` | Go to the fourth tab |
| `keyboardShortcutsFifthTab` | `["Ctrl+5"]` | Go to the fifth tab |
| `keyboardShortcutsSixthTab` | `["Ctrl+6"]` | Go to the sixth tab |
| `keyboardShortcutsSeventhTab` | `["Ctrl+7"]` | Go to the seventh tab |
| `keyboardShortcutsEigthTab` | `["Ctrl+8"]` | Go to the eighth tab. The name has this spelling. |
| `keyboardShortcutsNinthTab` | `["Ctrl+9"]` | Go to the ninth tab |
| `keyboardShortcutsLastTab` | `[]` | Go to the last tab |
| `keyboardShortcutsOpenNewNoteSplit` | `[]` | Open an empty split |
| `keyboardShortcutsCloseActiveNoteSplit` | `[]` | Close the split |
| `keyboardShortcutsMoveActiveNoteSplitLeft` | `[]` | Move the split to the left |
| `keyboardShortcutsMoveActiveNoteSplitRight` | `[]` | Move the split to the right |
| `keyboardShortcutsFocusNoteSplitLeft` | `[]` | Go to the split on the left |
| `keyboardShortcutsFocusNoteSplitRight` | `[]` | Go to the split on the right |
| `keyboardShortcutsShowNoteSource` | `[]` | Show the source of the note |
| `keyboardShortcutsShowOptions` | `[]` | Open the settings |
| `keyboardShortcutsShowRevisions` | `[]` | Show the revisions of the note |
| `keyboardShortcutsShowRecentChanges` | `[]` | Show the recent changes |
| `keyboardShortcutsShowDeletedNotes` | `[]` | Show the deleted notes |
| `keyboardShortcutsShowSQLConsole` | `["Alt+O"]` | Open an SQL console |
| `keyboardShortcutsShowBackendLog` | `[]` | Open the log |
| `keyboardShortcutsShowSpaceUsage` | `[]` | Open the page about the size of the document |
| `keyboardShortcutsShowReminderList` | `[]` | Open the list of reminders |
| `keyboardShortcutsToggleNotificationPanel` | `[]` | Open or close the list of notifications |
| `keyboardShortcutsShowHelp` | `["F1"]` | Open the User Guide |
| `keyboardShortcutsShowCheatsheet` | `["Shift+F1"]` | Show the most important shortcuts |
| `keyboardShortcutsShowShortcutHints` | `["Alt+F1"]` | Show the shortcuts of the part of the window in use |
| `keyboardShortcutsAddLinkToText` | `["Ctrl+L"]` | Insert a link |
| `keyboardShortcutsFollowLinkUnderCursor` | `["Alt+Enter"]` | Follow the link at the cursor |
| `keyboardShortcutsInsertDateTimeToText` | `["Alt+T"]` | Insert the current date and time |
| `keyboardShortcutsPasteMarkdownIntoText` | `[]` | Paste Markdown as formatted text |
| `keyboardShortcutsCutIntoNote` | `[]` | Move the selected text into a new child |
| `keyboardShortcutsAddIncludeNoteToText` | `[]` | Embed another note |
| `keyboardShortcutsEditReadOnlyNote` | `[]` | Edit a read-only note |
| `keyboardShortcutsAddNewLabel` | `["Alt+L"]` | Add a label |
| `keyboardShortcutsAddNewRelation` | `["Alt+R"]` | Add a relation |
| `keyboardShortcutsToggleRibbonTabClassicEditor` | `[]` | Go to the toolbar of the text editor, or back |
| `keyboardShortcutsToggleRibbonTabBasicProperties` | `[]` | Show the basic properties of the note |
| `keyboardShortcutsToggleRibbonTabBookProperties` | `[]` | Go to the settings of the collection |
| `keyboardShortcutsToggleRibbonTabFileProperties` | `[]` | Go to the actions of a file |
| `keyboardShortcutsToggleRibbonTabImageProperties` | `[]` | Go to the actions of an image |
| `keyboardShortcutsToggleRibbonTabOwnedAttributes` | `["Alt+A"]` | Show or hide the attributes of the note itself |
| `keyboardShortcutsToggleRibbonTabInheritedAttributes` | `[]` | Show or hide the inherited attributes |
| `keyboardShortcutsToggleRibbonTabPromotedAttributes` | `[]` | Show or hide the promoted attributes |
| `keyboardShortcutsToggleRibbonTabNoteMap` | `[]` | Show the note map |
| `keyboardShortcutsToggleRibbonTabNoteInfo` | `[]` | Show the information about the note |
| `keyboardShortcutsToggleRibbonTabNotePaths` | `[]` | Show the paths of the note in the tree |
| `keyboardShortcutsToggleRibbonTabSimilarNotes` | `[]` | Show or hide similar notes |
| `keyboardShortcutsToggleRightPane` | `[]` | Open or close the right pane |
| `keyboardShortcutsPeekRightPane` | `["Alt+]"]` | Show the right pane for a moment, above the content |
| `keyboardShortcutsPrintActiveNote` | `[]` | Print the note |
| `keyboardShortcutsExportAsPdf` | `[]` | Export the note as a PDF file |
| `keyboardShortcutsCopyNoteLink` | `[]` | Copy a link to the note for other programs |
| `keyboardShortcutsOpenNoteExternally` | `[]` | Open the note with another program |
| `keyboardShortcutsRenderActiveNote` | `[]` | Render the note again |
| `keyboardShortcutsRunActiveNote` | `["Ctrl+Enter"]` | Run the script |
| `keyboardShortcutsToggleNoteHoisting` | `["Alt+H"]` | Hoist the note, or end the hoisting |
| `keyboardShortcutsUnhoist` | `["Alt+U"]` | End the hoisting |
| `keyboardShortcutsReloadFrontendApp` | `["F5","Ctrl+R"]` | Load the interface again |
| `keyboardShortcutsOpenDevTools` | `[]` | Open the developer tools |
| `keyboardShortcutsFindInText` | `[]` | Search in the content of the note |
| `keyboardShortcutsToggleLeftPane` | `[]` | Open or close the note tree |
| `keyboardShortcutsPeekLeftPane` | `["Alt+["]` | Show the note tree for a moment, above the content |
| `keyboardShortcutsToggleFullscreen` | `["F11"]` | Turn the full screen on or off |
| `keyboardShortcutsZoomOut` | `[]` | Make the interface smaller |
| `keyboardShortcutsZoomIn` | `[]` | Make the interface larger |
| `keyboardShortcutsZoomReset` | `[]` | Set the zoom to 100% |
| `keyboardShortcutsCopyWithoutFormatting` | `["Ctrl+Alt+C"]` | Copy the selected text without its formatting |
| `keyboardShortcutsForceSaveRevision` | `[]` | Create a revision now |
| `keyboardShortcutsSaveNamedRevision` | `[]` | Create a revision with a name |

The table has the defaults of a server. In the desktop app, these actions have other defaults:

| Name after `keyboardShortcuts` | Default in the desktop app |
| --- | --- |
| `OpenNewTab` | `["Ctrl+T"]` |
| `CloseActiveTab` | `["Ctrl+W"]` |
| `ReopenLastTab` | `["Ctrl+Shift+T"]` |
| `ActivateNextTab` | `["Ctrl+Tab","Ctrl+PageDown"]` |
| `ActivatePreviousTab` | `["Ctrl+Shift+Tab","Ctrl+PageUp"]` |
| `MoveActiveTabLeft` | `["Ctrl+Shift+PageUp"]` |
| `MoveActiveTabRight` | `["Ctrl+Shift+PageDown"]` |
| `FindInText` | `["Ctrl+F"]` |
| `ZoomIn` | `["Ctrl+=","Ctrl+Plus"]` |
| `ZoomOut` | `["Ctrl+-"]` |
| `ZoomReset` | `["Ctrl+0"]` |
| `OpenDevTools` | `["Ctrl+Shift+I"]` |

When Trilium runs on macOS, the defaults have `Meta` instead of `Ctrl`. These actions have other defaults there:

| Name after `keyboardShortcuts` | Default on macOS |
| --- | --- |
| `BackInNoteHistory` | `["Meta+["]` |
| `ForwardInNoteHistory` | `["Meta+]"]` |
| `ToggleArchivedNotes` | `["Meta+Shift+H"]` |
| `MoveNoteUp` | `["Alt+Up"]` |
| `MoveNoteDown` | `["Alt+Down"]` |
| `MoveNoteUpInHierarchy` | `["Alt+Left"]` |
| `MoveNoteDownInHierarchy` | `["Alt+Right"]` |

## Options of plugins

A [plugin](Note%20types/Other%20note%20types.md?bookmark=plugins) can store its own settings. Each is an option with the name `plugin:<plugin>:<scope>:<key>`, for example `plugin:demo_plugin:synced:view.mode`:

| Part | Rule |
| --- | --- |
| `<plugin>` | The ID of the plugin: a lowercase letter, and then 2 to 63 lowercase letters, digits or `_` |
| `<scope>` | `synced` for a synchronized option, whose `isSynced` is `1`, or `local` for a device option, whose `isSynced` is `0`. Trilium ignores a row whose `isSynced` doesn't match its scope. |
| `<key>` | 1 to 128 letters, digits, `.`, `_` or `-`. The name `__proto__` isn't allowed. |

The value is any text, in a form that the plugin defines. It can be a secret. An empty value means that the plugin removed the setting. The values of one plugin together have at most 1,048,576 characters. The options stay in the database when the user removes the plugin.

## Lists and objects

Most of these options have JSON as their value. The column _Value_ of the tables above leads to the format of each one.

### Open tabs

`openNoteContexts` has one object for each open tab of the main window, and one for each additional pane of a split tab. Trilium doesn't store the tabs of other windows. This example is a tab that is split into two panes:

```json
[
  {
    "ntxId": "vzKW6f",
    "mainNtxId": null,
    "notePath": "root/GZ2ZK0kagyru/9FAK4X8s32GC",
    "hoistedNoteId": "root",
    "active": false,
    "viewScope": { "viewMode": "default" },
    "pinned": false,
    "lastActiveNtxId": "hlouiG"
  },
  {
    "ntxId": "hlouiG",
    "mainNtxId": "vzKW6f",
    "notePath": "root/_hidden/_backendLog",
    "hoistedNoteId": "root",
    "active": true,
    "viewScope": { "viewMode": "default" },
    "pinned": false
  }
]
```

| Field | Type | Meaning |
| --- | --- | --- |
| `notePath` | String or `null` | The [note path](Notes%20and%20branches.md?bookmark=the-tree) of the open note, or its ID alone. `null` is an empty tab. |
| `active` | Boolean | `true` for the pane in which the user works. Only one object has `true`. |
| `ntxId` | String | A random ID of 6 characters. Trilium creates a missing one. |
| `mainNtxId` | String or `null` | In an additional pane of a split tab: the `ntxId` of the first pane |
| `hoistedNoteId` | String | The note that is [hoisted](Attribute%20reference.md?bookmark=opening-a-note) in this tab. `root` means none. |
| `viewScope` | Object or `null` | What the tab shows of the note. `viewMode` is `default`, `source`, `attachments`, `contextual-help` or `note-map`. More fields can name a place in the note, such as `attachmentId`, `bookmark` or `page`. |
| `pinned` | Boolean | The tab is pinned. |
| `lastActiveNtxId` | String | In the first pane of a split tab: the pane in which the user worked last |

A writer needs only `notePath` and `active`. When the interface opens, it drops the empty tabs and the objects whose note doesn't exist, and replaces an unknown `hoistedNoteId` with `root`. An empty list or an unreadable value gives one tab with the note `root`.

### AI providers

`llmProviders` has one object for each provider that the user set up. The order is the one in the settings.

```json
[
  {
    "id": "openai-compatible_1798283200534",
    "name": "OpenAI-compatible",
    "provider": "openai-compatible",
    "apiKey": "secret-key",
    "baseURL": "http://127.0.0.1:39341/v1",
    "selectedModels": [
      { "id": "example-model", "name": "example-model", "isDefault": true, "recommended": true },
      { "id": "example-model-small", "name": "example-model-small", "recommended": true }
    ]
  },
  {
    "id": "searxng_1798283150803",
    "name": "SearXNG",
    "provider": "searxng",
    "kind": "search",
    "apiKey": "",
    "baseURL": "http://127.0.0.1:39341"
  }
]
```

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | String | The ID of this entry: `provider`, `_` and the time of its creation in milliseconds since 1970. AI chats, `llmWebSearchProvider` and `aiAssistantModel` refer to it. |
| `name` | String | The name that the user sees |
| `provider` | String | For models: `anthropic`, `openai`, `google`, `deepseek`, `openrouter`, `claude-agent`, `copilot-agent`, `antigravity-agent`, `codex-agent`, `ollama`, `lmstudio`, `openai-compatible`. For a search: `brave`, `tavily`, `exa`, `serper`, `perplexity`, `searxng`. |
| `kind` | String | `search` for a search provider. It is absent for a provider of models. |
| `apiKey` | String | The key in clear text. It is empty for a provider without a key. |
| `baseURL` | String | The address of the service. When it is absent, Trilium uses the usual address of the provider. |
| `selectedModels` | Array | For a provider of models: the models that Trilium offers. An empty list means that Trilium offers none. When the field is absent, the user hasn't chosen yet. |

A model has these fields. Only `id` and `name` are always present:

| Field | Type | Meaning |
| --- | --- | --- |
| `id`, `name` | String | The ID of the model at the provider, and its name |
| `isDefault` | Boolean | A new chat uses this model. |
| `recommended`, `isLegacy`, `isSubscription` | Boolean | Trilium recommends the model, the provider has a newer one, or a subscription covers its use |
| `pricing` | Object | `input` and `output`: the price of a million tokens in US dollars, as numbers |
| `contextWindow` | Number | How many tokens the model can read |
| `reasoningEfforts`, `defaultReasoningEffort` | Array of strings, string | The levels of reasoning that the model offers, and its default level. The levels are `none`, `minimal`, `low`, `medium`, `high`, `xhigh` and `max`. |
| `attachmentKinds` | Array of strings | What the model can read besides text: `image`, `file` |
| `provider`, `providerId`, `providerName` | String | Copies of the fields `provider`, `id` and `name` of the provider |

`aiAssistantModel` names one of these models:

```json
{ "model": "example-model", "provider": "openai-compatible", "providerId": "openai-compatible_1798283200534" }
```

`model` is the `id` of the model, `provider` the kind of the provider, and `providerId` its `id`. When the model no longer exists, Trilium uses the default model of the first provider.

### Saved signatures

`pdfSignatures` has the signatures of the user, with a random UUID as the key of each. The PDF viewer keeps at most five.

```json
{
  "3f2c8a6e-0c1d-4c0b-9b59-0a2d6f0c7e11": {
    "description": "My signature",
    "signatureData": "c2GAAB1GBoYUBgYGRgYGBiYkzMLAwMDFwMAgAuWzQrEIgwjDKgZWBkagKAA="
  }
}
```

`description` is the name that the user gave to the signature. `signatureData` is a drawing: Base64 of data that is compressed with DEFLATE (RFC 1951, without a header). The data has these parts, with all numbers in little-endian order:

1.  The _header_ has 8 unsigned integers of 32 bits:
    1.  The length of all the data in bytes, including this header
    2.  The version, `0`
    3.  The width
    4.  The height
    5.  `0` for filled outlines, or `1` for lines
    6.  The width of the lines
    7.  The number of paths
    8.  The size of each difference in bytes: `1`, `2` or `4`
2.  The _path table_ has 3 unsigned integers of 32 bits for each path: the number of its differences, and the x and the y of its first point.
3.  The _differences_ are signed integers of the size in the header. Each point after the first one of a path is stored as two of them: its x minus the x of the point before, and its y minus the y of the point before.

The example has two lines in an area of 300 × 100: from (10, 20) through (30, 40) to (200, 45), and from (5, 5) to (6, 7).

### Text replacements

`textNoteCustomReplacements` has one object for each replacement. `from` is what the user types, and `to` is what appears instead:

```json
[
  { "from": "btw", "to": "by the way" }
]
```

Trilium replaces only whole words, and ignores upper and lower case. An object that lacks one of the two fields, or in which one is empty, has no effect.

### Pens and their colors

`handwritingInkSettings` has an object for each of the two tools `pen` and `highlighter`:

```json
{
  "pen": { "color": "#aa3377", "size": 3.5, "customColor": "#aa3377" },
  "highlighter": { "color": "#e5e64d", "size": 4 }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `color` | String | A CSS color. `auto` is a color that is dark on a light page, and light on a dark one. The defaults are `auto` for the pen and `#e5e64d` for the highlighter. |
| `size` | Number | The thickness, from `1` to `12`. The defaults are `3` for the pen and `4` for the highlighter. |
| `customColor` | String | The color that the user mixed last. It can be absent. |

A missing or wrong field counts as its default.

`handwritingColors` is a list of colors in the form `#rrggbb`. An empty value stands for this default list:

```json
["#e64d4d","#e6994d","#e5e64d","#99e64d","#4de64d","#4de699","#4de5e6","#4d99e6","#4d4de6","#994de6","#e64db3"]
```

Trilium skips a color in another form. An empty list, `[]`, means that it offers no colors, but a list without a single usable color counts as the default list.

### Cleanup and image compression

`imageCompressionToolOptions` has the last choices of the user in the image compression tool, and `{}` until the first use:

```json
{"resize":false,"maxWidthHeight":1920,"jpegHandling":"compress","pngHandling":"optimize","quality":75,"conversionQuality":85,"processChildNotes":false}
```

| Field | Value | Default | Meaning |
| --- | --- | --- | --- |
| `resize` | Boolean | `true` | Scales down images that are larger than `maxWidthHeight` |
| `maxWidthHeight` | Number, pixels | `1920` | The highest width and height |
| `jpegHandling` | `keep`, `compress` | `compress` | Like the option `imageJpegHandling` |
| `pngHandling` | `keep`, `optimize`, `jpeg` | `optimize` | Like the option `imagePngHandling` |
| `quality` | `10` to `100` | `75` | The quality of JPEG images |
| `conversionQuality` | `10` to `100` | `85` | The quality of PNG images that become JPEG images |
| `processChildNotes` | Boolean | `false` | Includes the images below the note |

`cleanupToolOptions` has the last choices in the cleanup tool:

```json
{"deletedEntities":true,"unusedAttachments":false,"revisionSnapshots":false,"snapshotsToKeep":4,"keepNamedSnapshots":true,"compressImages":false,"imageCompression":{"resize":true,"maxWidthHeight":1920,"jpegHandling":"keep","pngHandling":"keep","quality":75,"conversionQuality":85,"processChildNotes":false}}
```

| Field | Value | Meaning |
| --- | --- | --- |
| `deletedEntities` | Boolean | Erases the deleted notes |
| `unusedAttachments` | Boolean | Erases the attachments that their notes don't use |
| `revisionSnapshots` | Boolean | Erases revisions |
| `snapshotsToKeep` | Number | How many revisions of each note stay. When the field is absent, the number is that of `revisionSnapshotNumberLimit` if it is more than 0, and otherwise 4. |
| `keepNamedSnapshots` | Boolean | Revisions with a description stay too. When the field is absent, the option `revisionIgnoreNamedSnapshots` applies. |
| `compressImages` | Boolean | Compresses the images of all notes |
| `imageCompression` | Object | How: the same fields as in `imageCompressionToolOptions`. An absent `jpegHandling` or `pngHandling` counts as `keep` here. |

Every other boolean of this object counts as `false` when it is absent.

### HTML elements

`allowedHtmlTags` has the names of HTML elements in lowercase letters. When the value isn't valid JSON, an import uses the default. The text editor has no such fallback: with such a value, and with `textNoteHtmlSupportEnabled` on, no text note opens. This is the default:

```json
["h1","h2","h3","h4","h5","h6","blockquote","p","a","ul","ol","li","b","i","strong","em","u","strike","s","del","abbr","code","hr","br","div","table","thead","caption","tbody","tfoot","tr","th","td","pre","section","img","figure","figcaption","span","label","input","details","summary","address","aside","footer","header","hgroup","main","nav","dl","dt","menu","bdi","bdo","dfn","kbd","mark","q","time","var","wbr","area","map","track","video","audio","picture","del","ins","en-media","acronym","article","big","button","cite","col","colgroup","data","dd","fieldset","form","legend","meter","noscript","option","progress","rp","samp","small","sub","sup","template","textarea","tt"]
```

### MIME types of code notes

`codeNotesMimeTypes` has the MIME types of the languages that the user turned on, in the order in which the user arranged them. A code note can have [any other MIME type](Note%20types/Code%20notes.md?bookmark=mime-types) as well. This is the default:

```json
["text/x-csrc","text/x-c++src","text/x-csharp","text/css","text/x-dockerfile","text/x-go","text/html","text/x-ini","text/x-java","text/javascript","application/javascript;env=frontend","application/javascript;env=backend","application/json","text/jsx","text/x-kotlin","text/x-markdown","text/x-php","application/x-powershell","text/x-python","text/x-regex","text/x-ruby","text/x-rustsrc",null,"text/x-sql","text/x-sqlite;schema=trilium","text/x-swift","text/xml","text/x-yaml","text/x-sh","application/typescript","text/typescript-jsx"]
```

The `null` between two entries is part of the default value. A reader skips it.

### Panels of the right pane

`rightPaneCollapsedItems` is a list such as `["toc"]`. It has the IDs of closed panels: `toc`, `highlights`, `chat-highlights`, `board-columns`, `pdf-pages`, `pdf-annotations`, `pdf-attachments`, `pdf-layers`, `attributes`, `attributes-inherited`, `attributes-definitions`, `attributes-internal`, `noteMap`, `backlinks`, `notePaths`, `sidebar-chat`, and the note IDs of the user's own panels.

### Records of a device

Trilium keeps these records for itself. A reader ignores them, and a writer never changes them. In a new document, all of them have their default values.

`startupRepairRecord` and `signInAttemptRecord` have one object for each kind of event:

```json
[{"name":"theme","count":1,"lastAt":"2026-12-26 10:08:59.577Z"},{"name":"zoomFactor","count":1,"lastAt":"2026-12-26 10:08:59.577Z"}]
```

In `startupRepairRecord`, `name` is the name of an option or of a table, such as `notes`. In `signInAttemptRecord`, it is `no-code`, `wrong-code` or `wrong-recovery-code`. `count` is how often it happened, and `lastAt` the last time. When the newest `lastAt` is older than 90 days, Trilium treats the whole list as empty.

| Option | Example | Meaning |
| --- | --- | --- |
| `totpWrongCodeCount` | `{"count":1,"lastAt":"2026-12-26 10:09:49.877Z"}` | How many wrong one-time codes the server received, and when the last one came. A right code doesn't reset the count. It starts again at 0 when 24 hours have passed since the last wrong code. |
| `clockAheadMarks` | `{"lastDailyBackupDate":"2026-12-26 10:08:59.577Z"}` | For each option with a time in the future: when Trilium noticed it. After a day, Trilium resets that option. |
| `reminderHeldSince` | `{"<notificationId>":1798273000000}` | For each notification whose reminder no longer exists: since when, in milliseconds since 1970 |
| `reminderPullHolds` | `,"aBcDeFgHiJkL","mNoPqRsTuVwX"` | The notes that changed since the last complete synchronization. Each ID is in quotation marks, with a comma before it. `*` means all notes. |
| `reminderServerHolds` | `{"server":"zNyilzQaZKpY","version":"VUSt8yfi.4","notes":{}}` | The notes for which the server holds back its reminders. `notes` has a note ID and the end in milliseconds for each. |
| `reminderPushHolds` | `{"instanceId":"zNyilzQaZKpY","position":123,"endMs":1798273000000,"noteIds":["aBcDeFgHiJkL"]}` | One JSON object on each line, for the changes that other devices sent to this one. `instanceId` is the [`instanceId`](Entity%20changes.md?bookmark=the-entity-changes-table) of the running program that sent them. Lines can be empty. |
| `reminderPushers` | `["EB1SNwO9fhYY"]` | At most ten `instanceId` values, one for each start of Trilium on this device that sent changes since the last complete synchronization |
| `reminderAnnounced` | `["<notificationId>"]` | The notifications that this device already showed |

## Quotation styles

| Value | Characters |
| --- | --- |
| `double-curly` | “ and ” |
| `single-curly` | ‘ and ’ |
| `low-high` | „ and “ |
| `single-low-high` | ‚ and ‘ |
| `low-right` | „ and ” |
| `guillemets` | « and » |
| `guillemets-spaced` | « and », each with a narrow no-break space inside |
| `single-guillemets` | ‹ and › |
| `corner` | 「 and 」 |
| `white-corner` | 『 and 』 |

## Code themes

The value is `default:` and one of these names: `abcdef`, `abyss`, `android-studio`, `andromeda`, `basic-dark`, `basic-light`, `catppuccin-frappe`, `catppuccin-latte`, `catppuccin-macchiato`, `catppuccin-mocha`, `cobalt2`, `dracula`, `forest`, `github-dark`, `github-light`, `gruvbox-dark`, `gruvbox-light`, `high-contrast-dark`, `high-contrast-light`, `material-light`, `material-mark`, `material-ocean`, `monokai`, `nord`, `one-dark`, `palenight`, `rose-pine-dawn`, `solarized-dark`, `solarized-light`, `synthwave-84`, `tokyo-night-day`, `tokyo-night-storm`, `volcano`, `vs-code-dark`, `vs-code-light`. The theme Material Dark has the name `material-mark`, spelled in this way.

## Language IDs

The options `locale`, `formattingLocale`, `defaultContentLanguage` and `languages`, and the label `#language`, have these IDs. Most IDs are language tags. Three aren't: `cn` stands for `zh-CN`, `tw` for `zh-TW`, and `pt_br` for `pt-BR`.

| ID | Language |
| --- | --- |
| `ar` | Arabic, written from right to left |
| `cn` | Chinese, simplified |
| `cs` | Czech |
| `da` | Danish |
| `de` | German |
| `en` | English, United States |
| `en-GB` | English, United Kingdom |
| `es` | Spanish |
| `fa` | Persian, written from right to left |
| `fr` | French |
| `ga` | Irish |
| `he` | Hebrew, written from right to left. Only for content. |
| `hi` | Hindi |
| `id` | Indonesian |
| `it` | Italian |
| `ja` | Japanese |
| `ko` | Korean |
| `ku` | Kurdish, written from right to left. Only for content. |
| `pl` | Polish |
| `pt` | Portuguese, Portugal |
| `pt_br` | Portuguese, Brazil |
| `ro` | Romanian |
| `ru` | Russian |
| `tr` | Turkish |
| `tw` | Chinese, traditional |
| `ug` | Uyghur, written from right to left. Only for content. |
| `uk` | Ukrainian |
| `vi` | Vietnamese |

The three languages that are only for content can't be the value of `locale`. An unknown `locale` counts as `en`. The ID `en_rtl` exists for tests of Trilium.

The label `#language` can also have another language tag, such as `nl`. The text editor and a shared page then mark the text with this tag. But Trilium doesn't show a name for the language, and a shared page always shows its text from left to right.

## Older forms

A database that earlier versions or development builds of Trilium used can have options that aren't in the tables above. No feature of Trilium uses them and nothing removes them, so a reader ignores them. Four of them are keys of AI services in clear text: `openaiApiKey`, `anthropicApiKey`, `voyageApiKey` and `openaiEmbeddingApiKey`. The others are:

| Group | Names |
| --- | --- |
| AI features until v0.101 | `aiProviderPrecedence`, `aiSelectedProvider`, `aiSystemPrompt`, `aiTemperature`, `anthropicBaseUrl`, `anthropicDefaultModel`, `openaiBaseUrl`, `openaiDefaultModel`, `openaiEmbeddingModel`, `openaiEmbeddingBaseUrl`, `ollamaBaseUrl`, `ollamaDefaultModel`, `ollamaEnabled`, `ollamaEmbeddingModel`, `ollamaEmbeddingBaseUrl`, `voyageEmbeddingModel`, `voyageEmbeddingBaseUrl`, `embeddingAutoUpdateEnabled`, `embeddingBatchSize`, `embeddingDefaultDimension`, `embeddingDimensionStrategy`, `embeddingGenerationLocation`, `embeddingProviderPrecedence`, `embeddingSelectedProvider`, `embeddingSimilarityThreshold`, `embeddingUpdateInterval`, `enableAutomaticIndexing`, `maxNotesPerLlmQuery` |
| Interface | `attributeListExpanded`, `autoCodeReadonlySize`, `autoReadonlySize`, `hidePoweredByCKEditor`, `hideTabRowForOneTab`, `highlightedText`, `highlightedTextBgColors`, `highlightedTextColors`, `hoistedNoteId`, `includeNoteDefaultBoxSize`, `leftPaneMinWidth`, `leftPaneWidthPercent`, `linewrapEnabled`, `minTocHeadings`, `newLayout`, `overrideThemeFont`, `promotedAttributesExpanded`, `promotedAttributesOpenInRibbon`, `rightPaneNoteMapType`, `similarNotesExpanded`, `textNoteEmojiEnabled`, `textNoteQuoteReplacementsEnabled`, `textNoteQuoteStyle`, and names that end with `Collapsed`, or that start with `hideArchivedNotes_`, except for `hideArchivedNotes_main` |
| Others | `eraseUnusedImageAttachmentsAfterSeconds`, `extractTextFromPdf`, `helpSha256Hash`, `noteRevisionSnapshotTimeInterval`, `ocrImages`, `reminderDefaultSnooze`, `userGuideSha256Hash`, `username` (the name with which the user signed in, before v0.50), `userSubjectIdentifierSaved` |
| After `keyboardShortcuts` | `ClipboardCopy`, `ClipboardCut`, `ClipboardPaste`, `CloseTab`, `CopyWithoutFormating`, `DeleteNote`, `FocusNote`, `FocusOnAttributes`, `InsertDateTime`, `MarkdownToHTML`, `NewTab`, `NextTab`, `OpenSQLConsole`, `PreviousTab`, `Redo`, `ReloadApp`, `RunCurrentNote`, `RunSQL`, `ShowLinkMap`, `ShowNoteInfo`, `ShowUserGuide`, `ToggleRibbonTabLinkMap`, `Undo` |