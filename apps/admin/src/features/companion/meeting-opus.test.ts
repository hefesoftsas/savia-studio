import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it, vi } from "vitest";
import {
  OPUS_SAMPLE_RATE,
  OpusSegmentEncoder,
  supportsMeetingOpus,
  type OpusPlatform,
} from "./meeting-opus";

function fakePlatform() {
  const inputs: { frames: number; timestamp: number; first: number }[] = [];
  const closes = vi.fn();
  class Data {
    frames: number;
    timestamp: number;
    constructor(init: {
      numberOfFrames: number;
      timestamp: number;
      data: Float32Array;
    }) {
      this.frames = init.numberOfFrames;
      this.timestamp = init.timestamp;
      inputs.push({
        frames: this.frames,
        timestamp: this.timestamp,
        first: init.data[0],
      });
    }
    close() {}
  }
  class Encoder {
    static isConfigSupported = vi.fn().mockResolvedValue({ supported: true });
    encodeQueueSize = 0;
    private frames = 0;
    constructor(
      private callbacks: {
        output: (chunk: unknown, metadata?: unknown) => void;
        error: (error: Error) => void;
      },
    ) {}
    configure = vi.fn();
    encode(data: Data) {
      this.frames += data.frames;
    }
    async flush() {
      if (!this.frames) return;
      const head = new Uint8Array(19);
      head.set(new TextEncoder().encode("OpusHead"));
      head[8] = 1;
      head[9] = 1;
      const view = new DataView(head.buffer);
      view.setUint16(10, 312, true);
      view.setUint32(12, OPUS_SAMPLE_RATE, true);
      const count = Math.ceil((this.frames + 312) / 960);
      for (let i = 0; i < count; i++) {
        this.callbacks.output(
          {
            byteLength: 2,
            copyTo: (target: Uint8Array) => target.set([248, 1]),
          },
          i === 0 ? { decoderConfig: { description: head } } : undefined,
        );
      }
      this.frames = 0;
    }
    close = closes;
  }
  return {
    platform: {
      AudioEncoder: Encoder,
      AudioData: Data,
    } as unknown as OpusPlatform,
    inputs,
    closes,
  };
}

async function validator() {
  // This test loads the standalone API validator without adding an API dependency
  // to the browser bundle.
  const local = resolve(process.cwd(), "../api/src/companion/ogg.ts");
  const path = existsSync(local)
    ? local
    : resolve(process.cwd(), "apps/api/src/companion/ogg.ts");
  return vi.importActual<{
    inspectOggOpus: (bytes: Uint8Array) => { durationSeconds: number };
  }>(path);
}

it("produces independently valid Ogg Opus with exact pre-skip and tail trimming", async () => {
  const { inspectOggOpus } = await validator();
  const h = fakePlatform();
  expect(await supportsMeetingOpus(h.platform)).toBe(true);
  const encoder = new OpusSegmentEncoder(h.platform);
  const frames = OPUS_SAMPLE_RATE * 30 + 137;
  // Exercise blocks spanning multiple append calls and an incomplete final block.
  encoder.append(new Float32Array(103).fill(0.25));
  encoder.append(new Float32Array(frames - 103));
  expect(encoder.sampleCount).toBe(frames);
  const bytes = await encoder.finish();
  expect(inspectOggOpus(bytes).durationSeconds).toBe(frames / OPUS_SAMPLE_RATE);
  expect(h.inputs[0]).toEqual({ frames: 4800, timestamp: 0, first: 0.25 });
  expect(h.inputs.at(-1)?.timestamp).toBe(30_000_000);
  expect(h.closes).toHaveBeenCalledOnce();
  const corrupted = bytes.slice();
  corrupted[30] ^= 1;
  expect(() => inspectOggOpus(corrupted)).toThrow();
});

it.each([1, 137, 4800, 48000 * 30])(
  "encodes a standalone segment of %i frames",
  async (frames) => {
    const { inspectOggOpus } = await validator();
    const h = fakePlatform();
    const encoder = new OpusSegmentEncoder(h.platform);
    encoder.append(new Float32Array(frames));
    const bytes = await encoder.finish();
    expect(inspectOggOpus(bytes).durationSeconds).toBe(
      frames / OPUS_SAMPLE_RATE,
    );
  },
);

it("reports unsupported configurations without opening an encoder", async () => {
  const h = fakePlatform();
  vi.mocked(h.platform.AudioEncoder.isConfigSupported).mockRejectedValueOnce(
    new Error("unsupported"),
  );
  expect(await supportsMeetingOpus(h.platform)).toBe(false);
  expect(h.closes).not.toHaveBeenCalled();
});
