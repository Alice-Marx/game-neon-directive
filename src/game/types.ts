export type GamePhase = "title" | "playing" | "paused" | "upgrade" | "victory" | "gameover";
export type QualityMode = "auto" | "high" | "low";
export type EnemyKind = "hound" | "sentry" | "brute" | "leviathan";
export type ToolName = "follow" | "engage" | "defend" | "repair" | "collect" | "move" | "disrupt";
export type ActionTarget =
  | "player"
  | "core"
  | "nearest"
  | "strongest"
  | "core_threat"
  | "nearest_shard"
  | "north"
  | "south"
  | "east"
  | "west"
  | "boss";

export interface AgentAction {
  tool: ToolName;
  target: ActionTarget;
}

export interface AgentTrace {
  id: number;
  source: "COMMAND" | "AUTONOMY" | "SYSTEM";
  input?: string;
  action: AgentAction;
  status: "accepted" | "fallback" | "rejected" | "completed";
  reason: string;
  confidence: number;
  time: number;
}

export interface UpgradeOption {
  id: string;
  title: string;
  description: string;
  tag: string;
}

export interface BossSnapshot {
  active: boolean;
  name: string;
  hp: number;
  maxHp: number;
  phase: number;
  attack: string;
  telegraph: boolean;
  staggered: boolean;
}

export interface UISnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  coreHp: number;
  maxCoreHp: number;
  energy: number;
  score: number;
  bestScore: number;
  wave: number;
  waveName: string;
  totalWaves: number;
  enemies: number;
  kills: number;
  elapsed: number;
  agentAction: AgentAction;
  agentText: string;
  agentReason: string;
  agentConfidence: number;
  traces: AgentTrace[];
  fps: number;
  drawCalls: number;
  triangles: number;
  quality: QualityMode;
  effectiveQuality: "high" | "low";
  muted: boolean;
  dashReady: number;
  pulseReady: number;
  pulseCost: number;
  upgrades: UpgradeOption[];
  boss: BossSnapshot | null;
  gpu: string;
}

export interface Vec3 { x: number; y: number; z: number }

export interface Poolable { alive: boolean; reset(): void }

export class Pool<T extends Poolable> {
  private items: T[] = [];
  constructor(factory: () => T, size: number) {
    for (let i = 0; i < size; i++) this.items.push(factory());
  }
  obtain(): T | null {
    for (const it of this.items) {
      if (!it.alive) { it.alive = true; it.reset(); return it; }
    }
    return null;
  }
  each(fn: (it: T) => void): void {
    for (const it of this.items) if (it.alive) fn(it);
  }
}
