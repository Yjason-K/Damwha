export const SR = 16000;
export const FRAME_SAMPLES = 512;
export const FRAME_BYTES = FRAME_SAMPLES * 2;
/** 서버는 이 크기가 아닌 청크를 400으로 거절한다. 다음 오프셋은 파일 길이가 아니라 `job.committed_bytes`가 정한다. */
export const CHUNK_SAMPLES = 16384;
export const CHUNK_BYTES = CHUNK_SAMPLES * 2;

export function floatToInt16(input: Float32Array): Int16Array<ArrayBuffer> {
  const out = new Int16Array(input.length);
  for (let i = 0; i < input.length; i += 1) {
    const s = Math.max(-1, Math.min(1, input[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/**
 * 임의 길이의 Float32 입력을 512샘플 int16 프레임으로 자른다.
 *
 * AudioWorkletProcessor.process()의 렌더 퀀텀은 통상 128이지만 스펙이 보장하지 않는다.
 * 128을 하드코딩하면 다른 값을 주는 브라우저에서 정본이 조용히 달라진다 (설계 §2.3).
 */
export class FrameAccumulator {
  private rest = new Float32Array(0);

  push(samples: Float32Array): Int16Array<ArrayBuffer>[] {
    const buf = new Float32Array(this.rest.length + samples.length);
    buf.set(this.rest);
    buf.set(samples, this.rest.length);
    const frames: Int16Array<ArrayBuffer>[] = [];
    let at = 0;
    while (buf.length - at >= FRAME_SAMPLES) {
      frames.push(floatToInt16(buf.subarray(at, at + FRAME_SAMPLES)));
      at += FRAME_SAMPLES;
    }
    this.rest = buf.slice(at);
    return frames;
  }

  flush(): Int16Array<ArrayBuffer> {
    const tail = floatToInt16(this.rest);
    this.rest = new Float32Array(0);
    return tail;
  }
}

export class ChunkAccumulator {
  private rest = new Int16Array(0);

  push(samples: Int16Array): Uint8Array[] {
    const buf = new Int16Array(this.rest.length + samples.length);
    buf.set(this.rest);
    buf.set(samples, this.rest.length);
    const chunks: Uint8Array[] = [];
    let at = 0;
    while (buf.length - at >= CHUNK_SAMPLES) {
      chunks.push(this.bytesOf(buf.subarray(at, at + CHUNK_SAMPLES)));
      at += CHUNK_SAMPLES;
    }
    this.rest = buf.slice(at);
    return chunks;
  }

  flush(): Uint8Array {
    const out = this.bytesOf(this.rest);
    this.rest = new Int16Array(0);
    return out;
  }

  private bytesOf(samples: Int16Array): Uint8Array {
    return new Uint8Array(samples.slice().buffer);
  }
}
