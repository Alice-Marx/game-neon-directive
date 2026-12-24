import type { GamePhase } from "./types";

const TRANSITIONS: Record<GamePhase, readonly GamePhase[]> = {
  title: ["playing"],
  playing: ["paused", "upgrade", "victory", "gameover", "title"],
  paused: ["playing", "title"],
  upgrade: ["playing", "title"],
  victory: ["playing", "title"],
  gameover: ["playing", "title"],
};

export class GameStateMachine {
  private _state: GamePhase = "title";
  private listeners = new Set<(s: GamePhase, prev: GamePhase) => void>();
  get state(): GamePhase { return this._state; }
  is(...states: GamePhase[]): boolean { return states.includes(this._state); }
  transition(next: GamePhase): void {
    const prev = this._state;
    if (prev === next) return;
    if (!TRANSITIONS[prev].includes(next)) throw new Error(`illegal state transition: ${prev} -> ${next}`);
    this._state = next;
    for (const fn of this.listeners) fn(next, prev);
  }
  onChange(fn: (s: GamePhase, prev: GamePhase) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
}
