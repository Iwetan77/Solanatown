import * as THREE from "three";
import { mulberry32 } from "@/sim/rng";
import { makeNoise2D } from "@/sim/noise";
import { STREET, WORLD as K, type Layout } from "@/sim/layout";
import type { Building, District } from "@/sim/model";

// Scenery is designed in base units; world = base × K (the same factor the layout uses).
const river = (x: number) => -55 + Math.sin(x / 7) * 3 - 0.009 * Math.max(0, x - 22) ** 2 + 0.009 * Math.min(0, x + 20) ** 2;
const lake = (x: number, z: number) => Math.hypot((x + 54) / 15, (z + 34) / 11);
const hill = makeNoise2D(21);
const elevation = (wx: number, wz: number) => {
  const x = wx / K, z = wz / K;
  const edge = x > 48 && x < 82 && Math.abs(z) < 58 ? 0 : THREE.MathUtils.smoothstep(Math.hypot(x, z), 50, 94);
  return -0.025 + edge * (6 + 5 * hill(x / 22, z / 22));
};

export function landscape() {
  const group = new THREE.Group();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 2560;
  const ctx = canvas.getContext("2d",{willReadFrequently:true})!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 1;
  const geo = new THREE.PlaneGeometry(192 * K, 192 * K, 96, 96).rotateX(-Math.PI / 2);
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i++) pos.setY(i, elevation(pos.getX(i),pos.getZ(i)));
  geo.computeVertexNormals();
  group.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({map:tex})));
  const rand = mulberry32(42);
  const trees: [number,number,number][] = [];
  for (let i=0; i<3600; i++) {
    const a=rand()*Math.PI*2, r=49+rand()*36;
    const x=Math.cos(a)*r, z=Math.sin(a)*r;
    if (x>46 && Math.abs(z)<16 || Math.abs(z-river(x))<4 || lake(x,z)<1.12) continue;
    trees.push([x*K,z*K,(0.65+rand()*1.05)*1.25]);
  }
  const dummy = new THREE.Object3D();
  const wood = new THREE.MeshLambertMaterial({flatShading:true});
  const groves: {mesh: THREE.InstancedMesh; y: number}[] = [];
  let cleared = 16;
  function grove(g: THREE.BufferGeometry,y:number,colors:string[]) {
    const mesh=new THREE.InstancedMesh(g,wood,trees.length);
    trees.forEach(([x,z,s],i)=>{
      dummy.position.set(x,elevation(x,z)+y*s,z);
      dummy.scale.setScalar(s);
      dummy.rotation.y=x;
      dummy.updateMatrix();
      mesh.setMatrixAt(i,dummy.matrix);
      mesh.setColorAt(i,new THREE.Color(colors[Math.floor(rand()*colors.length)]!));
    });
    groves.push({mesh,y});
    group.add(mesh);
  }
  grove(new THREE.CylinderGeometry(.16,.24,1.7,5),.65,["#865634"]);
  grove(new THREE.ConeGeometry(1.24,2.6,6),2,["#277450","#37854b","#4d933d"]);
  grove(new THREE.ConeGeometry(.97,2.45,6),3,["#459940","#6bab35","#298968","#85bd36"]);

  // The campfire marks the center of the majors' plaza.
  const fire=new THREE.Group(); fire.scale.setScalar(1.4); group.add(fire);
  for(let i=0;i<10;i++){
    const a=i*Math.PI/5;
    const stone=new THREE.Mesh(new THREE.DodecahedronGeometry(.34),new THREE.MeshLambertMaterial({color:"#968779",flatShading:true}));
    stone.position.set(Math.cos(a)*1.16,.12,Math.sin(a)*1.16);
    fire.add(stone);
  }
  for(let i=0;i<3;i++){
    const log=new THREE.Mesh(new THREE.CylinderGeometry(.2,.2,2,6),new THREE.MeshLambertMaterial({color:"#7d4225"}));
    log.rotation.set(0,i*2,Math.PI/2);
    log.position.y=.24+i*.12;
    fire.add(log);
    const flame=new THREE.Mesh(new THREE.ConeGeometry(.7-i*.12,2-i*.45,6),new THREE.MeshBasicMaterial({color:["#f94718","#ff911c","#ffe477"][i]!}));
    flame.position.set(i*.18,1.36-i*.23,i*.23);
    flame.rotation.z=.18-i*.2;
    fire.add(flame);
  }

  function paint(layout:Layout, districts:District[], byId:Map<string,{building:Building}>) {
    const rng=mulberry32(81);
    const px=canvas.width/(192*K), half=canvas.width/2;
    const world=()=>ctx.setTransform(px,0,0,px,half,half);      // layout coordinates
    const base=()=>ctx.setTransform(px*K,0,0,px*K,half,half);   // scenery coordinates
    base();
    ctx.fillStyle="#90c958";
    ctx.fillRect(-96,-96,192,192);
    world();
    const oval=(x:number,z:number,w:number,h:number,color:string)=>{
      ctx.fillStyle=color;
      ctx.beginPath(); ctx.ellipse(x,z,w,h,0,0,2*Math.PI); ctx.fill();
    };
    for(const d of layout.districts){
      ctx.beginPath();
      for(const [x,z] of d.polygon) ctx.lineTo(x,z);
      ctx.closePath();
      ctx.fillStyle=["#add659","#9bd366","#87c954","#b6d85f","#99cd48","#a7d868"][districts.findIndex(v=>v.id===d.id)%6]!;
      ctx.fill();
    }
    base();
    const edge = layout.ghostTown ? layout.ghostTown.z1 / K + 2 : 15;
    if (cleared !== edge+1) for (const {mesh:grove,y} of groves) {
      trees.forEach(([x,z,s],i) => {
        if (x<=49*K || x>=81*K) return;
        dummy.position.set(x,elevation(x,z)+y*s,z);
        dummy.rotation.y=x;
        dummy.scale.setScalar(Math.abs(z)<(edge+1)*K ? 0 : s);
        dummy.updateMatrix();
        grove.setMatrixAt(i,dummy.matrix);
      });
      grove.instanceMatrix.needsUpdate=true;
    }
    cleared = edge+1;
    if(layout.ghostTown) {
      ctx.fillStyle="#a9b2a0";
      ctx.beginPath(); ctx.roundRect(52,-edge,28,2*edge,4); ctx.fill();
    }
    for(let i=0;i<14000;i++){
      const x=rng()*156-78,z=rng()*156-78;
      oval(x,z,.1+rng()*.33,.13,rng()>.5?"#ffffaa45":"#51863636");
    }
    ctx.lineJoin=ctx.lineCap="round";
    world();
    // plots: a mown lot per house with a walkway from the door to the street; gardens get a darker patch
    for(const g of layout.gardens) oval(g.x,g.z,1.35*g.scale,1.35*g.scale,"#7fbd4c");
    for(const p of layout.buildings){
      const ghost=p.district==="ghost-town";
      ctx.save(); ctx.translate(p.x,p.z); ctx.rotate(-p.facing);
      ctx.fillStyle=ghost?"#b9bba6":"#b4e070";
      ctx.beginPath(); ctx.roundRect(-p.footprint-.55,-p.footprint-.45,2*p.footprint+1.1,2*p.footprint+1.15,.5); ctx.fill();
      ctx.fillStyle=ghost?"#a29d86":"#e9c98a";
      ctx.fillRect(-.24,.55*p.footprint,.48,.75+.45*p.footprint);
      ctx.restore();
    }
    const width={main:2.65,street:2*STREET.half,avenue:2*STREET.avenueHalf,spoke:1.85,ghost:2*STREET.half} as const;
    for(const road of layout.roads){
      ctx.beginPath();
      for(const [x,z] of road.path) ctx.lineTo(x,z);
      ctx.lineWidth=width[road.kind]; ctx.strokeStyle=road.kind==="ghost"?"#8f8a76":"#c89d59"; ctx.stroke();
      ctx.lineWidth-=.32; ctx.strokeStyle=road.kind==="ghost"?"#b3ad95":"#f1ce82"; ctx.stroke();
    }
    base();
    oval(0,0,3.4,3.4,"#cf9b57"); oval(0,0,3.15,3.15,"#f6d58b");
    for(const [i,color] of ["#eed788","#8be7de","#46c5dc","#31acd6"].entries()) {
      ctx.strokeStyle=color;ctx.lineWidth=7-i*1.25;ctx.beginPath();
      for(let x=-96;x<=96;x++)ctx.lineTo(x,river(x));
      ctx.stroke();
      oval(-54,-34,15-i*1.3,11-i*1.3,color);
    }
    for(let i=0;i<220;i++){
      const x=rng()*160-80,z=river(x)+rng()*3-1.5;
      oval(x,z,.18+rng()*.6,.055,"#ffffff9c");
      const a=-54+rng()*20-10,b=-34+rng()*14-7;
      if(lake(a,b)<.75)oval(a,b,.55,.07,"#ffffff94");
    }
    // Bake directional soft shadows into the ground on refresh instead of running shadow passes per frame.
    const shadows = document.createElement("canvas");
    shadows.width = shadows.height = canvas.width;
    const pen = shadows.getContext("2d",{willReadFrequently:true})!;
    world();
    pen.setTransform(ctx.getTransform());
    pen.fillStyle="#235c3d62";
    pen.beginPath();
    for (const [x,z,s] of trees) {
      pen.moveTo(x+s*2.37,z-s*.48);
      pen.ellipse(x+s*.72,z-s*.48,s*1.65,s*.97,0,0,2*Math.PI);
    }
    pen.fill();
    pen.lineCap="round";
    pen.strokeStyle="#36481f60";
    for(const p of layout.buildings){
      const h=byId.get(p.id)!.building.height;
      pen.lineWidth=p.footprint*1.58;
      pen.beginPath();pen.moveTo(p.x,p.z);pen.lineTo(p.x+h*.64,p.z-h*.43);pen.stroke();
    }
    ctx.resetTransform();
    ctx.filter="blur(4px)";
    ctx.drawImage(shadows,0,0);
    ctx.filter="none";
    tex.needsUpdate=true;
  }
  return {group,paint,tex};
}
