# Text Extraction (OCR)
Optical Character Recognition is the process in which the text from images or PDFs is extracted.

## Built-in support

Since v0.103.0, Trilium has built-in support for OCR. The extracted text can be:

*   Integrated with <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Navigation/Search.md">Search</a>, to quickly find the image or file based on snippets of text.
*   Integrated with the <a class="reference-link" href="../AI.md">AI</a> feature, which allows the agent to access the content of a non-text note.
*   Manually accessed for other purposes (e.g. copying into a note or sending it somewhere else).

## Supported formats

OCR in Trilium supports the following formats:

### Images

*   Both [individual image notes](../Note%20Types/File.md) and [attachments in text files](../Note%20Types/Text/Images.md) are supported.
*   Supported formats:
    *   JPEG
    *   PNG
    *   GIF (only non-animated)
    *   BMP
    *   WebP
*   Note that this feature works best for computer-rendered text rather than handwriting.
*   The underlying technology is Tesseract.js.

### PDFs

The PDF extraction supports:

*   PDFs with text information (e.g. a PDF created by a browser or a word processing application), in which the text is extracted.
*   Scanned PDFs, and other PDFs whose text cannot be selected (such as documents whose text was converted to outlines), in which the text is extracted through an OCR process.
*   Mixed PDFs, containing both text and images with text content.

Note that OCR extraction is limited to 50 pages per PDF, pages containing text information (not as an image) are not subject to this limitation.

> [!NOTE]
> Text extraction for scanned PDFs using OCR was introduced in v0.106.0. If a scanned PDF was already processed by an earlier version, reprocess it individually via _Process OCR_; batch processing only handles files that haven't been OCR'd yet.

### Office documents

The text will be extracted from the following file formats:

*   Microsoft Word documents
*   Microsoft Excel documents
    *   Only the raw text information, the cell structure is not maintained.
    *   Values are extracted raw, so searching for dates will not work. The OpenDocument alternative will actually extract the properly formatted value.
*   Microsoft PowerPoint documents
*   The OpenDocument alternatives to the previous formats (Text, Spreadsheet, Presentation), created by editors such as LibreOffice and OpenOffice.
*   [Rich Text Format (RTF)](https://en.wikipedia.org/wiki/Rich_Text_Format), since v0.104.0.
*   [EPUB](https://en.wikipedia.org/wiki/EPUB), since v0.104.1.

## Configuring and triggering OCR

The OCR can be configured by going to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → <a class="reference-link" href="#root/_hidden/_options/_optionsMedia">Media</a> and looking for the _Text Extraction (OCR)_ section.

There are three ways to trigger the OCR:

*   By enabling _Auto-process new files_ which will process only the notes or attachments created after enabling the option, existing files will remain unprocessed.
*   By pressing _Start Batch Processing_ which will process all the existing notes.
*   By manually requesting for an image or file to have its text extracted, regardless of whether the automatic processing is enabled or not.

### OCR engines

By default, Trilium recognizes images and scanned PDF pages locally with Tesseract.js. Options → Media → _Text Extraction (OCR)_ can switch the engine to PaddleOCR, in two forms:

*   **Self-hosted server.** Run PaddleX v3 serving yourself and point Trilium at it:
    
    ```sh
    paddlex --install serving
    paddlex --serve --pipeline OCR --port 8080
    ```
    
    Then set the engine to _PaddleOCR (self-hosted server)_ and the server URL (default `http://localhost:8080`). PaddleX v3 is required: the older hubserving protocol is not supported. The server has no authentication, so only use a non-localhost address behind a reverse proxy. On CPU, if inference fails with a OneDNN error, restart the server with `--engine onnxruntime` (and `onnxruntime` installed).
*   **Hosted API.** Set the engine to _PaddleOCR (hosted API)_, enter the access token from PaddleOCR Aistudio, and choose `PP-OCRv5` or `PP-OCRv6`. Each scanned page is submitted as its own job. The token is stored on this device only and is never shown again.
*   **OpenAI-compatible vision model.** Set the engine to _OpenAI-compatible vision model_ and enter any OpenAI-compatible chat API's base URL, access token and model — SiliconFlow (default `https://api.siliconflow.cn/v1`, `Qwen/Qwen3-VL-32B-Instruct`), OpenRouter, a vLLM server on your own network (`http://192.168.1.10:8000/v1`), and others. A vision-language model transcribes each image, so it can hallucinate on handwriting or dense pages, and the minimum confidence does not apply. Prefer `https://` for remote providers; `http://` is allowed for servers you trust, such as a LAN vLLM. The token is stored on this device only and is never shown again.

PaddleOCR models are multilingual, so the content languages used by Tesseract do not apply. PDFs with a text layer are still read from that layer and never sent to a provider. Switching engines does not re-extract files that already have text; reprocess them individually to use the new engine.

With a remote engine, _Fall back to Tesseract on failure_ retries a failed image or page locally instead of recording a failure. It is off by default, and an empty result is not treated as a failure.

> [!WARNING]
> Protected notes and attachments are skipped while a remote engine is selected, unless _Send protected content to a remote OCR provider_ is enabled. With that opt-in, protected images and PDFs are decrypted and sent to the provider, which sees their content. The extracted text is still stored encrypted. Office documents are always extracted locally.

### Minimum confidence

When extracting text from an image, there is a certain level of confidence which indicates whether the extracted text appears relevant.

When the minimum confidence is set to a low percentage, the text extraction can interpret symbols and drawings incorrectly resulting in garbled text.

If the extracted text for a note or an attachment quality is lower than the minimum confidence, the OCR is disregarded.

## Language management

OCR needs to be aware of the language of the content in order for it to work correctly. The reason is that each language has its own data which needs to be downloaded, and accents or other symbols will not be supported by the default language.

To configure the languages that are supported by the OCR, simply go to <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Options.md">Options</a> → <a class="reference-link" href="#root/_hidden/_options/_optionsLocalization">Language &amp; Region</a> and adjust the _Content languages_.

When there are no content languages defined, the user interface _Language_ is used instead.

After making this change, the automatic processing or manual reprocessing will take into consideration the new languages.

To enforce the detection in a particular language for a given note, use the `language` [attribute](Attributes.md), similar to [text content language](../Note%20Types/Text/Content%20language%20%26%20Right-to-left%20support.md). For <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Attachments.md">Attachments</a>, it's not possible to manually adjust the language.

> [!NOTE]
> The trained data for each language is not packaged with Trilium, as that would require a significant amount of space that might not be otherwise needed. As such, when the trained data will be downloaded automatically via [Tesseract.js](https://github.com/naptha/tesseract.js/).
> 
> The downloaded trained data is located in the <a class="reference-link" href="../Installation%20%26%20Setup/Data%20directory.md">Data directory</a>, in the `ocr-cache` directory.

## Viewing extracted content for a single note

To access the extracted content of a note:

*   For <a class="reference-link" href="../Note%20Types/File.md">File</a> notes, go to the <a class="reference-link" href="../Basic%20Concepts%20and%20Features/UI%20Elements/Note%20menu.md">Note menu</a> → _Advanced_ → _View OCR Text_.
*   For <a class="reference-link" href="../Basic%20Concepts%20and%20Features/Notes/Attachments.md">Attachments</a> (e.g. <a class="reference-link" href="../Note%20Types/Text/Images.md">Images</a> in <a class="reference-link" href="../Note%20Types/Text.md">Text</a> notes), double-click the attachment to view the details, press the \[…\] button at the left and select _View extracted text (OCR)_.

This section allows:

*   Viewing the extracted text, which can be copied elsewhere if needed or just to check the quality of the extraction.
*   If the note has not been extracted yet, pressing _Process OCR_ will process it in the background. If the extraction confidence is lower than the minimum confidence, there will be a notification.
*   Similarly, if the minimum confidence was changed in settings, it is possible to press the _Process OCR_ button again to extract the text again.