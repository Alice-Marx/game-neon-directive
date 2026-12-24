import type { ActionTarget, AgentAction, ToolName } from "./types";

export interface ParseResult {
  action: AgentAction;
  confidence: number;
  reason: string;
  fallback: boolean;
}

export interface AgentObservation {
  playerHpRatio: number;
  coreHpRatio: number;
  energy: number;
  enemyCount: number;
  coreThreats: number;
  shardCount: number;
  bossActive?: boolean;
  bossCharging?: boolean;
}

const ALLOWED: Record<ToolName, readonly ActionTarget[]> = {
  follow: ["player"],
  engage: ["nearest", "strongest", "core_threat"],
  defend: ["core"],
  repair: ["player", "core"],
  collect: ["nearest_shard"],
  move: ["north", "south", "east", "west"],
  disrupt: ["boss"],
};

export const TOOL_SCHEMAS = ALLOWED;

export function parseCommand(raw: string): ParseResult {
  const text = raw.trim().toLowerCase();
  const ok = (tool: ToolName, target: ActionTarget, reason: string): ParseResult => ({
    action: { tool, target }, confidence: 0.96, reason, fallback: false,
  });
  if (!text) return fallback("空指令：保持核心防守");
  if (/(修复|治疗|维修|回血|heal|repair).*(我|玩家|player)|^(治疗我|修复我|回血)$/.test(text)) {
    return ok("repair", "player", "识别到玩家维修请求");
  }
  if (/(修复|治疗|维修|repair|heal).*(核心|反应堆|core)/.test(text)) {
    return ok("repair", "core", "识别到反应堆维修请求");
  }
  if (/(打断|瘫痪|干扰|emp|disrupt)/.test(text)) {
    return ok("disrupt", "boss", "识别到首领蓄力打断请求");
  }
  if (/(最强|精英|大型|strongest|elite)/.test(text) && /(攻击|打|消灭|engage|attack|集火)/.test(text)) {
    return ok("engage", "strongest", "按最大生命值选择集火目标");
  }
  if (/(威胁核心|核心威胁|靠近核心|核心附近|core threat)/.test(text)) {
    return ok("engage", "core_threat", "优先拦截最接近反应堆的敌人");
  }
  if (/(攻击|开火|消灭|集火|attack|engage|fight)/.test(text)) {
    return ok("engage", "nearest", "攻击僚机附近的最近敌人");
  }
  if (/(防守|守护|保护|拦截|defend|guard)/.test(text)) {
    return ok("defend", "core", "回到反应堆附近并拦截敌人");
  }
  if (/(收集|拾取|捡|能量|collect|pickup|shard)/.test(text)) {
    return ok("collect", "nearest_shard", "寻找最近的能量碎片");
  }
  if (/(跟随|跟我|跟着我|follow)/.test(text)) {
    return ok("follow", "player", "跟随玩家并提供近身火力");
  }
  const direction = text.match(/北|north|南|south|东|east|西|west/)?.[0];
  if (direction && /(去|移动|前往|move|go)/.test(text)) {
    const map: Record<string, ActionTarget> = {
      北: "north", north: "north", 南: "south", south: "south",
      东: "east", east: "east", 西: "west", west: "west",
    };
    return ok("move", map[direction], `前往${direction}侧区域`);
  }
  return fallback("语义置信度不足：安全回退为核心防守");
}

export function fallback(reason: string): ParseResult {
  return {
    action: { tool: "defend", target: "core" },
    confidence: 0.2,
    reason,
    fallback: true,
  };
}

export function validateAction(action: AgentAction): { valid: boolean; reason: string } {
  const targets = ALLOWED[action.tool];
  if (!targets) return { valid: false, reason: `工具 ${String(action.tool)} 不在白名单` };
  if (!targets.includes(action.target)) return { valid: false, reason: `${action.tool} 不接受目标 ${action.target}` };
  return { valid: true, reason: "工具与参数校验通过" };
}

export function chooseAutonomousAction(obs: AgentObservation): ParseResult {
  const repairPlayer = obs.playerHpRatio < 0.68 && obs.energy >= 20 ? (1 - obs.playerHpRatio) * 1.35 : 0;
  const repairCore = obs.coreHpRatio < 0.58 && obs.energy >= 20 ? (1 - obs.coreHpRatio) * 1.45 : 0;
  const urgentRepair = (obs.playerHpRatio < 0.4 || obs.coreHpRatio < 0.35) && obs.energy >= 20;
  if (obs.bossCharging && obs.energy >= 30 && !urgentRepair) {
    return { action: { tool: "disrupt", target: "boss" }, confidence: 0.98, reason: "首领正在蓄力，优先制造核心暴露窗口", fallback: false };
  }
  const defend = Math.min(1, obs.coreThreats * 0.24 + (1 - obs.coreHpRatio) * 0.5 + (obs.enemyCount > 0 ? 0.16 : 0));
  const engage = obs.enemyCount > 0 ? Math.min(0.82, 0.28 + obs.enemyCount * 0.045) : 0;
  const collect = obs.shardCount > 0 && obs.energy < 45 ? 0.42 + (45 - obs.energy) / 100 : 0;
  const scores = [repairPlayer, repairCore, defend, engage, collect];
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  if (scores[best] <= 0) {
    return { action: { tool: "defend", target: "core" }, confidence: 1, reason: "暂无高优先级任务，保持核心防守", fallback: false };
  }
  if (obs.bossActive && best !== 0 && best !== 1) {
    return { action: { tool: "engage", target: "strongest" }, confidence: 0.9, reason: "首领威胁优先，集火最强目标", fallback: false };
  }
  if (best === 0) return { action: { tool: "repair", target: "player" }, confidence: repairPlayer, reason: `自主维修评分 ${repairPlayer.toFixed(2)}`, fallback: false };
  if (best === 1) return { action: { tool: "repair", target: "core" }, confidence: repairCore, reason: `核心维修评分 ${repairCore.toFixed(2)}`, fallback: false };
  if (best === 3) return { action: { tool: "engage", target: "nearest" }, confidence: engage, reason: `自主接敌评分 ${engage.toFixed(2)}`, fallback: false };
  if (best === 4) return { action: { tool: "collect", target: "nearest_shard" }, confidence: collect, reason: `能量补给评分 ${collect.toFixed(2)}`, fallback: false };
  return { action: { tool: "defend", target: "core" }, confidence: defend, reason: `核心防守评分 ${defend.toFixed(2)}`, fallback: false };
}

export function describeAction(action: AgentAction): string {
  const key = `${action.tool}:${action.target}`;
  const labels: Record<string, string> = {
    "follow:player": "跟随玩家",
    "engage:nearest": "攻击最近目标",
    "engage:strongest": "集火最强目标",
    "engage:core_threat": "拦截核心威胁",
    "defend:core": "防守反应堆",
    "repair:player": "维修玩家机体",
    "repair:core": "维修反应堆",
    "collect:nearest_shard": "收集能量碎片",
    "move:north": "前往北侧",
    "move:south": "前往南侧",
    "move:east": "前往东侧",
    "move:west": "前往西侧",
    "disrupt:boss": "打断首领蓄力",
  };
  return labels[key] ?? "安全防守";
}
