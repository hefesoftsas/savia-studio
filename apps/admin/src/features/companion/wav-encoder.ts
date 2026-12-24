/** Mono PCM16 with a standard RIFF header, as required by the import API. */
export const WAV_HEADER_BYTES = 44;

function wavHeader(frames: number, sampleRate: number) {
  const bytes = new Uint8Array(WAV_HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  const writeTag = (offset: number, tag: string) => {
    for (let i = 0; i < tag.length; i++) bytes[offset + i] = tag.charCodeAt(i);
  };
  writeTag(0, "RIFF");
  view.setUint32(4, 36 + frames * 2, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeTag(36, "data");
  view.setUint32(40, frames * 2, true);
  return bytes;
}

/**
 * Encode as audio arrives. A long meeting only retains PCM16 blocks, without
 * keeping a second full recording in Float32 or re-encoding it on Stop.
 */
export class WavEncoder {
  private readonly blocks: Uint8Array<ArrayBuffer>[] = [];
  private current = new DataView(new ArrayBuffer(0));
  private offset = 0;
  frames = 0;

  constructor(private readonly sampleRate: number) {
    if (!Number.isInteger(sampleRate) || sampleRate <= 0 || sampleRate > 192000)
      throw new Error("Unsupported sample rate.");
  }

  append(input: Float32Array) {
    for (let i = 0; i < input.length; i++) {
      if (this.offset === this.current.byteLength) {
        const block = new Uint8Array(this.sampleRate * 2);
        this.blocks.push(block);
        this.current = new DataView(block.buffer);
        this.offset = 0;
      }
      const sample = Math.max(-1, Math.min(1, input[i]));
      this.current.setInt16(
        this.offset,
        sample < 0 ? sample * 0x8000 : sample * 0x7fff,
        true,
      );
      this.offset += 2;
    }
    this.frames += input.length;
  }

  parts() {
    const blocks = this.blocks.slice();
    if (blocks.length)
      blocks[blocks.length - 1] = blocks[blocks.length - 1].subarray(
        0,
        this.offset,
      );
    return [wavHeader(this.frames, this.sampleRate), ...blocks];
  }
}

export function encodeWavMono16(
  chunks: Float32Array[],
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const encoder = new WavEncoder(sampleRate);
  for (const chunk of chunks) encoder.append(chunk);
  const bytes = new Uint8Array(WAV_HEADER_BYTES + encoder.frames * 2);
  let offset = 0;
  for (const part of encoder.parts()) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}
