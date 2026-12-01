/* ============================================================================
 * gen3/parts.js —— 参数化几何（★ 零烘焙：全部由截面 extrude 现场生成）
 * ----------------------------------------------------------------------------
 * 【面数预算（整库 × 实例数）】
 *   立柱 本体148面 + 前面板2 + 腿面2×2 ≈ 160 面 × 1440 段 ≈ 23 万   （原 4.76 亿）
 *   斜撑 C截面侧壁 ~28 面 × 12960 ≈ 36 万
 *   梁总成（体+挂片+贴图面）~220 面 × 8400 ≈ 185 万
 *   紧固件 ~100 面 × 16800 套 ≈ 170 万
 *   ⇒ 全库 < 300 万面（原 7.33 亿，降 99.96%）
 * ==========================================================================*/
import * as THREE from "three";
import { DIMS, omegaSection, cLipSection, beamSection } from "./spec.js";

/** 多边形 → THREE.Shape（自动闭合） */
function shapeOf(pts) {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

/** 截面沿 +Z 拉伸 L（原点在截面平面 z=0） */
export function extrudeZ(pts, L, materialIndex = 0) {
  const geo = new THREE.ExtrudeGeometry(shapeOf(pts), {
    depth: L, bevelEnabled: false, curveSegments: 1,
  });
  tagMaterial(geo, materialIndex);
  return geo;
}

function tagMaterial(geo, idx) {
  if (!geo.groups.length) geo.addGroup(0, geo.attributes.position.count, idx);
  else for (const gr of geo.groups) gr.materialIndex = idx;
}

/** 合并多个 BufferGeometry（统一转**非索引**后拼 position/normal/uv），
 *  groups 保留各自 materialIndex ⇒ 一个 Mesh 可用材质数组。
 *  ★ 必须先 toNonIndexed()：PlaneGeometry/BoxGeometry 是索引几何，
 *    直接拼顶点会丢掉 index ⇒ 面片只剩一个三角形（贴图孔"消失"的根因）。 */
export function mergeGeoms(list) {
  /* ★ toNonIndexed() 会**丢弃 groups** ⇒ 先记下材质索引，转换后补全量 group，
   *   否则该子几何的顶点不属于任何 group ⇒ 整块不渲染
   *   （贴图面板"消失"的第二个根因）。 */
  const raws = list.map((g) => {
    const idx = g.groups.length ? g.groups[0].materialIndex : 0;
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.groups.length) ng.addGroup(0, ng.attributes.position.count, idx);
    return ng;
  });
  let vcount = 0;
  for (const g of raws) vcount += g.attributes.position.count;
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const uv  = new Float32Array(vcount * 2);
  const groups = [];
  let o = 0;
  for (const g of raws) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    for (const gr of g.groups) {
      groups.push({ start: gr.start + o, count: gr.count, materialIndex: gr.materialIndex });
    }
    o += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  for (const gr of groups) out.addGroup(gr.start, gr.count, gr.materialIndex);
  return out;
}

/** 竖直面板（★ 手写四顶点，不用 PlaneGeometry —— Plane 在 XY 平面（法线±Z），
 *  立柱面板需要 XZ 竖直面（法线±Y），旋转链极易出错且曾连环踩坑）。
 *  w 沿 X、h 沿 Z、法线 normalSign*Y、贴图 v 沿 Z（周期平铺方向）。 */
function panelXZ(w, h, y0, z0, normalSign, matIdx) {
  const hw = w / 2;
  const ny = normalSign;
  // 顶点序使三角形法线 = (0, ny, 0)：
  //   e1=(w,0,0), e2=(w,0,h) ⇒ n = e1×e2 = (0*h−0*0, 0*w−w*h, 0) = (0, −wh, 0)
  //   ⇒ 上面的顶点序给出 −Y 法线；normalSign=+1 时交换 v1/v2 翻转。
  const flip = normalSign > 0;
  const quad = flip
    ? [-hw,0,0,  -hw,0,h,  hw,0,h,   -hw,0,0,  hw,0,h,  hw,0,0]
    : [-hw,0,0,   hw,0,0,  hw,0,h,   -hw,0,0,  hw,0,h, -hw,0,h];
  const uvq = flip
    ? [0,0,  0,1,  1,1,   0,0,  1,1,  1,0]
    : [0,0,  1,0,  1,1,   0,0,  1,1,  0,1];
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(quad.length);
  for (let i = 0; i < quad.length; i += 3) {
    pos[i] = quad[i]; pos[i + 1] = quad[i + 1] + y0; pos[i + 2] = quad[i + 2] + z0;
  }
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const nor = new Float32Array(quad.length);
  for (let i = 0; i < nor.length; i += 3) { nor[i] = 0; nor[i + 1] = ny; nor[i + 2] = 0; }
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvq), 2));
  g.addGroup(0, 6, matIdx);
  return g;
}

/** 立柱段（ZB4015/ZB4016 通用，长 L 沿 +Z，前面板在 y=0 平面）。
 *  返回 geometry：group0=本体 group1=前面板贴图 group2/3=腿面贴图。 */
export function buildColumn(L) {
  const d = DIMS;
  const body = extrudeZ(omegaSection(d), L, 0);

  // 前面板贴图（y=−0.3 外侧，法线 −Y，防 z-fighting）
  const face = panelXZ(d.W, L, -0.3, 0, -1, 1);

  // 腿侧贴图条（x=±(op/2+t+0.3)，高 24 中心 y=46，法线 ±X 外侧）
  const legH = d.y_leg_top - d.y_leg_bot;
  const legYc = (d.y_leg_top + d.y_leg_bot) / 2;
  const legX = d.opening / 2 + d.t + 0.3;
  // panelYZ：宽沿 Y、高沿 Z、法线 ±X（同手写思路）
  const legPos = (sx) => {
    const g = new THREE.BufferGeometry();
    const x = sx * legX, y0 = legYc - legH / 2, ny = sx;
    // 顶点 (x, y0..y0+legH, 0..L)，法线 (sx,0,0)：
    //   e1=(0,legH,0), e2=(0,0,L) ⇒ n=(legH*L,0,0) → +X ⇒ sx=+1 用此序，−1 翻转
    const flip = sx < 0;
    const quad = flip
      ? [0,0,0,  0,0,L,  0,legH,L,   0,0,0,  0,legH,L,  0,legH,0]
      : [0,0,0,  0,legH,0,  0,legH,L,   0,0,0,  0,legH,L,  0,0,L];
    const uvq = flip
      ? [0,0,  0,1,  1,1,   0,0,  1,1,  1,0]
      : [0,0,  1,0,  1,1,   0,0,  1,1,  0,1];
    const pos = new Float32Array(quad.length);
    for (let i = 0; i < quad.length; i += 3) {
      pos[i] = x + quad[i]; pos[i + 1] = y0 + quad[i + 1]; pos[i + 2] = quad[i + 2];
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const nor = new Float32Array(quad.length);
    for (let i = 0; i < nor.length; i += 3) { nor[i] = ny; nor[i + 1] = 0; nor[i + 2] = 0; }
    g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvq), 2));
    g.addGroup(0, 6, 2);
    return g;
  };

  const geo = mergeGeoms([body, face, legPos(-1), legPos(1)]);
  return geo;   // 材质数组 [本体色, 前面板贴图, 腿面贴图]
}

/** 斜撑（C 截面沿杆长，★ 几何预旋转为"长轴沿 +X"，实例用 rx=deg rz=90）。
 *  ★ 两端连接板（长方形薄片）：视频/CAD——斜撑端板插入立柱**腿侧孔**，
 *    低模下直接怼进柱面（穿模白名单：腿孔为贴图示意位）。 */
export function buildBrace(L) {
  const geo0 = extrudeZ(cLipSection(), L, 0);
  geo0.translate(0, 0, -L / 2);
  geo0.rotateY(Math.PI / 2);              // 长轴 Z→+X；截面宽→−Z、高仍 Y
  const b = DIMS.brace;
  const parts = [geo0];
  for (const ex of [1, -1]) {
    // 端板：垂直于杆轴的薄片（高 24 宽 18 厚 3），中心在杆端外 1.5
    const plate = new THREE.BoxGeometry(3, 24, 18);
    tagMaterial(plate, 0);
    plate.translate(ex * (L / 2 + 1.5), b.h / 2, -b.w / 2 + 9);
    parts.push(plate);
  }
  const geo = mergeGeoms(parts);
  return geo;
}

/** 横梁体（★ 单面 C 断面沿 +X，长 L，中心在原点）。
 *  【2026-12-01 官方零件图纠错】LB8007 = 80「单面」抱合梁 Single piece：
 *    断面上下钩爪 = 挂齿本体（沿全长延伸、勾进挂片缺口→立柱三角孔），
 *    ★ 不再额外做"端面齿盒"——旧版把挂齿误解为端部附加块（已删）。
 *    挂片在梁端"包角"（官方 I 详图），gen3 中挂片为独立实例。 */
export function buildBeamBody(L) {
  const geo = extrudeZ(beamSection(), L, 0);
  geo.translate(0, 0, -L / 2);
  geo.rotateY(Math.PI / 2);              // 长轴 → +X；断面宽→−Z、高仍 Y
  geo.rotateX(Math.PI / 2);              // ★ 断面高 Y→世界 Z（竖直 80）；
                                         //   断面宽 → 世界 ±Y（片深方向）
  geo.computeVertexNormals();
  return geo;
}

/** 挂片（★ 官方零件图定案 2026-12-01 重做）：
 *  面1 = 65宽(X)×205高×3.25厚，法向沿片深、含齿面朝 −Z（立柱正面外侧）；
 *  底部 90° 水平折臂 45×65×3.25（R4±1 外角 → 低模直角），朝 +Z 外伸（离开
 *    立柱面板——朝 −Z 会穿面板，物理不可能）；
 *  3 组齿爪：齿厚 3.8、折臂长 21（A-A ★21）、钩口 0.9±1/R10/R5 ——
 *    低模 = 小盒 −Z 外伸 + 贴图画钩轮廓（贴图孔位 = 穿模白名单）；
 *  孔心 (hole_x,147) 平移到原点（core.js 摆位 Euler 已验证，勿动）。 */
export function buildBracket() {
  const b = DIMS.bracket;
  const F = bracketBox(b.w, b.h, b.th);            // 面1（含齿含孔）
  F.translate(b.w / 2, b.h / 2, -b.th / 2);        // z ∈ [−3.25, 0]
  const FL = bracketBox(b.w, b.flange.t, b.flange.len - b.th);   // 底部折臂（朝 +Z 外伸）
  FL.translate(b.w / 2, b.flange.t / 2, (b.flange.len - b.th) / 2);
  const solids = [F, FL];
  for (const ty of b.teeth.ys) {                   // 3 组齿爪（低模小盒，穿过贴图面=白名单）
    const T = bracketBox(b.teeth.th, b.teeth.hgt, b.teeth.arm);
    T.translate(b.hole_x + b.teeth.dx, ty, -b.th - b.teeth.arm / 2);
    solids.push(T);
  }
  for (const s of solids) tagMaterial(s, 0);
  // 面1 含齿面贴图（−Z 侧外贴 0.2）
  const tex = new THREE.PlaneGeometry(b.w, b.h);
  tex.rotateY(Math.PI);
  tex.translate(b.w / 2, b.h / 2, -b.th - 0.2);
  tagMaterial(tex, 1);
  const geo = mergeGeoms([...solids, tex]);
  // 孔心 (hole_x,147) → 原点
  geo.translate(-b.hole_x, -147, 0);
  return geo;
}
function bracketBox(wx, hy, dz) {
  const g = new THREE.BoxGeometry(wx, hy, dz);
  tagMaterial(g, 0);
  return g;
}

/** 螺栓低模：六角头 + 杆（~44 面），轴沿 +Z。 */
export function buildBolt() {
  const b = DIMS.bolt;
  const head = new THREE.CylinderGeometry(b.headAcross / 2, b.headAcross / 2, b.headH, 6);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0, b.headH / 2);
  const shaft = new THREE.CylinderGeometry(b.dia / 2, b.dia / 2, b.len, 8);
  shaft.rotateX(Math.PI / 2);
  shaft.translate(0, 0, -b.len / 2);
  const g = mergeGeoms([head, shaft]);
  return g;
}

/** 垫圈：薄圆环（低模 24 面）。★ M10 平垫外径 Ø21（原 Ø42 过大，
 *  会在梁钩爪后露出弧形碎片——2026-12-01 渲染验证发现并修正）。 */
export function buildWasher() {
  const g = new THREE.CylinderGeometry(10.5, 10.5, 2.5, 12);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 六角螺母低模。 */
export function buildNut() {
  const g = new THREE.CylinderGeometry(8, 8, 6, 6);
  g.rotateX(Math.PI / 2);
  return g;
}

/** 简单盒子件（底脚/对接套/垫板/顶件按名字给外形）。 */
export function buildSimpleBox(kind) {
  let sx = 100, sy = 100, sz = 100;
  if (kind === "ZP1110") { sx = 250; sy = 120; sz = 201; }        // 底脚
  else if (kind === "ZP3181") { sx = 114; sy = 52; sz = 490; }    // 对接外套
  else if (kind === "ZP5010") { sx = 50; sy = 60; sz = 10; }      // 垫板
  else if (kind === "ZP6106") { sx = 110; sy = 130; sz = 306; }   // 柱顶件
  const g = new THREE.BoxGeometry(sx, sy, sz);
  tagMaterial(g, 0);
  return g;
}
