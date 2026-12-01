export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

/**
 * 轻量级纯 JS ZIP 解析器（基于 Central Directory，兼容 Data Descriptor）
 * 支持 STORED (0) 和 DEFLATE (8)，优先使用 Node zlib，降级使用 Web DecompressionStream
 */
export class MiniZipReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly entries = new Map<string, ZipEntry>();

  constructor(arrayBuffer: ArrayBuffer) {
    this.bytes = new Uint8Array(arrayBuffer);
    this.view = new DataView(
      this.bytes.buffer,
      this.bytes.byteOffset,
      this.bytes.byteLength
    );
    this._parseCentralDirectory();
  }

  private _findEOCD(): number {
    const minOffset = Math.max(0, this.bytes.length - 65557);
    for (let i = this.bytes.length - 22; i >= minOffset; i--) {
      if (this.view.getUint32(i, true) === 0x06054b50) {
        return i;
      }
    }
    throw new Error("无效的 ZIP/XMind 文件：未找到 Central Directory 结束标记");
  }

  private _parseCentralDirectory(): void {
    const eocdOffset = this._findEOCD();
    const totalEntries = this.view.getUint16(eocdOffset + 10, true);
    const cdOffset = this.view.getUint32(eocdOffset + 16, true);
    const decoder = new TextDecoder("utf-8");

    let ptr = cdOffset;
    for (let i = 0; i < totalEntries; i++) {
      if (this.view.getUint32(ptr, true) !== 0x02014b50) {
        throw new Error("ZIP Central Directory 结构损坏");
      }
      const method = this.view.getUint16(ptr + 10, true);
      const compressedSize = this.view.getUint32(ptr + 20, true);
      const uncompressedSize = this.view.getUint32(ptr + 24, true);
      const fileNameLen = this.view.getUint16(ptr + 28, true);
      const extraLen = this.view.getUint16(ptr + 30, true);
      const commentLen = this.view.getUint16(ptr + 32, true);
      const localHeaderOffset = this.view.getUint32(ptr + 42, true);

      const nameBytes = this.bytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
      const name = decoder.decode(nameBytes);

      this.entries.set(name, {
        name,
        method,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      });

      ptr += 46 + fileNameLen + extraLen + commentLen;
    }
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  async readBytes(name: string): Promise<Uint8Array | null> {
    const entry = this.entries.get(name);
    if (!entry) return null;

    const lh = entry.localHeaderOffset;
    if (this.view.getUint32(lh, true) !== 0x04034b50) {
      throw new Error(`ZIP 条目 ${name} 的本地文件头损坏`);
    }
    const nameLen = this.view.getUint16(lh + 26, true);
    const extraLen = this.view.getUint16(lh + 28, true);
    const dataStart = lh + 30 + nameLen + extraLen;
    const compressedSlice = this.bytes.subarray(
      dataStart,
      dataStart + entry.compressedSize
    );

    if (entry.method === 0) {
      return compressedSlice;
    }
    if (entry.method === 8) {
      return await this._inflateRaw(compressedSlice);
    }
    throw new Error(`不支持的 ZIP 压缩方式 (${entry.method})：${name}`);
  }

  async readText(name: string): Promise<string | null> {
    const bytes = await this.readBytes(name);
    if (!bytes) return null;
    return new TextDecoder("utf-8").decode(bytes);
  }

  private async _inflateRaw(slice: Uint8Array): Promise<Uint8Array> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const zlib = require("zlib") as {
        inflateRawSync?: (buf: Uint8Array) => Uint8Array;
      };
      if (zlib && typeof zlib.inflateRawSync === "function") {
        const buf = zlib.inflateRawSync(slice);
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      }
    } catch {
      // 移动端或非 Node 环境降级到 Web DecompressionStream
    }

    if (typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream("deflate-raw");
      const copy = new Uint8Array(slice.byteLength);
      copy.set(slice);
      const stream = new Blob([copy]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    }

    throw new Error("当前运行环境不支持 deflate-raw 解压");
  }
}

