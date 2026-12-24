import { NeonGame } from "./game";
import type { UISnapshot } from "./types";

declare global {
  interface Window {
    __gameProbe?: () => { x: number; y: number; z: number };
    __GAME_READY__?: boolean;
    __gameDebug?: () => Record<string, unknown>;
    __gameTest?: {
      start: () => void;
      command: (text: string) => void;
      clearWave: () => void;
      damageCore: (amount: number) => void;
      victory: () => void;
      fire: (active: boolean) => void;
      protect: () => void;
      damageBoss: (amount: number) => void;
      primePulse: () => void;
      pulse: () => void;
    };
  }
}

let game: NeonGame | null = null;

export function startGame(canvas: HTMLCanvasElement, onUI: (snapshot: UISnapshot) => void): void {
  stopGame();
  game = new NeonGame(canvas, onUI);
  window.__gameProbe = () => game?.getPlayerPosition() ?? { x: 0, y: 0, z: 0 };
  window.__gameDebug = () => game?.getDebugSnapshot() ?? {};
  window.__gameTest = {
    start: () => game?.startRun(),
    command: (text: string) => game?.issueCommand(text),
    clearWave: () => game?.debugClearWave(),
    damageCore: (amount: number) => game?.debugDamageCore(amount),
    victory: () => game?.debugVictory(),
    fire: (active: boolean) => game?.setVirtualFire(active),
    protect: () => game?.debugSetInvincible(),
    damageBoss: (amount: number) => game?.debugDamageBoss(amount),
    primePulse: () => game?.debugPrimePulse(),
    pulse: () => game?.triggerAction("KeyQ"),
  };
}

export function stopGame(): void {
  game?.dispose();
  game = null;
  delete window.__gameProbe;
  delete window.__gameDebug;
  delete window.__gameTest;
  window.__GAME_READY__ = false;
}

export const gameControls = {
  start: () => game?.startRun(),
  pause: () => game?.togglePause(),
  title: () => game?.goTitle(),
  command: (text: string) => game?.issueCommand(text),
  upgrade: (id: string) => game?.selectUpgrade(id),
  mute: () => game?.toggleMute(),
  quality: () => game?.cycleQuality(),
  move: (x: number, z: number) => game?.setVirtualMove(x, z),
  fire: (active: boolean) => game?.setVirtualFire(active),
  dash: () => game?.triggerAction("Space"),
  pulse: () => game?.triggerAction("KeyQ"),
};
