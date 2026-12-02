/* ============================================================================
 * gen3/fastener_family.js —— 紧固件全款家族建模器（2026-12-02 用户知识库落地）
 * ----------------------------------------------------------------------------
 * 【来源】model_rules.fastener.family（spec_catalog.FASTENER_FAMILY，用户提供的
 *   国内工程最常用全套分类：GB 国标 + DIN + 美制 UNC/UNF 体系）。
 * 【约定】全部低模 + 贴图（螺纹=斜条纹、通孔=端盖孔洞贴图、内六角=端盖六角槽贴图），
 *   轴沿 +Z、头/法兰在 z 正端；返回 { geo, mats }（buildCodeGeo 直用）。
 * 【尺寸】GB 表（model_rules.fastener.gb/washer/spring）+ 各标准常用比例近似（留痕注释）。
 * ==========================================================================*/
import * as THREE from "three";
import { threadTexture, capHoleTexture } from "./textures.js";

const STEEL = 0x9aa2ab, STEEL_DARK = 0x6f757c, ZINC = 0xaab2b8, NYLON = 0x3a6ea5;
const mat = (c, opt = {}) => new THREE.MeshLambertMaterial({ color: c, ...opt });
const matTex = (tex) => new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex });

/** 端盖贴图：中心孔洞（圆/六角/槽）——type: "circle"|"hex"|"slots"|"teeth"|"round" */
function capTex(outerD, holeD, type = "circle", color = "#9aa2ab") {
  const cv = document.createElement("canvas");
  cv.width = 128; cv.height = 128;
  const g = cv.getContext("2d");
  g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  const r = (holeD / outerD) * 64;
  if (type === "hex") {
    /* 内六角槽：六边形深槽 */
    g.fillStyle = "#12161a";
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 3 * k + Math.PI / 6;
      const rr = r * 0.82;
      const x = 64 + rr * Math.cos(a), y = 64 + rr * Math.sin(a);
      k === 0 ? g.moveTo(x, y) : g.lineTo(x, y);
    }
    g.closePath(); g.fill();
  } else if (type === "slots") {
    /* 开槽螺母顶：穿开口销的横槽 */
    g.strokeStyle = "#12161a"; g.lineWidth = Math.max(6, r * 0.5);
    g.beginPath(); g.moveTo(64 - r - 6, 64); g.lineTo(64 + r + 6, 64); g.stroke();
  } else if (type === "teeth") {
    /* 齿形垫圈端面：放射齿 */
    g.strokeStyle = "#3d444c"; g.lineWidth = 3;
    for (let k = 0; k < 24; k++) {
      const a = Math.PI / 12 * k;
      g.beginPath();
      g.moveTo(64 + (r * 0.4) * Math.cos(a), 64 + (r * 0.4) * Math.sin(a));
      g.lineTo(64 + 62 * Math.cos(a), 64 + 62 * Math.sin(a));
      g.stroke();
    }
  } else if (type === "knurl") {
    /* 圆螺母端面：周向刻槽（扳手坑） */
    g.strokeStyle = "#3d444c"; g.lineWidth = 4;
    for (let k = 0; k < 4; k++) {
      const a = Math.PI / 2 * k + Math.PI / 4;
      g.beginPath();
      g.moveTo(64 + 20 * Math.cos(a), 64 + 20 * Math.sin(a));
      g.lineTo(64 + 60 * Math.cos(a), 64 + 60 * Math.sin(a));
      g.stroke();
    }
  }
  /* 通用中心孔（circle）与倒角环 */
  if (type === "circle") {
    const grad = g.createRadialGradient(64, 64 - r * 0.4, r * 0.1, 64, 64, r);
    grad.addColorStop(0, "#3d444c"); grad.addColorStop(1, "#0a0c0e");
    g.fillStyle = grad;
    g.beginPath(); g.arc(64, 64, r, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = "#d3d8dd"; g.lineWidth = 1.5;
  g.beginPath(); g.arc(64, 64, Math.min(63, r + 4), 0, Math.PI * 2); g.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  return tex;
}

const _capCache = new Map();
function capMat(outerD, holeD, type, color) {
  const k = `${type}:${outerD}:${holeD}:${color}`;
  if (!_capCache.has(k)) _capCache.set(k, matTex(capTex(outerD, holeD, type, color)));
  return _capCache.get(k);
}

/** 螺纹杆（半径 r、长 L、螺距 P）：10 段圆柱 + 螺纹贴图。z 轴向。 */
function threadedRod(r, L, P) {
  const g = new THREE.CylinderGeometry(r, r, L, 10, 1);
  g.rotateX(Math.PI / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * 2 * r) / P)), Math.max(1, Math.round(L / P)));
  return { geo: g, mat: matTex(tex) };
}

/** 六角棱台头（对边 s、高 k、顶收 18% 倒角）。 */
function hexHead(s, k) {
  const R = s / Math.sqrt(3);
  const g = new THREE.CylinderGeometry(R * 0.82, R, k, 6);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 六角棱柱体（带真孔用 extrude——低模用圆柱+端盖贴图）。 */
function hexBody(s, h) {
  const R = s / Math.sqrt(3);
  const g = new THREE.CylinderGeometry(R, R, h, 6);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 圆柱段（z 轴向，rTop/rBot 支持锥台）。 */
function cyl(rT, rB, h, seg = 12) {
  const g = new THREE.CylinderGeometry(rT, rB, h, seg);
  g.rotateX(Math.PI / 2);
  return g;
}

/* ============================================================ 各家族建模器
 * 统一签名 (gb, F) —— gb=GB 表 entry、F=usage/KB（预留）；返回 { geo, mats }。
 * 轴 +Z、头在 z 0..k、杆 −L..0（与 fastener_gb.py 同约定）。 */

/** GB/T5783 全牙六角头（= buildHexBolt 同款，此处家族化复刻保持单文件自洽） */
export function fHexBolt(gb, d, L) {
  const head = hexHead(gb.s, gb.k);
  const rod = threadedRod(d / 2, L, gb.P);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: merge2(head, g), mats: [mat(STEEL_DARK), matTex(tex)] };
}

/** GB/T5782 半牙六角头：光杆段 + 尾部螺纹 */
export function fHexBoltHalf(gb, d, L) {
  const head = hexHead(gb.s, gb.k);
  const plain = cyl(d / 2, d / 2, L * 0.55, 10);
  plain.translate(0, 0, -L * 0.275);
  const th = cyl(d / 2 + 0.1, d / 2 + 0.1, L * 0.45, 10);
  th.translate(0, 0, -L * 0.775);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L * 0.45 / gb.P)));
  const merged = mergeN([head, plain, th]);
  return { geo: merged, mats: [mat(STEEL_DARK), mat(STEEL), matTex(tex)] };
}

/** GB/T70.1 内六角圆柱头：圆柱头 + 顶面六角槽贴图 */
export function fSocketHead(gb, d, L, capHole) {
  const dHead = d * 1.5, k = d * 1.0;
  const head = cyl(dHead / 2, dHead / 2, k, 14);
  head.translate(0, 0, k / 2);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([head, g]),
    mats: [capMat(dHead, d * 0.75, "hex", "#aab2b8"), matTex(tex)] };
}

/** GB/T70.3 沉头内六角：锥台头 + 六角槽 */
export function fFlatHead(gb, d, L) {
  const dHead = d * 1.9, k = d * 0.55;
  const head = cyl(dHead / 2, d / 2, k, 14);
  head.translate(0, 0, k / 2);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([head, g]),
    mats: [capMat(dHead, d * 0.7, "hex", "#aab2b8"), matTex(tex)] };
}

/** GB/T70.4 盘头内六角：圆头（半球顶）+ 六角槽 */
export function fPanHead(gb, d, L) {
  const dHead = d * 1.7, k = d * 0.7;
  const body = cyl(dHead / 2, dHead / 2, k * 0.55, 14);
  body.translate(0, 0, k * 0.275);
  const dome = new THREE.SphereGeometry(dHead / 2, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 1, 0.55);
  dome.translate(0, 0, k * 0.55);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([body, dome, g]),
    mats: [capMat(dHead, d * 0.7, "hex", "#aab2b8"), matTex(tex)] };
}

/** GB/T16674 六角法兰螺栓：法兰盘 + 六角头 + 杆 */
export function fFlangeBolt(gb, d, L) {
  const flange = cyl(d * 2.1, d * 2.1, 2.2, 12);
  flange.translate(0, 0, 1.1);
  const head = hexHead(gb.s, gb.k);
  head.translate(0, 0, 2.2);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([flange, head, g]),
    mats: [mat(ZINC), mat(ZINC), matTex(tex)] };
}

/** DIN603 马车螺栓：圆头 + 方颈 + 杆 */
export function fCarriage(gb, d, L) {
  const dome = new THREE.SphereGeometry(d * 0.85, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 1, 0.6);
  dome.translate(0, 0, d * 0.4);
  const neck = new THREE.BoxGeometry(d * 0.95, d * 0.95, d * 0.7);
  neck.translate(0, 0, -d * 0.35);
  const g = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -d * 0.7 - L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([dome, neck, g]),
    mats: [mat(ZINC), mat(ZINC), matTex(tex)] };
}

/** GB/T799 L 型地脚螺栓：直杆 + 底部 90° 弯钩 */
export function fAnchorL(gb, d, L) {
  const rod = cyl(d / 2, d / 2, L, 10);
  rod.translate(0, 0, -L / 2);
  const bend = cyl(d / 2, d / 2, d * 1.6, 10);
  bend.rotateY(Math.PI / 2);
  bend.translate(-d * 0.8, 0, -L + d * 0.05);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([rod, bend]), mats: [matTex(tex)] };
}

/** GB/T901 双头螺柱：两头螺纹，无头 */
export function fStud(gb, d, L) {
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  const g = cyl(d / 2, d / 2, L, 10);
  return { geo: g, mats: [matTex(tex)] };
}

/** U 型螺栓：半圆环 + 两根螺纹杆 + 双螺母 */
export function fUBolt(gb, d, D) {
  const half = new THREE.TorusGeometry(D / 2, d / 2, 8, 20, Math.PI);
  half.rotateZ(Math.PI);                                 // 开口朝下
  const rodL = cyl(d / 2, d / 2, D * 0.5, 8);
  rodL.translate(-D / 2, 0, -D * 0.25);
  const rodR = rodL.clone();
  rodR.translate(D, 0, 0);
  const nutG = hexBody(gb.s, gb.m * 0.8);
  const n1 = nutG.clone(); n1.translate(-D / 2, 0, -D * 0.5);
  const n2 = nutG.clone(); n2.translate(D / 2, 0, -D * 0.5);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), 6);
  return { geo: mergeN([half, rodL, rodR, n1, n2]),
    mats: [mat(ZINC), matTex(tex), mat(STEEL_DARK)] };
}

/** GB/T825 吊环螺栓：圆环 + 颈圈 + 杆 */
export function fEyeBolt(gb, d, L) {
  const ring = new THREE.TorusGeometry(d * 1.1, d * 0.22, 8, 20);
  ring.rotateX(Math.PI / 2);
  ring.translate(0, 0, d * 1.6);
  const collar = cyl(d * 0.85, d * 0.85, d * 0.5, 12);
  collar.translate(0, 0, d * 0.7);
  const g = cyl(d / 2, d / 2, L, 10);
  g.translate(0, 0, -L / 2);
  return { geo: mergeN([ring, collar, g]), mats: [mat(ZINC), mat(ZINC), mat(STEEL)] };
}

/** T 型螺栓：T 头板 + 杆 */
export function fTBolt(gb, d, L) {
  const t = new THREE.BoxGeometry(d * 1.6, d * 2.6, d * 0.8);
  t.translate(0, 0, d * 0.4);
  const g = cyl(d / 2, d / 2, L, 10);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([t, g]), mats: [mat(ZINC), matTex(tex)] };
}

/** 蝶形螺栓：蝶翼两片 + 杆 */
export function fWingBolt(gb, d, L) {
  const wing = new THREE.BoxGeometry(d * 2.2, d * 0.5, d * 0.5);
  const w1 = wing.clone(); w1.translate(-d * 1.2, 0, d * 0.5);
  const w2 = wing.clone(); w2.translate(d * 1.2, 0, d * 0.5);
  const hub = cyl(d * 0.7, d * 0.7, d * 0.6, 10);
  hub.translate(0, 0, d * 0.4);
  const g = cyl(d / 2, d / 2, L, 10);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, -L / 2);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)), Math.max(1, Math.round(L / gb.P)));
  return { geo: mergeN([w1, w2, hub, g]), mats: [mat(ZINC), mat(ZINC), mat(ZINC), matTex(tex)] };
}

/* ---- 螺母家族 ---- */

/** 通用六角螺母核：六角体（圆柱 6 段）+ 顶/底端盖贴图（type: circle/hex/slots） */
function nutCore(gb, d, m, capType = "circle", bodyColor = STEEL) {
  const R = gb.s / Math.sqrt(3);
  const g = new THREE.CylinderGeometry(R, R, m, 6);
  g.rotateX(Math.PI / 2);
  return { geo: g,
    mats: [mat(bodyColor), capMat(gb.s, d, capType, "#9aa2ab"), capMat(gb.s, d, capType, "#9aa2ab")] };
}

/** GB/T6175 2 型加厚（m×1.25） */
export function fNut2(gb, d) {
  return nutCore({ ...gb, s: gb.s }, d, gb.m * 1.25, "circle");
}
/** GB/T6172 薄（0 型，m×0.6） */
export function fNutThin(gb, d) {
  return nutCore(gb, d, gb.m * 0.6, "circle", STEEL_DARK);
}
/** GB/T889.1 尼龙防松：六角体 + 顶部尼龙圈（蓝环） */
export function fNutNylon(gb, d) {
  const base = nutCore(gb, d, gb.m * 0.72, "circle");
  const ring = cyl(gb.s / Math.sqrt(3) * 0.99, gb.s / Math.sqrt(3) * 0.99, gb.m * 0.28, 6);
  ring.rotateX(Math.PI / 2);
  ring.translate(0, 0, gb.m * 0.72);
  base.geo = mergeN([base.geo, ring]);
  base.mats = [base.mats[0], mat(NYLON)];
  return base;
}
/** GB/T6178 开槽螺母：顶面横槽贴图 */
export function fNutSlot(gb, d) {
  return nutCore(gb, d, gb.m * 1.1, "slots");
}
/** GB/T923 盖形螺母：六角座 + 圆顶盖 */
export function fNutCap(gb, d) {
  const base = nutCore(gb, d, gb.m * 0.6, "circle");
  const dome = new THREE.SphereGeometry(gb.s / Math.sqrt(3) * 0.92, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.scale(1, 1, 0.55);
  dome.translate(0, 0, gb.m * 0.6);
  base.geo = mergeN([base.geo, dome]);
  base.mats = [mat(ZINC)];
  return base;
}
/** GB/T812 圆螺母：大圆薄螺母 + 端面刻槽 */
export function fNutRound(gb, d) {
  const g = cyl(d * 1.5, d * 1.5, gb.m * 0.6, 16);
  return { geo: g, mats: [capMat(d * 1.5, d, "knurl", "#9aa2ab")] };
}
/** 四方焊接螺母：方体 + 孔 */
export function fNutWeld(gb, d) {
  const g = new THREE.BoxGeometry(d * 1.6, d * 1.6, d * 0.9);
  return { geo: g, mats: [capMat(d * 1.6, d, "circle", "#8a929a")] };
}
/** T 型螺母：方体（截面 T）+ 孔 */
export function fNutT(gb, d) {
  const body = new THREE.BoxGeometry(d * 1.3, d * 2.4, d * 0.8);
  const cap = new THREE.BoxGeometry(d * 2.0, d * 0.8, d * 0.5);
  cap.translate(0, 0, d * 0.65);
  return { geo: mergeN([body, cap]), mats: [capMat(d * 2.0, d, "circle", "#8a929a")] };
}
/** GB/T62 蝶形螺母：中心蝶体 + 双翼 */
export function fNutWing(gb, d) {
  const hub = cyl(d * 0.8, d * 0.8, gb.m * 0.8, 10);
  const wing = new THREE.BoxGeometry(d * 2.4, d * 0.45, gb.m * 0.75);
  const w1 = wing.clone(); w1.translate(-d * 1.25, 0, gb.m * 0.4);
  const w2 = wing.clone(); w2.translate(d * 1.25, 0, gb.m * 0.4);
  return { geo: mergeN([hub, w1, w2]), mats: [capMat(d * 0.8, d, "circle", "#9aa2ab")] };
}
/** 四方螺母 */
export function fNutSq(gb, d) {
  const g = new THREE.BoxGeometry(d * 1.5, d * 1.5, gb.m * 0.85);
  return { geo: g, mats: [capMat(d * 1.5, d, "circle", "#9aa2ab")] };
}

/* ---- 垫圈家族 ---- */

/** GB/T859 轻型弹垫（比标准弹垫薄） */
export function fSpringL(w) {
  const th = Math.PI * 2 - (28 * Math.PI) / 180;
  const sh = new THREE.Shape();
  sh.absarc(0, 0, w[1] / 2, 0, th, false);
  sh.lineTo((w[0] / 2) * Math.cos(th), (w[0] / 2) * Math.sin(th));
  sh.absarc(0, 0, w[0] / 2, th, 0, true);
  sh.closePath();
  const g = new THREE.ExtrudeGeometry(sh, { depth: w[2] * 0.75, bevelEnabled: false, curveSegments: 10 });
  return { geo: g, mats: [mat(0x4a5560)] };
}
/** 齿形垫圈（DIN6797 系）：平垫 + 端面放射齿贴图 */
export function fWasherTooth(w) {
  const g = new THREE.CylinderGeometry(w[1] / 2, w[1] / 2, w[2], 12);
  g.rotateX(Math.PI / 2);
  const cap = capMat(w[1], w[0], "teeth", "#8a929a");
  return { geo: g, mats: [mat(0x8a929a), cap, cap] };
}
/** 止动垫圈（GB/T858 系）：平垫 + 单耳爪 */
export function fWasherStop(w) {
  const g = new THREE.CylinderGeometry(w[1] / 2, w[1] / 2, w[2], 12);
  g.rotateX(Math.PI / 2);
  const tab = new THREE.BoxGeometry(w[0] * 0.5, w[2], w[1] * 0.22);
  tab.translate(w[1] / 2 + w[0] * 0.25, 0, 0);
  return { geo: mergeN([g, tab]), mats: [mat(0x9aa2ab), mat(0x9aa2ab)] };
}
/** 碟形弹簧垫圈（GB/T1972）：锥台环（上小下大）+ 孔洞贴图 */
export function fWasherDisc(w) {
  const g = new THREE.CylinderGeometry(w[1] / 2 * 0.92, w[1] / 2, w[2] * 1.6, 12, 1, false);
  g.rotateX(Math.PI / 2);
  const cap = capMat(w[1], w[0]);
  return { geo: g, mats: [mat(0x6f757c), cap, cap] };
}

/* ---- 几何合并工具（非索引拼接，保留全部 groups） ---- */
function mergeAll2(list) {
  let vcount = 0;
  const prepd = list.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    // 重排 groups：side/top/bottom → [0, idxTop ?? 0, idxBot ?? 0]
    return ng;
  });
  const pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3), uv = new Float32Array(vcount * 2);
  const out = new THREE.BufferGeometry();
  let o = 0;
  for (const g of prepd) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    for (const gr of g.groups) out.addGroup(gr.start + o, gr.count, gr.materialIndex);
    o += n;
  }
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  if (uv.some((v) => v !== 0)) out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return out;
}
/** 简化合并：每个子几何单材质（groups[0]），matIdx 由 mats 数组顺序决定 */
function mergeN(list) {
  let vcount = 0;
  const prepd = list.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.clearGroups();
    ng.addGroup(0, ng.attributes.position.count, 0);
    return ng;
  });
  const pos = new Float32Array(vcount = prepd.reduce((s, g) => s + g.attributes.position.count, 0) * 3);
  const nor = new Float32Array(vcount);
  const uv = new Float32Array(vcount * 2);
  const out = new THREE.BufferGeometry();
  let o = 0;
  prepd.forEach((g, i) => {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    out.addGroup(o, n, i);
    o += n;
  });
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  if (uv.some((v) => v !== 0)) out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return out;
}
function merge2(a, b) { return mergeN([a, b]); }
void mergeAll2;
