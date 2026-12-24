import type {
  CompanionSessionsClient,
  RecordingSession,
  SessionChunk,
} from "./sessions-client";

export type MeetingSource = "both" | SessionChunk["source"];
export type TimelineState = {
  position: number;
  playing: boolean;
  buffering: boolean;
  error: boolean;
  source: MeetingSource;
};

const keyOf = (chunk: SessionChunk) => `${chunk.source}:${chunk.sequence}`;
const endOf = (chunk: SessionChunk) =>
  chunk.startSeconds + chunk.durationSeconds;

/**
 * Schedules independently decoded segments against one AudioContext clock.
 * Only the current segment and the next two per selected source are retained.
 */
export class MeetingTimeline {
  readonly duration: number;
  readonly sources: readonly SessionChunk["source"][];
  private readonly chunks: SessionChunk[];
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private requests = new Map<string, AbortController>();
  private failures = new Set<string>();
  private nodes = new Map<string, AudioBufferSourceNode>();
  private interval: ReturnType<typeof setInterval> | undefined;
  private listener: ((state: TimelineState) => void) | undefined;
  private generation = 0;
  private running = false;
  private anchorTime = 0;
  private anchorPosition = 0;
  private state: TimelineState = {
    position: 0,
    playing: false,
    buffering: false,
    error: false,
    source: "both",
  };

  constructor(
    private readonly client: Pick<CompanionSessionsClient, "audio">,
    private readonly session: Pick<
      RecordingSession,
      "id" | "chunks" | "durationSeconds"
    >,
  ) {
    this.chunks = [...session.chunks].sort(
      (a, b) => a.startSeconds - b.startSeconds || a.sequence - b.sequence,
    );
    this.duration = Math.max(
      0,
      session.durationSeconds ?? 0,
      ...this.chunks.map(endOf),
    );
    this.sources = (["microphone", "system"] as const).filter((source) =>
      this.chunks.some((chunk) => chunk.source === source),
    );
    if (this.sources.length === 1) this.state.source = this.sources[0];
  }

  snapshot(): TimelineState {
    return { ...this.state };
  }

  subscribe(listener: (state: TimelineState) => void) {
    this.listener = listener;
    listener(this.snapshot());
    return () => {
      if (this.listener === listener) this.listener = undefined;
    };
  }

  private emit() {
    this.listener?.(this.snapshot());
  }

  private position() {
    if (!this.running || !this.context) return this.state.position;
    return Math.min(
      this.duration,
      this.anchorPosition +
        Math.max(0, this.context.currentTime - this.anchorTime),
    );
  }

  private stopNodes() {
    for (const node of this.nodes.values()) {
      try {
        node.stop();
      } catch {
        // A completed node may already have stopped.
      }
      node.disconnect();
    }
    this.nodes.clear();
    this.running = false;
  }

  private clearLoads() {
    this.generation++;
    for (const request of this.requests.values()) request.abort();
    this.requests.clear();
    this.buffers.clear();
    this.failures.clear();
  }

  private load(chunk: SessionChunk) {
    const key = keyOf(chunk);
    if (
      this.buffers.has(key) ||
      this.requests.has(key) ||
      this.failures.has(key)
    )
      return;
    const context = this.context;
    if (!context) return;
    const controller = new AbortController();
    const generation = this.generation;
    this.requests.set(key, controller);
    void (async () => {
      try {
        const blob = await this.client.audio(
          this.session.id,
          chunk,
          controller.signal,
        );
        const data = await blob.arrayBuffer();
        if (controller.signal.aborted || generation !== this.generation) return;
        const buffer = await context.decodeAudioData(data);
        if (controller.signal.aborted || generation !== this.generation) return;
        this.buffers.set(key, buffer);
      } catch {
        if (!controller.signal.aborted && generation === this.generation)
          this.failures.add(key);
      } finally {
        if (this.requests.get(key) === controller) this.requests.delete(key);
        if (
          !controller.signal.aborted &&
          generation === this.generation &&
          this.state.playing
        )
          this.pump();
      }
    })();
  }

  private pump() {
    const context = this.context;
    if (!context || !this.state.playing) return;
    let position = this.position();
    if (position >= this.duration) {
      this.state.position = this.duration;
      this.state.playing = false;
      this.state.buffering = false;
      this.stopNodes();
      this.clearLoads();
      this.stopTimer();
      this.emit();
      return;
    }
    const selected = this.chunks.filter(
      (chunk) =>
        this.state.source === "both" || chunk.source === this.state.source,
    );
    const wanted: SessionChunk[] = [];
    for (const source of this.sources) {
      wanted.push(
        ...selected
          .filter((chunk) => chunk.source === source && endOf(chunk) > position)
          .slice(0, 3),
      );
    }
    const keys = new Set(wanted.map(keyOf));
    for (const [key, request] of this.requests) {
      if (!keys.has(key)) {
        request.abort();
        this.requests.delete(key);
      }
    }
    for (const key of this.buffers.keys())
      if (!keys.has(key)) this.buffers.delete(key);
    for (const [key, node] of this.nodes) {
      if (!keys.has(key)) {
        node.disconnect();
        this.nodes.delete(key);
      }
    }
    for (const chunk of wanted) this.load(chunk);
    const active = wanted.filter(
      (chunk) => chunk.startSeconds <= position && endOf(chunk) > position,
    );
    const missing = active.filter((chunk) => !this.buffers.has(keyOf(chunk)));
    if (missing.length) {
      // Hold the clock at the first unavailable segment boundary.
      if (this.running) {
        position = Math.max(
          this.state.position,
          Math.min(position, ...missing.map((chunk) => chunk.startSeconds)),
        );
      }
      this.stopNodes();
      this.state.position = Math.max(0, position);
      this.state.buffering = true;
      if (missing.some((chunk) => this.failures.has(keyOf(chunk)))) {
        this.state.error = true;
        this.state.playing = false;
        this.state.buffering = false;
        this.stopTimer();
      }
      this.emit();
      return;
    }
    if (!this.running) {
      this.anchorPosition = position;
      this.anchorTime = context.currentTime + 0.025;
      this.running = true;
    }
    this.state.buffering = false;
    this.state.position = position;
    for (const chunk of wanted) {
      const key = keyOf(chunk);
      const buffer = this.buffers.get(key);
      if (!buffer || this.nodes.has(key)) continue;
      const when = this.anchorTime + chunk.startSeconds - this.anchorPosition;
      const start = Math.max(
        context.currentTime + 0.005,
        this.anchorTime,
        when,
      );
      const offset = Math.max(0, start - when);
      const length = Math.min(chunk.durationSeconds, buffer.duration) - offset;
      if (length <= 0) continue;
      try {
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(this.output ?? context.destination);
        node.start(start, offset, length);
        this.nodes.set(key, node);
      } catch {
        this.state.error = true;
        this.state.playing = false;
        this.state.buffering = false;
        this.stopNodes();
        this.stopTimer();
        break;
      }
    }
    this.emit();
  }

  private stopTimer() {
    clearInterval(this.interval);
    this.interval = undefined;
  }

  /** Called from a user gesture where possible so the browser can resume audio. */
  async play() {
    if (this.state.playing || !this.duration || !this.sources.length) return;
    if (this.state.position >= this.duration) this.state.position = 0;
    this.state.error = false;
    this.failures.clear();
    this.state.playing = true;
    this.state.buffering = true;
    const generation = this.generation;
    this.emit();
    try {
      if (!this.context || this.context.state === "closed") {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.connect(this.context.destination);
      }
      if (this.output)
        this.output.gain.value = this.state.source === "both" ? 0.5 : 1;
      if (this.context.state === "suspended") await this.context.resume();
      if (generation !== this.generation || !this.state.playing) return;
      this.interval = setInterval(() => this.pump(), 100);
      this.pump();
    } catch {
      if (generation !== this.generation) return;
      this.state.playing = false;
      this.state.buffering = false;
      this.state.error = true;
      this.emit();
    }
  }

  pause() {
    this.state.position = this.position();
    this.state.playing = false;
    this.state.buffering = false;
    this.stopNodes();
    this.stopTimer();
    this.clearLoads();
    this.emit();
  }

  seek(seconds: number) {
    const wasPlaying = this.state.playing;
    this.pause();
    this.state.position = Math.max(
      0,
      Math.min(this.duration, Number.isFinite(seconds) ? seconds : 0),
    );
    this.state.error = false;
    this.emit();
    if (wasPlaying && this.state.position < this.duration) void this.play();
  }

  selectSource(source: MeetingSource) {
    if (source !== "both" && !this.sources.includes(source)) return;
    if (source === "both" && this.sources.length < 2) return;
    const wasPlaying = this.state.playing;
    this.pause();
    this.state.source = source;
    this.state.error = false;
    this.emit();
    if (wasPlaying) void this.play();
  }

  dispose() {
    this.pause();
    const context = this.context;
    this.context = null;
    this.output?.disconnect();
    this.output = null;
    if (context) void context.close().catch(() => {});
  }
}
