/** 1200×630 share card drawn on a canvas: the building, the verdict, 3 key metrics, CA, attribution. */
import type { Building } from "@/sim/model";
import { fmt } from "@/sim/model";
import type { Verdict } from "@/verdict/rules";

const W = 1200, H = 630;
const BAND_COLOR: Record<Verdict["band"], string> = { Sturdy: "#8fd19e", Shaky: "#f2c14e", Risky: "#ff9a5a", Condemned: "#ff6b5a" };

function drawBuilding(g: CanvasRenderingContext2D, b: Building, cx: number, base: number) {
  const h = 60 + (b.height / 9) * 260;
  const w = 120, d = 70;
  // ground shadow + heat ring
  if (b.hot) {
    g.strokeStyle = "rgba(255,74,43,0.9)"; g.lineWidth = 6;
    g.beginPath(); g.ellipse(cx + 10, base + 8, 150, 36, 0, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(255,${120 + (i * 13) % 100},40,${0.35 + (i % 5) / 10})`;
      g.beginPath(); g.arc(cx - 60 + ((i * 47) % 160), base - h - 20 - ((i * 31) % 120), 3 + (i % 3), 0, Math.PI * 2); g.fill();
    }
  }
  const wall = b.ghost ? "#5d6068" : "#e8d6bd";
  const side = b.ghost ? "#43454c" : "#b9a68c";
  // front
  g.fillStyle = wall; g.fillRect(cx - w / 2, base - h, w, h);
  // side (isometric)
  g.fillStyle = side;
  g.beginPath(); g.moveTo(cx + w / 2, base); g.lineTo(cx + w / 2 + d, base - d * 0.5); g.lineTo(cx + w / 2 + d, base - h - d * 0.5); g.lineTo(cx + w / 2, base - h); g.closePath(); g.fill();
  // roof
  g.fillStyle = b.ghost ? "#34363c" : "#8f6a86";
  g.beginPath(); g.moveTo(cx - w / 2, base - h); g.lineTo(cx + w / 2, base - h); g.lineTo(cx + w / 2 + d, base - h - d * 0.5); g.lineTo(cx - w / 2 + d, base - h - d * 0.5); g.closePath(); g.fill();
  // windows
  for (let y = base - h + 18; y < base - 50; y += 34) for (let x = cx - w / 2 + 16; x < cx + w / 2 - 20; x += 34) {
    g.fillStyle = b.ghost ? "#26272b" : (x + y) % 5 ? "#ffd38a" : "#3a2a20";
    g.fillRect(x, y, 16, 18);
  }
  // door + boards
  g.fillStyle = "#2a1d18"; g.fillRect(cx - 14, base - 44, 28, 44);
  if (b.boarded) { g.strokeStyle = "#c08a4e"; g.lineWidth = 7; g.beginPath(); g.moveTo(cx - 20, base - 40); g.lineTo(cx + 20, base - 6); g.moveTo(cx + 20, base - 40); g.lineTo(cx - 20, base - 6); g.stroke(); }
  // cracks
  g.strokeStyle = "#1b120e"; g.lineWidth = 3;
  for (let k = 0; k < (b.crackLevel ?? 0); k++) {
    const x0 = cx - 40 + k * 36, y0 = base - h + 20 + k * 30;
    g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + 10, y0 + 26); g.lineTo(x0 - 4, y0 + 44); g.lineTo(x0 + 12, y0 + 70); g.stroke();
  }
  // scaffolding
  if (b.scaffolding) {
    g.strokeStyle = "rgba(217,183,126,0.9)"; g.lineWidth = 3;
    for (const x of [cx - w / 2 - 12, cx + w / 2 + 12]) { g.beginPath(); g.moveTo(x, base); g.lineTo(x, base - h - 16); g.stroke(); }
    for (let y = base - 30; y > base - h; y -= 48) { g.beginPath(); g.moveTo(cx - w / 2 - 12, y); g.lineTo(cx + w / 2 + 12, y); g.stroke(); }
  }
}

export async function renderShareCard(b: Building, v: Verdict, districtName: string): Promise<Blob> {
  await document.fonts?.ready;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#120f26"); sky.addColorStop(0.55, "#2c2347"); sky.addColorStop(0.85, "#6b3f5e"); sky.addColorStop(1, "#d27a5c");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  g.fillStyle = "#1c1826"; g.fillRect(0, 520, W, 110);
  drawBuilding(g, b, 250, 540);

  const X = 520;
  g.fillStyle = "#efe7d8";
  g.font = "600 64px Fredoka, Georgia, serif";
  g.fillText(b.symbol.slice(0, 14), X, 110, 640);
  g.font = "400 22px 'Nunito', sans-serif";
  g.fillStyle = "#c9bfae";
  g.fillText(`${b.name.slice(0, 36)} · ${districtName.slice(0, 28)}`, X, 148, 640);

  g.font = "700 120px 'Nunito', monospace";
  g.fillStyle = BAND_COLOR[v.band];
  g.fillText(String(v.score), X, 280);
  const sw = g.measureText(String(v.score)).width;
  g.font = "600 40px Fredoka, Georgia, serif";
  g.fillText(v.band, X + sw + 24, 268);
  g.font = "400 20px 'Nunito', sans-serif";
  g.fillStyle = "#c9bfae";
  const top = v.reasons[0];
  wrap(g, top ? `${top.text} (−${top.points})` : "No rule deducted a point.", X, 318, 640, 26, 2);

  g.fillText(`Unchecked rules · ${v.unchecked.length}`,X,384);
  const metrics: Array<[string, string]> = [
    ["Liquidity", b.metrics.liquidityUsd === null ? "unknown" : `$${fmt(b.metrics.liquidityUsd)}`],
    ["Top-10 hold", b.metrics.top10Pct === null ? "unknown" : `${b.metrics.top10Pct.toFixed(1)}%`],
    ["Heat vs own baseline", b.heatRatio === null ? "unknown" : `${b.heatRatio.toFixed(1)}×`],
  ];
  metrics.forEach(([k, val], i) => {
    const x = X + i * 220;
    g.fillStyle = "#c9bfae"; g.font = "400 18px 'Nunito', sans-serif"; g.fillText(k, x, 420);
    g.fillStyle = "#efe7d8"; g.font = "700 34px 'Nunito', monospace"; g.fillText(val, x, 462);
  });

  g.fillStyle = "#c9bfae"; g.font = "400 18px 'Nunito', monospace";
  g.fillText(`CA ${b.id.slice(0, 6)}…${b.id.slice(-6)}`, X, 560);
  g.font = "400 17px 'Nunito', sans-serif";
  g.fillText("On-chain data provided by GeckoTerminal · Powered by CoinGecko API", X, 592);
  g.fillStyle = "#ffc46b"; g.font = "600 22px Fredoka, Georgia, serif";
  g.fillText("SolanaTown", 40, 50);
  g.fillStyle = "#9a9183"; g.font = "400 16px 'Nunito', sans-serif";
  g.fillText(new Date().toUTCString().slice(5, 22) + " UTC", 40, 76);

  return new Promise((res, rej) => c.toBlob((bl) => (bl ? res(bl) : rej(new Error("canvas export failed"))), "image/png"));
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number) {
  const words = text.split(" ");
  let line = "", n = 0;
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (g.measureText(t).width > maxW && line) {
      g.fillText(line, x, y + n * lh); n++; line = w;
      if (n >= maxLines) return;
    } else line = t;
  }
  if (line && n < maxLines) g.fillText(line, x, y + n * lh);
}
