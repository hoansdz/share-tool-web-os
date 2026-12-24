/**
 * Minimal ZIP writer. Entries are stored without compression, so no extra
 * dependency is needed and the bytes in the archive are exactly the bytes given.
 */

export interface ZipEntry {
  path: string;
  data: Uint8Array;
  modifiedAt?: number;
}

const UTF8_NAMES = 0x0800;
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

let crcTable: Uint32Array | null = null;

export function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      crcTable[index] = value >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) crc = crcTable[(crc ^ data[index]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(ms: number): { date: number; time: number } {
  const value = new Date(ms);
  const year = Math.min(2107, Math.max(1980, value.getFullYear()));
  return {
    date: ((year - 1980) << 9) | ((value.getMonth() + 1) << 5) | value.getDate(),
    time: (value.getHours() << 11) | (value.getMinutes() << 5) | (value.getSeconds() >> 1),
  };
}

/** Names Windows refuses would make the whole archive fail to extract there. */
function safeZipPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== ".")
    .map((part) => (part === ".." ? "__" : part.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "_")))
    .join("/");
}

/** Builds the archive as Blob parts, so file contents are not copied again. */
export class ZipBuilder {
  private readonly parts: Uint8Array<ArrayBuffer>[] = [];
  private readonly central: Uint8Array<ArrayBuffer>[] = [];
  private readonly usedNames = new Set<string>();
  private offset = 0;

  get count(): number {
    return this.central.length;
  }

  /** Returns the name used in the archive, which differs when the path had to be changed. */
  add({ path, data, modifiedAt = Date.now() }: ZipEntry): string {
    const name = this.uniqueName(safeZipPath(path) || "_");
    const nameBytes = new TextEncoder().encode(name);
    if (this.central.length >= MAX_ENTRIES || this.offset + data.length + nameBytes.length + 30 > MAX_BYTES) {
      throw new Error("Dữ liệu quá lớn cho một tệp ZIP (tối đa 4 GB và 65.535 tệp).");
    }
    const crc = crc32(data);
    const { date, time } = dosDateTime(modifiedAt);

    const shared = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, UTF8_NAMES, true);
      view.setUint16(at + 4, 0, true);
      view.setUint16(at + 6, time, true);
      view.setUint16(at + 8, date, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, data.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, nameBytes.length, true);
    };

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    shared(localView, 4);
    local.set(nameBytes, 30);

    const header = new Uint8Array(46 + nameBytes.length);
    const headerView = new DataView(header.buffer);
    headerView.setUint32(0, 0x02014b50, true);
    headerView.setUint16(4, 20, true);
    shared(headerView, 6);
    headerView.setUint32(42, this.offset, true);
    header.set(nameBytes, 46);

    this.parts.push(local, data as Uint8Array<ArrayBuffer>);
    this.central.push(header);
    this.offset += local.length + data.length;
    return name;
  }

  build(): Blob {
    const centralSize = this.central.reduce((total, part) => total + part.length, 0);
    const end = new Uint8Array(22);
    const view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true);
    view.setUint16(8, this.central.length, true);
    view.setUint16(10, this.central.length, true);
    view.setUint32(12, centralSize, true);
    view.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.central, end], { type: "application/zip" });
  }

  private uniqueName(name: string): string {
    let candidate = name;
    // Windows treats names that differ only by case as the same file.
    for (let copy = 2; this.usedNames.has(candidate.toLowerCase()); copy += 1) {
      const dot = name.lastIndexOf(".");
      candidate = dot > name.lastIndexOf("/") + 1 ? `${name.slice(0, dot)} (${copy})${name.slice(dot)}` : `${name} (${copy})`;
    }
    this.usedNames.add(candidate.toLowerCase());
    return candidate;
  }
}
