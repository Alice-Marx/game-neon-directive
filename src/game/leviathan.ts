import * as THREE from "three";
import { ParametricGeometry } from "three/addons/geometries/ParametricGeometry.js";

const bodyMaterial = new THREE.MeshPhysicalMaterial({
  color: 0x173c4d, emissive: 0x071d29, emissiveIntensity: 0.5,
  metalness: 0.58, roughness: 0.26, clearcoat: 0.85, clearcoatRoughness: 0.18,
});
const armorMaterial = new THREE.MeshStandardMaterial({ color: 0x315e6b, metalness: 0.82, roughness: 0.25 });
const darkMaterial = new THREE.MeshStandardMaterial({ color: 0x111c2c, metalness: 0.78, roughness: 0.32 });
const finMaterial = new THREE.MeshPhysicalMaterial({
  color: 0x27596c, emissive: 0x0a2635, emissiveIntensity: 0.5,
  metalness: 0.46, roughness: 0.32, clearcoat: 0.6, side: THREE.DoubleSide,
});
const glowMaterial = new THREE.MeshBasicMaterial({ color: 0x67f5e2 });
const eyeMaterial = new THREE.MeshBasicMaterial({ color: 0xff7b9e });

function surface(u: number, v: number, target: THREE.Vector3): void {
  const z = -2.25 + u * 4.5;
  const envelope = Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.46);
  const radius = 0.055 + envelope * (0.87 - u * 0.34);
  const angle = v * Math.PI * 2;
  const ridge = 1 + Math.cos(angle * 6) * 0.025 * envelope;
  target.set(
    Math.cos(angle) * radius * ridge,
    Math.sin(angle) * radius * 0.63 * ridge,
    z,
  );
}

function addSkinWeights(geometry: THREE.BufferGeometry): void {
  const positions = geometry.getAttribute("position");
  const indices = new Uint16Array(positions.count * 4);
  const weights = new Float32Array(positions.count * 4);
  const firstZ = -1.75, spacing = 0.65, lastBone = 6;
  for (let i = 0; i < positions.count; i++) {
    const bonePosition = THREE.MathUtils.clamp((positions.getZ(i) - firstZ) / spacing, 0, lastBone);
    const first = Math.min(lastBone, Math.floor(bonePosition));
    const second = Math.min(lastBone, first + 1);
    const blend = first === lastBone ? 0 : bonePosition - first;
    indices.set([first, second, 0, 0], i * 4);
    weights.set([1 - blend, blend, 0, 0], i * 4);
  }
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(indices, 4));
  geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
}

function finGeometry(side: number): ParametricGeometry {
  return new ParametricGeometry((u, v, target) => {
    const chord = 0.96 * Math.pow(1 - u, 0.68) * (0.72 + Math.sin(u * Math.PI) * 0.28) + 0.025;
    const span = 1.65 * Math.sin(u * Math.PI / 2);
    target.set(
      side * (0.3 + span),
      Math.sin(u * Math.PI) * 0.13 + Math.sin(v * Math.PI) * 0.045 * (1 - u),
      (v - 0.5) * chord + u * u * 0.82,
    );
  }, 18, 8);
}

function tailGeometry(side: number): ParametricGeometry {
  return new ParametricGeometry((u, v, target) => {
    const chord = 0.64 * Math.pow(1 - u, 0.72) + 0.025;
    target.set(
      side * (0.08 + 1.28 * Math.sin(u * Math.PI / 2)),
      Math.sin(u * Math.PI) * 0.075 + Math.sin(v * Math.PI) * 0.025,
      0.12 + u * 0.72 + (v - 0.5) * chord,
    );
  }, 16, 6);
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, position?: [number, number, number]): THREE.Mesh {
  const result = new THREE.Mesh(geometry, material);
  if (position) result.position.set(...position);
  result.castShadow = material !== glowMaterial && material !== eyeMaterial;
  return result;
}

export function createLeviathanModel(): THREE.Group {
  const group = new THREE.Group();
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < 7; i++) {
    const bone = new THREE.Bone();
    bone.name = `leviathan-spine-${i}`;
    bone.position.z = i === 0 ? -1.75 : 0.65;
    if (i > 0) bones[i - 1].add(bone);
    bones.push(bone);
  }

  const geometry = new ParametricGeometry(surface, 48, 18);
  addSkinWeights(geometry);
  const body = new THREE.SkinnedMesh(geometry, bodyMaterial);
  body.name = "leviathan-body";
  body.frustumCulled = false;
  body.castShadow = true;
  body.receiveShadow = true;
  body.add(bones[0]);
  body.bind(new THREE.Skeleton(bones));
  group.add(body);

  const head = new THREE.Group();
  head.position.set(0, 0, -0.38);
  const cranium = mesh(new THREE.SphereGeometry(0.72, 20, 14), armorMaterial);
  cranium.scale.set(1, 0.64, 1.12);
  head.add(cranium);
  const brow = mesh(new THREE.SphereGeometry(0.61, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), armorMaterial, [0, 0.13, -0.12]);
  brow.scale.set(1.08, 0.65, 1.12);
  head.add(brow);
  for (const side of [-1, 1]) {
    const eye = mesh(new THREE.SphereGeometry(0.11, 10, 8), eyeMaterial, [side * 0.43, 0.24, -0.44]);
    head.add(eye);
    const cheek = mesh(new THREE.CapsuleGeometry(0.1, 0.54, 3, 8), darkMaterial, [side * 0.61, -0.12, -0.03]);
    cheek.rotation.x = Math.PI / 2;
    cheek.rotation.z = side * 0.18;
    head.add(cheek);
    const gill = mesh(new THREE.BoxGeometry(0.035, 0.23, 0.5), glowMaterial, [side * 0.68, 0, 0.16]);
    gill.rotation.z = side * -0.22;
    head.add(gill);
  }
  const jawLine = mesh(new THREE.TorusGeometry(0.45, 0.025, 5, 24, Math.PI), glowMaterial, [0, -0.2, -0.52]);
  jawLine.rotation.z = Math.PI;
  head.add(jawLine);
  bones[0].add(head);

  const fins: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.add(mesh(finGeometry(side), finMaterial));
    const stripe = mesh(new THREE.SphereGeometry(0.075, 8, 6), glowMaterial, [side * 1.25, 0.14, 0.52]);
    pivot.add(stripe);
    bones[1].add(pivot);
    fins.push(pivot);
  }

  for (let i = 2; i < 6; i++) {
    const plate = mesh(new THREE.ConeGeometry(0.27 - i * 0.018, 0.58, 4), armorMaterial, [0, 0.45 - i * 0.025, 0.06]);
    plate.rotation.y = Math.PI / 4;
    bones[i].add(plate);
    const node = mesh(new THREE.SphereGeometry(0.065, 8, 6), glowMaterial, [0, 0.58 - i * 0.02, 0.04]);
    bones[i].add(node);
    for (const side of [-1, 1]) {
      const vent = mesh(new THREE.BoxGeometry(0.32, 0.035, 0.055), glowMaterial, [side * (0.46 - i * 0.035), 0.03, 0.04]);
      vent.rotation.z = side * 0.28;
      bones[i].add(vent);
    }
  }

  const tail = new THREE.Group();
  tail.add(mesh(tailGeometry(-1), finMaterial), mesh(tailGeometry(1), finMaterial));
  const tailNode = mesh(new THREE.SphereGeometry(0.11, 10, 8), glowMaterial, [0, 0.02, 0.38]);
  tail.add(tailNode);
  bones[6].add(tail);

  const halo = mesh(new THREE.TorusGeometry(1.03, 0.026, 6, 48, Math.PI * 1.55), glowMaterial, [0, 0, -0.3]);
  halo.rotation.x = Math.PI / 2;
  bones[1].add(halo);

  const weakPoint = new THREE.Group();
  weakPoint.name = "exposedCore";
  weakPoint.position.set(0, 0.62, -0.08);
  weakPoint.visible = false;
  const coreMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffe0a0, emissive: 0xffa51f, emissiveIntensity: 2.4,
    metalness: 0.25, roughness: 0.18, clearcoat: 1,
  });
  const core = mesh(new THREE.IcosahedronGeometry(0.3, 2), coreMaterial);
  const cage = mesh(new THREE.IcosahedronGeometry(0.48, 1), new THREE.MeshBasicMaterial({
    color: 0xffd36f, wireframe: true, transparent: true, opacity: 0.72,
  }));
  const coreRing = mesh(new THREE.TorusGeometry(0.57, 0.022, 6, 40), new THREE.MeshBasicMaterial({ color: 0xb6fff4 }));
  coreRing.rotation.x = Math.PI / 2.8;
  weakPoint.add(core, cage, coreRing);
  bones[1].add(weakPoint);

  group.userData.leviathan = true;
  group.userData.bones = bones;
  group.userData.fins = fins;
  group.userData.tail = tail;
  group.userData.glowMaterial = glowMaterial;
  group.userData.bodyMaterial = bodyMaterial;
  group.userData.weakPoint = weakPoint;
  return group;
}

export function animateLeviathan(group: THREE.Group, time: number, phase: number, staggered = false): void {
  const bones = group.userData.bones as THREE.Bone[];
  const fins = group.userData.fins as THREE.Group[];
  const speed = staggered ? 1.15 : phase === 2 ? 3.4 : 2.35;
  for (let i = 0; i < bones.length; i++) {
    const amplitude = (0.018 + i * 0.019) * (staggered ? 0.28 : 1);
    bones[i].rotation.y = Math.sin(time * speed - i * 0.62) * amplitude;
    bones[i].rotation.x = Math.cos(time * 1.45 - i * 0.4) * 0.009 + (staggered ? 0.022 + i * 0.004 : 0);
  }
  fins[0].rotation.z = (staggered ? -0.38 : -0.12) + Math.sin(time * speed * 0.72) * (staggered ? 0.05 : 0.18);
  fins[1].rotation.z = (staggered ? 0.38 : 0.12) - Math.sin(time * speed * 0.72) * (staggered ? 0.05 : 0.18);
  const tail = group.userData.tail as THREE.Group;
  tail.rotation.y = Math.sin(time * speed - 3.4) * (staggered ? 0.045 : 0.18);
  const glow = group.userData.glowMaterial as THREE.MeshBasicMaterial;
  glow.color.setHex(staggered ? 0xffd36f : phase === 2 ? 0xff8b77 : 0x67f5e2);
  const body = group.userData.bodyMaterial as THREE.MeshPhysicalMaterial;
  body.emissive.setHex(staggered ? 0x6b430e : phase === 2 ? 0x351218 : 0x071d29);
  body.emissiveIntensity = staggered ? 1.25 + Math.sin(time * 9) * 0.18 : phase === 2 ? 0.85 : 0.5;
  const weakPoint = group.userData.weakPoint as THREE.Group;
  weakPoint.visible = staggered;
  if (staggered) {
    weakPoint.rotation.set(time * 0.7, time * 1.8, time * 0.45);
    weakPoint.scale.setScalar(1 + Math.sin(time * 8) * 0.09);
  }
}
