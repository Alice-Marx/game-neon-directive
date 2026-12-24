import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { COLORS, GAME_CONFIG, QUALITY } from "./config";
import { createCompanionModel, createCoreModel, createEnemyModel, createPlayerModel } from "./models";
import { animateLeviathan } from "./leviathan";
import type { EnemyKind, GamePhase } from "./types";

export interface RenderShot { active: boolean; x: number; z: number; friendly: boolean }
export interface RenderPickup { active: boolean; x: number; z: number }

function mulberry32(seed: number): () => number {
  return () => {
    let t = seed += 0x6d2b79f5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function standard(color: number, emissive = 0x000000, emissiveIntensity = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity, roughness: 0.42, metalness: 0.72 });
}

export class GameScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(48, 1, 0.1, 160);
  readonly renderer: THREE.WebGLRenderer;
  readonly player: THREE.Group;
  readonly companion: THREE.Group;
  readonly gpu: string;
  effectiveQuality: "high" | "low" = "high";

  private core = new THREE.Group();
  private coreCrystal!: THREE.Mesh;
  private coreRings: THREE.Mesh[] = [];
  private coreOrbit!: THREE.Group;
  private coreLight!: THREE.PointLight;
  private environmentTarget: THREE.WebGLRenderTarget;
  private engineParts: THREE.Object3D[] = [];
  private sun!: THREE.DirectionalLight;
  private enemyPools: Record<EnemyKind, THREE.Group[]> = { hound: [], sentry: [], brute: [], leviathan: [] };
  private friendlyShots: THREE.InstancedMesh;
  private hostileShots: THREE.InstancedMesh;
  private pickupMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private particles: THREE.Points;
  private particlePositions = new Float32Array(GAME_CONFIG.maxParticles * 3);
  private particleColors = new Float32Array(GAME_CONFIG.maxParticles * 3);
  private particleVelocity = new Float32Array(GAME_CONFIG.maxParticles * 3);
  private particleLife = new Float32Array(GAME_CONFIG.maxParticles);
  private particleCursor = 0;
  private particleLimit: number = QUALITY.PARTICLES_HIGH;
  private rng = mulberry32(90210);
  private targetRing: THREE.Mesh;
  private bossTelegraph = new THREE.Group();
  private telegraphRing!: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  private telegraphFill!: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private time = 0;
  private shake = 0;
  private cameraLook = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environmentTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.7;
    pmrem.dispose();
    this.scene.background = new THREE.Color(COLORS.background);
    this.scene.fog = new THREE.FogExp2(COLORS.background, 0.018);
    this.camera.position.set(0, 14.5, 19.5);
    this.cameraLook.set(0, 1.05, 0);
    this.camera.lookAt(this.cameraLook);
    const gl = this.renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    this.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));

    this.buildArena();
    this.core = this.buildCore();
    this.scene.add(this.core);
    this.player = this.buildPlayer();
    this.companion = this.buildCompanion();
    this.scene.add(this.player, this.companion);
    this.player.position.set(0, 0.75, 6);
    this.companion.position.set(-2, 1.1, 7);
    this.buildEnemyPools();
    this.scene.traverse((object) => {
      if (object.userData.engine) {
        object.userData.enginePhase = this.engineParts.length * 0.73;
        this.engineParts.push(object);
      }
    });

    const shotGeo = new THREE.SphereGeometry(0.13, 6, 5);
    this.friendlyShots = new THREE.InstancedMesh(shotGeo, new THREE.MeshBasicMaterial({ color: COLORS.cyanBright }), GAME_CONFIG.maxProjectiles);
    this.hostileShots = new THREE.InstancedMesh(shotGeo, new THREE.MeshBasicMaterial({ color: COLORS.enemy }), GAME_CONFIG.maxProjectiles);
    this.friendlyShots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.hostileShots.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.friendlyShots.frustumCulled = false;
    this.hostileShots.frustumCulled = false;
    this.scene.add(this.friendlyShots, this.hostileShots);

    this.pickupMesh = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.32, 0),
      standard(COLORS.gold, COLORS.gold, 1.8),
      GAME_CONFIG.maxPickups,
    );
    this.pickupMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pickupMesh.frustumCulled = false;
    this.scene.add(this.pickupMesh);

    for (let i = 0; i < GAME_CONFIG.maxParticles; i++) this.particlePositions[i * 3 + 1] = -100;
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute("position", new THREE.BufferAttribute(this.particlePositions, 3).setUsage(THREE.DynamicDrawUsage));
    particleGeo.setAttribute("color", new THREE.BufferAttribute(this.particleColors, 3).setUsage(THREE.DynamicDrawUsage));
    this.particles = new THREE.Points(particleGeo, new THREE.PointsMaterial({
      size: 0.2, vertexColors: true, transparent: true, opacity: 0.9,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);

    this.targetRing = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1, 32),
      new THREE.MeshBasicMaterial({ color: COLORS.gold, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.position.y = 0.06;
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);

    const telegraphMaterial = new THREE.MeshBasicMaterial({ color: COLORS.enemy, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false });
    const fillMaterial = new THREE.MeshBasicMaterial({ color: COLORS.enemy, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false });
    this.telegraphRing = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 64), telegraphMaterial);
    this.telegraphFill = new THREE.Mesh(new THREE.CircleGeometry(0.85, 64), fillMaterial);
    const inner = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.4, 48), telegraphMaterial);
    inner.name = "telegraphInner";
    this.bossTelegraph.add(this.telegraphFill, this.telegraphRing, inner);
    this.bossTelegraph.rotation.x = -Math.PI / 2;
    this.bossTelegraph.position.y = 0.075;
    this.bossTelegraph.visible = false;
    this.scene.add(this.bossTelegraph);
    this.resize();
  }

  private buildArena(): void {
    const hemi = new THREE.HemisphereLight(0x8ddfd8, 0x071018, 1.45);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xd8fff6, 2.1);
    this.sun.position.set(-8, 18, 10);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.camera.left = -24; this.sun.shadow.camera.right = 24;
    this.sun.shadow.camera.top = 24; this.sun.shadow.camera.bottom = -24;
    this.sun.shadow.camera.near = 1; this.sun.shadow.camera.far = 55;
    this.scene.add(this.sun);

    const platform = new THREE.Mesh(new THREE.CylinderGeometry(23, 24, 0.7, 64), standard(COLORS.floor, 0x07131b, 0.4));
    platform.position.y = -0.38;
    platform.receiveShadow = true;
    this.scene.add(platform);
    const grid = new THREE.GridHelper(42, 28, 0x24535b, 0x15333c);
    grid.position.y = 0.005;
    const gridMat = grid.material as THREE.Material;
    gridMat.transparent = true; gridMat.opacity = 0.42;
    this.scene.add(grid);
    for (const radius of [6, 12, 18, 22]) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius - 0.035, radius + 0.035, 96),
        new THREE.MeshBasicMaterial({ color: radius === 22 ? COLORS.cyan : 0x27606a, transparent: true, opacity: radius === 22 ? 0.6 : 0.34, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.025;
      this.scene.add(ring);
    }

    const pillarGeo = new THREE.BoxGeometry(0.65, 1, 0.65);
    const pillars = new THREE.InstancedMesh(pillarGeo, standard(0x132c35, 0x0d3d43, 0.65), 48);
    for (let i = 0; i < 48; i++) {
      const angle = (i / 48) * Math.PI * 2 + this.rng() * 0.05;
      const radius = 24.5 + this.rng() * 6;
      const height = 1.4 + this.rng() * 5;
      this.dummy.position.set(Math.cos(angle) * radius, height / 2 - 0.2, Math.sin(angle) * radius);
      this.dummy.scale.set(1, height, 1);
      this.dummy.rotation.y = -angle;
      this.dummy.updateMatrix(); pillars.setMatrixAt(i, this.dummy.matrix);
    }
    this.scene.add(pillars);

    const starCount = 320;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const a = this.rng() * Math.PI * 2, r = 32 + this.rng() * 65;
      starPositions[i * 3] = Math.cos(a) * r;
      starPositions[i * 3 + 1] = 5 + this.rng() * 42;
      starPositions[i * 3 + 2] = Math.sin(a) * r;
    }
    const starsGeo = new THREE.BufferGeometry();
    starsGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
    this.scene.add(new THREE.Points(starsGeo, new THREE.PointsMaterial({ color: 0x79b7bd, size: 0.12, transparent: true, opacity: 0.6 })));
  }

  private buildCore(): THREE.Group {
    const model = createCoreModel();
    this.coreCrystal = model.crystal;
    this.coreRings = model.rings;
    this.coreOrbit = model.orbit;
    this.coreLight = new THREE.PointLight(COLORS.cyan, 10, 16, 2);
    this.coreLight.position.y = 2.5;
    model.group.add(this.coreLight);
    return model.group;
  }

  private buildPlayer(): THREE.Group {
    return createPlayerModel();
  }

  private buildCompanion(): THREE.Group {
    return createCompanionModel();
  }

  private makeEnemy(kind: EnemyKind): THREE.Group {
    const g = createEnemyModel(kind);
    g.userData.baseY = kind === "leviathan" ? 1.5 : kind === "hound" ? 0.72 : kind === "sentry" ? 1.12 : 1.04;
    const hpHeight = kind === "brute" ? 1.12 : 1.35;
    if (kind !== "leviathan") {
      const hpBack = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.1), new THREE.MeshBasicMaterial({ color: 0x341522, side: THREE.DoubleSide }));
      hpBack.rotation.x = -Math.PI / 2; hpBack.position.y = hpHeight; g.add(hpBack);
      const hp = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.065), new THREE.MeshBasicMaterial({ color: 0xff8ba0, side: THREE.DoubleSide }));
      hp.rotation.x = -Math.PI / 2; hp.position.set(0, hpHeight + 0.01, 0); hp.name = "hp"; g.add(hp);
    }
    g.visible = false; g.userData.active = false;
    this.scene.add(g);
    return g;
  }

  private buildEnemyPools(): void {
    for (let i = 0; i < 16; i++) this.enemyPools.hound.push(this.makeEnemy("hound"));
    for (let i = 0; i < 10; i++) this.enemyPools.sentry.push(this.makeEnemy("sentry"));
    for (let i = 0; i < 6; i++) this.enemyPools.brute.push(this.makeEnemy("brute"));
    this.enemyPools.leviathan.push(this.makeEnemy("leviathan"));
  }

  acquireEnemy(kind: EnemyKind): THREE.Group | null {
    const group = this.enemyPools[kind].find((item) => !item.userData.active);
    if (!group) return null;
    group.userData.active = true; group.visible = true; group.scale.setScalar(1);
    return group;
  }

  releaseEnemy(group: THREE.Group): void { group.visible = false; group.userData.active = false; }

  syncEnemy(group: THREE.Group, x: number, z: number, angle: number, hpRatio: number, flash: number, bossPhase = 0, bossStaggered = false): void {
    const isBoss = Boolean(group.userData.leviathan);
    group.position.set(x, group.userData.baseY + Math.sin(this.time * (isBoss ? 2.2 : 4) + x) * (isBoss ? 0.14 : 0.07) - (bossStaggered ? 0.26 : 0), z);
    group.rotation.y = angle;
    if (isBoss) animateLeviathan(group, this.time, bossPhase, bossStaggered);
    const hp = group.getObjectByName("hp");
    if (hp) { hp.scale.x = Math.max(0.001, hpRatio); hp.position.x = -(1 - hpRatio) * 0.72; }
    const spin = group.getObjectByName("spin");
    if (spin) spin.rotation.y += 0.035;
    const s = flash > 0 ? 1.12 : 1;
    group.scale.setScalar(s);
  }

  syncPickups(pickups: RenderPickup[]): void {
    let count = 0;
    for (const item of pickups) {
      if (!item.active) continue;
      this.dummy.position.set(item.x, 0.55 + Math.sin(this.time * 4 + count) * 0.16, item.z);
      this.dummy.rotation.set(this.time * 0.8, this.time * 1.6 + count, 0);
      this.dummy.scale.setScalar(1); this.dummy.updateMatrix();
      this.pickupMesh.setMatrixAt(count++, this.dummy.matrix);
    }
    this.pickupMesh.count = count;
    this.pickupMesh.instanceMatrix.needsUpdate = true;
  }

  syncShots(shots: RenderShot[]): void {
    let friendly = 0, hostile = 0;
    for (const shot of shots) {
      if (!shot.active) continue;
      this.dummy.position.set(shot.x, 0.72, shot.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.setScalar(shot.friendly ? 1 : 1.35);
      this.dummy.updateMatrix();
      if (shot.friendly) this.friendlyShots.setMatrixAt(friendly++, this.dummy.matrix);
      else this.hostileShots.setMatrixAt(hostile++, this.dummy.matrix);
    }
    this.friendlyShots.count = friendly; this.hostileShots.count = hostile;
    this.friendlyShots.instanceMatrix.needsUpdate = true; this.hostileShots.instanceMatrix.needsUpdate = true;
  }

  burst(x: number, z: number, color: number, amount = 16, force = 4): void {
    const c = new THREE.Color(color);
    const count = Math.min(amount, this.particleLimit);
    for (let n = 0; n < count; n++) {
      const i = this.particleCursor++ % this.particleLimit;
      const p = i * 3, a = this.rng() * Math.PI * 2, f = force * (0.35 + this.rng() * 0.65);
      this.particlePositions[p] = x; this.particlePositions[p + 1] = 0.65; this.particlePositions[p + 2] = z;
      this.particleVelocity[p] = Math.cos(a) * f;
      this.particleVelocity[p + 1] = 1 + this.rng() * 3;
      this.particleVelocity[p + 2] = Math.sin(a) * f;
      this.particleColors[p] = c.r; this.particleColors[p + 1] = c.g; this.particleColors[p + 2] = c.b;
      this.particleLife[i] = 0.35 + this.rng() * 0.55;
    }
  }

  setTarget(x: number, z: number, visible: boolean): void {
    this.targetRing.visible = visible;
    if (visible) this.targetRing.position.set(x, 0.055, z);
  }

  setBossTelegraph(x: number, z: number, radius: number, visible: boolean, progress: number, kind: "dive" | "barrage"): void {
    this.bossTelegraph.visible = visible;
    if (!visible) return;
    this.bossTelegraph.position.set(x, 0.075, z);
    this.bossTelegraph.scale.setScalar(radius * (1 + Math.sin(this.time * 14) * 0.025));
    this.bossTelegraph.userData.progress = progress;
    const color = kind === "dive" ? COLORS.enemy : 0xf080d7;
    this.telegraphRing.material.color.setHex(color);
    this.telegraphFill.material.color.setHex(color);
  }

  impact(strength = 0.3): void { this.shake = Math.max(this.shake, strength); }

  update(dt: number, phase: GamePhase, playerX: number, playerZ: number, playerAngle: number, companionX: number, companionZ: number, companionAngle: number, coreRatio: number, bossFocus: { x: number; z: number } | null = null): void {
    this.time += dt;
    this.player.position.set(playerX, 0.76 + Math.sin(this.time * 5) * 0.055, playerZ);
    this.player.rotation.y = playerAngle;
    this.companion.position.set(companionX, 1.12 + Math.sin(this.time * 4 + 1) * 0.12, companionZ);
    this.companion.rotation.y = companionAngle;
    const companionRing = this.companion.getObjectByName("companionRing");
    if (companionRing) companionRing.rotation.z += dt * 1.7;
    this.coreCrystal.rotation.y += dt * 0.65;
    this.coreCrystal.rotation.x = Math.sin(this.time * 0.7) * 0.14;
    this.coreCrystal.position.y = 2.22 + Math.sin(this.time * 1.8) * 0.12;
    this.coreRings[0].rotation.z += dt * 0.7;
    this.coreRings[1].rotation.z -= dt * 0.5;
    this.coreRings[2].rotation.y += dt * 0.24;
    this.coreOrbit.rotation.y -= dt * 0.32;
    this.coreLight.intensity = 6 + coreRatio * 7 + Math.sin(this.time * 3) * 0.8;
    for (const part of this.engineParts) {
      part.scale.z = 0.92 + Math.sin(this.time * 13 + part.userData.enginePhase) * 0.13;
    }
    this.targetRing.rotation.z += dt * 1.2;
    this.targetRing.scale.setScalar(1 + Math.sin(this.time * 5) * 0.08);
    if (this.bossTelegraph.visible) {
      const progress = this.bossTelegraph.userData.progress as number;
      this.telegraphRing.rotation.z += dt * (1.5 + progress * 4);
      const inner = this.bossTelegraph.getObjectByName("telegraphInner");
      if (inner) inner.rotation.z -= dt * 3.2;
      this.telegraphRing.material.opacity = 0.5 + progress * 0.45;
      this.telegraphFill.material.opacity = 0.035 + progress * 0.16;
    }

    for (let i = 0; i < this.particleLimit; i++) {
      if (this.particleLife[i] <= 0) continue;
      const p = i * 3;
      this.particleLife[i] -= dt;
      if (this.particleLife[i] <= 0) { this.particlePositions[p + 1] = -100; continue; }
      this.particleVelocity[p + 1] -= dt * 6;
      this.particlePositions[p] += this.particleVelocity[p] * dt;
      this.particlePositions[p + 1] += this.particleVelocity[p + 1] * dt;
      this.particlePositions[p + 2] += this.particleVelocity[p + 2] * dt;
    }
    (this.particles.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
    (this.particles.geometry.getAttribute("color") as THREE.BufferAttribute).needsUpdate = true;

    if (phase === "title") {
      const a = this.time * 0.085;
      this.camera.position.set(Math.sin(a) * 19.5, 14.5, Math.cos(a) * 19.5);
      this.cameraLook.set(0, 1.05, 0);
    } else {
      const narrow = window.innerWidth < 700;
      const desiredX = playerX * 0.72 + (bossFocus ? bossFocus.x * 0.1 : 0);
      const desiredZ = playerZ * 0.72 + (narrow ? 19 : 15.5) + (bossFocus ? -1.4 : 0);
      const desiredY = (narrow ? 23.5 : 19.5) + (bossFocus ? 1.5 : 0);
      this.camera.position.x += (desiredX - this.camera.position.x) * Math.min(1, dt * 4.5);
      this.camera.position.z += (desiredZ - this.camera.position.z) * Math.min(1, dt * 4.5);
      this.camera.position.y += (desiredY - this.camera.position.y) * Math.min(1, dt * 4.5);
      this.cameraLook.set(
        playerX * 0.72 + (bossFocus ? bossFocus.x * 0.18 : 0),
        0,
        playerZ * 0.72 - 1.5 + (bossFocus ? bossFocus.z * (narrow ? 0.52 : 0.22) : 0),
      );
    }
    if (this.shake > 0.002) {
      this.camera.position.x += Math.sin(this.time * 83) * this.shake;
      this.camera.position.y += Math.cos(this.time * 71) * this.shake * 0.35;
      this.shake *= Math.pow(0.03, dt);
    }
    this.camera.lookAt(this.cameraLook);
  }

  setQuality(mode: "auto" | "high" | "low", low: boolean): void {
    this.effectiveQuality = low ? "low" : "high";
    this.particleLimit = low ? QUALITY.PARTICLES_LOW : QUALITY.PARTICLES_HIGH;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, low ? 1 : 1.75));
    this.renderer.shadowMap.enabled = !low;
    this.sun.castShadow = !low;
    this.resize();
    void mode;
  }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  render(): void { this.renderer.render(this.scene, this.camera); }

  dispose(): void {
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of materials) mat.dispose();
      }
    });
    this.environmentTarget.dispose();
    this.renderer.dispose();
  }
}
