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
import { landscape } from "./landscape";
import { hashString } from "@/sim/rng";
import { sizeForUsd, VillageSim, type V2 } from "@/sim/agents";
import { emberRate, emit, FlowField, ParticlePool, pulse, type Emitter } from "@/sim/particles";
import type { TradeLite } from "@/shared/types";

export const DISTRICT_COLORS = ["#d85a3d", "#368aca", "#f5a72e", "#a055b2", "#1ba998", "#eb7060", "#5988ba", "#d9752e", "#829448", "#ba517d"];
export function districtColor(id: string, idx: number): string {
  if (id === DOWNTOWN) return "#df4930";
  if (id === GHOST_TOWN) return "#606a75";
  return DISTRICT_COLORS[idx % DISTRICT_COLORS.length]!;
}

type Pick = { building: Building; placed: PlacedBuilding };
export type Walker = {
  wallet:string; kind:string; usd:number|null; symbol:string; tradeAt?:string; pnlPositive:boolean|null;
};
export type SceneEvents = {
  onWalker: (v: Walker | null)=>void;
  onHover: (p: Pick | null, villager: Walker | null, x: number, y: number) => void;
  onSelect: (p: Pick | null) => void;
};

const SHAPES = 3;
const DT = 1 / 60;

function gable() {
  const tri = new THREE.Shape();
  tri.moveTo(-.95,0); tri.lineTo(0,.83); tri.lineTo(.95,0); tri.closePath();
  return new THREE.ExtrudeGeometry(tri,{depth:1.85,bevelEnabled:false}).translate(0,0,-.925);
}

function facade() {
  const panes: THREE.BufferGeometry[] = [];
  for (const x of [-.48,.48]) {
    for (const y of [.38,.78]) {
      panes.push(new THREE.BoxGeometry(.26,.19,.04).translate(x,y,.76));
      panes.push(new THREE.BoxGeometry(.04,.19,.26).translate(.76,y,x));
    }
  }
  return mergeGeometries(panes);
}

export class VillageScene {
  readonly renderer: THREE.WebGLRenderer;
  private labelsDirty=true;
  private labels: CSS2DRenderer;
  private scene = new THREE.Scene();
  private motion = new THREE.Scene();
  private backdrop = new THREE.WebGLRenderTarget(1,1,{depthTexture:new THREE.DepthTexture(1,1)});
  private maxCalls=0;
  private maxTriangles=0;
  private samples: number[][]=[];
  private lastFrame=0;
  private staticLayer() {
    // Keep the town's depth too, so a walker disappears behind a house or hill.
    const quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
      uniforms:{town:{value:this.backdrop.texture},depthMap:{value:this.backdrop.depthTexture}},
      vertexShader:`varying vec2 vUv;
        void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
      fragmentShader:`varying vec2 vUv;
        uniform sampler2D town;
        uniform sampler2D depthMap;
        void main(){
          gl_FragColor=texture2D(town,vUv);
          gl_FragDepth=texture2D(depthMap,vUv).x;
          #include <colorspace_fragment>
        }`
    }));
    quad.renderOrder=-10;
    quad.frustumCulled=false;
    this.motion.add(quad);
  }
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
  private headMesh: THREE.InstancedMesh;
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
  private land = landscape();

  readonly frameTimes: number[] = [];
  private disposed = false;
  private lastTrades:Record<string,TradeLite[]>={};
  private lots:Layout|null=null;
  private youHouse: THREE.Group | null = null;
  private dummy = new THREE.Object3D();
  private tmpColor = new THREE.Color();
  private hoverThrottle = 0;

  constructor(private host: HTMLElement, private events: SceneEvents, opts: { antialias?: boolean } = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(host.clientWidth, host.clientHeight);
    this.renderer.info.autoReset = false;
    this.backdrop.texture.colorSpace=THREE.SRGBColorSpace;
    this.backdrop.samples=opts.antialias===false?0:4;
    this.staticLayer();
    host.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.setSize(host.clientWidth, host.clientHeight);
    Object.assign(this.labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    host.appendChild(this.labels.domElement);

    this.scene.background = new THREE.Color("#bce9f2");
    this.scene.fog = new THREE.Fog("#caf0e0", 160, 258);
    this.camera = new THREE.PerspectiveCamera(32, host.clientWidth / host.clientHeight, 1, 460);
    this.camera.position.set(39, 92, 102);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(4, 0, -3);
    this.controls.addEventListener("change",()=>{this.labelsDirty=true;});
    this.controls.enableDamping = true;
    this.controls.minPolarAngle = 0.45;
    this.controls.maxPolarAngle = 1.08;
    this.controls.minDistance = 22;
    this.controls.maxDistance = 198;
    this.controls.screenSpacePanning = false;

    this.scene.add(new THREE.HemisphereLight("#fff8ef", "#ffe2cf", 1.76));
    const sun = new THREE.DirectionalLight("#fff2cc", 2.26);
    sun.position.set(-72, 108, 54);
    this.scene.add(sun, this.land.group);
    this.motion.add(sun.clone(),new THREE.HemisphereLight("#fff8ef","#ffe2cf",1.76));
    this.scene.add(this.dynamic);

    const coat=mergeGeometries([
      new THREE.BoxGeometry(.42,.41,.34).translate(0,.34,0),
      new THREE.BoxGeometry(.55,.22,.27).translate(0,.38,0),
      new THREE.BoxGeometry(.49,.14,.46).translate(0,.89,-.02)
    ]);
    this.villagerMesh = new THREE.InstancedMesh(coat,new THREE.MeshLambertMaterial(),400);
    const face=mergeGeometries([
      new THREE.BoxGeometry(.44,.35,.4).translate(0,.69,0),
      ...[-.12,.12].map(x=>new THREE.BoxGeometry(.15,.14,.21).translate(x,.07,0))
    ]);
    this.headMesh=new THREE.InstancedMesh(face,new THREE.MeshLambertMaterial({color:"#ffca90"}),400);
    this.headMesh.frustumCulled=false;
    this.motion.add(this.headMesh);
    this.villagerMesh.count = 0;
    this.villagerMesh.frustumCulled = false;
    this.villagerMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(420 * 3), 3);
    this.motion.add(this.villagerMesh);
    this.pouchMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 6, 4), new THREE.MeshBasicMaterial({ color: "#ffd66b" }), 420);
    this.pouchMesh.count = 0;
    this.pouchMesh.frustumCulled = false;
    this.motion.add(this.pouchMesh);

    this.selectionRing = new THREE.Mesh(new THREE.RingGeometry(1, 1.18, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#ffd38a", transparent: true, opacity: 0.95, depthWrite: false }));
    this.selectionRing.visible = false;
    this.motion.add(this.selectionRing);

    this.emberPts = this.makePoints(this.embers, THREE.NormalBlending, 0.65);
    this.softPts = this.makePoints(this.soft, THREE.NormalBlending, 0.65);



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
    this.motion.add(pts);
    return pts;
  }

  private clearDynamic(): void {
    for (const o of [...this.dynamic.children]) {
      this.dynamic.remove(o);
      o.traverse((n) => {
        if (n instanceof CSS2DObject) n.element.remove();
        if (n instanceof THREE.Mesh) {
          n.geometry.dispose();
          n.material.dispose();
          if(n instanceof THREE.InstancedMesh) n.dispose();
        }
      });
    }
    this.buildingMeshes = [];
    if(this.ringMesh) {
      this.motion.remove(this.ringMesh);
      this.ringMesh.geometry.dispose();
      (this.ringMesh.material as THREE.Material).dispose();
      this.ringMesh.dispose();
    }
    this.ringMesh = null;
  }

  /** (Re)build everything that depends on the snapshot. */
  setVillage(buildings: Building[], districts: District[], layout: Layout, trades: Record<string, TradeLite[]>): void {
    this.clearDynamic();
    this.labelsDirty=true;
    this.byId.clear();
    const placedById = new Map(layout.buildings.map((p) => [p.id, p]));
    const dIndex = new Map(districts.map((d, i) => [d.id, i]));
    const live = buildings.filter((b) => placedById.has(b.id));
    for (const b of live) this.byId.set(b.id, { building: b, placed: placedById.get(b.id)! });
    this.land.paint(layout,districts,this.byId);

    // Local transforms keep roofs, trim and openings attached even on leaning ghosts.
    const part = (geometry: THREE.BufferGeometry, list: Building[], mount: (b:Building,w:number)=>string, pickable=false) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geometry,new THREE.MeshLambertMaterial({flatShading:true}),list.length);
      const basis = new THREE.Object3D();
      list.forEach((b,i)=>{
        const p=placedById.get(b.id)!;
        basis.position.set(p.x,0,p.z);
        basis.rotation.set(0,orientation(b),b.ghost?.19:0,"YXZ");
        basis.updateMatrix();
        this.dummy.position.set(0,0,0);
        this.dummy.rotation.set(0,0,0);
        this.dummy.scale.set(p.footprint,b.height,p.footprint);
        const color=mount(b,p.footprint);
        this.dummy.updateMatrix();
        mesh.setMatrixAt(i,basis.matrix.multiply(this.dummy.matrix));
        mesh.setColorAt(i,this.tmpColor.set(color));
      });
      this.dynamic.add(mesh);
      if(pickable) this.buildingMeshes.push({mesh,ids:list.map(b=>b.id)});
    };
    part(new THREE.BoxGeometry(1.5,1,1.5).translate(0,.5,0),live,
      b=>b.ghost?"#a5a59f":["#ffebc0","#ffce91","#fce6ad"][shapeOf(b)]!,true);
    for(let k=0;k<SHAPES;k++) {
      const list=live.filter(b=>shapeOf(b)===k);
      const roof=k===1 ? new THREE.ConeGeometry(1.32,1.24,4).rotateY(Math.PI/4).translate(0,.62,0) : gable();
      part(roof,list,(b,w)=>{
        this.dummy.position.y=b.height;
        this.dummy.scale.set(w,w*(k===2?1.35:1),w);
        return districtColor(b.district,dIndex.get(b.district)??0);
      },true);
    }
    part(new THREE.BoxGeometry(1.68,.11,1.68),live,(b,w)=>{
      this.dummy.position.y=b.height-.04;
      this.dummy.scale.set(w,1,w);
      return b.ghost?"#55555b":"#975037";
    });
    part(facade(),live,b=>b.ghost?"#393743":"#49708a");
    part(new THREE.BoxGeometry(.26,.76,.27),live.filter(b=>shapeOf(b)===0&&!b.ghost),(b,w)=>{
      this.dummy.position.set(.39*w,b.height+.57*w,-.3*w);
      this.dummy.scale.setScalar(w);
      return "#a35a3b";
    });

    // doors, boarded planks, cracks, scaffolding
    part(new THREE.BoxGeometry(.39,.55,.08).translate(0,.275,.77),live,() => "#693f2c");
    const plankGeo = mergeGeometries([-.65,.65].map(a =>
      new THREE.BoxGeometry(.63,.105,.06).rotateZ(a).translate(0,.28,.84)));
    part(plankGeo,live.filter(b=>b.boarded),()=>"#d69a58");
    const crackGeo = new THREE.BufferGeometry();
    crackGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 0.08, 0.25, 0, -0.05, 0.25, 0, 0.08, 0.25, 0, 0.02, 0.5, 0, -0.05, 0.25, 0, 0.02, 0.5, 0, 0.12, 0.72, 0, -0.02, 0.5, 0], 3));
    crackGeo.computeVertexNormals();
    for(let i=0;i<3;i++){
      const damaged=live.filter(b=>(b.crackLevel??0)>i);
      part(crackGeo.clone(),damaged,(b,w)=>{
        this.dummy.position.set((i-1)*.36*w,.52*b.height,.8*w);
        this.dummy.scale.set(w,b.height*.63,w);
        return "#43271c";
      });
    }
    const frame=mergeGeometries([
      ...[-.86,.86].map(x=>new THREE.BoxGeometry(.08,1.2,.08).translate(x,.6,.85)),
      ...[.3,.75,1.1].map(y=>new THREE.BoxGeometry(1.94,.06,.11).translate(0,y,.85)),
      new THREE.BoxGeometry(1.9,.06,.08).rotateZ(.46).translate(0,.6,.86)
    ]);
    part(frame,live.filter(b=>b.scaffolding),()=>"#b47937");

    // heat rings (pulsed every frame) + emitters
    this.hotList = [];
    this.emitters = [];
    const hot = live.filter((b) => b.hot);
    const ringMesh = new THREE.InstancedMesh(new THREE.RingGeometry(1.25, 1.55, 40).rotateX(-Math.PI / 2).translate(0, 0.06, 0), new THREE.MeshBasicMaterial({ color: "#ff3d1f", transparent: true, opacity: 0.85, depthWrite: false }), Math.max(1, hot.length));
    ringMesh.count = hot.length;
    ringMesh.frustumCulled = false;
    hot.forEach((b, i) => {
      const p = placedById.get(b.id)!;
      const bubble = document.createElement("button");
      bubble.className="heat-icon";
      bubble.setAttribute("aria-label",b.symbol+" · "+b.heatRatio!.toFixed(2)+"× heat");
      bubble.innerHTML='<svg width="19" height="21" viewBox="0 0 24 24"><path fill="#ff542a" d="M12 1Q26 13 18 21Q12 26 5 20Q0 15 7 7L9 12Q13 9 12 1Z"/><path fill="#ffc632" d="M12 12Q19 18 14 22Q8 24 9 18Z"/></svg>';
      bubble.onclick=()=>this.select(b.id);
      bubble.onpointerenter=e=>this.events.onHover(this.byId.get(b.id)!,null,e.clientX,e.clientY);
      bubble.onpointerleave=this.onLeave;
      const flag=new CSS2DObject(bubble);
      flag.position.set(p.x,b.height+p.footprint+2.5,p.z);
      this.dynamic.add(flag);
      this.hotList.push({ b, p, idx: i });
      this.emitters.push({ x: p.x, y: b.height, z: p.z, kind: 0, rate: emberRate(b.heatRatio, true), life: 2.6, acc: 0 });
    });
    this.ringMesh = ringMesh;
    this.motion.add(ringMesh);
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
      const pct = district.id === DOWNTOWN ? `${district.count} majors` : `${(district.share * 100).toFixed(1)}% · 24h`;
      el.innerHTML = `<b>${escapeHtml(district.id===DOWNTOWN?"Downtown":district.name)}</b><span class="num">${pct}</span>`;
      const obj = new CSS2DObject(el);
      obj.position.set(d.label[0], 3, d.label[1]);
      this.dynamic.add(obj);
    }
    if (layout.ghostTown) {
      const el = document.createElement("div");
      el.className = "district-label";
      el.dataset.kind = "ghost";
      const n = live.filter((b) => b.ghost).length;
      el.innerHTML = `<b>Ghost Town</b><span class="num">${n} ghosts</span>`;
      const obj = new CSS2DObject(el);
      obj.position.set(layout.ghostTown.x0 + 2, 4, layout.ghostTown.z0 - 3);
      this.dynamic.add(obj);
    }

    this.lastTrades=trades;
    this.lots=layout;
    this.spawnVillagers(trades,layout);
    if (this.selected) {
      const selected=this.byId.get(this.selected);
      if(!selected) this.select(null);
      else {
        this.selectionRing.position.set(selected.placed.x,.08,selected.placed.z);
        this.sim.setFocus(this.selected,this.doorOf(selected),34);
        this.events.onSelect(selected);
      }
    }
  }

  /** one villager per wallet, from that wallet's most recent real trade on a visible building */
  private spawnVillagers(trades: Record<string, TradeLite[]>,layout:Layout): void {
    const latest = new Map<string, { t: TradeLite; building: string }>();
    for (const [building, list] of Object.entries(trades)) {
      if (!this.byId.has(building)) continue;
      for (const t of list) {
        const prev = latest.get(t.wallet);
        if (!prev || prev.t.ts < t.ts) latest.set(t.wallet, { t, building });
      }
    }
    const visitor=this.sim.get("__you__");
    if(visitor)latest.delete(visitor.wallet);
    const want = [...latest.entries()].sort((a, b) => (a[1].t.ts < b[1].t.ts ? 1 : -1)).slice(0, this.sim.max-Number(!!this.sim.get("__you__")));
    const keep = new Set(want.map(([w]) => w));
    for (const v of [...this.sim.villagers]) if (v.kind !== "you" && (!keep.has(v.id) || !this.byId.has(v.building))) this.sim.remove(v.id);
    for (const [wallet, { t, building }] of want) {
      const pick = this.byId.get(building)!;
      const home = this.doorOf(pick);
      const ang = Math.atan2(pick.placed.z, pick.placed.x) + (this.sim.random() - 0.5) * 0.3;
      const exitR = pick.building.ring === "ghost" ? 0 : RING_RADII.frontier + 4;
      const exit: V2 = exitR ? { x: Math.cos(ang) * exitR, z: Math.sin(ang) * exitR } : { x: pick.placed.x + 12, z: pick.placed.z };
      const existing = this.sim.get(wallet);
      const road = t.kind==="sell" && pick.building.ring!=="ghost"
        ? layout.roads.slice(2).map(line=>line.map(([x,z])=>({x,z}))).sort((a,b)=>distance(a.at(-1)!,exit)-distance(b.at(-1)!,exit))[0]
        : undefined;
      if (existing && existing.building === building && existing.kind === t.kind && existing.tradeAt===t.ts) {
        Object.assign(existing,{home,exit,road});
        continue;
      }
      this.sim.upsert({ id: wallet, wallet, kind: t.kind, tradeAt:t.ts, road, usd: t.usd, size: sizeForUsd(t.usd), pnlPositive: null, building, home, exit });
    }
  }

  doorOf(p: Pick): V2 {
    const rot = orientation(p.building);
    const face = p.placed.footprint * 1.05 + 0.7;
    return { x: p.placed.x + Math.sin(rot) * face, z: p.placed.z + Math.cos(rot) * face };
  }

  /** your house (wallet connect): a small golden house at a fixed lot near downtown + your villager touring your holdings */
  tourTargets:string[]=[];
  setYou(wallet: string | null, holdings: string[], pnlPositive: boolean | null,pnl:number|null=null): string[] {
    this.labelsDirty=true;
    const you=this.sim.get("__you__");
    const start=you?.wallet===wallet?you.mover.pos:{x:1.8,z:1.5};
    if(this.youHouse){
      this.youHouse.traverse(o=>{
        if(o instanceof CSS2DObject)o.element.remove();
        if(o instanceof THREE.Mesh){o.geometry.dispose();o.material.dispose();}
      });
      this.scene.remove(this.youHouse);
      this.youHouse=null;
    }
    this.sim.remove("__you__");
    this.tourTargets=[];
    if(!wallet){
      if(you&&this.lots)this.spawnVillagers(this.lastTrades,this.lots);
      return [];
    }
    this.sim.remove(wallet);
    if(this.sim.villagers.length===this.sim.max)this.sim.remove(this.sim.villagers.at(-1)!.id);
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 1.4).translate(0, 0.55, 0), new THREE.MeshLambertMaterial({ color: "#ffd27a", emissive: "#5a3a10", flatShading: true }));
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.15, 0.8, 4).rotateY(Math.PI / 4).translate(0, 1.5, 0), new THREE.MeshLambertMaterial({ color: pnlPositive === null || pnl===0 ? "#8a7f70" : pnlPositive ? "#5fbf7a" : "#d0584c", flatShading: true }));
    g.add(body, roof);
    g.position.set(2.12,0,.45);
    const el=document.createElement("div");
    el.className="home-label";
    el.textContent="Your house · PnL "+(pnl===null?"unknown":"$"+pnl.toLocaleString());
    el.title=wallet+" · "+(pnl??"unknown");
    const badge=new CSS2DObject(el);
    badge.position.y=4;
    g.add(badge);
    g.name = "your-house";
    this.scene.add(g);
    this.youHouse = g;
    const targets = [...new Set(holdings.filter((h)=>this.byId.has(h)))];
    this.tourTargets=targets;
    const route = targets.map((h) => this.doorOf(this.byId.get(h)!));
    this.sim.upsert({ id: "__you__", wallet, kind: "you", usd: null, size: 1.4, pnlPositive, building: targets[0] ?? "", home: { x: 1.5, z: 1.5 }, exit: { x: 0, z: 0 }, start, route: route.length ? route : [{ x: 1.5, z: 1.5 }] });
    return targets;
  }

  overview() {
    this.focusAnim={from:this.controls.target.clone(), to:new THREE.Vector3(4,0,-3), camFrom:this.camera.position.clone(), camTo:new THREE.Vector3(39,92,102),t:0};
  }

  select(id: string | null): void {
    this.labelsDirty=true;
    this.events.onWalker(null);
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
    const dist = Math.min(44, Math.max(30, this.camera.position.distanceTo(this.controls.target) * 0.75));
    if (this.host.clientWidth > 760) to.addScaledVector(new THREE.Vector3(dir.z,0,-dir.x).normalize(),dist*.14);
    this.focusAnim = { from: this.controls.target.clone(), to, camFrom: this.camera.position.clone(), camTo: to.clone().add(dir.multiplyScalar(dist)), t: 0 };
    this.events.onSelect(p);
  }

  pick(id: string): Pick | undefined {
    return this.byId.get(id);
  }
  allPicks(): Pick[] {
    return [...this.byId.values()];
  }

  private onMove = (e: MouseEvent) => {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.pointerPx = { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  private onLeave = () => { this.pointer.set(-9, -9); this.events.onHover(null, null, 0, 0); };
  private onClick = (event: MouseEvent) => {
    this.onMove(event);
    const {building,walker} = this.hit();
    this.select(building?.building.id??null);
    this.events.onWalker(walker);
  };

  private hit(): {building:Pick|null;walker:Walker|null} {
    this.raycaster.setFromCamera(this.pointer,this.camera);
    const meshes = this.buildingMeshes.map(m=>m.mesh);
    const hit=this.raycaster.intersectObjects([...meshes,this.villagerMesh,this.headMesh],false)[0];
    const empty={building:null,walker:null};
    if(!hit || hit.instanceId===undefined) return empty;
    if(hit.object===this.villagerMesh || hit.object===this.headMesh) {
      const v=this.sim.villagers[hit.instanceId];
      if(!v) return empty;
      const {wallet,kind,usd,tradeAt,pnlPositive}=v;
      return {building:null,walker:{wallet,kind,usd,tradeAt,pnlPositive,symbol:this.byId.get(v.building)?.building.symbol??"unknown"}};
    }
    const id=this.buildingMeshes.find(m=>m.mesh===hit.object)?.ids[hit.instanceId];
    return {building:id?this.byId.get(id)??null:null,walker:null};
  }

  private onResize = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    this.labelsDirty=true;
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
    if (!this.byId.size) {this.last=now; return;}
    const frameDt = Math.max(0, Math.min(.5,(now-this.last)/1000));
    this.last = now;
    const start = performance.now();
    const interval=this.lastFrame?start-this.lastFrame:0;
    this.lastFrame=start;
    this.t += frameDt;

    // fixed-timestep agents
    this.acc += frameDt;
    while (this.acc >= DT) { this.sim.step(DT); this.acc -= DT; }

    const agentsDone=performance.now();
    if (this.windTarget) this.field.steerBias(this.windTarget.angle, 0.004, this.windTarget.strength);
    for (const e of this.emitters) emit(e.kind === 0 ? this.embers : this.soft, e, frameDt);
    this.embers.step(frameDt, this.field, this.t);
    this.soft.step(frameDt, this.field, this.t);
    this.syncPoints();
    this.syncVillagers();
    this.syncRings();

    const animationDone=performance.now();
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

    if (this.pointer.x >= -2 && ++this.hoverThrottle % 3 === 0) {
      const {building:b,walker:v}=this.hit();
      this.events.onHover(b, v, this.pointerPx.x, this.pointerPx.y);
      this.renderer.domElement.style.cursor = b || v ? "pointer" : "";
    }

    this.renderer.info.reset();
    if(this.labelsDirty) {
    this.backdrop.setSize(this.renderer.domElement.width,this.renderer.domElement.height);
    this.renderer.setRenderTarget(this.backdrop);
    this.renderer.render(this.scene,this.camera);
    this.renderer.setRenderTarget(null);
    this.labelsDirty=false;
    this.labels.render(this.scene, this.camera);
    const boxes:DOMRect[]=[];
    for(const el of this.labels.domElement.querySelectorAll<HTMLElement>(".district-label")){
      const box=el.getBoundingClientRect();
      const hide=!!this.selected || boxes.some(r=>box.left<r.right+5&&box.right>r.left-5&&box.top<r.bottom+4&&box.bottom>r.top-4);
      el.style.visibility=hide?"hidden":"visible";
      if(!hide) boxes.push(box);
    }
    }
    this.renderer.render(this.motion,this.camera);
    this.maxCalls=Math.max(this.maxCalls,this.renderer.info.render.calls);
    this.maxTriangles=Math.max(this.maxTriangles,this.renderer.info.render.triangles);
    const end=performance.now();
    this.frameTimes.push(end-start);
    this.samples.push([agentsDone-start,animationDone-agentsDone,end-animationDone,interval]);
    if(this.samples.length>240)this.samples.shift();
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
        if (kind === 0) { arr[i * 3] = 1; arr[i * 3 + 1] = 0.04 + 0.32 * k; arr[i * 3 + 2] = 0.08 * k; }
        else if (kind === 1) { const g = 0.35 + 0.3 * k; arr[i * 3] = g; arr[i * 3 + 1] = g * 0.95; arr[i * 3 + 2] = g * 1.05; }
        else { const g = 0.45 * k + 0.1; arr[i * 3] = g * 1.05; arr[i * 3 + 1] = g; arr[i * 3 + 2] = g * 0.85; }
      }
      col.needsUpdate = true;
      (pts.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  private buyColor = new THREE.Color("#ff6727");
  private sellColor = new THREE.Color("#238ad3");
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
      this.headMesh.setMatrixAt(i,this.dummy.matrix);
      this.villagerMesh.setMatrixAt(i, this.dummy.matrix);
      this.villagerMesh.setColorAt(i, v.kind === "you" ? this.youColor : v.kind === "buy" ? this.buyColor : this.sellColor);
      if (v.pnlPositive) {
        this.dummy.position.y += 0.55 * s;
        this.dummy.scale.setScalar(s);
        this.dummy.updateMatrix();
        this.pouchMesh.setMatrixAt(pouches++, this.dummy.matrix);
      }
    }
    this.headMesh.count = this.villagerMesh.count = vs.length;
    this.headMesh.instanceMatrix.needsUpdate=true;
    this.villagerMesh.boundingSphere=this.headMesh.boundingSphere=null;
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
    const median=(i:number)=>this.samples.map(row=>row[i]!).sort((a,b)=>a-b)[Math.floor(this.samples.length/2)]?.toFixed(2);
    return { calls:this.maxCalls, triangles:this.maxTriangles, profileMs:{agents:median(0),animation:median(1),render:median(2),rafInterval:median(3)}, buildings: this.byId.size, villagers: this.sim.villagers.length, particles: this.embers.alive + this.soft.alive };
  }

  /** for perf tests: fill the particle pools to the requested count */
  stress(particles: number): void {
    this.frameTimes.length=0;
    this.samples.length=0;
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
    this.backdrop.dispose();
    for(const scene of [this.scene,this.motion]) scene.traverse(n=>{
      if(n instanceof THREE.Mesh || n instanceof THREE.Points){
        n.geometry.dispose();
        n.material.dispose();
        if(n instanceof THREE.InstancedMesh) n.dispose();
      }
    });
    this.land.tex.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}

function distance(a:V2,b:V2) {return Math.hypot(a.x-b.x,a.z-b.z);}
function orientation(b: Building) { return ((hashString(b.id) % 5)-2)*.16; }

function shapeOf(b: Building): number {
  return b.district === DOWNTOWN ? 1 : hashString(b.district) % SHAPES;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
