const KEYMAP: Record<string, ["moveX" | "moveZ", 1 | -1]> = {
  KeyW: ["moveZ", 1], ArrowUp: ["moveZ", 1],
  KeyS: ["moveZ", -1], ArrowDown: ["moveZ", -1],
  KeyA: ["moveX", -1], ArrowLeft: ["moveX", -1],
  KeyD: ["moveX", 1], ArrowRight: ["moveX", 1],
};

export class Input {
  moveX = 0;
  moveZ = 0;
  firing = false;
  pointerActive = false;
  pointerNdc = { x: 0, y: 0 };
  readonly actions = new Set<string>();
  private held = new Set<string>();
  private virtualX = 0;
  private virtualZ = 0;
  private virtualFiring = false;
  private unsubscribe: Array<() => void> = [];

  constructor(private target: HTMLCanvasElement) {
    const on = <T extends Event>(el: Window | Document | HTMLElement, type: string, fn: (e: T) => void, opts?: AddEventListenerOptions) => {
      const handler = fn as EventListener;
      el.addEventListener(type, handler, opts);
      this.unsubscribe.push(() => el.removeEventListener(type, handler, opts));
    };
    const isTyping = () => document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement;
    on<KeyboardEvent>(window, "keydown", (e) => {
      if (isTyping() && e.code !== "Escape") return;
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.actions.add(e.code);
      const m = KEYMAP[e.code];
      if (m) this.held.add(e.code);
      this.recomputeAxes();
    });
    on<KeyboardEvent>(window, "keyup", (e) => {
      this.held.delete(e.code);
      this.recomputeAxes();
    });
    on(window, "blur", () => this.resetAll());
    on(document, "visibilitychange", () => { if (document.hidden) this.resetAll(); });
    on<PointerEvent>(target, "pointermove", (e) => {
      if (e.pointerType === "touch") return;
      const rect = target.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.pointerActive = true;
    });
    on<PointerEvent>(target, "pointerdown", (e) => {
      if (e.button === 0) this.firing = true;
      if (e.button === 2) this.actions.add("Pulse");
      target.setPointerCapture?.(e.pointerId);
    });
    on<PointerEvent>(window, "pointerup", (e) => { if (e.button === 0) this.firing = false; });
    on<Event>(target, "contextmenu", (e) => e.preventDefault());
  }

  get isFiring(): boolean { return this.firing || this.virtualFiring; }
  setVirtualMove(x: number, z: number): void {
    this.virtualX = clamp(x, -1, 1);
    this.virtualZ = clamp(z, -1, 1);
    this.recomputeAxes();
  }
  setVirtualFire(value: boolean): void { this.virtualFiring = value; }
  consumeAction(code: string): boolean {
    const has = this.actions.has(code);
    if (has) this.actions.delete(code);
    return has;
  }
  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.resetAll();
  }
  private resetAll(): void {
    this.held.clear();
    this.virtualX = 0; this.virtualZ = 0;
    this.firing = false; this.virtualFiring = false;
    this.actions.clear();
    this.recomputeAxes();
  }
  private recomputeAxes(): void {
    let x = this.virtualX, z = this.virtualZ;
    for (const code of this.held) {
      const m = KEYMAP[code];
      if (m) { if (m[0] === "moveX") x += m[1]; else z += m[1]; }
    }
    this.moveX = clamp(x, -1, 1);
    this.moveZ = clamp(z, -1, 1);
  }
}

function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
