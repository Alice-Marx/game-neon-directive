export const INPUT_CONFIG = {
  MOUSE_SENS_X: 0.0026,
  MOUSE_SENS_Y: 0.0022,
  INVERT_X: false,
  INVERT_Y: false,
} as const;

export const GAME_CONFIG = {
  arenaRadius: 21,
  maxEnemies: 32,
  maxProjectiles: 120,
  maxPickups: 28,
  maxParticles: 400,
  player: {
    maxHp: 100,
    speed: 7.4,
    damage: 22,
    fireInterval: 0.22,
    projectileSpeed: 24,
    dashCooldown: 2.2,
    pulseCooldown: 5,
    pulseCost: 25,
  },
  core: { maxHp: 320, radius: 2.1 },
  companion: {
    speed: 6.8,
    damage: 15,
    fireInterval: 0.42,
    range: 10.5,
    repairAmount: 32,
    repairCost: 20,
    disruptCost: 30,
    disruptRange: 18,
    disruptStagger: 3.5,
    exposedDamage: 1.65,
  },
} as const;

export const WAVE_CONFIGS = [
  { name: "初次接触", hound: 8, sentry: 2, brute: 0, leviathan: 0, interval: 1.2 },
  { name: "交叉火力", hound: 10, sentry: 5, brute: 1, leviathan: 0, interval: 0.95 },
  { name: "围城协议", hound: 12, sentry: 7, brute: 3, leviathan: 0, interval: 0.72 },
  { name: "深渊回响", hound: 6, sentry: 4, brute: 0, leviathan: 1, interval: 1.05 },
] as const;

export const QUALITY = {
  PARTICLES_HIGH: 400,
  PARTICLES_LOW: 140,
  DEGRADE_FPS: 45,
} as const;

export const COLORS = {
  background: 0x05080f,
  cyan: 0x63f3df,
  cyanBright: 0xb6fff4,
  gold: 0xffc968,
  enemy: 0xff4f72,
  enemyDark: 0x8e274b,
  orange: 0xff8a56,
  floor: 0x0c1720,
} as const;
