import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = join(ROOT, "dist");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  try {
    const raw = req.url === "/" ? "/index.html" : req.url.split("?")[0];
    const file = resolve(DIST, "." + decodeURIComponent(raw));
    if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const windowsChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const executablePath = process.env.CHROMIUM_PATH || (existsSync(windowsChrome) ? windowsChrome : undefined);
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-gpu-sandbox"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(String(e)));
const debug = () => page.evaluate(() => window.__gameDebug());
const started = Date.now();

try {
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: "load" });
  await page.waitForFunction(() => window.__GAME_READY__ === true);
  const readyMs = Date.now() - started;
  await page.getByRole("button", { name: /启动指挥链/ }).click();
  await page.evaluate(() => { window.__gameTest.fire(true); window.__gameTest.command("防守核心"); });
  let upgrades = 0, maxEnemies = 0, minFps = Infinity, maxBossPhase = 0, sawStagger = false, interruptCommands = 0, final;
  const keys = ["KeyA", "KeyW", "KeyD", "KeyS"];
  for (let tick = 0; tick < 380; tick++) {
    await page.waitForTimeout(400);
    const state = await debug();
    final = state;
    if (tick > 8) minFps = Math.min(minFps, state.fps);
    maxEnemies = Math.max(maxEnemies, state.enemies);
    maxBossPhase = Math.max(maxBossPhase, Number(state.bossPhase) || 0);
    if (Number(state.bossStagger) > 0) sawStagger = true;
    if (state.phase === "victory") break;
    if (state.phase === "gameover") throw new Error(`natural playthrough lost: ${JSON.stringify(state)}`);
    if (state.phase === "upgrade") {
      await page.locator(".upgrade-card").nth(0).click();
      upgrades++;
      await page.evaluate(() => window.__gameTest.command("防守核心"));
      continue;
    }
    if (state.phase === "playing") {
      if (state.hp < 58 && state.energy >= 20 && state.agentAction.target !== "player") {
        await page.evaluate(() => window.__gameTest.command("治疗我"));
      } else if (state.coreHp < 175 && state.energy >= 20 && state.agentAction.target !== "core") {
        await page.evaluate(() => window.__gameTest.command("修复核心"));
      } else if (state.bossActive && state.bossAttack !== "none" && state.energy >= 30 && state.agentAction.tool !== "disrupt") {
        await page.evaluate(() => window.__gameTest.command("打断蓄力"));
        interruptCommands++;
      } else if (state.bossActive && state.agentAction.target !== "strongest") {
        await page.evaluate(() => window.__gameTest.command("集火最强精英"));
      } else if (state.agentAction.tool === "repair" && state.hp > 82 && state.coreHp > 230) {
        await page.evaluate(() => window.__gameTest.command("防守核心"));
      }
      if (tick % 10 === 0) {
        const key = keys[Math.floor(tick / 10) % keys.length];
        await page.keyboard.down(key);
        await page.waitForTimeout(280);
        await page.keyboard.up(key);
      }
    }
  }
  if (final?.phase !== "victory") throw new Error(`natural playthrough timed out: ${JSON.stringify(final)}`);
  if (upgrades !== 3) throw new Error(`expected three natural upgrades, received ${upgrades}`);
  if (maxBossPhase !== 2) throw new Error(`boss did not naturally reach phase two: ${maxBossPhase}`);
  if (!sawStagger) throw new Error("boss was never interrupted during natural play");
  if (errors.length) throw new Error(`console errors: ${errors[0]}`);
  console.log("PLAYTHROUGH METRICS:", JSON.stringify({ readyMs, minFps, maxEnemies, maxBossPhase, sawStagger, interruptCommands, upgrades, final }));
  console.log("PLAYTHROUGH OK: natural waves/upgrades/boss interrupt/phases/victory completed without invulnerability or wave skipping");
} catch (error) {
  console.error("PLAYTHROUGH FAIL:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
