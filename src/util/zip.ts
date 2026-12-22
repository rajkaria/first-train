import { inflateRawSync } from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_MIN = 22;
const CENTRAL_HEADER = 46;
const LOCAL_HEADER = 30;
const MAX_COMMENT = 65535;

export interface ZipLimits {
  maxFiles: number;
  maxBytes: number;
}

function fail(message: string): never {
  throw new Error(`Cannot read zip: ${message}`);
}

function need(bytes: Uint8Array, offset: number, length: number, what: string): void {
  if (!Number.isInteger(offset) || offset < 0 || length < 0 || offset + length > bytes.length) {
    fail(`${what} is outside the file.`);
  }
}

function findEnd(bytes: Uint8Array): number {
  if (bytes.length < EOCD_MIN) fail('the file is too short to be a zip.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lowest = Math.max(0, bytes.length - EOCD_MIN - MAX_COMMENT);
  for (let offset = bytes.length - EOCD_MIN; offset >= lowest; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      const commentLength = view.getUint16(offset + 20, true);
      if (offset + EOCD_MIN + commentLength <= bytes.length) return offset;
    }
  }
  fail('it has no end record.');
}

function decodeName(bytes: Uint8Array, offset: number, length: number): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(offset, offset + length));
}

export function readZip(bytes: Uint8Array, limits: ZipLimits): Map<string, Uint8Array> {
  if (!Number.isInteger(limits.maxFiles) || limits.maxFiles < 0) fail('the file limit is invalid.');
  if (!Number.isInteger(limits.maxBytes) || limits.maxBytes < 0) fail('the byte limit is invalid.');
  const end = findEnd(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const disk = view.getUint16(end + 4, true);
  const centralDisk = view.getUint16(end + 6, true);
  const entriesDisk = view.getUint16(end + 8, true);
  const totalEntries = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  if (disk !== 0 || centralDisk !== 0 || entriesDisk !== totalEntries) {
    fail('multi-disk archives are not supported.');
  }
  if (totalEntries === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    fail('zip64 archives are not supported.');
  }
  if (totalEntries > limits.maxFiles) {
    fail(`it has ${totalEntries} files, more than the limit of ${limits.maxFiles}.`);
  }
  need(bytes, centralOffset, centralSize, 'the central directory');
  if (centralOffset + centralSize > end) fail('the central directory overlaps the end record.');

  const files = new Map<string, Uint8Array>();
  let cursor = centralOffset;
  const centralEnd = centralOffset + centralSize;
  let unpackedTotal = 0;

  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + CENTRAL_HEADER > centralEnd) fail('a central directory entry is cut off.');
    if (view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) fail('a central directory entry has a bad signature.');
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const entryLength = CENTRAL_HEADER + nameLength + extraLength + commentLength;
    if (cursor + entryLength > centralEnd) fail('a central directory entry runs past the directory.');
    if ((flags & 0x0001) !== 0) fail('encrypted entries are not supported.');
    if (method !== 0 && method !== 8) fail(`compression method ${method} is not supported.`);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      fail('zip64 entries are not supported.');
    }
    const name = decodeName(bytes, cursor + CENTRAL_HEADER, nameLength);
    if (files.has(name)) fail(`it has more than one file named "${name}".`);
    if (nameLength === 0) fail('an entry has an empty name.');

    if (uncompressedSize > limits.maxBytes - unpackedTotal) {
      fail(`unpacked data would be larger than ${limits.maxBytes} bytes.`);
    }
    need(bytes, localOffset, LOCAL_HEADER, 'a local header');
    if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) fail('a local header has a bad signature.');
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + LOCAL_HEADER + localNameLength + localExtraLength;
    if (dataOffset > bytes.length) fail('a local header runs past the file.');
    need(bytes, dataOffset, compressedSize, 'entry data');
    if (dataOffset + compressedSize > centralOffset) fail('entry data overlaps the central directory.');
    const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);

    let data: Uint8Array;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) fail('a stored entry has mismatched sizes.');
      data = new Uint8Array(compressed);
    } else {
      const room = limits.maxBytes - unpackedTotal;
      try {
        data = inflateRawSync(compressed, { maxOutputLength: Math.max(1, room) });
      } catch {
        fail('an entry could not be unpacked within the size limit.');
      }
      if (data.byteLength !== uncompressedSize) fail('an entry unpacked to a different size than recorded.');
    }
    if (data.byteLength > limits.maxBytes - unpackedTotal) {
      fail(`unpacked data is larger than ${limits.maxBytes} bytes.`);
    }
    unpackedTotal += data.byteLength;
    files.set(name, data);
    cursor += entryLength;
  }

  if (cursor !== centralEnd) fail('the central directory size does not match its entries.');
  return files;
}
