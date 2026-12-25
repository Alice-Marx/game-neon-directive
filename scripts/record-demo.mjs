import { chromium } from "playwright";
import { createServer } from "node:http";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const DIST = join(ROOT, "dist");
const RECORDINGS = join(ROOT, ".recordings");
const OUTPUT = join(ROOT, "docs", "demo", "neon-directive-60s.webm");
const DEMO_URL = process.env.DEMO_URL || "https://alice-marx.github.io/game-neon-directive/";
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
await rm(RECORDINGS, { recursive: true, force: true });
await mkdir(RECORDINGS, { recursive: true });
await mkdir(join(ROOT, "docs", "demo"), { recursive: true });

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
await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const windowsChrome = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const executablePath = process.env.CHROMIUM_PATH || (existsSync(windowsChrome) ? windowsChrome : undefined);
const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-gpu-sandbox"] });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: RECORDINGS, size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
const video = page.video();
const errors = [];
page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
page.on("pageerror", (error) => errors.push(String(error)));
const started = Date.now();
const at = async (seconds, action) => {
  const delay = started + seconds * 1000 - Date.now();
  if (delay > 0) await page.waitForTimeout(delay);
  await action();
};
const debug = () => page.evaluate(() => window.__gameDebug());
const command = (text) => page.evaluate((value) => window.__gameTest.command(value), text);
const clearWave = async () => {
  await page.evaluate(() => window.__gameTest.clearWave());
  await page.waitForFunction(() => window.__gameDebug()?.phase === "upgrade", null, { timeout: 6000 });
};

try {
  const sourceUrl = process.env.DEMO_SOURCE_URL || `http://127.0.0.1:${server.address().port}/`;
  console.log(`DEMO SOURCE: ${sourceUrl}`);
  await page.goto(sourceUrl, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.__GAME_READY__ === true);
  await at(4, async () => {
    await page.getByRole("button", { name: /启动指挥链/ }).click();
    await page.evaluate(() => window.__gameTest.fire(true));
  });
  await at(5, () => command("攻击最近敌人"));
  await at(8, async () => {
    await page.keyboard.down("KeyA");
    await page.waitForTimeout(500);
    await page.keyboard.up("KeyA");
  });
  await at(10, () => command("打开星际之门"));
  await at(12, () => command("防守核心"));
  await at(14, clearWave);
  await at(16, () => page.locator(".upgrade-card").nth(0).click());
  await at(17, () => command("集火最强精英"));
  await at(22, clearWave);
  await at(24, () => page.locator(".upgrade-card").nth(2).click());
  await at(25, () => command("防守核心"));
  await at(27, () => page.keyboard.press("Space"));
  await at(29, clearWave);
  await at(31, async () => {
    await page.locator(".upgrade-card").nth(0).click();
    await command("防守核心");
  });
  await page.waitForFunction(() => window.__gameDebug()?.bossActive === true, null, { timeout: 6000 });
  await at(34, async () => {
    await page.waitForFunction(() => window.__gameDebug()?.bossAttack !== "none", null, { timeout: 6000 });
    await command("打断蓄力");
    await page.waitForFunction(() => Number(window.__gameDebug()?.bossStagger) > 0);
  });
  await at(38, () => page.evaluate(() => window.__gameTest.damageBoss(450)));
  await at(40, () => command("集火最强精英"));
  await at(43, () => page.evaluate(() => window.__gameTest.damageBoss(9999)));
  await at(44.5, async () => {
    await page.evaluate(() => { window.__gameTest.fire(false); window.__gameTest.clearWave(); });
    await page.waitForFunction(() => window.__gameDebug()?.phase === "victory", null, { timeout: 6000 });
  });
  await at(54, () => page.evaluate((url) => {
    const card = document.createElement("section");
    card.id = "demo-end-card";
    card.innerHTML = `<div class="demo-mark">N//D</div><div class="demo-kicker">THREE.JS × TYPESCRIPT × AGENT</div><h1>霓光指令</h1><p>自然语言指挥 · 四波防守 · 首领蓄力打断</p><div class="demo-url">${url}</div><small>公开源码 · Alice-Marx / game-neon-directive</small>`;
    Object.assign(card.style, { position: "fixed", inset: "0", zIndex: "9999", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: "radial-gradient(circle at 50% 42%, rgba(13,48,55,.97), rgba(3,8,14,.995) 65%)", color: "#e8f7f4", fontFamily: "Inter, Microsoft YaHei, sans-serif", textAlign: "center" });
    const style = document.createElement("style");
    style.textContent = `#demo-end-card .demo-mark{display:grid;place-items:center;width:64px;height:64px;border:1px solid #63f3df;color:#63f3df;font:700 15px Consolas}#demo-end-card .demo-kicker{margin-top:28px;color:#6ea5a4;font:10px Consolas;letter-spacing:.22em}#demo-end-card h1{margin:14px 0 8px;font-size:64px;letter-spacing:.08em}#demo-end-card p{color:#94b6b3;font-size:15px;letter-spacing:.08em}#demo-end-card .demo-url{margin-top:28px;padding:14px 24px;border:1px solid rgba(99,243,223,.35);color:#b6fff4;background:rgba(99,243,223,.06);font:17px Consolas}#demo-end-card small{margin-top:20px;color:#658582;font:11px Consolas;letter-spacing:.08em}`;
    document.head.appendChild(style);
    document.body.appendChild(card);
  }, DEMO_URL));
  await at(60, async () => {});
  const final = await debug();
  if (final.phase !== "victory") throw new Error(`demo did not end on victory: ${JSON.stringify(final)}`);
  if (errors.length) throw new Error(`browser errors: ${errors[0]}`);
  console.log("DEMO RUNTIME:", JSON.stringify({ phase: final.phase, kills: final.kills, commands: final.commands, fallbacks: final.fallbacks, gpu: final.gpu }));
} catch (error) {
  console.error("RECORD DEMO FAIL:", error);
  process.exitCode = 1;
} finally {
  await context.close();
  if (video) {
    const recorded = await video.path();
    if (process.exitCode !== 1) {
      await copyFile(recorded, OUTPUT);
      console.log(`DEMO VIDEO: ${OUTPUT}`);
    }
  }
  await browser.close();
  server.close();
  await rm(RECORDINGS, { recursive: true, force: true });
}
