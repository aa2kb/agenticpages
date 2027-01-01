/** Bytes over an ordinary buffer. */
export type PlainBytes = Uint8Array<ArrayBuffer>;

/** The same bytes over an ordinary buffer, which Web Crypto needs. Copies only when the memory is shared. */
export function toPlainBytes(bytes: Uint8Array): PlainBytes {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}
