import { describe, expect, it } from "vitest";
import { chooseAutonomousAction, parseCommand, validateAction } from "./agent";
import type { AgentAction } from "./types";

describe("NOVA natural-language command parser", () => {
  it.each([
    ["跟随我", "follow", "player"],
    ["攻击最近的敌人", "engage", "nearest"],
    ["集火最强精英", "engage", "strongest"],
    ["拦截核心威胁", "engage", "core_threat"],
    ["防守核心", "defend", "core"],
    ["治疗我", "repair", "player"],
    ["修复核心", "repair", "core"],
    ["收集能量", "collect", "nearest_shard"],
    ["去北侧", "move", "north"],
    ["move east", "move", "east"],
    ["打断蓄力", "disrupt", "boss"],
    ["使用 EMP 瘫痪首领", "disrupt", "boss"],
    ["disrupt the boss", "disrupt", "boss"],
  ])("parses %s", (text, tool, target) => {
    const result = parseCommand(text);
    expect(result.fallback).toBe(false);
    expect(result.action).toEqual({ tool, target });
    expect(validateAction(result.action).valid).toBe(true);
  });

  it("fails safe to core defense for unknown or empty commands", () => {
    for (const input of ["打开星际之门", "", "随便做点什么"]) {
      const result = parseCommand(input);
      expect(result.fallback).toBe(true);
      expect(result.action).toEqual({ tool: "defend", target: "core" });
    }
  });

  it("rejects tools and targets outside the schema", () => {
    expect(validateAction({ tool: "repair", target: "nearest" }).valid).toBe(false);
    expect(validateAction({ tool: "delete_world", target: "core" } as unknown as AgentAction).valid).toBe(false);
  });
});

describe("NOVA utility planner", () => {
  const base = { playerHpRatio: 1, coreHpRatio: 1, energy: 30, enemyCount: 4, coreThreats: 0, shardCount: 0 };
  it("prioritizes repairing a critically injured player", () => {
    expect(chooseAutonomousAction({ ...base, playerHpRatio: 0.2 }).action).toEqual({ tool: "repair", target: "player" });
  });
  it("prioritizes core defense when threats enter the perimeter", () => {
    expect(chooseAutonomousAction({ ...base, coreThreats: 4 }).action).toEqual({ tool: "defend", target: "core" });
  });
  it("does not request repair without enough energy", () => {
    const result = chooseAutonomousAction({ ...base, playerHpRatio: 0.2, coreHpRatio: 0.2, energy: 0 });
    expect(result.action.tool).not.toBe("repair");
  });
  it("prioritizes the boss unless urgent repair is needed", () => {
    expect(chooseAutonomousAction({ ...base, bossActive: true }).action).toEqual({ tool: "engage", target: "strongest" });
    expect(chooseAutonomousAction({ ...base, bossActive: true, playerHpRatio: 0.2 }).action).toEqual({ tool: "repair", target: "player" });
  });
  it("interrupts a charging boss when enough energy is available", () => {
    expect(chooseAutonomousAction({ ...base, bossActive: true, bossCharging: true }).action).toEqual({ tool: "disrupt", target: "boss" });
    expect(chooseAutonomousAction({ ...base, bossActive: true, bossCharging: true, energy: 29 }).action.tool).not.toBe("disrupt");
  });
  it("keeps emergency repairs above boss interruption", () => {
    expect(chooseAutonomousAction({ ...base, bossCharging: true, playerHpRatio: 0.25 }).action).toEqual({ tool: "repair", target: "player" });
    expect(chooseAutonomousAction({ ...base, bossCharging: true, coreHpRatio: 0.2 }).action).toEqual({ tool: "repair", target: "core" });
  });
  it("holds a defensive idle stance instead of repairing full health", () => {
    expect(chooseAutonomousAction({ ...base, enemyCount: 0 }).action).toEqual({ tool: "defend", target: "core" });
  });
});
