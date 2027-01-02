import { getLog } from "@triliumnext/core";

import { OCRProcessingOptions, OCRResult } from '../ocr_service.js';
import { getOcrRecognizer } from '../recognizer_factory.js';
import { FileProcessor } from './file_processor.js';

/**
 * Image processor for extracting text from image files using the configured OCR engine
 */
export class ImageProcessor extends FileProcessor {
    // Formats that tesseract.js can actually decode (see its docs/image-format.md);
    // TIFF is deliberately absent — Leptonica in tesseract.js-core is built without libtiff,
    // so TIFF buffers always fail with "Error attempting to read image".
    private readonly supportedTypes = [
        'image/jpeg',
        'image/jpg',
        'image/png',
        'image/gif',
        'image/bmp',
        'image/webp'
    ];

    canProcess(mimeType: string): boolean {
        return this.supportedTypes.includes(mimeType.toLowerCase());
    }

    getSupportedMimeTypes(): string[] {
        return [...this.supportedTypes];
    }

    async extractText(buffer: Buffer, options: OCRProcessingOptions = {}): Promise<OCRResult> {
        try {
            getLog().info("Starting image OCR text extraction...");

            const { text, confidence } = await getOcrRecognizer().recognize(buffer, options.language);

            return {
                text,
                confidence,
                extractedAt: new Date().toISOString(),
                // Only Tesseract has a language; Paddle models are multilingual and
                // OCRService passes none for them, so the result carries none either.
                ...(options.language ? { language: options.language } : {}),
                pageCount: 1
            };
        } catch (error) {
            getLog().error(`Image OCR text extraction failed: ${error}`);
            throw error;
        }
    }

    getProcessingType(): string {
        return 'image';
    }
}
