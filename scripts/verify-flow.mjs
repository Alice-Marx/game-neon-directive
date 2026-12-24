import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = join(ROOT, "dist");
const SHOTS = join(ROOT, "verification-shots");
mkdirSync(SHOTS, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
const server = createServer(async (req, res) => {
  try {
    const raw = req.url === "/" ? "/index.html" : req.url.split("?")[0];
    const file = resolve(DIST, "." + decodeURIComponent(raw));
    if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;
const windowsChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const executablePath = process.env.CHROMIUM_PATH || (existsSync(windowsChrome) ? windowsChrome : undefined);
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-gpu-sandbox"] });
const errors = [];
const notFound = [];
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const debug = (page) => page.evaluate(() => window.__gameDebug());
const attachErrors = (page) => {
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("response", (r) => { if (r.status() >= 400) notFound.push(`${r.status()} ${r.url()}`); });
};
let busyMetrics = {};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  attachErrors(page);
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__GAME_READY__ === true);
  await page.getByRole("button", { name: /启动指挥链/ }).click();
  await page.waitForFunction(() => window.__gameDebug()?.phase === "playing");
  await page.waitForFunction(() => Number(window.__gameDebug()?.enemies) > 0);

  await page.getByLabel("僚机自然语言指令").fill("攻击最强的敌人");
  await page.getByLabel("发送指令").click();
  let state = await debug(page);
  assert(state.agentAction.target === "strongest" && state.commands === 1, `typed command did not reach the engage tool: ${JSON.stringify(state)}`);
  await page.evaluate(() => window.__gameTest.command("打开星际之门"));
  state = await debug(page);
  assert(state.agentAction.tool === "defend" && state.fallbacks >= 1, "unknown command did not fail safe");
  await page.getByRole("button", { name: "跟随我", exact: true }).click();
  state = await debug(page);
  assert(state.agentAction.tool === "follow", "quick command did not execute");
  await page.getByRole("button", { name: "打断蓄力", exact: true }).click();
  await page.waitForFunction(() => window.__gameDebug()?.agentAction?.tool === "defend");
  state = await debug(page);
  assert(state.agentAction.tool === "defend" && state.traces.some((trace) => trace.reason.includes("没有可打断")), "interrupt without a boss did not safely fall back");

  await page.getByLabel("暂停游戏").click();
  assert((await debug(page)).phase === "paused", "pause button failed");
  await page.getByRole("button", { name: /继续战斗/ }).click();
  assert((await debug(page)).phase === "playing", "resume button failed");
  await page.getByLabel("静音").click();
  assert((await debug(page)).muted === true, "mute did not update audio state");
  await page.getByLabel("开启声音").click();
  await page.locator(".quality-button").click();
  assert((await debug(page)).quality === "high", "quality control did not switch tier");

  await page.evaluate(() => window.__gameTest.clearWave());
  await page.waitForFunction(() => window.__gameDebug()?.phase === "upgrade", null, { timeout: 6000 });
  await page.screenshot({ path: join(SHOTS, "04-upgrade.png") });
  await page.locator(".upgrade-card").nth(0).click();
  await page.waitForFunction(() => window.__gameDebug()?.wave === 2 && window.__gameDebug()?.phase === "playing");
  await page.evaluate(() => window.__gameTest.clearWave());
  await page.waitForFunction(() => window.__gameDebug()?.phase === "upgrade", null, { timeout: 6000 });
  await page.locator(".upgrade-card").nth(2).click();
  await page.waitForFunction(() => window.__gameDebug()?.wave === 3 && window.__gameDebug()?.phase === "playing");
  await page.evaluate(() => window.__gameTest.protect());

  let maxEnemies = 0, minFps = Infinity, maxCalls = 0, maxTriangles = 0;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(500);
    state = await debug(page);
    assert(state.phase === "playing", `run ended before busy-scene measurement: ${state.phase}`);
    maxEnemies = Math.max(maxEnemies, state.enemies);
    minFps = Math.min(minFps, state.fps);
    maxCalls = Math.max(maxCalls, state.drawCalls);
    maxTriangles = Math.max(maxTriangles, state.triangles);
  }
  await page.evaluate(() => window.__gameTest.fire(true));
  await page.waitForTimeout(1200);
  state = await debug(page);
  assert(state.phase === "playing", `fire test left playing state: ${JSON.stringify(state)}`);
  assert(state.projectiles > 0 || state.kills > 0, `auto-aim fire produced no projectiles or kills: ${JSON.stringify(state)}`);
  await page.screenshot({ path: join(SHOTS, "05-busy.png") });
  await page.evaluate(() => window.__gameTest.fire(false));
  busyMetrics = { maxEnemies, minFps, maxCalls, maxTriangles, gpu: state.gpu, sample: state };

  await page.evaluate(() => window.__gameTest.clearWave());
  await page.waitForFunction(() => window.__gameDebug()?.phase === "upgrade", null, { timeout: 6000 });
  await page.locator(".upgrade-card").nth(0).click();
  await page.waitForFunction(() => window.__gameDebug()?.wave === 4 && window.__gameDebug()?.phase === "playing");
  await page.waitForFunction(() => window.__gameDebug()?.bossActive === true, null, { timeout: 6000 });
  await page.evaluate(() => window.__gameTest.command("防守核心"));
  await page.waitForTimeout(1600);
  await page.waitForFunction(() => window.__gameDebug()?.bossAttack !== "none", null, { timeout: 8000 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, "09-boss.png") });
  state = await debug(page);
  assert(state.bossActive && state.bossMaxHp === 1500, `boss did not initialize correctly: ${JSON.stringify(state)}`);
  const spentBeforeNova = state.energySpent;
  await page.evaluate(() => window.__gameTest.command("打断蓄力"));
  await page.waitForFunction(() => Number(window.__gameDebug()?.bossStagger) > 0);
  await page.waitForTimeout(150);
  state = await debug(page);
  assert(state.bossAttack === "none" && state.energySpent === spentBeforeNova + 30, `NOVA interrupt or energy cost failed: ${JSON.stringify(state)}`);
  assert(state.traces.some((trace) => trace.action.tool === "disrupt" && trace.status === "completed"), "NOVA interrupt trace is missing");
  await page.screenshot({ path: join(SHOTS, "10-nova-disrupt.png") });

  await page.waitForFunction(() => Number(window.__gameDebug()?.bossStagger) === 0, null, { timeout: 6000 });
  await page.waitForFunction(() => window.__gameDebug()?.bossAttack !== "none", null, { timeout: 6000 });
  await page.evaluate(() => window.__gameTest.primePulse());
  const spentBeforePulse = (await debug(page)).energySpent;
  await page.evaluate(() => window.__gameTest.pulse());
  await page.waitForFunction(() => Number(window.__gameDebug()?.bossStagger) > 0);
  await page.waitForTimeout(150);
  state = await debug(page);
  assert(state.bossAttack === "none" && state.energySpent === spentBeforePulse + 25, `player pulse interrupt failed: ${JSON.stringify(state)}`);
  assert(state.traces.some((trace) => trace.action.tool === "disrupt" && trace.source === "SYSTEM"), "player pulse interrupt trace is missing");
  await page.screenshot({ path: join(SHOTS, "11-pulse-disrupt.png") });
  const exposedDamage = await page.evaluate(() => {
    const before = Number(window.__gameDebug()?.bossHp);
    window.__gameTest.damageBoss(450);
    return before - Number(window.__gameDebug()?.bossHp);
  });
  assert(Math.abs(exposedDamage - 742.5) < 0.01, `exposed damage multiplier is incorrect: ${exposedDamage}`);
  await page.waitForFunction(() => window.__gameDebug()?.bossPhase === 2);
  await page.waitForTimeout(3600);
  await page.screenshot({ path: join(SHOTS, "12-boss-phase2.png") });
  state = await debug(page);
  assert(state.phase === "playing" && state.bossPhase === 2, `boss phase transition failed: ${JSON.stringify(state)}`);

  await page.evaluate(() => window.__gameTest.victory());
  await page.waitForFunction(() => window.__gameDebug()?.phase === "victory");
  await page.screenshot({ path: join(SHOTS, "06-victory.png") });
  await page.getByRole("button", { name: /再次出击/ }).click();
  await page.waitForFunction(() => window.__gameDebug()?.phase === "playing" && window.__gameDebug()?.wave === 1);
  await page.evaluate(() => window.__gameTest.damageCore(9999));
  await page.waitForFunction(() => window.__gameDebug()?.phase === "gameover");
  await page.screenshot({ path: join(SHOTS, "07-gameover.png") });
  await page.getByRole("button", { name: /再次出击/ }).click();
  await page.getByLabel("暂停游戏").click();
  await page.getByRole("button", { name: /返回标题/ }).click();
  assert((await debug(page)).phase === "title", "return to title failed");
  await context.close();

  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const mobile = await mobileContext.newPage();
  attachErrors(mobile);
  await mobile.goto(url, { waitUntil: "networkidle" });
  await mobile.waitForFunction(() => window.__GAME_READY__ === true);
  await mobile.getByRole("button", { name: /启动指挥链/ }).click();
  await mobile.waitForFunction(() => window.__gameDebug()?.phase === "playing");
  await mobile.getByLabel("打开僚机指挥面板").click();
  await mobile.getByRole("button", { name: "跟随我", exact: true }).click();
  assert((await debug(mobile)).agentAction.tool === "follow", "mobile command panel failed");

  const stick = await mobile.locator(".virtual-stick").boundingBox();
  assert(stick, "mobile joystick is missing");
  const before = await mobile.evaluate(() => window.__gameProbe());
  await mobile.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2);
  await mobile.mouse.down();
  await mobile.mouse.move(stick.x + stick.width / 2, stick.y + stick.height / 2 - 35, { steps: 5 });
  await mobile.waitForTimeout(450);
  await mobile.mouse.up();
  const after = await mobile.evaluate(() => window.__gameProbe());
  assert(after.z < before.z - 0.1, `mobile joystick did not move forward: ${before.z} -> ${after.z}`);

  const fire = await mobile.locator(".mobile-fire").boundingBox();
  assert(fire, "mobile fire button is missing");
  await mobile.mouse.move(fire.x + fire.width / 2, fire.y + fire.height / 2);
  await mobile.mouse.down(); await mobile.waitForTimeout(650); await mobile.mouse.up();
  await mobile.screenshot({ path: join(SHOTS, "08-mobile.png") });
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!overflow, "mobile layout has horizontal overflow");
  for (let wave = 1; wave <= 3; wave++) {
    await mobile.evaluate(() => window.__gameTest.clearWave());
    await mobile.waitForFunction(() => window.__gameDebug()?.phase === "upgrade", null, { timeout: 6000 });
    await mobile.locator(".upgrade-card").nth(0).click();
    await mobile.waitForFunction((nextWave) => window.__gameDebug()?.wave === nextWave && window.__gameDebug()?.phase === "playing", wave + 1);
  }
  await mobile.waitForFunction(() => window.__gameDebug()?.bossActive === true, null, { timeout: 6000 });
  await mobile.waitForFunction(() => window.__gameDebug()?.bossAttack !== "none", null, { timeout: 8000 });
  await mobile.evaluate(() => window.__gameTest.command("打断蓄力"));
  await mobile.waitForFunction(() => Number(window.__gameDebug()?.bossStagger) > 0);
  await mobile.waitForTimeout(150);
  await mobile.screenshot({ path: join(SHOTS, "13-mobile-boss.png") });
  const bossOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert(!bossOverflow, "mobile boss HUD has horizontal overflow");
  await mobileContext.close();

  assert(errors.length === 0, `console errors: ${errors[0]}`);
  assert(notFound.length === 0, `HTTP errors: ${notFound[0]}`);
  console.log("FLOW METRICS:", JSON.stringify(busyMetrics));
  console.log("VERIFY FLOW OK: commands/fallback/pause/mute/quality/upgrades/busy/boss/NOVA interrupt/player pulse interrupt/exposed damage/phases/victory/gameover/restart/title/mobile/console/404 all passed");
} catch (error) {
  console.error("VERIFY FLOW FAIL:", error);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
