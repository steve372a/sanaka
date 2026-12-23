// Sanaka Remote PCM v1. TCP and Electron need not preserve stereo frame boundaries.
export class RemoteAudio {
  private context?: AudioContext;
  private pending = new Uint8Array(1920);
  private used = 0;
  private next = 0;
  private muted = false;

  constructor(private failed: () => void) {}

  start() {
    try {
      this.context ??= new AudioContext({ latencyHint: 'interactive' });
      this.resume();
    } catch { this.failed(); }
  }

  resume = () => {
    const ctx = this.context;
    if (ctx && ctx.state !== 'running' && !this.muted) {
      void ctx.resume().catch(() => { if (this.context === ctx) this.failed(); });
    }
  };

  setMuted(value: boolean) {
    this.muted = value;
    if (value) this.close();
    else this.start();
  }

  push(bytes: Uint8Array) {
    const ctx = this.context;
    if (!ctx || this.muted) return;
    for (let i = 0; i < bytes.length;) {
      const n = Math.min(bytes.length - i, this.pending.length - this.used);
      this.pending.set(bytes.subarray(i, i + n), this.used);
      this.used += n;
      i += n;
      if (this.used !== this.pending.length) continue;
      this.used = 0;
      const now = ctx.currentTime;
      // Limit scheduled sound during network bursts and autoplay suspension.
      if (this.next > now + 0.14) continue;
      if (this.next <= now) this.next = now + 0.045;
      const buffer = ctx.createBuffer(2, 480, 48000);
      const samples = new DataView(this.pending.buffer);
      for (let ch = 0; ch < 2; ch++) {
        const dst = buffer.getChannelData(ch);
        for (let j = 0; j < dst.length; j++) dst[j] = samples.getInt16(4 * j + 2 * ch, true) / 32768;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(this.next);
      this.next += buffer.duration;
    }
  }

  close() {
    const ctx = this.context;
    this.context = undefined;
    this.used = 0;
    this.next = 0;
    if (ctx) void ctx.close().catch(() => {});
  }
}
