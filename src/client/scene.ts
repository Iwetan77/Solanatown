/**
 * Imperative three.js scene. Owns the renderer, instanced meshes and the per-frame loop.
 * All behaviour (agents, particles, layout) comes from the pure src/sim modules.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Building, District } from "@/sim/model";
import { DOWNTOWN, GHOST_TOWN } from "@/sim/model";
import type { Layout, PlacedBuilding } from "@/sim/layout";
import { RING_RADII } from "@/sim/layout";
import { makeNoise2D } from "@/sim/noise";
import { hashString } from "@/sim/rng";
import { sizeForUsd, VillageSim, type V2 } from "@/sim/agents";
import { emberRate, emit, FlowField, ParticlePool, pulse, type Emitter } from "@/sim/particles";
import type { TradeLite } from "@/shared/types";

export const DISTRICT_COLORS = ["#6f8a6a", "#8f6a86", "#6a7fa3", "#a07c58", "#6d9198", "#9a7d64", "#7f6fa3", "#6b8f7c", "#a0686f", "#88905e"];
const WALLS = ["#e8d6bd", "#d9c4b4", "#cfd3dc", "#e2cfa6", "#c9d8d2", "#e5c9b5", "#d6cde5", "#cfe0cf", "#e8c4c4", "#dfe0b8"];

export function districtColor(id: string, idx: number): string {
  if (id === DOWNTOWN) return "#b8a98f";
  if (id === GHOST_TOWN) return "#55585f";
  return DISTRICT_COLORS[idx % DISTRICT_COLORS.length]!;
}

type Pick = { building: Building; placed: PlacedBuilding };
export type SceneEvents = {
  onHover: (p: Pick | null, villager: { wallet: string; kind: string; usd: number | null } | null, x: number, y: number) => void;
  onSelect: (p: Pick | null) => void;
};

const SHAPES = 3;
const DT = 1 / 60;

function windowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64; c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000"; g.fillRect(0, 0, 64, 128);
  for (let y = 10; y < 120; y += 22) for (let x = 8; x < 60; x += 20) {
    const lit = ((x * 7 + y * 13) % 5) !== 0;
    g.fillStyle = lit ? "#ffd38a" : "#1a1410";
    g.fillRect(x, y, 10, 12);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.NearestFilter;
  return t;
}

function skyTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 4; c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#120f26");
  grad.addColorStop(0.45, "#2c2347");
  grad.addColorStop(0.72, "#6b3f5e");
  grad.addColorStop(0.9, "#d27a5c");
  grad.addColorStop(1, "#f0a46c");
  g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** building base geometries, bottom at y=0, unit height */
function shapeGeometry(k: number): THREE.BufferGeometry {
  let g: THREE.BufferGeometry;
  if (k === 0) g = new THREE.BoxGeometry(1.5, 1, 1.5);
  else if (k === 1) g = new THREE.CylinderGeometry(0.62, 0.8, 1, 4, 1).rotateY(Math.PI / 4);
  else g = new THREE.CylinderGeometry(0.8, 0.85, 1, 6, 1);
  g.translate(0, 0.5, 0);
  return g;
}

export class VillageScene {
  readonly renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2(-9, -9);
  private pointerPx = { x: 0, y: 0 };
  private dynamic = new THREE.Group(); // rebuilt per snapshot
  private buildingMeshes: Array<{ mesh: THREE.InstancedMesh; ids: string[] }> = [];
  private ringMesh: THREE.InstancedMesh | null = null;
  private hotList: Array<{ b: Building; p: PlacedBuilding; idx: number }> = [];
  private villagerMesh: THREE.InstancedMesh;
  private pouchMesh: THREE.InstancedMesh;
  private selectionRing: THREE.Mesh;
  private emberPts: THREE.Points;
  private softPts: THREE.Points;
  readonly embers = new ParticlePool(1600, 11);
  readonly soft = new ParticlePool(900, 12);
  readonly field = new FlowField(5);
  private emitters: Emitter[] = [];
  readonly sim = new VillageSim({ seed: 7, max: 400, separation: 0.6 });
  private byId = new Map<string, Pick>();
  private selected: string | null = null;
  private focusAnim: { from: THREE.Vector3; to: THREE.Vector3; camFrom: THREE.Vector3; camTo: THREE.Vector3; t: number } | null = null;
  private raf = 0;
  private last = 0;
  private acc = 0;
  private t = 0;
  private windowTex = windowTexture();
  private mats: Record<string, THREE.Material> = {};
  readonly frameTimes: number[] = [];
  private disposed = false;
  private youHouse: THREE.Group | null = null;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private hoverThrottle = 0;

  constructor(private host: HTMLElement, private events: SceneEvents, opts: { antialias?: boolean } = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: opts.antialias ?? true, powerPreference: "high-performance", preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(host.clientWidth, host.clientHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.35;
    this.renderer.info.autoReset = false;
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.setSize(host.clientWidth, host.clientHeight);
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    host.appendChild(this.labels.domElement);

    this.scene.background = skyTexture();
    this.scene.fog = new THREE.Fog("#4a3456", 140, 320);
    this.camera = new THREE.PerspectiveCamera(30, host.clientWidth / host.clientHeight, 1, 900);
    this.camera.position.set(62, 70, 98);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(9, 0, 2);
    this.controls.enableDamping = true;
    this.controls.minPolarAngle = 0.45;
    this.controls.maxPolarAngle = 1.28;
    this.controls.minDistance = 22;
    this.controls.maxDistance = 300;
    this.controls.screenSpacePanning = false;

    this.scene.add(new THREE.HemisphereLight("#c4bcf0", "#5a4032", 1.9));
    const sun = new THREE.DirectionalLight("#ffb37a", 2.6);
    sun.position.set(-120, 60, 80);
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight("#7a86ff", 0.6);
    rim.position.set(100, 80, -120);
    this.scene.add(rim);

    this.mats.wall = new THREE.MeshLambertMaterial({ emissiveMap: this.windowTex, emissive: new THREE.Color("#ffb860"), emissiveIntensity: 0.9, flatShading: true });
    this.mats.ghost = new THREE.MeshLambertMaterial({ flatShading: true, transparent: true, opacity: 0.82 });
    this.mats.roof = new THREE.MeshLambertMaterial({ flatShading: true });

    this.scene.add(this.dynamic);

    const capsule = new THREE.CapsuleGeometry(0.22, 0.42, 2, 6).translate(0, 0.43, 0);
    this.villagerMesh = new THREE.InstancedMesh(capsule, new THREE.MeshLambertMaterial({ emissive: "#2a1a10", emissiveIntensity: 0.4 }), 420);
    this.villagerMesh.count = 0;
    this.villagerMesh.frustumCulled = false;
    this.villagerMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(420 * 3), 3);
    this.scene.add(this.villagerMesh);
    this.pouchMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 6, 4), new THREE.MeshBasicMaterial({ color: "#ffd66b" }), 420);
    this.pouchMesh.count = 0;
    this.pouchMesh.frustumCulled = false;
    this.scene.add(this.pouchMesh);

    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.18, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#ffd38a", transparent: true, opacity: 0.95, depthWrite: false }));
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    this.emberPts = this.makePoints(this.embers, THREE.AdditiveBlending, 0.42);
    this.softPts = this.makePoints(this.soft, THREE.NormalBlending, 0.65);

    this.buildTerrain();

    const el = this.renderer.domElement;
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerleave", this.onLeave);
    el.addEventListener("click", this.onClick);
    window.addEventListener("resize", this.onResize);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.loop);
  }

  private makePoints(pool: ParticlePool, blending: THREE.Blending, size: number): THREE.Points {
    const geo = new THREE.BufferGeometry();
    pool.pos.fill(-1000);
    geo.setAttribute("position", new THREE.BufferAttribute(pool.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const color = new Float32Array(pool.capacity * 3);
    geo.setAttribute("color", new THREE.BufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.PointsMaterial({ size, vertexColors: true, transparent: true, depthWrite: false, blending, sizeAttenuation: true, opacity: 0.9 });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.scene.add(pts);
    return pts;
  }

  private terrain: THREE.Mesh | null = null;
  private buildTerrain(): void {
    const noise = makeNoise2D(21);
    const geo = new THREE.PlaneGeometry(420, 420, 140, 140).rotateX(-Math.PI / 2);
    const pos = geo.attributes.position!;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      const inGhost = x > 50 && x < 82 && Math.abs(z) < 17;
      const edge = inGhost ? 0 : Math.min(1, Math.max(0, (r - 51) / 36));
      const y = (noise(x * 0.025, z * 0.025) * 0.5 + 0.5) * 9 * edge * edge + noise(x * 0.12, z * 0.12) * 0.12 - 0.05;
      pos.setY(i, y);
    }
    geo.computeVertexNormals();
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(pos.count * 3).fill(0.2), 3));
    this.terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.scene.add(this.terrain);
  }

  /** tint terrain vertices by district sector */
  private tintTerrain(layout: Layout, districts: District[]): void {
    if (!this.terrain) return;
    const geo = this.terrain.geometry;
    const pos = geo.attributes.position!;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const base = new THREE.Color("#4a4250"), far = new THREE.Color("#3d3446"), ghost = new THREE.Color("#4b4d4c"), down = new THREE.Color("#7a6c5c");
    const tints = new Map<string, THREE.Color>();
    layout.districts.forEach((d) => {
      const i = districts.findIndex((x) => x.id === d.id);
      tints.set(d.id, new THREE.Color(districtColor(d.id, i)).lerp(base, 0.2));
    });
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x, z);
      let c = far;
      if (x > 52 && x < 80 && Math.abs(z) < 15) c = ghost;
      else if (r < RING_RADII.center) c = down;
      else if (r < RING_RADII.frontier + 1.5) {
        const a = Math.atan2(z, x);
        const hit = layout.districts.find((d) => {
          if (d.id === DOWNTOWN) return false;
          let aa = a;
          while (aa < d.a0) aa += Math.PI * 2;
          return aa < d.a1;
        });
        c = hit ? tints.get(hit.id)! : base;
      }
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  private clearDynamic(): void {
    for (const o of [...this.dynamic.children]) {
      this.dynamic.remove(o);
      o.traverse((n) => {
        if (n instanceof CSS2DObject) n.element.remove();
        if ((n as THREE.Mesh).geometry) (n as THREE.Mesh).geometry.dispose();
      });
    }
    this.buildingMeshes = [];
    this.ringMesh = null;
  }

  /** (Re)build everything that depends on the snapshot. */
  setVillage(buildings: Building[], districts: District[], layout: Layout, trades: Record<string, TradeLite[]>): void {
    this.clearDynamic();
    this.byId.clear();
    const placedById = new Map(layout.buildings.map((p) => [p.id, p]));
    const dIndex = new Map(districts.map((d, i) => [d.id, i]));
    const live = buildings.filter((b) => placedById.has(b.id));
    for (const b of live) this.byId.set(b.id, { building: b, placed: placedById.get(b.id)! });
    this.tintTerrain(layout, districts);
    this.buildRoads(layout);

    // buildings: one instanced mesh per (shape × alive/ghost)
    const groups = new Map<string, Building[]>();
    for (const b of live) {
      const shape = b.district === DOWNTOWN ? 1 : hashString(b.district) % SHAPES;
      const key = `${shape}|${b.ghost ? "g" : "a"}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(b);
    }
    const roofs: Array<{ p: PlacedBuilding; b: Building; w: number }> = [];
    for (const [key, list] of groups) {
      const [shapeS, kind] = key.split("|");
      const shape = Number(shapeS);
      const mesh = new THREE.InstancedMesh(shapeGeometry(shape), kind === "g" ? this.mats.ghost! : this.mats.wall!, list.length);
      const ids: string[] = [];
      list.forEach((b, i) => {
        const p = placedById.get(b.id)!;
        const w = p.footprint * 1.05;
        const rot = (hashString(b.id) % 4) * (Math.PI / 2) + (b.ghost ? ((hashString(b.id) % 7) - 3) * 0.04 : 0);
        this.dummy.position.set(p.x, 0, p.z);
        this.dummy.rotation.set(b.ghost ? ((hashString(b.id) % 5) - 2) * 0.03 : 0, rot, 0);
        this.dummy.scale.set(w, b.height, w);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i, this.dummy.matrix);
        const di = dIndex.get(b.district) ?? 0;
        this.tmpColor.set(b.ghost ? "#5d6068" : WALLS[di % WALLS.length]!);
        mesh.setColorAt(i, this.tmpColor);
        ids.push(b.id);
        if (shape === 0 && !b.ghost) roofs.push({ p, b, w });
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.dynamic.add(mesh);
      this.buildingMeshes.push({ mesh, ids });
    }

    // roofs on the box houses (pyramid), tinted by district
    if (roofs.length) {
      const roofGeo = new THREE.ConeGeometry(1.15, 0.7, 4).rotateY(Math.PI / 4).translate(0, 0.35, 0);
      const rm = new THREE.InstancedMesh(roofGeo, this.mats.roof!, roofs.length);
      roofs.forEach(({ p, b, w }, i) => {
        this.dummy.position.set(p.x, b.height * 1, p.z);
        this.dummy.rotation.set(0, (hashString(b.id) % 4) * (Math.PI / 2), 0);
        this.dummy.scale.set(w, Math.max(0.6, w * 0.8), w);
        this.dummy.updateMatrix();
        rm.setMatrixAt(i, this.dummy.matrix);
        rm.setColorAt(i, this.tmpColor.set(districtColor(b.district, dIndex.get(b.district) ?? 0)).multiplyScalar(0.8));
      });
      this.dynamic.add(rm);
    }

    // doors, boarded planks, cracks, scaffolding
    const doorGeo = new THREE.BoxGeometry(0.32, 0.5, 0.06).translate(0, 0.25, 0);
    const doors = new THREE.InstancedMesh(doorGeo, new THREE.MeshLambertMaterial({ color: "#2a1d18" }), live.length);
    const plankGeo = mergeGeometries([
      new THREE.BoxGeometry(0.62, 0.09, 0.05).rotateZ(0.6).translate(0, 0.27, 0.05),
      new THREE.BoxGeometry(0.62, 0.09, 0.05).rotateZ(-0.6).translate(0, 0.27, 0.05),
    ])!;
    const boarded = live.filter((b) => b.boarded);
    const planks = new THREE.InstancedMesh(plankGeo, new THREE.MeshLambertMaterial({ color: "#c08a4e" }), Math.max(1, boarded.length));
    planks.count = boarded.length;
    const crackGeo = new THREE.BufferGeometry();
    crackGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.08, 0.25, 0, -0.05, 0.25, 0, 0.08, 0.25, 0, 0.02, 0.5, 0, -0.05, 0.25, 0, 0.02, 0.5, 0, 0.12, 0.72, 0, -0.02, 0.5, 0], 3));
    crackGeo.computeVertexNormals();
    const crackCount = live.reduce((s, b) => s + (b.crackLevel ?? 0), 0);
    const cracks = new THREE.InstancedMesh(crackGeo, new THREE.MeshBasicMaterial({ color: "#1b120e", side: THREE.DoubleSide }), Math.max(1, crackCount));
    cracks.count = crackCount;
    const scaff = live.filter((b) => b.scaffolding && !b.ghost);
    const scaffMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1.8, 1, 1.8, 1, 3, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: "#d9b77e", wireframe: true, transparent: true, opacity: 0.55 }), Math.max(1, scaff.length));
    scaffMesh.count = scaff.length;
    let pi = 0, ci = 0, si = 0;
    live.forEach((b, i) => {
      const p = placedById.get(b.id)!;
      const rot = (hashString(b.id) % 4) * (Math.PI / 2);
      const w = p.footprint * 1.05;
      // door on the face pointing outward (+z of the rotated building)
      const face = (shapeOf(b) === 0 ? 0.75 : 0.72) * w;
      const dx = Math.sin(rot) * face, dz = Math.cos(rot) * face;
      this.dummy.position.set(p.x + dx, 0, p.z + dz);
      this.dummy.rotation.set(0, rot, 0);
      this.dummy.scale.set(Math.max(1, w * 0.8), Math.max(1, w * 0.8), 1);
      this.dummy.updateMatrix();
      doors.setMatrixAt(i, this.dummy.matrix);
      if (b.boarded) planks.setMatrixAt(pi++, this.dummy.matrix);
      for (let k = 0; k < (b.crackLevel ?? 0); k++) {
        const h = b.height * (0.25 + 0.22 * k);
        this.dummy.position.set(p.x + Math.sin(rot) * (face + 0.01) + Math.cos(rot) * (k - 1) * 0.35 * w, h - 0.2, p.z + Math.cos(rot) * (face + 0.01) - Math.sin(rot) * (k - 1) * 0.35 * w);
        this.dummy.scale.set(w * 1.2, Math.min(b.height * 0.4, 1.6 * w), 1);
        this.dummy.updateMatrix();
        cracks.setMatrixAt(ci++, this.dummy.matrix);
      }
      if (b.scaffolding && !b.ghost) {
        this.dummy.position.set(p.x, 0, p.z);
        this.dummy.rotation.set(0, rot, 0);
        this.dummy.scale.set(w, b.height + 0.4, w);
        this.dummy.updateMatrix();
        scaffMesh.setMatrixAt(si++, this.dummy.matrix);
      }
    });
    this.dynamic.add(doors, planks, cracks, scaffMesh);

    // heat rings (pulsed every frame) + emitters
    this.hotList = [];
    this.emitters = [];
    const hot = live.filter((b) => b.hot);
    const ringMesh = new THREE.InstancedMesh(new THREE.RingGeometry(1.25, 1.55, 40).rotateX(-Math.PI / 2).translate(0, 0.06, 0), new THREE.MeshBasicMaterial({ color: "#ff3d1f", transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }), Math.max(1, hot.length));
    ringMesh.count = hot.length;
    ringMesh.frustumCulled = false;
    hot.forEach((b, i) => {
      const p = placedById.get(b.id)!;
      this.hotList.push({ b, p, idx: i });
      this.emitters.push({ x: p.x, y: b.height, z: p.z, kind: 0, rate: emberRate(b.heatRatio, true), life: 2.6, acc: 0 });
    });
    this.ringMesh = ringMesh;
    this.dynamic.add(ringMesh);
    for (const b of live) {
      const p = placedById.get(b.id)!;
      if (b.ghost) this.emitters.push({ x: p.x, y: 0.2, z: p.z, kind: 2, rate: 0.9, life: 4, acc: 0 });
      else if (!b.hot && (b.metrics.volumeH1 ?? 0) > 0 && shapeOf(b) === 0) this.emitters.push({ x: p.x + 0.35 * p.footprint, y: b.height + 0.7, z: p.z, kind: 1, rate: 0.35 + Math.min(1.2, Math.log10(1 + (b.metrics.volumeH1 ?? 0)) / 5), life: 3.5, acc: 0 });
    }

    // district labels
    for (const d of layout.districts) {
      const district = districts.find((x) => x.id === d.id);
      if (!district) continue;
      const el = document.createElement("div");
      el.className = "district-label";
      el.dataset.kind = district.kind;
      const pct = district.id === DOWNTOWN ? `${district.count} majors` : `${(district.share * 100).toFixed(1)}% of long-tail vol`;
      el.innerHTML = `<b>${escapeHtml(district.name)}</b><span class="num">${pct}</span>`;
      const obj = new CSS2DObject(el);
      obj.position.set(d.label[0], 3, d.label[1]);
      this.dynamic.add(obj);
    }
    if (layout.ghostTown) {
      const el = document.createElement("div");
      el.className = "district-label";
      el.dataset.kind = "ghost";
      const n = live.filter((b) => b.ghost).length;
      el.innerHTML = `<b>Ghost Town</b><span class="num">${n} with collapsed liquidity</span>`;
      const obj = new CSS2DObject(el);
      obj.position.set((layout.ghostTown.x0 + layout.ghostTown.x1) / 2, 4, layout.ghostTown.z0 - 3);
      this.dynamic.add(obj);
    }

    this.spawnVillagers(trades);
    if (this.selected && !this.byId.has(this.selected)) this.select(null);
  }

  private buildRoads(layout: Layout): void {
    const quads: number[] = [];
    const push = (pts: [number, number][], w: number) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[i]!, [x1, z1] = pts[i + 1]!;
        const dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz) || 1;
        const nx = (-dz / l) * w, nz = (dx / l) * w;
        quads.push(x0 + nx, 0.03, z0 + nz, x0 - nx, 0.03, z0 - nz, x1 + nx, 0.03, z1 + nz, x0 - nx, 0.03, z0 - nz, x1 - nx, 0.03, z1 - nz, x1 + nx, 0.03, z1 + nz);
      }
    };
    layout.roads.forEach((r, i) => push(r, i < 2 ? 0.55 : 0.3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(quads, 3));
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: "#6b5a4a", side: THREE.DoubleSide, transparent: true, opacity: 0.75, depthWrite: false }));
    mesh.renderOrder = 1;
    this.dynamic.add(mesh);
  }

  /** one villager per wallet, from that wallet's most recent real trade on a visible building */
  private spawnVillagers(trades: Record<string, TradeLite[]>): void {
    const latest = new Map<string, { t: TradeLite; building: string }>();
    for (const [building, list] of Object.entries(trades)) {
      if (!this.byId.has(building)) continue;
      for (const t of list) {
        const prev = latest.get(t.wallet);
        if (!prev || prev.t.ts < t.ts) latest.set(t.wallet, { t, building });
      }
    }
    const want = [...latest.entries()].sort((a, b) => (a[1].t.ts < b[1].t.ts ? 1 : -1)).slice(0, 390);
    const keep = new Set(want.map(([w]) => w));
    for (const v of [...this.sim.villagers]) if (v.kind !== "you" && (!keep.has(v.id) || !this.byId.has(v.building))) this.sim.remove(v.id);
    for (const [wallet, { t, building }] of want) {
      const pick = this.byId.get(building)!;
      const home = this.doorOf(pick);
      const ang = Math.atan2(pick.placed.z, pick.placed.x) + (this.sim.random() - 0.5) * 0.3;
      const exitR = pick.building.ring === "ghost" ? 0 : RING_RADII.frontier + 4;
      const exit: V2 = exitR ? { x: Math.cos(ang) * exitR, z: Math.sin(ang) * exitR } : { x: pick.placed.x + 12, z: pick.placed.z };
      const existing = this.sim.get(wallet);
      if (existing && existing.building === building && existing.kind === t.kind) continue;
      this.sim.upsert({ id: wallet, wallet, kind: t.kind, usd: t.usd, size: sizeForUsd(t.usd), pnlPositive: null, building, home, exit });
    }
  }

  doorOf(p: Pick): V2 {
    const rot = (hashString(p.building.id) % 4) * (Math.PI / 2);
    const face = p.placed.footprint * 1.05 + 0.7;
    return { x: p.placed.x + Math.sin(rot) * face, z: p.placed.z + Math.cos(rot) * face };
  }

  /** your house (wallet connect): a small golden house at a fixed lot near downtown + your villager touring your holdings */
  setYou(wallet: string | null, holdings: string[], pnlPositive: boolean | null): string[] {
    if (this.youHouse) { this.scene.remove(this.youHouse); this.youHouse = null; }
    this.sim.remove("__you__");
    if (!wallet) return [];
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 1.4).translate(0, 0.55, 0), new THREE.MeshLambertMaterial({ color: "#ffd27a", emissive: "#5a3a10", flatShading: true }));
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.8, 4).rotateY(Math.PI / 4).translate(0, 1.5, 0), new THREE.MeshLambertMaterial({ color: pnlPositive === null ? "#8a7f70" : pnlPositive ? "#5fbf7a" : "#d0584c", flatShading: true }));
    g.add(body, roof);
    g.position.set(0, 0, 0);
    g.name = "your-house";
    this.scene.add(g);
    this.youHouse = g;
    const targets = holdings.filter((h) => this.byId.has(h));
    const route = targets.map((h) => this.doorOf(this.byId.get(h)!));
    this.sim.upsert({ id: "__you__", wallet, kind: "you", usd: null, size: 1.4, pnlPositive, building: targets[0] ?? "", home: { x: 1.5, z: 1.5 }, exit: { x: 0, z: 0 }, start: { x: 1.5, z: 1.5 }, route: route.length ? route : [{ x: 1.5, z: 1.5 }] });
    return targets;
  }

  select(id: string | null): void {
    this.selected = id;
    const p = id ? this.byId.get(id) : undefined;
    if (!p) {
      this.selectionRing.visible = false;
      this.sim.setFocus(null);
      this.events.onSelect(null);
      return;
    }
    this.selectionRing.visible = true;
    this.selectionRing.position.set(p.placed.x, 0.08, p.placed.z);
    this.selectionRing.scale.setScalar(p.placed.footprint * 1.9);
    this.sim.setFocus(id, this.doorOf(p), 34);
    const to = new THREE.Vector3(p.placed.x, p.building.height * 0.4, p.placed.z);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const dist = Math.min(80, Math.max(52, this.camera.position.distanceTo(this.controls.target) * 0.75));
    this.focusAnim = { from: this.controls.target.clone(), to, camFrom: this.camera.position.clone(), camTo: to.clone().add(dir.multiplyScalar(dist)), t: 0 };
    this.events.onSelect(p);
  }

  pick(id: string): Pick | undefined {
    return this.byId.get(id);
  }
  allPicks(): Pick[] {
    return [...this.byId.values()];
  }

  private onMove = (e: PointerEvent) => {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.pointerPx = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  private onLeave = () => { this.pointer.set(-9, -9); this.events.onHover(null, null, 0, 0); };
  private onClick = () => {
    const hit = this.raycastBuilding();
    this.select(hit?.building.id ?? null);
  };

  private raycastBuilding(): Pick | null {
    if (this.pointer.x < -2) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.buildingMeshes.map((m) => m.mesh), false);
    const h = hits[0];
    if (!h || h.instanceId === undefined) return null;
    const entry = this.buildingMeshes.find((m) => m.mesh === h.object);
    const id = entry?.ids[h.instanceId];
    return id ? this.byId.get(id) ?? null : null;
  }

  private raycastVillager(): { wallet: string; kind: string; usd: number | null } | null {
    if (this.pointer.x < -2 || !this.villagerMesh.count) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const h = this.raycaster.intersectObject(this.villagerMesh, false)[0];
    if (!h || h.instanceId === undefined) return null;
    const v = this.sim.villagers[h.instanceId];
    return v ? { wallet: v.wallet, kind: v.kind, usd: v.usd } : null;
  }

  private onResize = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  };

  /** narrative rotation: wind leans toward the district that gained the most share since the last snapshot */
  setWindToward(angle: number | null, strength: number): void {
    if (angle === null) { this.windTarget = null; return; }
    this.windTarget = { angle, strength };
  }
  private windTarget: { angle: number; strength: number } | null = null;

  private loop = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const frameDt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const start = performance.now();
    this.t += frameDt;

    // fixed-timestep agents
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= DT && steps < 2) { this.sim.step(DT); this.acc -= DT; steps++; }
    if (steps === 2) this.acc = 0;

    if (this.windTarget) this.field.steerBias(this.windTarget.angle, 0.004, this.windTarget.strength);
    for (const e of this.emitters) emit(e.kind === 0 ? this.embers : this.soft, e, frameDt);
    this.embers.step(frameDt, this.field, this.t);
    this.soft.step(frameDt, this.field, this.t);
    this.syncPoints();
    this.syncVillagers();
    this.syncRings();

    if (this.focusAnim) {
      const f = this.focusAnim;
      f.t = Math.min(1, f.t + frameDt / 0.9);
      const k = 1 - Math.pow(1 - f.t, 3);
      this.controls.target.lerpVectors(f.from, f.to, k);
      this.camera.position.lerpVectors(f.camFrom, f.camTo, k);
      if (f.t >= 1) this.focusAnim = null;
    }
    // keep the target inside the map
    const tg = this.controls.target;
    const tr = Math.hypot(tg.x - 12, tg.z);
    if (tr > 75) { tg.x = 12 + ((tg.x - 12) / tr) * 75; tg.z = (tg.z / tr) * 75; }
    this.controls.update();
    if (this.selectionRing.visible) (this.selectionRing.material as THREE.MeshBasicMaterial).opacity = 0.65 + 0.3 * Math.sin(this.t * 3);

    if (++this.hoverThrottle % 3 === 0) {
      const b = this.raycastBuilding();
      const v = b ? null : this.raycastVillager();
      this.events.onHover(b, v, this.pointerPx.x, this.pointerPx.y);
      this.renderer.domElement.style.cursor = b ? "pointer" : "";
    }

    this.renderer.info.reset();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.frameTimes.push(performance.now() - start);
    if (this.frameTimes.length > 600) this.frameTimes.shift();
  };

  private syncPoints(): void {
    for (const [pts, pool] of [[this.emberPts, this.embers], [this.softPts, this.soft]] as const) {
      const col = pts.geometry.attributes.color as THREE.BufferAttribute;
      const arr = col.array as Float32Array;
      for (let i = 0; i < pool.capacity; i++) {
        const life = pool.life[i]!;
        if (life <= 0) continue;
        const k = life / (pool.maxLife[i] || 1);
        const kind = pool.kind[i]!;
        if (kind === 0) { arr[i * 3] = 1; arr[i * 3 + 1] = 0.25 + 0.45 * k; arr[i * 3 + 2] = 0.08 * k; }
        else if (kind === 1) { const g = 0.35 + 0.3 * k; arr[i * 3] = g; arr[i * 3 + 1] = g * 0.95; arr[i * 3 + 2] = g * 1.05; }
        else { const g = 0.45 * k + 0.1; arr[i * 3] = g * 1.05; arr[i * 3 + 1] = g; arr[i * 3 + 2] = g * 0.85; }
      }
      col.needsUpdate = true;
      (pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private buyColor = new THREE.Color("#ffa95a");
  private sellColor = new THREE.Color("#74c7e6");
  private youColor = new THREE.Color("#fff1a8");
  private syncVillagers(): void {
    const vs = this.sim.villagers;
    let pouches = 0;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      const s = v.size;
      this.dummy.position.set(v.mover.pos.x, 0.02 + Math.abs(Math.sin(this.t * 9 + i)) * 0.06 * Math.min(1, v.mover.speed()), v.mover.pos.z);
      this.dummy.rotation.set(0, Math.atan2(v.mover.vel.x, v.mover.vel.z), 0);
      this.dummy.scale.set(s, s, s);
      this.dummy.updateMatrix();
      this.villagerMesh.setMatrixAt(i, this.dummy.matrix);
      this.villagerMesh.setColorAt(i, v.kind === "you" ? this.youColor : v.kind === "buy" ? this.buyColor : this.sellColor);
      if (v.pnlPositive) {
        this.dummy.position.y += 0.55 * s;
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        this.pouchMesh.setMatrixAt(pouches++, this.dummy.matrix);
      }
    }
    this.villagerMesh.count = vs.length;
    this.villagerMesh.instanceMatrix.needsUpdate = true;
    if (this.villagerMesh.instanceColor) this.villagerMesh.instanceColor.needsUpdate = true;
    this.pouchMesh.count = pouches;
    this.pouchMesh.instanceMatrix.needsUpdate = true;
  }

  private syncRings(): void {
    const m = this.ringMesh;
    if (!m || !this.hotList.length) return;
    for (const { b, p, idx } of this.hotList) {
      const s = p.footprint * pulse(b.heatRatio ?? 3, this.t + idx * 0.37);
      this.dummy.position.set(p.x, 0, p.z);
      this.dummy.rotation.set(0, 0, 0);
      this.dummy.scale.set(s, 1, s);
      this.dummy.updateMatrix();
      m.setMatrixAt(idx, this.dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }

  renderInfo() {
    return { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles, buildings: this.byId.size, villagers: this.sim.villagers.length, particles: this.embers.alive + this.soft.alive };
  }

  /** for perf tests: fill the particle pools to the requested count */
  stress(particles: number): void {
    for (let i = 0; i < particles; i++) {
      const pool = i % 3 === 0 ? this.soft : this.embers;
      pool.spawn((Math.random() - 0.5) * 100, 2 + Math.random() * 6, (Math.random() - 0.5) * 100, (i % 3 === 0 ? 1 : 0) as 0 | 1, 30);
    }
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("resize", this.onResize);
    this.controls.dispose();
    this.clearDynamic();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}

function shapeOf(b: Building): number {
  return b.district === DOWNTOWN ? 1 : hashString(b.district) % SHAPES;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
