import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createLeviathanModel } from "./leviathan";
import type { EnemyKind } from "./types";

type Vector = [number, number, number];
interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  position?: Vector;
  rotation?: Vector;
  scale?: Vector;
  quaternion?: THREE.Quaternion;
}

const materials = {
  carbon: new THREE.MeshStandardMaterial({ color: 0x101c27, metalness: 0.88, roughness: 0.3 }),
  gunmetal: new THREE.MeshStandardMaterial({ color: 0x304754, metalness: 0.84, roughness: 0.27 }),
  silver: new THREE.MeshStandardMaterial({ color: 0xa9c6cc, metalness: 0.72, roughness: 0.25 }),
  tealArmor: new THREE.MeshStandardMaterial({ color: 0x167e83, metalness: 0.76, roughness: 0.25 }),
  tealDark: new THREE.MeshStandardMaterial({ color: 0x12434f, metalness: 0.82, roughness: 0.3 }),
  cyan: new THREE.MeshBasicMaterial({ color: 0x71fff0 }),
  cyanSoft: new THREE.MeshBasicMaterial({ color: 0x27cfc5, transparent: true, opacity: 0.8 }),
  glass: new THREE.MeshPhysicalMaterial({ color: 0x143c51, metalness: 0.28, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xc99a47, metalness: 0.8, roughness: 0.25 }),
  goldLight: new THREE.MeshBasicMaterial({ color: 0xffd989 }),
  hound: new THREE.MeshStandardMaterial({ color: 0x9f2948, metalness: 0.72, roughness: 0.3 }),
  houndDark: new THREE.MeshStandardMaterial({ color: 0x381b2a, metalness: 0.82, roughness: 0.32 }),
  red: new THREE.MeshBasicMaterial({ color: 0xff5478 }),
  sentry: new THREE.MeshStandardMaterial({ color: 0x81488f, metalness: 0.76, roughness: 0.28 }),
  sentryDark: new THREE.MeshStandardMaterial({ color: 0x34253f, metalness: 0.85, roughness: 0.3 }),
  magenta: new THREE.MeshBasicMaterial({ color: 0xf58be5 }),
  brute: new THREE.MeshStandardMaterial({ color: 0xa95531, metalness: 0.74, roughness: 0.32 }),
  bruteDark: new THREE.MeshStandardMaterial({ color: 0x412c2b, metalness: 0.84, roughness: 0.34 }),
  orange: new THREE.MeshBasicMaterial({ color: 0xffa257 }),
  core: new THREE.MeshPhysicalMaterial({
    color: 0x218f8b, emissive: 0x0c5c59, emissiveIntensity: 0.42,
    metalness: 0.22, roughness: 0.3, clearcoat: 0.45, flatShading: true,
  }),
};

function part(geometry: THREE.BufferGeometry, material: THREE.Material, position: Vector = [0, 0, 0], rotation: Vector = [0, 0, 0], scale?: Vector): Part {
  return { geometry, material, position, rotation, scale };
}

function box(size: Vector, material: THREE.Material, position: Vector, rotation: Vector = [0, 0, 0], bevel = 0.055): Part {
  const radius = Math.min(bevel, Math.min(...size) * 0.32);
  return part(new RoundedBoxGeometry(...size, 2, radius), material, position, rotation);
}

function cylinder(radiusTop: number, radiusBottom: number, height: number, material: THREE.Material, position: Vector, rotation: Vector = [0, 0, 0], segments = 12): Part {
  return part(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments), material, position, rotation);
}

function torus(radius: number, tube: number, material: THREE.Material, position: Vector, rotation: Vector = [0, 0, 0], arc = Math.PI * 2): Part {
  return part(new THREE.TorusGeometry(radius, tube, 6, 40, arc), material, position, rotation);
}

function plate(points: Array<[number, number]>, depth: number, material: THREE.Material, y: number, bevel = 0.035): Part {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: bevel > 0, bevelSegments: 1, steps: 1,
    bevelSize: bevel, bevelThickness: bevel, curveSegments: 1,
  });
  return part(geometry, material, [0, y, 0], [Math.PI / 2, 0, 0]);
}

function beam(start: Vector, end: Vector, width: number, material: THREE.Material): Part {
  const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
  const direction = b.clone().sub(a);
  const midpoint = a.clone().add(b).multiplyScalar(0.5);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().normalize());
  return {
    geometry: new RoundedBoxGeometry(width, direction.length(), width, 2, width * 0.22),
    material, position: midpoint.toArray(), quaternion,
  };
}

function assemble(parts: Part[], shadows = true): THREE.Group {
  const group = new THREE.Group();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const transform = new THREE.Object3D();
  for (const item of parts) {
    transform.position.set(...(item.position ?? [0, 0, 0]));
    transform.rotation.set(...(item.rotation ?? [0, 0, 0]));
    transform.scale.set(...(item.scale ?? [1, 1, 1]));
    if (item.quaternion) transform.quaternion.copy(item.quaternion);
    transform.updateMatrix();
    let geometry = item.geometry.clone();
    geometry.applyMatrix4(transform.matrix);
    if (geometry.index) {
      const nonIndexed = geometry.toNonIndexed();
      geometry.dispose();
      geometry = nonIndexed;
    }
    const bucket = buckets.get(item.material) ?? [];
    bucket.push(geometry);
    buckets.set(item.material, bucket);
    item.geometry.dispose();
  }
  for (const [material, geometries] of buckets) {
    const geometry = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
    if (!geometry) throw new Error("无法合并模型零件：几何属性不一致");
    if (geometries.length > 1) for (const item of geometries) item.dispose();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = shadows && !(material instanceof THREE.MeshBasicMaterial);
    mesh.receiveShadow = shadows && !(material instanceof THREE.MeshBasicMaterial);
    group.add(mesh);
  }
  return group;
}

function engine(radius: number, colorMaterial: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  group.add(assemble([
    cylinder(radius * 1.2, radius * 1.38, radius * 0.75, materials.gunmetal, [0, 0, 0], [Math.PI / 2, 0, 0], 16),
    torus(radius * 1.12, radius * 0.16, materials.silver, [0, 0, radius * 0.39]),
    cylinder(radius, radius, radius * 0.12, colorMaterial, [0, 0, radius * 0.43], [Math.PI / 2, 0, 0], 16),
    cylinder(radius * 0.54, radius * 0.86, radius * 0.65, colorMaterial, [0, 0, radius * 0.78], [Math.PI / 2, 0, 0], 12),
  ], false));
  group.userData.engine = true;
  return group;
}

export function createPlayerModel(): THREE.Group {
  const group = new THREE.Group();
  const leftWing: Array<[number, number]> = [[0.24, -0.62], [0.65, -0.48], [1.58, 0.52], [1.46, 0.92], [0.38, 0.63]];
  const rightWing = leftWing.map(([x, z]) => [-x, z] as [number, number]).reverse();
  const leftPanel: Array<[number, number]> = [[0.48, -0.31], [0.67, -0.2], [1.29, 0.54], [1.17, 0.65], [0.48, 0.43]];
  const rightPanel = leftPanel.map(([x, z]) => [-x, z] as [number, number]).reverse();
  const parts: Part[] = [
    plate([[0, -1.7], [0.31, -0.9], [0.42, 0.67], [0.25, 1.06], [-0.25, 1.06], [-0.42, 0.67], [-0.31, -0.9]], 0.25, materials.tealDark, 0.07),
    part(new THREE.CapsuleGeometry(0.29, 1.22, 4, 10), materials.silver, [0, 0.16, -0.1], [-Math.PI / 2, 0, 0], [1, 1, 0.86]),
    cylinder(0, 0.29, 0.8, materials.silver, [0, 0.12, -1.22], [-Math.PI / 2, 0, 0], 8),
    plate(leftWing, 0.12, materials.carbon, -0.01),
    plate(rightWing, 0.12, materials.carbon, -0.01),
    plate(leftPanel, 0.075, materials.tealArmor, 0.115, 0.02),
    plate(rightPanel, 0.075, materials.tealArmor, 0.115, 0.02),
    box([0.48, 0.12, 0.88], materials.glass, [0, 0.35, -0.44], [-0.13, 0, 0], 0.12),
    box([0.055, 0.035, 0.63], materials.gold, [0, 0.423, -0.45], [-0.13, 0, 0], 0.01),
    box([0.07, 0.48, 0.62], materials.tealArmor, [-0.46, 0.32, 0.72], [-0.22, 0, -0.24]),
    box([0.07, 0.48, 0.62], materials.tealArmor, [0.46, 0.32, 0.72], [-0.22, 0, 0.24]),
    box([0.045, 0.07, 0.62], materials.cyan, [-1.35, 0.045, 0.58], [0, -0.48, 0], 0.01),
    box([0.045, 0.07, 0.62], materials.cyan, [1.35, 0.045, 0.58], [0, 0.48, 0], 0.01),
    box([0.05, 0.045, 0.54], materials.cyan, [0, 0.215, -1.03], [0, 0, 0], 0.01),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      cylinder(0.22, 0.25, 0.92, materials.carbon, [side * 0.62, -0.015, 0.58], [Math.PI / 2, 0, 0], 16),
      torus(0.235, 0.035, materials.gold, [side * 0.62, -0.015, 0.27]),
      cylinder(0.045, 0.055, 0.92, materials.gunmetal, [side * 0.75, 0.02, -0.75], [Math.PI / 2, 0, 0], 10),
      cylinder(0.065, 0.065, 0.14, materials.gold, [side * 0.75, 0.02, -1.22], [Math.PI / 2, 0, 0], 10),
      box([0.12, 0.14, 0.38], materials.silver, [side * 0.76, 0.02, -0.31]),
    );
    const thruster = engine(0.16, materials.cyan);
    thruster.position.set(side * 0.62, -0.015, 1.08);
    group.add(thruster);
  }
  group.add(assemble(parts));
  const hover = assemble([
    torus(0.94, 0.022, materials.cyanSoft, [0, -0.36, 0.08], [Math.PI / 2, 0, 0], Math.PI * 1.65),
    torus(0.8, 0.015, materials.cyanSoft, [0, -0.36, 0.08], [Math.PI / 2, 0, Math.PI], Math.PI * 0.65),
  ], false);
  group.add(hover);
  group.scale.setScalar(1.08);
  return group;
}

export function createCompanionModel(): THREE.Group {
  const group = new THREE.Group();
  const body: Part[] = [
    part(new THREE.SphereGeometry(0.37, 16, 12), materials.carbon),
    torus(0.38, 0.055, materials.gold, [0, 0, 0], [Math.PI / 2, 0, 0]),
    cylinder(0.24, 0.3, 0.24, materials.gunmetal, [0, 0.01, -0.38], [Math.PI / 2, 0, 0], 16),
    cylinder(0.145, 0.145, 0.035, materials.goldLight, [0, 0.01, -0.515], [Math.PI / 2, 0, 0], 16),
    torus(0.19, 0.022, materials.gold, [0, 0.01, -0.535]),
    box([0.16, 0.08, 0.25], materials.silver, [0, 0.37, 0.02]),
  ];
  for (let i = 0; i < 4; i++) {
    const angle = i * Math.PI / 2;
    body.push(box(
      [0.2, 0.28, 0.38], i % 2 ? materials.gunmetal : materials.gold,
      [Math.cos(angle) * 0.51, Math.sin(angle) * 0.51, 0.08], [0, 0, angle], 0.065,
    ));
  }
  group.add(assemble(body));
  const gimbal = new THREE.Group();
  gimbal.name = "companionRing";
  gimbal.add(assemble([
    torus(0.72, 0.027, materials.gold, [0, 0, 0], [0, 0, 0], Math.PI * 1.56),
    torus(0.62, 0.018, materials.goldLight, [0, 0, 0], [0.55, 0.25, 0], Math.PI * 1.15),
    torus(0.79, 0.018, materials.goldLight, [0, 0, 0], [-0.4, 0.5, Math.PI], Math.PI * 0.62),
  ], false));
  gimbal.rotation.x = Math.PI / 2;
  group.add(gimbal);
  for (const side of [-1, 1]) {
    const thruster = engine(0.075, materials.goldLight);
    thruster.position.set(side * 0.53, -0.18, 0.27);
    group.add(thruster);
  }
  return group;
}

export function createCoreModel(): { group: THREE.Group; crystal: THREE.Mesh; rings: THREE.Mesh[]; orbit: THREE.Group } {
  const group = new THREE.Group();
  const profile = [
    new THREE.Vector2(0, 0), new THREE.Vector2(2.55, 0), new THREE.Vector2(2.55, 0.18),
    new THREE.Vector2(2.32, 0.3), new THREE.Vector2(2.26, 0.53), new THREE.Vector2(1.94, 0.67),
    new THREE.Vector2(1.84, 0.82), new THREE.Vector2(0, 0.82),
  ];
  const base: Part[] = [
    part(new THREE.LatheGeometry(profile, 40), materials.carbon),
    torus(2.32, 0.055, materials.gunmetal, [0, 0.35, 0], [Math.PI / 2, 0, 0]),
    torus(1.82, 0.05, materials.cyanSoft, [0, 0.84, 0], [Math.PI / 2, 0, 0]),
    cylinder(1.28, 1.52, 0.25, materials.gunmetal, [0, 0.88, 0], [0, 0, 0], 24),
    cylinder(0.73, 0.92, 0.42, materials.tealDark, [0, 1.12, 0], [0, 0, 0], 12),
    torus(0.91, 0.065, materials.gold, [0, 1.29, 0], [Math.PI / 2, 0, 0]),
  ];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const x = Math.sin(a), z = Math.cos(a);
    base.push(
      box([0.72, 0.28, 0.92], i % 2 ? materials.gunmetal : materials.tealDark, [x * 2.05, 0.48, z * 2.05], [0, a, 0], 0.08),
      box([0.09, 0.055, 0.55], materials.cyanSoft, [x * 2.16, 0.65, z * 2.16], [0, a, 0], 0.012),
    );
    if (i % 2 === 0) {
      base.push(
        beam([x * 1.62, 0.65, z * 1.62], [x * 1.12, 1.57, z * 1.12], 0.18, materials.gunmetal),
        part(new THREE.SphereGeometry(0.16, 10, 8), materials.gold, [x * 1.12, 1.57, z * 1.12]),
      );
    }
  }
  group.add(assemble(base));

  const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.82, 0), materials.core);
  crystal.scale.set(0.86, 1.62, 0.86);
  crystal.position.y = 2.22;
  crystal.castShadow = true;
  group.add(crystal);
  const inner = new THREE.Mesh(new THREE.OctahedronGeometry(0.47, 0), materials.cyanSoft);
  inner.scale.set(0.7, 1.75, 0.7);
  crystal.add(inner);

  const rings: THREE.Mesh[] = [];
  const ringSettings: Array<[number, number, Vector]> = [
    [1.16, 0.033, [Math.PI / 2.55, 0.2, 0]],
    [1.48, 0.027, [Math.PI / 2.15, -0.35, 0.4]],
    [1.75, 0.018, [Math.PI / 2, 0, 0]],
  ];
  for (const [radius, tube, rotation] of ringSettings) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, tube, 6, 64), materials.cyanSoft);
    ring.position.y = 2.16;
    ring.rotation.set(...rotation);
    rings.push(ring);
    group.add(ring);
  }

  const orbit = new THREE.Group();
  orbit.position.y = 2.16;
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    orbit.add(assemble([
      box([0.22, 0.16, 0.38], materials.silver, [Math.sin(a) * 1.75, 0, Math.cos(a) * 1.75], [0, a, 0]),
      box([0.08, 0.19, 0.12], materials.cyan, [Math.sin(a) * 1.75, 0, Math.cos(a) * 1.75], [0, a, 0], 0.015),
    ]));
  }
  group.add(orbit);
  const beamMaterial = new THREE.MeshBasicMaterial({ color: 0x51e5dc, transparent: true, opacity: 0.075, depthWrite: false, side: THREE.DoubleSide });
  const energyColumn = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.68, 3.15, 16, 1, true), beamMaterial);
  energyColumn.position.y = 1.75;
  group.add(energyColumn);
  return { group, crystal, rings, orbit };
}

function createHound(): THREE.Group {
  const group = new THREE.Group();
  const parts: Part[] = [
    box([0.76, 0.4, 1.08], materials.houndDark, [0, 0, 0.03], [0.04, 0, 0], 0.1),
    plate([[0, -0.72], [0.44, -0.35], [0.34, 0.5], [0, 0.72], [-0.34, 0.5], [-0.44, -0.35]], 0.16, materials.hound, 0.24, 0.035),
    box([0.58, 0.34, 0.5], materials.hound, [0, 0.015, -0.7], [-0.1, 0, 0], 0.075),
    box([0.38, 0.2, 0.42], materials.houndDark, [0, -0.09, -1.02], [0.08, 0, 0], 0.05),
    box([0.32, 0.045, 0.07], materials.red, [0, 0.065, -0.963], [0, 0, 0], 0.012),
    box([0.12, 0.18, 0.58], materials.gunmetal, [0, 0.33, 0.1], [-0.08, 0, 0]),
    box([0.045, 0.045, 0.68], materials.red, [0, 0.425, 0.03], [-0.08, 0, 0], 0.01),
    beam([0, 0.12, 0.53], [0, 0.43, 1.08], 0.1, materials.houndDark),
    cylinder(0, 0.12, 0.44, materials.hound, [0, 0.52, 1.22], [0.7, 0, 0], 6),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      cylinder(0, 0.11, 0.43, materials.hound, [side * 0.23, 0.28, -0.65], [-0.5, 0, side * 0.25], 5),
      box([0.08, 0.14, 0.46], materials.silver, [side * 0.31, -0.11, -1.0], [0.18, side * -0.16, 0], 0.025),
    );
    for (const z of [-0.35, 0.43]) {
      parts.push(
        part(new THREE.SphereGeometry(0.16, 10, 8), materials.gunmetal, [side * 0.44, -0.08, z]),
        beam([side * 0.44, -0.12, z], [side * 0.56, -0.42, z + 0.08], 0.17, materials.hound),
        part(new THREE.SphereGeometry(0.12, 8, 6), materials.houndDark, [side * 0.56, -0.42, z + 0.08]),
        box([0.26, 0.16, 0.38], materials.houndDark, [side * 0.57, -0.58, z - 0.04], [0, 0, 0], 0.045),
        box([0.18, 0.045, 0.15], materials.red, [side * 0.57, -0.52, z - 0.2], [0, 0, 0], 0.01),
      );
    }
  }
  group.add(assemble(parts));
  return group;
}

function createSentry(): THREE.Group {
  const group = new THREE.Group();
  const body: Part[] = [
    cylinder(0.48, 0.63, 0.48, materials.sentryDark, [0, 0, 0], [0, 0, 0], 12),
    part(new THREE.SphereGeometry(0.5, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), materials.sentry, [0, 0.22, 0]),
    box([0.82, 0.38, 0.36], materials.sentry, [0, 0.04, -0.43], [0, 0, 0], 0.08),
    cylinder(0.2, 0.26, 0.16, materials.carbon, [0, 0.09, -0.66], [Math.PI / 2, 0, 0], 16),
    cylinder(0.12, 0.12, 0.035, materials.magenta, [0, 0.09, -0.755], [Math.PI / 2, 0, 0], 16),
    torus(0.66, 0.025, materials.magenta, [0, -0.2, 0], [Math.PI / 2, 0, 0], Math.PI * 1.72),
  ];
  for (const side of [-1, 1]) {
    body.push(
      cylinder(0.075, 0.09, 0.86, materials.gunmetal, [side * 0.32, -0.04, -0.72], [Math.PI / 2, 0, 0], 10),
      cylinder(0.11, 0.11, 0.16, materials.sentry, [side * 0.32, -0.04, -1.15], [Math.PI / 2, 0, 0], 10),
      box([0.23, 0.3, 0.5], materials.sentry, [side * 0.58, 0.02, 0.04], [0, 0, side * 0.18]),
    );
  }
  group.add(assemble(body));
  const spin = new THREE.Group();
  spin.name = "spin";
  const fins: Part[] = [];
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    fins.push(
      box([0.26, 0.12, 0.74], materials.sentryDark, [Math.sin(a) * 0.88, 0, Math.cos(a) * 0.88], [0, a + 0.28, 0.12]),
      box([0.06, 0.04, 0.42], materials.magenta, [Math.sin(a) * 0.95, 0.085, Math.cos(a) * 0.95], [0, a + 0.28, 0], 0.01),
    );
  }
  spin.add(assemble(fins));
  spin.position.y = 0.03;
  group.add(spin);
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    const thruster = engine(0.085, materials.magenta);
    thruster.position.set(Math.sin(a) * 0.4, -0.35, Math.cos(a) * 0.4);
    thruster.rotation.x = Math.PI / 2;
    group.add(thruster);
  }
  return group;
}

function createBrute(): THREE.Group {
  const group = new THREE.Group();
  const parts: Part[] = [
    box([1.18, 0.76, 0.82], materials.bruteDark, [0, 0.12, 0.06], [0.04, 0, 0], 0.12),
    plate([[0, -0.63], [0.59, -0.35], [0.51, 0.31], [0, 0.48], [-0.51, 0.31], [-0.59, -0.35]], 0.17, materials.brute, 0.43, 0.045),
    box([0.62, 0.35, 0.48], materials.brute, [0, 0.66, -0.23], [-0.08, 0, 0], 0.075),
    box([0.48, 0.075, 0.055], materials.orange, [0, 0.7, -0.493], [0, 0, 0], 0.012),
    box([0.78, 0.3, 0.62], materials.gunmetal, [0, -0.37, 0.06]),
    cylinder(0.23, 0.23, 0.08, materials.orange, [0, 0.16, -0.47], [Math.PI / 2, 0, 0], 12),
    torus(0.29, 0.045, materials.gunmetal, [0, 0.16, -0.5]),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      box([0.62, 0.52, 0.83], materials.brute, [side * 0.83, 0.34, 0.02], [0, 0, side * -0.12], 0.1),
      box([0.38, 0.07, 0.48], materials.orange, [side * 0.85, 0.615, 0.0], [0, 0, 0], 0.015),
      part(new THREE.SphereGeometry(0.25, 10, 8), materials.gunmetal, [side * 0.87, -0.02, 0.01]),
      box([0.42, 0.44, 0.82], materials.bruteDark, [side * 0.88, -0.12, -0.37], [0.1, 0, 0], 0.075),
      cylinder(0.13, 0.16, 0.92, materials.gunmetal, [side * 0.88, -0.08, -0.94], [Math.PI / 2, 0, 0], 12),
      cylinder(0.18, 0.18, 0.19, materials.brute, [side * 0.88, -0.08, -1.41], [Math.PI / 2, 0, 0], 12),
      cylinder(0.105, 0.105, 0.025, materials.orange, [side * 0.88, -0.08, -1.515], [Math.PI / 2, 0, 0], 12),
      box([0.4, 0.61, 0.44], materials.brute, [side * 0.39, -0.62, 0.06], [0.05, 0, side * -0.06], 0.07),
      box([0.48, 0.2, 0.72], materials.bruteDark, [side * 0.4, -0.93, -0.13], [0, 0, 0], 0.055),
      box([0.28, 0.07, 0.3], materials.gunmetal, [side * 0.4, -0.8, -0.23]),
      cylinder(0.17, 0.22, 0.64, materials.carbon, [side * 0.37, 0.23, 0.57], [0, 0, 0], 12),
      cylinder(0.1, 0.14, 0.08, materials.orange, [side * 0.37, 0.59, 0.57], [0, 0, 0], 12),
    );
  }
  group.add(assemble(parts));
  return group;
}

export function createEnemyModel(kind: EnemyKind): THREE.Group {
  if (kind === "hound") return createHound();
  if (kind === "sentry") return createSentry();
  if (kind === "leviathan") return createLeviathanModel();
  return createBrute();
}
