import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import {
  Activity, Bot, CheckCircle2, ChevronRight, Command, Cpu, Crosshair, Gamepad2,
  Gauge, HeartPulse, Home as HomeIcon, MousePointer2, PackageSearch, Pause,
  Play, RotateCcw, Send, Shield, Sparkles, Target, Timer, Trophy,
  Volume2, VolumeX, X, XCircle, Zap, Waves,
} from "lucide-react";
import { gameControls, startGame, stopGame } from "@/game/boot";
import type { UISnapshot } from "@/game/types";

const INITIAL_UI: UISnapshot = {
  phase: "title", hp: 100, maxHp: 100, coreHp: 320, maxCoreHp: 320,
  energy: 30, score: 0, bestScore: 0, wave: 0, waveName: "待连接", totalWaves: 4,
  enemies: 0, kills: 0, elapsed: 0, boss: null,
  agentAction: { tool: "defend", target: "core" }, agentText: "防守反应堆",
  agentReason: "等待指挥链同步", agentConfidence: 1, traces: [], fps: 60,
  drawCalls: 0, triangles: 0, quality: "auto", effectiveQuality: "high", muted: false,
  dashReady: 1, pulseReady: 1, pulseCost: 25, upgrades: [], gpu: "WebGL",
};

const QUICK_COMMANDS = ["跟随我", "攻击最近敌人", "防守核心", "治疗我", "收集能量", "打断蓄力"];
const COMMAND_ICONS = [Crosshair, Target, Shield, HeartPulse, PackageSearch, Zap];

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = Math.floor(seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function Meter({ value, max, tone }: { value: number; max: number; tone: "cyan" | "gold" }) {
  return <div className={`meter meter-${tone}`}><span style={{ width: `${Math.max(0, Math.min(100, value / max * 100))}%` }} /></div>;
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stickRef = useRef<HTMLDivElement>(null);
  const stickPointer = useRef<number | null>(null);
  const [ui, setUI] = useState<UISnapshot>(INITIAL_UI);
  const [command, setCommand] = useState("");
  const [commandOpen, setCommandOpen] = useState(false);
  const [stick, setStick] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    startGame(canvas, setUI);
    return () => stopGame();
  }, []);

  const submitCommand = (event?: FormEvent) => {
    event?.preventDefault();
    if (!command.trim()) return;
    gameControls.command(command);
    setCommand("");
  };
  const quickCommand = (text: string) => {
    gameControls.command(text);
    if (window.innerWidth < 760) setCommandOpen(false);
  };
  const updateStick = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = stickRef.current?.getBoundingClientRect();
    if (!rect) return;
    const radius = rect.width * 0.32;
    let dx = event.clientX - (rect.left + rect.width / 2);
    let dy = event.clientY - (rect.top + rect.height / 2);
    const length = Math.hypot(dx, dy);
    if (length > radius) { dx = dx / length * radius; dy = dy / length * radius; }
    setStick({ x: dx, y: dy });
    gameControls.move(dx / radius, -dy / radius);
  };
  const releaseStick = () => {
    stickPointer.current = null;
    setStick({ x: 0, y: 0 });
    gameControls.move(0, 0);
  };

  const inRun = ui.phase !== "title";
  const overlay = ui.phase === "paused" || ui.phase === "upgrade" || ui.phase === "victory" || ui.phase === "gameover";

  return (
    <div id="game-root" className={`phase-${ui.phase}`}>
      <canvas id="game-canvas" ref={canvasRef} aria-label="霓光指令三维游戏画面" />
      <div className="screen-vignette" />
      <div className="scanlines" />

      {ui.phase === "title" && (
        <main className="title-screen">
          <section className="hero">
            <div className="eyebrow"><span className="live-dot" /> TACTICAL AGENT PROTOTYPE <b>// 01</b></div>
            <h1>霓光<br /><span>指令</span></h1>
            <p className="hero-en">NEON DIRECTIVE</p>
            <p className="hero-copy">守住最后的反应堆。你的每一句话，<br />都会成为 NOVA 僚机的下一步行动。</p>
            <button className="primary-button start-button" onClick={gameControls.start}>
              <Play size={19} fill="currentColor" /> 启动指挥链 <ChevronRight size={18} />
            </button>
            <div className="start-hint"><kbd>SPACE</kbd> 快速开始 · 单局约 5–8 分钟</div>
            <div className="hero-tags">
              <span><Bot size={14} /> Agent 僚机</span>
              <span><Gamepad2 size={14} /> 四波防守 + 首领</span>
              <span><Zap size={14} /> 离线可玩</span>
            </div>
          </section>

          <aside className="title-console glass-panel">
            <div className="console-top"><span>NOVA / DECISION LOOP</span><span className="status-online">ONLINE</span></div>
            <div className="loop-diagram">
              {[
                ["01", "观察", "生命 / 威胁 / 能量"],
                ["02", "规划", "语义解析 + Utility AI"],
                ["03", "工具", "白名单 + 参数校验"],
                ["04", "反思", "失效回退 + 自主接管"],
              ].map(([n, title, text], index) => (
                <div className="loop-row" key={n}>
                  <span className="loop-index">{n}</span>
                  <div><strong>{title}</strong><small>{text}</small></div>
                  {index < 3 && <i />}
                </div>
              ))}
            </div>
            <div className="code-card">
              <div><span>COMMAND</span><b>“拦截核心威胁”</b></div>
              <pre>{`{\n  "tool": "engage",\n  "target": "core_threat"\n}`}</pre>
            </div>
            <div className="best-row"><Trophy size={15} /> 本地最高分 <strong>{ui.bestScore.toString().padStart(6, "0")}</strong></div>
          </aside>

          <footer className="title-footer">
            <span><kbd>WASD</kbd> 移动</span><span><MousePointer2 size={14} /> 瞄准 / 射击</span>
            <span><kbd>SPACE</kbd> 冲刺</span><span><kbd>Q</kbd> 能量脉冲</span>
            <span className="title-version">THREE.JS × TYPESCRIPT · V1.0</span>
          </footer>
        </main>
      )}

      {inRun && (
        <div id="ui-overlay" className={overlay ? "has-overlay" : ""}>
          <header className="hud-top">
            <div className="mini-brand"><span className="brand-mark">N//D</span><div><strong>霓光指令</strong><small>TACTICAL LINK</small></div></div>
            <div className="wave-status">
              <small>WAVE {Math.max(1, ui.wave)} / {ui.totalWaves}</small>
              <strong>{ui.waveName}</strong>
              <span><i /> 剩余威胁 {ui.enemies}</span>
            </div>
            <div className="hud-actions">
              <button className="icon-button" onClick={gameControls.mute} aria-label={ui.muted ? "开启声音" : "静音"} title={ui.muted ? "开启声音" : "静音"}>
                {ui.muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
              </button>
              <button className="quality-button" onClick={gameControls.quality} title={`画质：${ui.quality}，点击切换；当前 ${ui.effectiveQuality}`}>
                <Gauge size={16} /><span>{ui.quality.toUpperCase()}</span>
              </button>
              <button className="icon-button" onClick={gameControls.pause} aria-label="暂停游戏" title="暂停 (Esc)"><Pause size={18} /></button>
            </div>
          </header>

          {ui.boss && (
            <section className={`boss-panel ${ui.boss.telegraph ? "is-telegraph" : ""} ${ui.boss.phase === 2 ? "is-enraged" : ""} ${ui.boss.staggered ? "is-staggered" : ""}`}>
              <div className="boss-heading">
                {ui.boss.staggered ? <Zap size={19} /> : <Waves size={19} />}
                <div><small>{ui.boss.staggered ? "CORE BREACH // DAMAGE WINDOW" : "ABYSSAL SIGNAL // BOSS"}</small><strong>{ui.boss.name}<span>PHASE 0{ui.boss.phase}</span></strong></div>
                <b>{Math.ceil(ui.boss.hp / ui.boss.maxHp * 100)}%</b>
              </div>
              <div className="boss-meter" role="progressbar" aria-label="首领生命" aria-valuemin={0} aria-valuemax={ui.boss.maxHp} aria-valuenow={ui.boss.hp}>
                <span style={{ width: `${Math.max(0, ui.boss.hp / ui.boss.maxHp * 100)}%` }} />
              </div>
              <p>{ui.boss.attack}</p>
            </section>
          )}

          <section className="vitals-panel glass-panel">
            <div className="panel-kicker">DEFENSE STATUS</div>
            <div className="vital-row"><div><span><Crosshair size={14} /> 机体完整度</span><b>{ui.hp}<small> / {ui.maxHp}</small></b></div><Meter value={ui.hp} max={ui.maxHp} tone="cyan" /></div>
            <div className="vital-row"><div><span><Shield size={14} /> 反应堆</span><b>{ui.coreHp}<small> / {ui.maxCoreHp}</small></b></div><Meter value={ui.coreHp} max={ui.maxCoreHp} tone="gold" /></div>
            <div className="resource-row"><span><Zap size={15} /> 可用能量</span><strong>{ui.energy}</strong><small>脉冲消耗 {ui.pulseCost}</small></div>
          </section>

          <section className="score-panel">
            <small>SCORE</small><strong>{ui.score.toString().padStart(6, "0")}</strong>
            <div><span>击破 {ui.kills}</span><span>{formatTime(ui.elapsed)}</span></div>
          </section>

          <button className="mobile-agent-toggle" onClick={() => setCommandOpen(!commandOpen)} aria-label="打开僚机指挥面板"><Command size={20} /></button>

          <aside className={`agent-panel glass-panel ${commandOpen ? "mobile-open" : ""}`}>
            <div className="agent-header">
              <div className="agent-avatar"><Bot size={21} /></div>
              <div><strong>NOVA <span>// AGENT</span></strong><small><i /> 指挥链已连接</small></div>
              <button className="agent-close" onClick={() => setCommandOpen(false)} aria-label="关闭指挥面板"><X size={18} /></button>
              <span className="confidence">{Math.round(ui.agentConfidence * 100)}%</span>
            </div>
            <div className="agent-current">
              <small>CURRENT ACTION</small>
              <strong>{ui.agentText}</strong>
              <p>{ui.agentReason}</p>
              <code>{`{ tool: "${ui.agentAction.tool}", target: "${ui.agentAction.target}" }`}</code>
            </div>
            <div className="trace-heading"><span>DECISION TRACE</span><b>LIVE</b></div>
            <div className="trace-list">
              {ui.traces.slice(0, 3).map((trace) => (
                <div className={`trace-item trace-${trace.status}`} key={trace.id}>
                  <div><span>{trace.source}</span><time>{formatTime(trace.time)}</time></div>
                  <strong>{trace.input ?? `${trace.action.tool} → ${trace.action.target}`}</strong>
                  <p>{trace.status === "fallback" ? <XCircle size={11} /> : <CheckCircle2 size={11} />}{trace.reason}</p>
                </div>
              ))}
            </div>
          </aside>

          {ui.phase === "playing" && (
            <>
              <section className={`command-deck glass-panel ${commandOpen ? "mobile-open" : ""}`}>
                <div className="quick-commands">
                  {QUICK_COMMANDS.map((text, index) => {
                    const Icon = COMMAND_ICONS[index];
                    return <button key={text} onClick={() => quickCommand(text)}><Icon size={13} />{text}</button>;
                  })}
                </div>
                <form onSubmit={submitCommand}>
                  <span className="prompt-mark">›_</span>
                  <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="向 NOVA 下达自然语言指令…" aria-label="僚机自然语言指令" maxLength={60} />
                  <button type="submit" className="send-button" disabled={!command.trim()} aria-label="发送指令"><Send size={17} /></button>
                </form>
              </section>
              <div className="control-hint"><span><kbd>WASD</kbd> 移动</span><span><kbd>LMB</kbd> 射击</span><span><kbd>SPACE</kbd> 冲刺</span><span><kbd>Q</kbd> 脉冲</span></div>
              <div className="performance" title={ui.gpu}><Activity size={12} /><span>{ui.fps} FPS</span><i />{ui.drawCalls} CALLS<i />{(ui.triangles / 1000).toFixed(0)}K TRI</div>
              <div className="ability-dock">
                <div><kbd>SPACE</kbd><span>相位冲刺</span><i style={{ transform: `scaleX(${ui.dashReady})` }} /></div>
                <div><kbd>Q</kbd><span>能量脉冲</span><i style={{ transform: `scaleX(${ui.pulseReady})` }} /></div>
              </div>
            </>
          )}

          <div className="mobile-controls">
            <div
              ref={stickRef} className="virtual-stick"
              onPointerDown={(e) => { e.preventDefault(); stickPointer.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); updateStick(e); }}
              onPointerMove={(e) => { if (stickPointer.current === e.pointerId) updateStick(e); }}
              onPointerUp={releaseStick} onPointerCancel={releaseStick}
            ><div className="stick-ring" /><div className="stick-knob" style={{ transform: `translate(${stick.x}px, ${stick.y}px)` }} /></div>
            <div className="mobile-action-buttons">
              <button className="mobile-small-action" onPointerDown={(e) => { e.preventDefault(); gameControls.pulse(); }}><Zap size={19} /><small>脉冲</small></button>
              <button className="mobile-small-action" onPointerDown={(e) => { e.preventDefault(); gameControls.dash(); }}><Sparkles size={19} /><small>冲刺</small></button>
              <button
                className="mobile-fire" onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); gameControls.fire(true); }}
                onPointerUp={() => gameControls.fire(false)} onPointerCancel={() => gameControls.fire(false)}
              ><Crosshair size={28} /><small>射击</small></button>
            </div>
          </div>
        </div>
      )}

      {ui.phase === "paused" && (
        <div className="modal-backdrop"><section className="modal glass-panel compact-modal">
          <div className="modal-icon"><Pause size={26} /></div><div className="eyebrow">TACTICAL LINK SUSPENDED</div>
          <h2>战术暂停</h2><p>战场与 NOVA 决策已冻结。</p>
          <button className="primary-button" onClick={gameControls.pause}><Play size={17} /> 继续战斗</button>
          <button className="secondary-button" onClick={gameControls.title}><HomeIcon size={16} /> 返回标题</button>
          <small className="modal-shortcut">按 ESC 或 SPACE 继续</small>
        </section></div>
      )}

      {ui.phase === "upgrade" && (
        <div className="modal-backdrop upgrade-backdrop"><section className="upgrade-modal">
          <div className="eyebrow"><Sparkles size={14} /> WAVE CLEARED · SYSTEM UPLINK</div>
          <h2>选择一项协议升级</h2><p>第 {ui.wave} 波已清除 · 核心自动修复 12 点</p>
          <div className="upgrade-grid">
            {ui.upgrades.map((upgrade, index) => (
              <button className="upgrade-card" key={upgrade.id} onClick={() => gameControls.upgrade(upgrade.id)}>
                <span className="upgrade-number">0{index + 1}</span><small>{upgrade.tag}</small>
                <div className="upgrade-icon">{index === 0 ? <Crosshair /> : index === 1 ? <Cpu /> : <Bot />}</div>
                <h3>{upgrade.title}</h3><p>{upgrade.description}</p>
                <span className="upgrade-select">安装协议 <ChevronRight size={15} /></span>
              </button>
            ))}
          </div><small className="modal-shortcut">按 1 / 2 / 3 快速选择</small>
        </section></div>
      )}

      {(ui.phase === "victory" || ui.phase === "gameover") && (
        <div className="modal-backdrop"><section className={`modal glass-panel result-modal ${ui.phase === "victory" ? "victory" : "defeat"}`}>
          <div className="modal-icon">{ui.phase === "victory" ? <Trophy size={28} /> : <Shield size={28} />}</div>
          <div className="eyebrow">{ui.phase === "victory" ? "ALL WAVES NEUTRALIZED" : "TACTICAL LINK TERMINATED"}</div>
          <h2>{ui.phase === "victory" ? "黎明仍在运转" : "指挥链已中断"}</h2>
          <p>{ui.phase === "victory" ? "NOVA 与你的指令守住了反应堆。" : ui.hp <= 0 ? "机体损毁。调整走位，再试一次。" : "反应堆停机。优先拦截核心威胁。"}</p>
          <div className="result-score"><small>FINAL SCORE</small><strong>{ui.score.toString().padStart(6, "0")}</strong><span>最高 {ui.bestScore.toString().padStart(6, "0")}</span></div>
          <div className="result-stats"><div><Crosshair /><b>{ui.kills}</b><span>击破</span></div><div><Timer /><b>{formatTime(ui.elapsed)}</b><span>坚守</span></div><div><Shield /><b>{ui.coreHp}</b><span>核心余量</span></div></div>
          <button className="primary-button" onClick={gameControls.start}><RotateCcw size={17} /> 再次出击</button>
          <button className="secondary-button" onClick={gameControls.title}><HomeIcon size={16} /> 返回标题</button>
          <small className="modal-shortcut">按 SPACE 快速重开</small>
        </section></div>
      )}
    </div>
  );
}
