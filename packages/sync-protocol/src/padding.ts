const SMALLEST_VALUE = 128;
const SMALLEST_BLOB = 4096;
const LARGEST_STEP = 4 * 1024 * 1024;

/** The size to which a value is padded before it is encrypted: a power of two, and from 4 KB that of a blob. */
export function getPaddedValueSize(size: number) {
    let padded = SMALLEST_VALUE;
    while (padded < size && padded < SMALLEST_BLOB) {
        padded *= 2;
    }

    return size <= padded ? padded : getPaddedBlobSize(size);
}

/** The size to which a blob is padded, by the steps of Padmé. The larger the blob, the larger the step. */
export function getPaddedBlobSize(size: number) {
    if (size <= SMALLEST_BLOB) {
        return SMALLEST_BLOB;
    }

    const exponent = Math.floor(Math.log2(size));
    const step = Math.min(LARGEST_STEP, 2 ** (exponent - Math.floor(Math.log2(exponent)) - 1));
    return Math.ceil(size / step) * step;
}
