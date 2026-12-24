// WebCodecs emits Opus packets. Each segment gets its own encoder and Ogg stream
// so it can be uploaded, decoded and retried independently.
export const OPUS_SAMPLE_RATE = 48_000;
const INPUT_BLOCK = 4_800;
const MAX_QUEUED_BLOCKS = 100;

type EncodedChunk = {
  byteLength: number;
  copyTo: (destination: Uint8Array) => void;
};
type DecoderMetadata = {
  decoderConfig?: { description?: ArrayBuffer | ArrayBufferView };
};
type EncoderConfig = {
  codec: "opus";
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
};
type NativeEncoder = {
  readonly encodeQueueSize: number;
  configure: (config: EncoderConfig) => void;
  encode: (data: { close: () => void }) => void;
  flush: () => Promise<void>;
  close: () => void;
};
type NativeAudioData = { close: () => void };
export type OpusPlatform = {
  AudioEncoder: {
    new (callbacks: {
      output: (chunk: EncodedChunk, metadata?: DecoderMetadata) => void;
      error: (error: Error) => void;
    }): NativeEncoder;
    isConfigSupported: (
      config: EncoderConfig,
    ) => Promise<{ supported?: boolean }>;
  };
  AudioData: new (init: {
    format: "f32";
    numberOfChannels: number;
    numberOfFrames: number;
    timestamp: number;
    sampleRate: number;
    data: Float32Array;
  }) => NativeAudioData;
};

const config: EncoderConfig = {
  codec: "opus",
  sampleRate: OPUS_SAMPLE_RATE,
  numberOfChannels: 1,
  bitrate: 32_000,
};

export function opusPlatform(): OpusPlatform | undefined {
  const native = globalThis as unknown as Partial<OpusPlatform>;
  if (
    !native.AudioEncoder ||
    !native.AudioData ||
    !native.AudioEncoder.isConfigSupported
  )
    return undefined;
  return native as OpusPlatform;
}

export async function supportsMeetingOpus(platform = opusPlatform()) {
  if (!platform) return false;
  try {
    return (
      (await platform.AudioEncoder.isConfigSupported(config)).supported === true
    );
  } catch {
    return false;
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte << 24;
  for (let bit = 0; bit < 8; bit++)
    crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  return crc >>> 0;
});
const ascii = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0));

function page(
  packets: Uint8Array[],
  flags: number,
  granule: number,
  serial: number,
  sequence: number,
) {
  const laces: number[] = [];
  let bodySize = 0;
  for (const packet of packets) {
    bodySize += packet.length;
    let remaining = packet.length;
    while (remaining >= 255) {
      laces.push(255);
      remaining -= 255;
    }
    laces.push(remaining);
  }
  if (laces.length > 255) throw new Error("Opus page is too large");
  const bytes = new Uint8Array(27 + laces.length + bodySize);
  const view = new DataView(bytes.buffer);
  bytes.set(ascii("OggS"));
  bytes[5] = flags;
  view.setBigUint64(6, BigInt(granule), true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  bytes[26] = laces.length;
  bytes.set(laces, 27);
  let offset = 27 + laces.length;
  for (const packet of packets) {
    bytes.set(packet, offset);
    offset += packet.length;
  }
  let crc = 0;
  for (const byte of bytes)
    crc = ((crc << 8) ^ crcTable[((crc >>> 24) ^ byte) & 255]) >>> 0;
  view.setUint32(22, crc, true);
  return bytes;
}

// Opus packet duration in the 48 kHz Ogg clock, as defined by the TOC.
function packetFrames(packet: Uint8Array) {
  if (!packet.length) throw new Error("Empty Opus packet");
  const config = packet[0] >>> 3;
  const frame =
    config >= 16
      ? 120 << (config & 3)
      : config >= 12
        ? 480 << (config & 1)
        : (config & 3) === 3
          ? 2880
          : 480 << (config & 3);
  const code = packet[0] & 3;
  const count =
    code === 0 ? 1 : code < 3 ? 2 : packet.length > 1 ? packet[1] & 63 : 0;
  if (!count || count > 48 || count * frame > 5760)
    throw new Error("Invalid Opus packet duration");
  return frame * count;
}

function copyDescription(description: ArrayBuffer | ArrayBufferView) {
  return ArrayBuffer.isView(description)
    ? new Uint8Array(
        description.buffer,
        description.byteOffset,
        description.byteLength,
      ).slice()
    : new Uint8Array(description).slice();
}

let nextSerial = 0x53415649;

function mux(head: Uint8Array, packets: Uint8Array[], frames: number) {
  if (
    head.length !== 19 ||
    String.fromCharCode(...head.subarray(0, 8)) !== "OpusHead" ||
    head[8] !== 1 ||
    head[9] !== 1 ||
    head[18] !== 0
  )
    throw new Error("Unsupported Opus header");
  const skip = new DataView(
    head.buffer,
    head.byteOffset,
    head.byteLength,
  ).getUint16(10, true);
  if (skip > 3840 || !packets.length) throw new Error("Invalid Opus pre-skip");
  const serial = nextSerial++ >>> 0;
  const tags = new Uint8Array(16);
  tags.set(ascii("OpusTags"));
  const pages = [page([head], 2, 0, serial, 0), page([tags], 0, 0, serial, 1)];
  let decoded = 0;
  let lastFrames = 0;
  for (let start = 0; start < packets.length; start += 25) {
    const batch = packets.slice(start, start + 25);
    for (const packet of batch) {
      lastFrames = packetFrames(packet);
      decoded += lastFrames;
    }
    const last = start + batch.length === packets.length;
    const end = frames + skip;
    if (last && (end > decoded || end < decoded - lastFrames))
      throw new Error("Opus encoder did not preserve the segment duration");
    pages.push(
      page(batch, last ? 4 : 0, last ? end : decoded, serial, pages.length),
    );
  }
  const size = pages.reduce((sum, part) => sum + part.length, 0);
  if (size > 512 * 1024)
    throw new Error("Opus segment exceeds the upload limit");
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of pages) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** A single independently decodable segment, fed in bounded PCM blocks. */
export class OpusSegmentEncoder {
  private encoder: NativeEncoder;
  private packets: Uint8Array[] = [];
  private head?: Uint8Array;
  private failure?: Error;
  private block = new Float32Array(INPUT_BLOCK);
  private used = 0;
  private frames = 0;
  private closed = false;

  constructor(private platform: OpusPlatform) {
    this.encoder = new platform.AudioEncoder({
      output: (chunk, metadata) => {
        if (this.closed) return;
        try {
          if (metadata?.decoderConfig?.description)
            this.head = copyDescription(metadata.decoderConfig.description);
          const packet = new Uint8Array(chunk.byteLength);
          chunk.copyTo(packet);
          this.packets.push(packet);
        } catch (error) {
          this.failure =
            error instanceof Error ? error : new Error("Opus output failed");
        }
      },
      error: (error) => {
        this.failure = error;
      },
    });
    try {
      this.encoder.configure(config);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  get sampleCount() {
    return this.frames + this.used;
  }

  append(samples: Float32Array) {
    if (this.closed) throw new Error("Opus segment is closed");
    if (this.failure) throw this.failure;
    let offset = 0;
    while (offset < samples.length) {
      const count = Math.min(
        this.block.length - this.used,
        samples.length - offset,
      );
      this.block.set(samples.subarray(offset, offset + count), this.used);
      this.used += count;
      offset += count;
      if (this.used === this.block.length) this.encodeBlock();
    }
  }

  private encodeBlock() {
    if (!this.used) return;
    if (this.failure) throw this.failure;
    if (this.encoder.encodeQueueSize >= MAX_QUEUED_BLOCKS)
      throw new Error("Opus encoder cannot keep up with capture");
    const data = new this.platform.AudioData({
      format: "f32",
      numberOfChannels: 1,
      numberOfFrames: this.used,
      timestamp: Math.round((this.frames * 1_000_000) / OPUS_SAMPLE_RATE),
      sampleRate: OPUS_SAMPLE_RATE,
      data: this.block.subarray(0, this.used),
    });
    try {
      this.encoder.encode(data);
      this.frames += this.used;
      this.used = 0;
    } finally {
      data.close();
    }
  }

  async finish() {
    try {
      // A full queue must drain before the final buffered block is submitted.
      if (this.encoder.encodeQueueSize >= MAX_QUEUED_BLOCKS)
        await this.encoder.flush();
      this.encodeBlock();
      await this.encoder.flush();
      if (this.failure) throw this.failure;
      if (!this.head) throw new Error("Opus encoder did not provide a header");
      return mux(this.head, this.packets, this.frames);
    } finally {
      this.close();
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.encoder.close();
    } catch {
      // The browser may already have closed the encoder after an error.
    }
    this.packets = [];
  }
}
