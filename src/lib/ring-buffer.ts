export const RING_CHUNK_SIZE = 512 * 1024; // 512KB fixed chunks
export const DEFAULT_RING_MAX_BYTES = 30 * 1024 * 1024; // 30MB max capacity

interface RingChunk {
  startOffset: number;
  endOffset: number;
  buffer: Uint8Array;
  used: number;
}

/**
 * 512KB chunked ring buffer capped at 30MB (allocated lazily; 0 bytes when empty).
 */
export class ChunkedRingBuffer {
  private readonly chunkSize: number;
  private readonly maxBytes: number;
  private chunks: RingChunk[] = [];
  private _headOffset = 0;
  private _tailOffset = 0;

  constructor(maxBytes = DEFAULT_RING_MAX_BYTES, chunkSize = RING_CHUNK_SIZE) {
    this.maxBytes = maxBytes;
    this.chunkSize = chunkSize;
  }

  get headOffset(): number {
    return this._headOffset;
  }

  get tailOffset(): number {
    return this._tailOffset;
  }

  get bufferedBytes(): number {
    return this._tailOffset - this._headOffset;
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  setInitialOffset(offset: number): void {
    if (this.chunks.length === 0) {
      this._headOffset = offset;
      this._tailOffset = offset;
    }
  }

  append(data: Uint8Array): void {
    if (data.byteLength === 0) return;

    let pos = 0;
    while (pos < data.byteLength) {
      let tail = this.chunks[this.chunks.length - 1];
      if (!tail || tail.used >= tail.buffer.byteLength) {
        const buffer = new Uint8Array(this.chunkSize);
        tail = {
          startOffset: this._tailOffset,
          endOffset: this._tailOffset,
          buffer,
          used: 0,
        };
        this.chunks.push(tail);
      }

      const space = tail.buffer.byteLength - tail.used;
      const toCopy = Math.min(space, data.byteLength - pos);
      tail.buffer.set(data.subarray(pos, pos + toCopy), tail.used);
      tail.used += toCopy;
      tail.endOffset += toCopy;
      this._tailOffset += toCopy;
      pos += toCopy;
    }

    this.evictOverflow();
  }

  private evictOverflow(): void {
    while (this.chunks.length > 0 && this._tailOffset - this._headOffset > this.maxBytes) {
      const oldest = this.chunks[0];
      const excess = this._tailOffset - this._headOffset - this.maxBytes;
      const oldestLen = oldest.endOffset - oldest.startOffset;

      if (oldestLen <= excess || this.chunks.length > 1) {
        // Evict the oldest 512KB chunk cleanly
        this.chunks.shift();
        this._headOffset = this.chunks.length > 0 ? this.chunks[0].startOffset : this._tailOffset;
      } else {
        // Single chunk larger than maxBytes (only possible in unit tests with tiny maxBytes)
        oldest.startOffset += excess;
        oldest.buffer = oldest.buffer.subarray(excess);
        oldest.used -= excess;
        this._headOffset = oldest.startOffset;
        break;
      }
    }
  }

  /**
   * Read slices starting at `fromOffset` up to `maxLength` bytes without copying.
   * Returns `evicted: true` if `fromOffset < headOffset`.
   */
  readFrom(
    fromOffset: number,
    maxLength = Number.POSITIVE_INFINITY
  ): { evicted: boolean; slices: Uint8Array[]; nextOffset: number } {
    if (fromOffset < this._headOffset) {
      return { evicted: true, slices: [], nextOffset: fromOffset };
    }
    if (fromOffset >= this._tailOffset || maxLength <= 0) {
      return { evicted: false, slices: [], nextOffset: fromOffset };
    }

    const slices: Uint8Array[] = [];
    let cursor = fromOffset;
    let remaining = maxLength;

    for (const chunk of this.chunks) {
      if (remaining <= 0) break;
      if (chunk.endOffset <= cursor) continue;
      if (chunk.startOffset > cursor) break;

      const localStart = cursor - chunk.startOffset;
      const available = chunk.used - localStart;
      const take = Math.min(available, remaining);
      if (take > 0) {
        slices.push(chunk.buffer.subarray(localStart, localStart + take));
        cursor += take;
        remaining -= take;
      }
    }

    return { evicted: false, slices, nextOffset: cursor };
  }

  createSliceStream(startOffset: number, length: number): ReadableStream<Uint8Array> | null {
    if (startOffset < this._headOffset || startOffset + length > this._tailOffset) {
      return null;
    }
    const { slices } = this.readFrom(startOffset, length);
    let idx = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (idx >= slices.length) {
          controller.close();
          return;
        }
        controller.enqueue(slices[idx++].slice());
      },
    });
  }
}
