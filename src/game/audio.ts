export type SfxId = "shoot" | "hit" | "pickup" | "ui" | "explosion" | "win" | "lose" | "dash" | "command" | "error" | "pulse" | "repair" | "warning" | "boss" | "disrupt";
const MUTE_KEY = "neon-directive.muted";
function readMuted(): boolean { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } }

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicNodes: OscillatorNode[] = [];
  private disposed = false;
  muted = readMuted();
  private readonly unlock = () => { this.ensureCtx(); this.detachUnlock(); };
  constructor() {
    window.addEventListener("pointerdown", this.unlock);
    window.addEventListener("keydown", this.unlock);
  }
  private detachUnlock(): void {
    window.removeEventListener("pointerdown", this.unlock);
    window.removeEventListener("keydown", this.unlock);
  }
  private ensureCtx(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }
  toggleMute(): boolean {
    this.muted = !this.muted;
    try { localStorage.setItem(MUTE_KEY, this.muted ? "1" : "0"); } catch { /* session-only fallback */ }
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.42;
    return this.muted;
  }
  sfx(id: SfxId): void {
    if (this.disposed || this.muted) return;
    const ctx = this.ensureCtx();
    if (!this.master) return;
    const t = ctx.currentTime;
    const spec: Record<SfxId, [OscillatorType, number, number, number, number]> = {
      shoot: ["square", 420, 180, 0.055, 0.055], hit: ["square", 150, 70, 0.09, 0.12],
      pickup: ["sine", 620, 1120, 0.14, 0.16], ui: ["sine", 440, 560, 0.06, 0.12],
      explosion: ["sawtooth", 120, 28, 0.35, 0.25], win: ["sine", 523, 1046, 0.65, 0.24],
      lose: ["sawtooth", 210, 48, 0.7, 0.2], dash: ["triangle", 240, 760, 0.16, 0.16],
      command: ["sine", 520, 880, 0.18, 0.14], error: ["square", 180, 130, 0.18, 0.11],
      pulse: ["sine", 110, 720, 0.4, 0.23], repair: ["sine", 420, 680, 0.35, 0.14],
      warning: ["square", 240, 180, 0.28, 0.12], boss: ["sawtooth", 82, 38, 0.85, 0.22],
      disrupt: ["sawtooth", 980, 72, 0.48, 0.2],
    };
    const [type, f0, f1, dur, g] = spec[id];
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    env.gain.setValueAtTime(g, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(env).connect(this.master);
    osc.start(t); osc.stop(t + dur);
  }
  startMusic(): void {
    if (this.disposed || this.musicNodes.length) return;
    const ctx = this.ensureCtx();
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 240;
    const gain = ctx.createGain(); gain.gain.value = 0.055;
    filter.connect(gain).connect(this.master!);
    for (const [freq, type] of [[55, "sine"], [82.41, "triangle"]] as const) {
      const osc = ctx.createOscillator(); osc.type = type; osc.frequency.value = freq;
      osc.connect(filter); osc.start(); this.musicNodes.push(osc);
    }
  }
  stopMusic(): void { for (const osc of this.musicNodes) { try { osc.stop(); } catch { /* already stopped */ } } this.musicNodes = []; }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true; this.detachUnlock(); this.stopMusic(); this.master?.disconnect();
    const ctx = this.ctx; this.ctx = null;
    if (ctx && ctx.state !== "closed") void ctx.close();
  }
}
