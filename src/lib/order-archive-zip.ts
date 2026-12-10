import { deflateRawSync, inflateRawSync } from "node:zlib";

export type ZipInput = { name: string; data: string | Uint8Array };
export type ZipFile = { name: string; data: Buffer };

const localSignature = 0x04034b50;
const centralSignature = 0x02014b50;
const endSignature = 0x06054b50;
const utf8Flag = 0x0800;

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

export function zipCrc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(now = new Date()) {
  const year = Math.max(1980, now.getFullYear());
  return {
    date: ((year - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate(),
    time: (now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2),
  };
}

export function createZip(files: ZipInput[]) {
  if (!files.length || files.length > 0xffff) throw new Error("ZIP archive must contain between 1 and 65,535 files.");
  const seen = new Set<string>();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const clock = dosDateTime();
  let offset = 0;

  for (const file of files) {
    if (seen.has(file.name)) throw new Error(`Duplicate ZIP entry: ${file.name}`);
    seen.add(file.name);
    const name = Buffer.from(file.name, "utf8");
    const input = Buffer.from(file.data);
    const compressed = deflateRawSync(input, { level: 6 });
    if (name.length > 0xffff || input.length > 0xffffffff || compressed.length > 0xffffffff) {
      throw new Error(`ZIP entry is too large: ${file.name}`);
    }
    const crc = zipCrc32(input);
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(localSignature, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(utf8Flag, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(clock.time, 10);
    local.writeUInt16LE(clock.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(input.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + name.length);
    central.writeUInt32LE(centralSignature, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(utf8Flag, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(clock.time, 12);
    central.writeUInt16LE(clock.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(input.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    name.copy(central, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
    if (offset > 0xffffffff) throw new Error("ZIP64 archives are not supported by this archive writer.");
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(endSignature, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

export function readAndVerifyZip(input: Uint8Array): ZipFile[] {
  const zip = Buffer.from(input);
  const min = Math.max(0, zip.length - 22 - 0xffff);
  let end = -1;
  for (let offset = zip.length - 22; offset >= min; offset--) {
    if (zip.readUInt32LE(offset) === endSignature) { end = offset; break; }
  }
  if (end < 0) throw new Error("ZIP end-of-directory record was not found.");
  const entries = zip.readUInt16LE(end + 10);
  const centralSize = zip.readUInt32LE(end + 12);
  const centralOffset = zip.readUInt32LE(end + 16);
  if (centralOffset + centralSize > end) throw new Error("ZIP central directory is outside the archive bounds.");
  const files: ZipFile[] = [];
  const names = new Set<string>();
  let cursor = centralOffset;
  for (let index = 0; index < entries; index++) {
    if (zip.readUInt32LE(cursor) !== centralSignature) throw new Error("ZIP central directory entry is invalid.");
    const flags = zip.readUInt16LE(cursor + 8);
    const method = zip.readUInt16LE(cursor + 10);
    const crc = zip.readUInt32LE(cursor + 16);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const uncompressedSize = zip.readUInt32LE(cursor + 24);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const extraLength = zip.readUInt16LE(cursor + 30);
    const commentLength = zip.readUInt16LE(cursor + 32);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8");
    if ((flags & 1) !== 0 || ![0, 8].includes(method)) throw new Error(`Unsupported or encrypted ZIP entry: ${name}`);
    if (names.has(name)) throw new Error(`Duplicate ZIP entry: ${name}`);
    names.add(name);
    if (zip.readUInt32LE(localOffset) !== localSignature) throw new Error(`ZIP local header is missing: ${name}`);
    if (zip.readUInt16LE(localOffset + 8) !== method || zip.readUInt16LE(localOffset + 6) !== flags) {
      throw new Error(`ZIP local and central headers disagree: ${name}`);
    }
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    if (zip.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString("utf8") !== name) {
      throw new Error(`ZIP local entry name does not match the central directory: ${name}`);
    }
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressedData = zip.subarray(dataStart, dataStart + compressedSize);
    const data = method === 8 ? inflateRawSync(compressedData) : Buffer.from(compressedData);
    if (data.length !== uncompressedSize || zipCrc32(data) !== crc) throw new Error(`ZIP checksum/size validation failed: ${name}`);
    files.push({ name, data });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== centralOffset + centralSize) throw new Error("ZIP central directory size does not match its entries.");
  return files;
}
