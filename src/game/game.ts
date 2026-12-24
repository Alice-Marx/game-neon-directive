import * as THREE from "three";
import { chooseAutonomousAction, describeAction, parseCommand, validateAction } from "./agent";
import { AudioSystem } from "./audio";
import { COLORS, GAME_CONFIG, WAVE_CONFIGS } from "./config";
import { GameLoop } from "./engine";
import { Input } from "./input";
import { GameScene } from "./scene";
import { GameStateMachine } from "./state";
import { storage } from "./storage";
import type { AgentAction, AgentTrace, EnemyKind, QualityMode, UISnapshot, UpgradeOption } from "./types";

interface PlayerState {
  x: number; z: number; angle: number; hp: number; maxHp: number;
  fireCooldown: number; dashCooldown: number; dashTime: number; invulnerable: number;
  pulseCooldown: number; damage: number; fireInterval: number; speed: number; multishot: number;
  pulseRadius: number; pulseDamage: number; repairOnKill: number;
}
interface CompanionState {
  x: number; z: number; angle: number; fireCooldown: number; decisionTimer: number;
  action: AgentAction; reason: string; confidence: number; commandTTL: number;
  userControlled: boolean; repairDone: boolean; damageScale: number;
}
interface Enemy {
  id: number; kind: EnemyKind; active: boolean; x: number; z: number; angle: number;
  hp: number; maxHp: number; speed: number; damage: number; radius: number;
  attackCooldown: number; flash: number; visual: THREE.Group;
  bossPhase: number; skillCooldown: number; telegraph: number; telegraphDuration: number;
  bossPattern: "none" | "dive" | "barrage"; targetX: number; targetZ: number; attackStep: number;
  stagger: number;
}
interface Projectile {
  active: boolean; friendly: boolean; x: number; z: number; vx: number; vz: number;
  life: number; damage: number;
}
interface Pickup { active: boolean; x: number; z: number; value: number; life: number }

const UPGRADES: Record<string, UpgradeOption> = {
  damage: { id: "damage", title: "高密弹芯", description: "主武器伤害提高 35%", tag: "OFFENSE" },
  rapid: { id: "rapid", title: "超频枪机", description: "射击间隔缩短 22%", tag: "OFFENSE" },
  nova: { id: "nova", title: "NOVA 强化", description: "僚机伤害提高 45%，维修更有效", tag: "AGENT" },
  multishot: { id: "multishot", title: "分叉协议", description: "主武器增加两道侧向弹体", tag: "OFFENSE" },
  repair: { id: "repair", title: "纳米衬层", description: "立即修复核心 70，玩家最大生命 +25", tag: "DEFENSE" },
  speed: { id: "speed", title: "矢量推进", description: "移动速度提高 18%，冲刺恢复更快", tag: "MOBILITY" },
  pulse: { id: "pulse", title: "脉冲扩容", description: "脉冲范围提高 35%，伤害提高 40%", tag: "CONTROL" },
  leech: { id: "leech", title: "回收协议", description: "每次击毁敌人修复 3 点机体生命", tag: "SUSTAIN" },
};

function mulberry32(seed: number): () => number {
  return () => {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function clamp(v: number, lo: number, hi: number): number { return Math.max(lo, Math.min(hi, v)); }
function distSq(ax: number, az: number, bx: number, bz: number): number { const x = ax - bx, z = az - bz; return x * x + z * z; }

export class NeonGame {
  readonly scene: GameScene;
  readonly input: Input;
  readonly audio = new AudioSystem();
  readonly state = new GameStateMachine();
  private loop: GameLoop;
  private player: PlayerState;
  private companion: CompanionState;
  private enemies: Enemy[] = [];
  private shots: Projectile[] = [];
  private pickups: Pickup[] = [];
  private spawnQueue: EnemyKind[] = [];
  private upgrades: UpgradeOption[] = [];
  private traces: AgentTrace[] = [];
  private rng = mulberry32(4122026);
  private raycaster = new THREE.Raycaster();
  private aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private aimPoint = new THREE.Vector3();
  private pointerVector = new THREE.Vector2();
  private onResize = () => this.scene.resize();
  private onBlur = () => { if (this.state.is("playing")) this.togglePause(); };
  private offState: () => void;
  private enemyId = 0;
  private traceId = 0;
  private wave = 0;
  private coreHp: number = GAME_CONFIG.core.maxHp;
  private energy = 30;
  private score = 0;
  private bestScore = Math.max(0, Number(storage.get("highScore", 0)) || 0);
  private kills = 0;
  private elapsed = 0;
  private commands = 0;
  private fallbacks = 0;
  private energySpent = 0;
  private spawnTimer = 0;
  private waveClearDelay = -1;
  private uiTimer = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsStamp = performance.now();
  private quality: QualityMode = storage.get("quality", "auto");
  private autoLow = false;
  private lowFpsSamples = 0;
  private disposed = false;
  private debugInvulnerable = false;

  constructor(canvas: HTMLCanvasElement, private onUI: (snapshot: UISnapshot) => void) {
    if (!["auto", "high", "low"].includes(this.quality)) this.quality = "auto";
    this.scene = new GameScene(canvas);
    this.scene.setQuality(this.quality, this.quality === "low");
    this.input = new Input(canvas);
    this.player = this.makePlayer();
    this.companion = this.makeCompanion();
    for (let i = 0; i < GAME_CONFIG.maxProjectiles; i++) this.shots.push({ active: false, friendly: true, x: 0, z: 0, vx: 0, vz: 0, life: 0, damage: 0 });
    for (let i = 0; i < GAME_CONFIG.maxPickups; i++) this.pickups.push({ active: false, x: 0, z: 0, value: 0, life: 0 });
    this.offState = this.state.onChange(() => { this.audio.sfx("ui"); this.emitUI(); });
    window.addEventListener("resize", this.onResize);
    window.addEventListener("blur", this.onBlur);
    this.loop = new GameLoop({ update: (dt) => this.update(dt), render: () => this.render() });
    this.resetRun();
    this.loop.start();
    this.emitUI();
  }

  private makePlayer(): PlayerState {
    return {
      x: 0, z: 7, angle: 0, hp: GAME_CONFIG.player.maxHp, maxHp: GAME_CONFIG.player.maxHp,
      fireCooldown: 0, dashCooldown: 0, dashTime: 0, invulnerable: 0, pulseCooldown: 0,
      damage: GAME_CONFIG.player.damage, fireInterval: GAME_CONFIG.player.fireInterval,
      speed: GAME_CONFIG.player.speed, multishot: 1, pulseRadius: 6.5, pulseDamage: 52, repairOnKill: 0,
    };
  }

  private makeCompanion(): CompanionState {
    return {
      x: -2, z: 8, angle: 0, fireCooldown: 0, decisionTimer: 0,
      action: { tool: "defend", target: "core" }, reason: "等待指挥链同步", confidence: 1,
      commandTTL: 0, userControlled: false, repairDone: false, damageScale: 1,
    };
  }

  private resetRun(): void {
    for (const enemy of this.enemies) this.scene.releaseEnemy(enemy.visual);
    this.enemies.length = 0;
    for (const shot of this.shots) shot.active = false;
    for (const pickup of this.pickups) pickup.active = false;
    this.spawnQueue.length = 0;
    this.player = this.makePlayer();
    this.companion = this.makeCompanion();
    this.coreHp = GAME_CONFIG.core.maxHp;
    this.energy = 30; this.score = 0; this.kills = 0; this.elapsed = 0;
    this.commands = 0; this.fallbacks = 0; this.energySpent = 0; this.wave = 0; this.waveClearDelay = -1;
    this.debugInvulnerable = false;
    this.upgrades = []; this.traces = [];
    this.addTrace("SYSTEM", { tool: "defend", target: "core" }, "completed", "NOVA 已连接，工具白名单加载完成", 1);
    this.scene.setTarget(0, 0, false);
    this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
  }

  startRun(): void {
    if (this.state.is("playing")) return;
    this.resetRun();
    this.state.transition("playing");
    this.audio.startMusic();
    this.beginWave(1);
  }

  goTitle(): void {
    if (this.state.is("title")) return;
    this.resetRun();
    this.state.transition("title");
  }

  togglePause(): void {
    if (this.state.is("playing")) this.state.transition("paused");
    else if (this.state.is("paused")) this.state.transition("playing");
    this.emitUI();
  }

  toggleMute(): void { this.audio.toggleMute(); this.emitUI(); }

  cycleQuality(): void {
    this.quality = this.quality === "auto" ? "high" : this.quality === "high" ? "low" : "auto";
    this.autoLow = false; this.lowFpsSamples = 0;
    storage.set("quality", this.quality);
    this.scene.setQuality(this.quality, this.quality === "low");
    this.emitUI();
  }

  setVirtualMove(x: number, z: number): void { this.input.setVirtualMove(x, z); }
  setVirtualFire(value: boolean): void { this.input.setVirtualFire(value); }
  triggerAction(code: "Space" | "KeyQ"): void { this.input.actions.add(code); }

  issueCommand(text: string): void {
    if (!this.state.is("playing")) return;
    const parsed = parseCommand(text);
    const validation = validateAction(parsed.action);
    const result = validation.valid ? parsed : { ...parsed, fallback: true, reason: validation.reason };
    this.commands++;
    if (result.fallback) this.fallbacks++;
    this.setAgentAction(result.action, result.reason, result.confidence, true);
    this.addTrace("COMMAND", result.action, result.fallback ? "fallback" : "accepted", result.reason, result.confidence, text || "(空指令)");
    this.audio.sfx(result.fallback ? "error" : "command");
    this.emitUI();
  }

  selectUpgrade(id: string): void {
    if (!this.state.is("upgrade") || !this.upgrades.some((item) => item.id === id)) return;
    switch (id) {
      case "damage": this.player.damage *= 1.35; break;
      case "rapid": this.player.fireInterval *= 0.78; break;
      case "nova": this.companion.damageScale *= 1.45; break;
      case "multishot": this.player.multishot = 3; break;
      case "repair":
        this.coreHp = Math.min(GAME_CONFIG.core.maxHp, this.coreHp + 70);
        this.player.maxHp += 25; this.player.hp = Math.min(this.player.maxHp, this.player.hp + 25);
        break;
      case "speed": this.player.speed *= 1.18; break;
      case "pulse": this.player.pulseRadius *= 1.35; this.player.pulseDamage *= 1.4; break;
      case "leech": this.player.repairOnKill += 3; break;
    }
    this.upgrades = [];
    this.state.transition("playing");
    this.beginWave(this.wave + 1);
  }

  private beginWave(wave: number): void {
    this.wave = wave;
    this.spawnQueue = [];
    const config = WAVE_CONFIGS[wave - 1];
    for (let i = 0; i < config.leviathan; i++) this.spawnQueue.push("leviathan");
    for (let i = 0; i < config.hound; i++) this.spawnQueue.push("hound");
    for (let i = 0; i < config.sentry; i++) this.spawnQueue.push("sentry");
    for (let i = 0; i < config.brute; i++) this.spawnQueue.push("brute");
    this.spawnTimer = 0.65;
    this.waveClearDelay = -1;
    this.addTrace("SYSTEM", { tool: "defend", target: "core" }, "completed", `第 ${wave} 波「${config.name}」开始`, 1);
    this.emitUI();
  }

  private completeWave(): void {
    this.coreHp = Math.min(GAME_CONFIG.core.maxHp, this.coreHp + 12);
    if (this.wave >= WAVE_CONFIGS.length) { this.endRun(true); return; }
    const ids = this.wave === 1 ? ["damage", "rapid", "nova"] : this.wave === 2 ? ["multishot", "repair", "speed"] : ["pulse", "leech", "nova"];
    this.upgrades = ids.map((id) => UPGRADES[id]);
    this.state.transition("upgrade");
  }

  private endRun(victory: boolean): void {
    if (!this.state.is("playing")) return;
    if (victory) this.score += Math.round(this.coreHp * 5 + this.player.hp * 2);
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
      storage.set("highScore", this.bestScore);
    }
    this.audio.sfx(victory ? "win" : "lose");
    this.state.transition(victory ? "victory" : "gameover");
  }

  private update(dt: number): void {
    if (this.disposed) return;
    if (this.input.consumeAction("KeyM")) this.toggleMute();
    if (this.state.is("title") && this.input.consumeAction("Space")) this.startRun();
    else if (this.state.is("playing") && (this.input.consumeAction("Escape") || this.input.consumeAction("KeyP"))) this.togglePause();
    else if (this.state.is("paused") && (this.input.consumeAction("Escape") || this.input.consumeAction("KeyP") || this.input.consumeAction("Space"))) this.togglePause();
    else if ((this.state.is("victory") || this.state.is("gameover")) && this.input.consumeAction("Space")) this.startRun();
    else if (this.state.is("upgrade")) {
      for (let i = 0; i < 3; i++) if (this.input.consumeAction(`Digit${i + 1}`) && this.upgrades[i]) this.selectUpgrade(this.upgrades[i].id);
    }

    if (this.state.is("playing")) this.updateGameplay(dt);
    const activeBoss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan") ?? null;
    this.scene.update(dt, this.state.state, this.player.x, this.player.z, this.player.angle, this.companion.x, this.companion.z, this.companion.angle, this.coreHp / GAME_CONFIG.core.maxHp, activeBoss);
    this.scene.syncShots(this.shots);
    this.scene.syncPickups(this.pickups);
    this.uiTimer -= dt;
    if (this.uiTimer <= 0) { this.uiTimer = 0.1; this.emitUI(); }
  }

  private updateGameplay(dt: number): void {
    this.elapsed += dt;
    const p = this.player;
    p.fireCooldown -= dt; p.dashCooldown -= dt; p.dashTime -= dt;
    p.invulnerable -= dt; p.pulseCooldown -= dt;
    this.companion.fireCooldown -= dt;

    if (this.input.consumeAction("Space") && p.dashCooldown <= 0) {
      p.dashTime = 0.18; p.dashCooldown = GAME_CONFIG.player.dashCooldown;
      p.invulnerable = 0.32; this.scene.impact(0.12); this.audio.sfx("dash");
      this.scene.burst(p.x, p.z, COLORS.cyan, 14, 3);
    }
    if ((this.input.consumeAction("KeyQ") || this.input.consumeAction("Pulse")) && p.pulseCooldown <= 0) {
      if (this.energy >= GAME_CONFIG.player.pulseCost) this.firePulse();
      else this.audio.sfx("error");
    }

    let mx = this.input.moveX, mz = this.input.moveZ;
    const moveLength = Math.hypot(mx, mz);
    if (moveLength > 1) { mx /= moveLength; mz /= moveLength; }
    const speed = p.speed * (p.dashTime > 0 ? 3.25 : 1);
    p.x += mx * speed * dt;
    p.z -= mz * speed * dt;
    this.clampToArena(p, 0.75);
    this.updatePlayerAim();
    if (this.input.isFiring && p.fireCooldown <= 0) this.firePlayer();

    this.updateSpawning(dt);
    this.updateCompanion(dt);
    this.updateEnemies(dt);
    this.updateShots(dt);
    this.updatePickups(dt);

    const remaining = this.remainingEnemies();
    if (remaining === 0) {
      if (this.waveClearDelay < 0) this.waveClearDelay = 1.1;
      else {
        this.waveClearDelay -= dt;
        if (this.waveClearDelay <= 0) this.completeWave();
      }
    } else this.waveClearDelay = -1;
  }

  private updatePlayerAim(): void {
    if (!this.input.pointerActive || matchMedia("(pointer: coarse)").matches) {
      const target = this.findNearestEnemy(this.player.x, this.player.z);
      if (target) this.player.angle = Math.atan2(target.x - this.player.x, -(target.z - this.player.z));
      return;
    }
    this.pointerVector.set(this.input.pointerNdc.x, this.input.pointerNdc.y);
    this.raycaster.setFromCamera(this.pointerVector, this.scene.camera);
    if (this.raycaster.ray.intersectPlane(this.aimPlane, this.aimPoint)) {
      this.player.angle = Math.atan2(this.aimPoint.x - this.player.x, -(this.aimPoint.z - this.player.z));
    }
  }

  private firePlayer(): void {
    const p = this.player;
    p.fireCooldown = p.fireInterval;
    const count = p.multishot;
    for (let i = 0; i < count; i++) {
      const spread = count === 1 ? 0 : (i - 1) * 0.16;
      this.spawnShot(p.x, p.z, p.angle + spread, GAME_CONFIG.player.projectileSpeed, p.damage, true);
    }
    this.audio.sfx("shoot");
  }

  private firePulse(): void {
    const p = this.player;
    this.energy -= GAME_CONFIG.player.pulseCost;
    this.energySpent += GAME_CONFIG.player.pulseCost;
    p.pulseCooldown = GAME_CONFIG.player.pulseCooldown;
    for (const enemy of this.enemies) {
      if (!enemy.active || distSq(p.x, p.z, enemy.x, enemy.z) >= p.pulseRadius * p.pulseRadius) continue;
      if (enemy.kind === "leviathan" && enemy.telegraph > 0) this.disruptBoss(enemy, "player");
      this.damageEnemy(enemy, p.pulseDamage);
    }
    this.scene.burst(p.x, p.z, COLORS.cyanBright, 60, 9);
    this.scene.impact(0.42); this.audio.sfx("pulse");
  }

  private updateSpawning(dt: number): void {
    this.spawnTimer -= dt;
    if (!this.spawnQueue.length || this.spawnTimer > 0 || this.activeEnemyCount() >= GAME_CONFIG.maxEnemies) return;
    const kind = this.spawnQueue.shift()!;
    const angle = kind === "leviathan" ? -Math.PI / 2 : this.rng() * Math.PI * 2;
    const radius = kind === "leviathan" ? 10.5 : 19 + this.rng() * 1.4;
    const visual = this.scene.acquireEnemy(kind);
    if (!visual) return;
    const base = kind === "hound"
      ? { hp: 44, speed: 3.05, damage: 9, radius: 0.68 }
      : kind === "sentry"
        ? { hp: 68, speed: 1.85, damage: 8, radius: 0.82 }
        : kind === "leviathan"
          ? { hp: 1500, speed: 1.55, damage: 30, radius: 1.75 }
          : { hp: 185, speed: 1.22, damage: 22, radius: 1.05 };
    const hp = kind === "leviathan" ? base.hp : base.hp * (1 + (this.wave - 1) * 0.12);
    const enemy: Enemy = {
      id: ++this.enemyId, kind, active: true, x: Math.cos(angle) * radius, z: Math.sin(angle) * radius,
      angle: -angle, hp, maxHp: hp, speed: base.speed, damage: base.damage, radius: base.radius,
      attackCooldown: 0.6, flash: 0, visual,
      bossPhase: 1, skillCooldown: 2.8, telegraph: 0, telegraphDuration: 1,
      bossPattern: "none", targetX: 0, targetZ: 0, attackStep: 0, stagger: 0,
    };
    this.enemies.push(enemy);
    this.scene.burst(enemy.x, enemy.z, kind === "leviathan" ? 0x67f5e2 : COLORS.enemy, kind === "leviathan" ? 60 : 12, kind === "leviathan" ? 5 : 2.5);
    if (kind === "leviathan") {
      this.addTrace("SYSTEM", { tool: "engage", target: "strongest" }, "accepted", "深渊利维坦已出现：观察预警，规避锁定区域", 1);
      this.audio.sfx("boss");
    }
    this.spawnTimer = WAVE_CONFIGS[this.wave - 1].interval;
  }

  private setAgentAction(action: AgentAction, reason: string, confidence: number, userControlled: boolean): void {
    const changed = this.companion.action.tool !== action.tool || this.companion.action.target !== action.target;
    this.companion.action = { tool: action.tool, target: action.target };
    this.companion.reason = reason; this.companion.confidence = confidence;
    this.companion.userControlled = userControlled;
    this.companion.repairDone = false;
    this.companion.commandTTL = action.tool === "follow" || action.tool === "defend" ? 999 : action.tool === "engage" ? 16 : 12;
    if (changed) this.companion.decisionTimer = 0.7;
  }

  private updateCompanion(dt: number): void {
    const c = this.companion;
    c.decisionTimer -= dt; c.commandTTL -= dt;
    if (c.userControlled && c.commandTTL <= 0) { c.userControlled = false; c.decisionTimer = 0; }
    if (!c.userControlled && c.decisionTimer <= 0) {
      c.decisionTimer = 0.65;
      const decision = chooseAutonomousAction({
        playerHpRatio: this.player.hp / this.player.maxHp,
        coreHpRatio: this.coreHp / GAME_CONFIG.core.maxHp,
        energy: this.energy, enemyCount: this.activeEnemyCount(),
        coreThreats: this.countCoreThreats(), shardCount: this.activePickupCount(),
        bossActive: this.enemies.some((enemy) => enemy.active && enemy.kind === "leviathan"),
        bossCharging: this.enemies.some((enemy) => enemy.active && enemy.kind === "leviathan" && enemy.telegraph > 0),
      });
      const changed = decision.action.tool !== c.action.tool || decision.action.target !== c.action.target;
      if (changed || decision.action.tool === "repair") {
        this.setAgentAction(decision.action, decision.reason, decision.confidence, false);
        if (changed) this.addTrace("AUTONOMY", decision.action, "accepted", decision.reason, decision.confidence);
      }
    }

    const action = c.action;
    let destinationX = this.player.x - 1.7, destinationZ = this.player.z + 1.4;
    let target: Enemy | null = null;
    if (action.tool === "follow") {
      target = this.findNearestEnemy(c.x, c.z);
    } else if (action.tool === "engage") {
      target = action.target === "strongest" ? this.findStrongestEnemy() : action.target === "core_threat" ? this.findCoreThreat() : this.findNearestEnemy(c.x, c.z);
      if (!target) this.agentFallback("目标已失效，回退核心防守");
    } else if (action.tool === "defend") {
      target = this.findCoreThreat();
      destinationX = 2.7; destinationZ = 2.2;
    } else if (action.tool === "repair") {
      destinationX = action.target === "player" ? this.player.x : 0;
      destinationZ = action.target === "player" ? this.player.z : 0;
    } else if (action.tool === "collect") {
      const shard = this.findNearestPickup(c.x, c.z);
      if (shard) { destinationX = shard.x; destinationZ = shard.z; }
      else this.agentFallback("没有可收集碎片，回退核心防守");
    } else if (action.tool === "move") {
      destinationX = action.target === "east" ? 14 : action.target === "west" ? -14 : 0;
      destinationZ = action.target === "north" ? -14 : action.target === "south" ? 14 : 0;
    } else if (action.tool === "disrupt") {
      const boss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan");
      if (!boss) this.agentFallback("没有可打断的首领，回退核心防守");
      else if (boss.telegraph <= 0) this.agentFallback("首领未在蓄力，打断工具安全取消");
      else if (this.energy < GAME_CONFIG.companion.disruptCost) this.agentFallback("能量不足，打断工具拒绝执行");
      else {
        target = boss;
        destinationX = boss.x; destinationZ = boss.z;
        c.angle = Math.atan2(boss.x - c.x, -(boss.z - c.z));
      }
    }

    if (target) {
      const d2 = distSq(c.x, c.z, target.x, target.z);
      const range = GAME_CONFIG.companion.range;
      if (action.tool !== "follow") {
        if (d2 > range * range * 0.65) { destinationX = target.x; destinationZ = target.z; }
        else { destinationX = c.x; destinationZ = c.z; }
      }
      c.angle = Math.atan2(target.x - c.x, -(target.z - c.z));
      if (d2 <= range * range && c.fireCooldown <= 0) {
        c.fireCooldown = GAME_CONFIG.companion.fireInterval;
        this.spawnShot(c.x, c.z, c.angle, 20, GAME_CONFIG.companion.damage * c.damageScale, true);
      }
    }

    const dx = destinationX - c.x, dz = destinationZ - c.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.25) {
      const step = Math.min(distance, GAME_CONFIG.companion.speed * dt);
      c.x += dx / distance * step; c.z += dz / distance * step;
      if (!target) c.angle = Math.atan2(dx, -dz);
    }
    this.clampToArena(c, 0.6);

    if (action.tool === "disrupt" && !c.repairDone) {
      const boss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan");
      if (boss && boss.telegraph > 0 && this.energy >= GAME_CONFIG.companion.disruptCost
        && distSq(c.x, c.z, boss.x, boss.z) <= GAME_CONFIG.companion.disruptRange ** 2) {
        this.energy -= GAME_CONFIG.companion.disruptCost;
        this.energySpent += GAME_CONFIG.companion.disruptCost;
        if (this.disruptBoss(boss, "nova")) {
          c.repairDone = true;
          c.userControlled = false; c.decisionTimer = 0;
        }
      }
    }
    if (action.tool === "repair" && !c.repairDone && distance < 2.35) {
      const isPlayer = action.target === "player";
      const full = isPlayer ? this.player.hp >= this.player.maxHp : this.coreHp >= GAME_CONFIG.core.maxHp;
      if (full) this.agentFallback("维修目标状态良好，回退核心防守");
      else if (this.energy < GAME_CONFIG.companion.repairCost) this.agentFallback("能量不足，维修工具拒绝执行");
      else {
        this.energy -= GAME_CONFIG.companion.repairCost;
        this.energySpent += GAME_CONFIG.companion.repairCost;
        const amount = GAME_CONFIG.companion.repairAmount * c.damageScale;
        if (isPlayer) this.player.hp = Math.min(this.player.maxHp, this.player.hp + amount);
        else this.coreHp = Math.min(GAME_CONFIG.core.maxHp, this.coreHp + amount);
        c.repairDone = true;
        this.scene.burst(destinationX, destinationZ, COLORS.gold, 24, 3);
        this.audio.sfx("repair");
        this.addTrace(c.userControlled ? "COMMAND" : "AUTONOMY", action, "completed", `维修完成 +${Math.round(amount)}，消耗 20 能量`, c.confidence);
        c.userControlled = false; c.decisionTimer = 0;
      }
    }
    if (action.tool === "move" && distance < 0.8) {
      this.addTrace("COMMAND", action, "completed", "已抵达指定区域，恢复自主决策", c.confidence);
      this.setAgentAction({ tool: "defend", target: "core" }, "移动任务完成", 1, false);
    }
    this.scene.setTarget(target?.x ?? destinationX, target?.z ?? destinationZ, action.tool !== "follow");
  }

  private agentFallback(reason: string): void {
    const previous = this.companion.action;
    this.addTrace("SYSTEM", previous, "fallback", reason, 0.25);
    this.fallbacks++;
    this.setAgentAction({ tool: "defend", target: "core" }, reason, 0.25, false);
  }

  private updateEnemies(dt: number): void {
    const p = this.player;
    for (const enemy of this.enemies) {
      if (!enemy.active) continue;
      enemy.attackCooldown -= dt; enemy.flash -= dt;
      if (enemy.kind === "leviathan") {
        this.updateBoss(enemy, dt);
        continue;
      }
      const playerD2 = distSq(enemy.x, enemy.z, p.x, p.z);
      const targetPlayer = enemy.kind !== "brute" && playerD2 < (enemy.kind === "hound" ? 30 : 100);
      const tx = targetPlayer ? p.x : 0, tz = targetPlayer ? p.z : 0;
      const dx = tx - enemy.x, dz = tz - enemy.z;
      const distance = Math.max(0.001, Math.hypot(dx, dz));
      enemy.angle = Math.atan2(dx, -dz);
      const targetRadius = targetPlayer ? 0.72 : GAME_CONFIG.core.radius;
      if (enemy.kind === "sentry") {
        if (distance > 9.5) { enemy.x += dx / distance * enemy.speed * dt; enemy.z += dz / distance * enemy.speed * dt; }
        if (distance < 12 && enemy.attackCooldown <= 0) {
          enemy.attackCooldown = 1.65;
          this.spawnShot(enemy.x, enemy.z, enemy.angle, 10.5, enemy.damage, false);
        }
      } else {
        const reach = targetRadius + enemy.radius + 0.2;
        if (distance > reach) { enemy.x += dx / distance * enemy.speed * dt; enemy.z += dz / distance * enemy.speed * dt; }
        else if (enemy.attackCooldown <= 0) {
          enemy.attackCooldown = enemy.kind === "brute" ? 1.35 : 0.9;
          if (targetPlayer) this.damagePlayer(enemy.damage);
          else this.damageCore(enemy.damage);
        }
      }
      this.clampToArena(enemy, enemy.radius);
      this.scene.syncEnemy(enemy.visual, enemy.x, enemy.z, enemy.angle, enemy.hp / enemy.maxHp, enemy.flash);
    }
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i]; if (!a.active) continue;
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j]; if (!b.active) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const min = (a.radius + b.radius) * 0.72, d2 = dx * dx + dz * dz;
        if (d2 > 0.001 && d2 < min * min) {
          const d = Math.sqrt(d2), push = (min - d) * 0.06;
          a.x -= dx / d * push; a.z -= dz / d * push;
          b.x += dx / d * push; b.z += dz / d * push;
        }
      }
    }
  }

  private updateBoss(enemy: Enemy, dt: number): void {
    const nextPhase = enemy.hp / enemy.maxHp <= 0.55 ? 2 : 1;
    if (nextPhase !== enemy.bossPhase) {
      enemy.bossPhase = nextPhase;
      enemy.skillCooldown = 1.15;
      this.spawnQueue.unshift("hound", "hound", "sentry");
      this.addTrace("SYSTEM", { tool: "engage", target: "strongest" }, "accepted", "利维坦进入狂暴阶段：弹幕加速，增援接近", 1);
      this.scene.burst(enemy.x, enemy.z, 0xff8b77, 60, 7);
      this.scene.impact(0.48);
      this.audio.sfx("boss");
    }

    enemy.skillCooldown -= dt;
    enemy.stagger = Math.max(0, enemy.stagger - dt);
    let movementScale = enemy.stagger > 0 ? 0.14 : 1;
    if (enemy.stagger > 0) {
      this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
    } else if (enemy.telegraph > 0) {
      movementScale = 0.22;
      enemy.telegraph -= dt;
      const progress = clamp(1 - enemy.telegraph / enemy.telegraphDuration, 0, 1);
      const isDive = enemy.bossPattern === "dive";
      const x = isDive ? enemy.targetX : enemy.x;
      const z = isDive ? enemy.targetZ : enemy.z;
      const radius = isDive ? (enemy.bossPhase === 2 ? 3.8 : 3.35) : 3.1;
      this.scene.setBossTelegraph(x, z, radius, true, progress, enemy.bossPattern as "dive" | "barrage");
      if (enemy.telegraph <= 0) this.executeBossAttack(enemy);
    } else {
      this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
      if (enemy.skillCooldown <= 0) {
        enemy.bossPattern = enemy.attackStep++ % 2 === 0 ? "dive" : "barrage";
        enemy.telegraphDuration = enemy.bossPattern === "dive" ? (enemy.bossPhase === 2 ? 1.15 : 1.5) : 1.2;
        enemy.telegraph = enemy.telegraphDuration;
        enemy.targetX = this.player.x;
        enemy.targetZ = this.player.z;
        this.audio.sfx("warning");
      }
    }

    const orbit = this.elapsed * (enemy.bossPhase === 2 ? 0.28 : 0.18) + enemy.id;
    const desiredRadius = enemy.bossPhase === 2 ? 8 : 10;
    const desiredX = Math.sin(orbit) * desiredRadius;
    const desiredZ = Math.cos(orbit) * desiredRadius;
    const dx = desiredX - enemy.x, dz = desiredZ - enemy.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.15) {
      const speed = enemy.speed * (enemy.bossPhase === 2 ? 1.35 : 1) * movementScale;
      const step = Math.min(distance, speed * dt);
      enemy.x += dx / distance * step;
      enemy.z += dz / distance * step;
    }
    enemy.angle = Math.atan2(this.player.x - enemy.x, -(this.player.z - enemy.z));
    this.clampToArena(enemy, enemy.radius);
    this.scene.syncEnemy(enemy.visual, enemy.x, enemy.z, enemy.angle, enemy.hp / enemy.maxHp, enemy.flash, enemy.bossPhase, enemy.stagger > 0);
  }

  private executeBossAttack(enemy: Enemy): void {
    if (enemy.bossPattern === "dive") {
      const radius = enemy.bossPhase === 2 ? 3.8 : 3.35;
      const landingAngle = Math.atan2(enemy.targetX - enemy.x, -(enemy.targetZ - enemy.z));
      enemy.x = enemy.targetX - Math.sin(landingAngle) * 1.55;
      enemy.z = enemy.targetZ + Math.cos(landingAngle) * 1.55;
      if (distSq(this.player.x, this.player.z, enemy.targetX, enemy.targetZ) < radius * radius) this.damagePlayer(enemy.damage);
      if (enemy.targetX * enemy.targetX + enemy.targetZ * enemy.targetZ < (radius + GAME_CONFIG.core.radius) ** 2) this.damageCore(20);
      this.scene.burst(enemy.targetX, enemy.targetZ, 0xff5d79, 60, 8);
      this.scene.impact(0.55);
    } else if (enemy.bossPattern === "barrage") {
      const count = enemy.bossPhase === 2 ? 18 : 12;
      const speed = enemy.bossPhase === 2 ? 9 : 7.5;
      for (let i = 0; i < count; i++) {
        const angle = i / count * Math.PI * 2 + enemy.attackStep * 0.19;
        this.spawnShot(enemy.x, enemy.z, angle, speed, enemy.bossPhase === 2 ? 11 : 9, false);
      }
      this.scene.burst(enemy.x, enemy.z, 0xf080d7, 36, 5);
      this.scene.impact(0.25);
    }
    this.audio.sfx("explosion");
    this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
    enemy.telegraph = 0;
    enemy.bossPattern = "none";
    enemy.skillCooldown = enemy.bossPhase === 2 ? 2.05 : 2.85;
  }

  private disruptBoss(enemy: Enemy, source: "player" | "nova"): boolean {
    if (!enemy.active || enemy.kind !== "leviathan" || enemy.telegraph <= 0) return false;
    enemy.telegraph = 0;
    enemy.bossPattern = "none";
    enemy.stagger = GAME_CONFIG.companion.disruptStagger;
    enemy.skillCooldown = 4;
    this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
    this.scene.burst(enemy.x, enemy.z, COLORS.gold, 70, 7);
    this.scene.burst(enemy.x, enemy.z, COLORS.cyanBright, 36, 4);
    this.scene.impact(0.62);
    this.audio.sfx("disrupt");
    const reason = source === "player"
      ? "脉冲截断蓄力：核心暴露 3.5 秒，承伤提高 65%"
      : "NOVA 打断成功：核心暴露 3.5 秒，承伤提高 65%，消耗 30 能量";
    this.addTrace(source === "nova" && this.companion.userControlled ? "COMMAND" : source === "nova" ? "AUTONOMY" : "SYSTEM",
      { tool: "disrupt", target: "boss" }, "completed", reason, 1);
    return true;
  }

  private spawnShot(x: number, z: number, angle: number, speed: number, damage: number, friendly: boolean): void {
    const shot = this.shots.find((item) => !item.active);
    if (!shot) return;
    const dx = Math.sin(angle), dz = -Math.cos(angle);
    shot.active = true; shot.friendly = friendly;
    shot.x = x + dx * 0.85; shot.z = z + dz * 0.85;
    shot.vx = dx * speed; shot.vz = dz * speed;
    shot.life = friendly ? 1.35 : 2.4; shot.damage = damage;
  }

  private updateShots(dt: number): void {
    for (const shot of this.shots) {
      if (!shot.active) continue;
      shot.life -= dt; shot.x += shot.vx * dt; shot.z += shot.vz * dt;
      if (shot.life <= 0 || shot.x * shot.x + shot.z * shot.z > 625) { shot.active = false; continue; }
      if (shot.friendly) {
        for (const enemy of this.enemies) {
          if (!enemy.active) continue;
          const radius = enemy.radius + 0.22;
          if (distSq(shot.x, shot.z, enemy.x, enemy.z) < radius * radius) {
            shot.active = false; this.damageEnemy(enemy, shot.damage); break;
          }
        }
      } else {
        if (distSq(shot.x, shot.z, this.player.x, this.player.z) < 0.72) {
          shot.active = false; this.damagePlayer(shot.damage);
        } else if (shot.x * shot.x + shot.z * shot.z < GAME_CONFIG.core.radius ** 2) {
          shot.active = false; this.damageCore(shot.damage);
        }
      }
    }
  }

  private damageEnemy(enemy: Enemy, amount: number): void {
    if (!enemy.active) return;
    const multiplier = enemy.kind === "leviathan" && enemy.stagger > 0 ? GAME_CONFIG.companion.exposedDamage : 1;
    enemy.hp -= amount * multiplier; enemy.flash = 0.08;
    this.scene.burst(enemy.x, enemy.z, multiplier > 1 ? COLORS.gold : enemy.kind === "sentry" ? 0xf080d7 : COLORS.enemy, 4, 1.8);
    if (enemy.hp > 0) return;
    enemy.active = false; this.scene.releaseEnemy(enemy.visual);
    if (enemy.kind === "leviathan") this.scene.setBossTelegraph(0, 0, 1, false, 0, "dive");
    this.kills++;
    if (this.player.repairOnKill > 0) this.player.hp = Math.min(this.player.maxHp, this.player.hp + this.player.repairOnKill);
    this.score += enemy.kind === "leviathan" ? 2000 : enemy.kind === "brute" ? 350 : enemy.kind === "sentry" ? 160 : 100;
    this.scene.burst(enemy.x, enemy.z, enemy.kind === "leviathan" ? 0x67f5e2 : enemy.kind === "brute" ? COLORS.orange : COLORS.enemy, enemy.kind === "leviathan" ? 90 : enemy.kind === "brute" ? 36 : 22, enemy.kind === "leviathan" ? 9 : 5);
    this.scene.impact(enemy.kind === "leviathan" ? 0.7 : enemy.kind === "brute" ? 0.35 : 0.16);
    this.audio.sfx("explosion");
    if (enemy.kind === "leviathan") {
      for (let i = 0; i < 6; i++) {
        const angle = i / 6 * Math.PI * 2;
        this.spawnPickup(enemy.x + Math.cos(angle) * 2, enemy.z + Math.sin(angle) * 2, 18);
      }
    } else if (this.rng() < (enemy.kind === "brute" ? 1 : 0.68)) this.spawnPickup(enemy.x, enemy.z, enemy.kind === "brute" ? 24 : 12);
  }

  private damagePlayer(amount: number): void {
    if (this.debugInvulnerable || this.player.invulnerable > 0 || !this.state.is("playing")) return;
    this.player.hp -= amount; this.player.invulnerable = 0.22;
    this.scene.impact(0.25); this.audio.sfx("hit");
    this.scene.burst(this.player.x, this.player.z, COLORS.cyan, 12, 3);
    if (this.player.hp <= 0) { this.player.hp = 0; this.endRun(false); }
  }

  private damageCore(amount: number): void {
    if (this.debugInvulnerable || !this.state.is("playing")) return;
    this.coreHp -= amount; this.scene.impact(0.22); this.audio.sfx("hit");
    this.scene.burst(0, 0, COLORS.cyan, 10, 3);
    if (this.coreHp <= 0) { this.coreHp = 0; this.endRun(false); }
  }

  private spawnPickup(x: number, z: number, value: number): void {
    const pickup = this.pickups.find((item) => !item.active);
    if (!pickup) return;
    pickup.active = true; pickup.x = x; pickup.z = z; pickup.value = value; pickup.life = 16;
  }

  private updatePickups(dt: number): void {
    for (const pickup of this.pickups) {
      if (!pickup.active) continue;
      pickup.life -= dt;
      if (pickup.life <= 0) { pickup.active = false; continue; }
      const dp = distSq(pickup.x, pickup.z, this.player.x, this.player.z);
      const dc = distSq(pickup.x, pickup.z, this.companion.x, this.companion.z);
      const followPlayer = dp < dc;
      const d2 = Math.min(dp, dc);
      if (d2 < 20) {
        const tx = followPlayer ? this.player.x : this.companion.x;
        const tz = followPlayer ? this.player.z : this.companion.z;
        const d = Math.max(0.01, Math.sqrt(d2));
        const speed = 3 + (20 - d2) * 0.35;
        pickup.x += (tx - pickup.x) / d * speed * dt;
        pickup.z += (tz - pickup.z) / d * speed * dt;
      }
      if (d2 < 0.85) {
        pickup.active = false; this.energy = Math.min(99, this.energy + pickup.value);
        this.score += 15; this.audio.sfx("pickup");
        this.scene.burst(pickup.x, pickup.z, COLORS.gold, 10, 2.5);
      }
    }
  }

  private clampToArena(entity: { x: number; z: number }, margin: number): void {
    const max = GAME_CONFIG.arenaRadius - margin;
    const d2 = entity.x * entity.x + entity.z * entity.z;
    if (d2 > max * max) { const d = Math.sqrt(d2); entity.x = entity.x / d * max; entity.z = entity.z / d * max; }
  }

  private findNearestEnemy(x: number, z: number): Enemy | null {
    let best: Enemy | null = null, bestD = Infinity;
    for (const enemy of this.enemies) if (enemy.active) {
      const d = distSq(x, z, enemy.x, enemy.z);
      if (d < bestD) { bestD = d; best = enemy; }
    }
    return best;
  }
  private findStrongestEnemy(): Enemy | null {
    let best: Enemy | null = null;
    for (const enemy of this.enemies) if (enemy.active && (!best || enemy.hp > best.hp)) best = enemy;
    return best;
  }
  private findCoreThreat(): Enemy | null {
    let best: Enemy | null = null, bestD = Infinity;
    for (const enemy of this.enemies) if (enemy.active) {
      const d = enemy.x * enemy.x + enemy.z * enemy.z;
      if (d < bestD) { bestD = d; best = enemy; }
    }
    return best;
  }
  private findNearestPickup(x: number, z: number): Pickup | null {
    let best: Pickup | null = null, bestD = Infinity;
    for (const pickup of this.pickups) if (pickup.active) {
      const d = distSq(x, z, pickup.x, pickup.z);
      if (d < bestD) { bestD = d; best = pickup; }
    }
    return best;
  }
  private activeEnemyCount(): number { let n = 0; for (const e of this.enemies) if (e.active) n++; return n; }
  private activePickupCount(): number { let n = 0; for (const p of this.pickups) if (p.active) n++; return n; }
  private countCoreThreats(): number { let n = 0; for (const e of this.enemies) if (e.active && e.x * e.x + e.z * e.z < 100) n++; return n; }
  private remainingEnemies(): number { return this.activeEnemyCount() + this.spawnQueue.length; }

  private addTrace(source: AgentTrace["source"], action: AgentAction, status: AgentTrace["status"], reason: string, confidence: number, input?: string): void {
    this.traces.unshift({ id: ++this.traceId, source, action, status, reason, confidence, input, time: this.elapsed });
    if (this.traces.length > 6) this.traces.length = 6;
  }

  private emitUI(): void {
    if (this.disposed) return;
    const config = WAVE_CONFIGS[Math.max(0, this.wave - 1)];
    const boss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan");
    this.onUI({
      phase: this.state.state, hp: Math.ceil(this.player.hp), maxHp: this.player.maxHp,
      coreHp: Math.ceil(this.coreHp), maxCoreHp: GAME_CONFIG.core.maxHp,
      energy: this.energy, score: this.score, bestScore: this.bestScore,
      wave: this.wave, waveName: config?.name ?? "待连接", totalWaves: WAVE_CONFIGS.length,
      enemies: this.remainingEnemies(), kills: this.kills, elapsed: this.elapsed,
      agentAction: { ...this.companion.action }, agentText: describeAction(this.companion.action),
      agentReason: this.companion.reason, agentConfidence: this.companion.confidence,
      traces: this.traces.slice(0, 5), fps: this.fps,
      drawCalls: this.scene.renderer.info.render.calls, triangles: this.scene.renderer.info.render.triangles,
      quality: this.quality, effectiveQuality: this.scene.effectiveQuality, muted: this.audio.muted,
      dashReady: clamp(1 - this.player.dashCooldown / GAME_CONFIG.player.dashCooldown, 0, 1),
      pulseReady: clamp(1 - this.player.pulseCooldown / GAME_CONFIG.player.pulseCooldown, 0, 1),
      pulseCost: GAME_CONFIG.player.pulseCost, upgrades: this.upgrades,
      boss: boss ? {
        active: true, name: "深渊利维坦", hp: Math.ceil(boss.hp), maxHp: boss.maxHp, phase: boss.bossPhase,
        attack: boss.stagger > 0
          ? "核心暴露 · 承伤提高 65% · 立即集火"
          : boss.telegraph > 0
            ? boss.bossPattern === "dive" ? "跃迁冲击 · 离开红色区域 / 打断蓄力" : "环绕弹幕 · 准备规避 / 打断蓄力"
            : boss.bossPhase === 2 ? "狂暴游动 · 增援接近" : "生物机械信号锁定",
        telegraph: boss.telegraph > 0,
        staggered: boss.stagger > 0,
      } : null,
      gpu: this.scene.gpu,
    });
  }

  private render(): void {
    if (this.disposed) return;
    this.scene.render();
    window.__GAME_READY__ = true;
    this.fpsFrames++;
    const now = performance.now();
    if (now - this.fpsStamp >= 1000) {
      this.fps = Math.round(this.fpsFrames * 1000 / (now - this.fpsStamp));
      this.fpsFrames = 0; this.fpsStamp = now;
      if (this.quality === "auto" && this.state.is("playing")) {
        this.lowFpsSamples = this.fps < 45 ? this.lowFpsSamples + 1 : Math.max(0, this.lowFpsSamples - 1);
        if (this.lowFpsSamples >= 3 && !this.autoLow) {
          this.autoLow = true; this.scene.setQuality("auto", true);
        }
      }
    }
  }

  getPlayerPosition(): { x: number; y: number; z: number } {
    return { x: this.player.x, y: 0, z: this.player.z };
  }

  getDebugSnapshot(): Record<string, unknown> {
    return {
      phase: this.state.state, wave: this.wave, enemies: this.activeEnemyCount(), queued: this.spawnQueue.length,
      projectiles: this.shots.filter((s) => s.active).length, pickups: this.activePickupCount(),
      score: this.score, kills: this.kills, energy: this.energy, hp: this.player.hp, coreHp: this.coreHp,
      agentAction: this.companion.action, commands: this.commands, fallbacks: this.fallbacks, energySpent: this.energySpent,
      fps: this.fps, drawCalls: this.scene.renderer.info.render.calls,
      triangles: this.scene.renderer.info.render.triangles, gpu: this.scene.gpu,
      quality: this.scene.effectiveQuality, muted: this.audio.muted,
      traces: this.traces.slice(0, 6),
      bossActive: Boolean(this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")),
      bossHp: this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")?.hp ?? 0,
      bossMaxHp: this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")?.maxHp ?? 0,
      bossPhase: this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")?.bossPhase ?? 0,
      bossAttack: this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")?.bossPattern ?? "none",
      bossStagger: this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan")?.stagger ?? 0,
    };
  }

  debugClearWave(): void {
    for (const enemy of this.enemies) if (enemy.active) { enemy.active = false; this.scene.releaseEnemy(enemy.visual); }
    this.spawnQueue = []; this.waveClearDelay = 0.05;
  }
  debugDamageCore(amount: number): void { this.damageCore(amount); }
  debugDamageBoss(amount: number): void {
    const boss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan");
    if (boss) this.damageEnemy(boss, amount);
  }
  debugSetInvincible(): void { this.debugInvulnerable = true; }
  debugPrimePulse(): void {
    const boss = this.enemies.find((enemy) => enemy.active && enemy.kind === "leviathan");
    if (!boss) return;
    this.player.x = boss.x; this.player.z = boss.z + Math.min(4, this.player.pulseRadius * 0.6);
    this.player.pulseCooldown = 0;
    this.energy = Math.max(this.energy, GAME_CONFIG.player.pulseCost);
  }
  debugVictory(): void { if (this.state.is("playing")) { this.wave = WAVE_CONFIGS.length; this.endRun(true); } }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loop.stop(); this.offState();
    window.removeEventListener("resize", this.onResize);
    window.removeEventListener("blur", this.onBlur);
    this.input.dispose(); this.audio.dispose(); this.scene.dispose();
  }
}
