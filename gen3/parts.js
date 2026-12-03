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
import { threadTexture, capHoleTexture } from "./textures.js";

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

/* ============================================================================
 * GB 标准紧固件族（2026-12-02 用户指令：化锚螺栓 + 各类螺丝螺母全款建模，
 *   螺纹用贴图避开螺旋牙型面数爆炸；造型/比例/尺寸按 fastener_gb.py 的国标表）。
 *   · 尺寸来源：model_rules.fastener.gb / washer / spring（spec_catalog 单一事实源）
 *   · 轴向约定：一律沿 +Z、头/法兰在 z 正端（与 gen2 anchor_chem 同约定）
 *   · 通孔：ExtrudeGeometry hole（真通孔，面数 ~60，比布尔便宜两个量级）
 * ==========================================================================*/

const STEEL = 0x9aa2ab;      // 镀锌钢本色
const STEEL_DARK = 0x6f757c; // 螺母/头部略深（区分件类）

/** 六角棱柱（对边 s、高 h、可选中心通孔 d）——ExtrudeGeometry，沿 +Z。 */
function hexGeo(s, h, holeD = 0) {
  const R = s / Math.sqrt(3);                       // 外接圆半径 = (s/2)/cos30°
  const sh = new THREE.Shape();
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 3) * k;
    const x = R * Math.cos(a), y = R * Math.sin(a);
    k === 0 ? sh.moveTo(x, y) : sh.lineTo(x, y);
  }
  sh.closePath();
  if (holeD > 0) {
    const hole = new THREE.Path();
    hole.absarc(0, 0, holeD / 2, 0, Math.PI * 2, true);
    sh.holes.push(hole);
  }
  return new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 10 });
}

/** 圆形垫圈环（外径 d2、孔 d1、厚 h）——ExtrudeGeometry。 */
function ringGeo(d2, d1, h) {
  const sh = new THREE.Shape();
  sh.absarc(0, 0, d2 / 2, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, d1 / 2, 0, Math.PI * 2, true);
  sh.holes.push(hole);
  return new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 10 });
}

/** 弹簧垫圈（GB/T 93 开口斜切环：切 28° 楔形扇区，螺旋升角不建——fastener_gb 同决策）。 */
function springGeo(d2, d1, h) {
  const th = Math.PI * 2 - (28 * Math.PI) / 180;
  const sh = new THREE.Shape();
  sh.absarc(0, 0, d2 / 2, 0, th, false);
  sh.lineTo((d1 / 2) * Math.cos(th), (d1 / 2) * Math.sin(th));
  sh.absarc(0, 0, d1 / 2, th, 0, true);
  sh.closePath();
  return new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false, curveSegments: 10 });
}

/** GB/T 5783 六角头螺栓 M{d}×{L}。头 z 0..k，全螺纹杆 z −L..0（螺纹=贴图）。
 *  返回 { geo, mats }：mats=[钢, 螺纹贴图]。 */
export function buildHexBolt(gb, d, L) {
  /* 头部：六棱台（顶面收 18% = GB 标准头部 30° 倒角的低模近似，渲染验证抓到"方块头"） */
  const R = gb.s / Math.sqrt(3);
  const head = new THREE.CylinderGeometry(R * 0.82, R, gb.k, 6);
  head.rotateX(Math.PI / 2);                        // 轴 Y→Z
  head.translate(0, 0, gb.k / 2);
  tagMaterial(head, 0);
  const shank = new THREE.CylinderGeometry(d / 2, d / 2, L, 10, 1);  // 10 段：圆度 vs 面数平衡
  shank.rotateX(Math.PI / 2);                       // 轴 Y→Z
  shank.translate(0, 0, -L / 2);
  tagMaterial(shank, 1);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)),   // 周向圈数
                 Math.max(1, Math.round(L / gb.P)));              // 轴向圈数
  const g = mergeGeoms([head, shank]);
  return { geo: g, mats: [
    new THREE.MeshLambertMaterial({ color: STEEL_DARK }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex }),
  ] };
}

/** 非索引几何合并（保留**全部** groups —— mergeGeoms 只取 groups[0]，圆柱三段材质不够用）。 */
function mergeAll(list) {
  let vcount = 0;
  const prepd = list.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    vcount += ng.attributes.position.count;
    return ng;
  });
  const pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);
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

/** 非索引圆柱的三段 groups（side/top/bottom 顶点数 = seg×6 / seg×3 / seg×3）。 */
function cylGroups(geo, seg, idx) {
  geo.clearGroups();
  const s = seg * 6, cap = seg * 3;
  geo.addGroup(0, s, idx[0]);
  geo.addGroup(s, cap, idx[1]);
  geo.addGroup(s + cap, cap, idx[2]);
}

/** GB/T 6177.1 六角法兰面螺母 M{d}。法兰 z 0..f，六角体 f..m。
 *  ★ 整库版：两圆柱叠加（mergeAll 保留 6 groups）——顶面/底面 = 孔洞贴图（通孔错觉），
 *    ~56 tris（Extrude 版 276 tris）。DIY/高模轮次用 Extrude 真孔版。 */
export function buildFlangeNut(gb, d) {
  const R = gb.s / Math.sqrt(3);
  const fl = new THREE.CylinderGeometry(gb.dc / 2, gb.dc / 2, gb.f, 12).toNonIndexed();
  fl.rotateX(Math.PI / 2);                            // ★ 轴 Y→Z
  fl.translate(0, 0, gb.f / 2);                       // z 0..f
  cylGroups(fl, 12, [0, 0, 2]);                       // side钢 / top钢(被hex盖) / bottom孔洞
  const hx = new THREE.CylinderGeometry(R * 0.85, R, gb.m - gb.f, 6).toNonIndexed();
  hx.rotateX(Math.PI / 2);                            // ★ 轴 Y→Z
  hx.translate(0, 0, gb.f + (gb.m - gb.f) / 2);       // z f..m
  cylGroups(hx, 6, [0, 1, 0]);                        // side钢 / top孔洞(可视) / bottom钢(被盖)
  const capTop = capHoleTexture(gb.dc, d);
  const capBot = capHoleTexture(gb.dc, d);
  return { geo: mergeAll([fl, hx]), mats: [
    new THREE.MeshLambertMaterial({ color: STEEL }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: capTop }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: capBot }),
  ] };
}

/** GB/T 6170 1型六角螺母（CAD 组合"平垫+弹垫+1型螺母"实据）。m：M10 8.4 / M12 10.8。
 *  整库版 = 六段圆柱 + 端盖孔洞贴图。 */
export function buildHexNut1(gb, d) {
  const m1 = { 10: 8.4, 12: 10.8, 16: 13.0 }[d] || Math.round(d * 0.8 * 10) / 10;
  const g = new THREE.CylinderGeometry(gb.s / Math.sqrt(3), gb.s / Math.sqrt(3), m1, 6);
  g.rotateX(Math.PI / 2);                         // ★ 轴 Y→Z
  const cap = capHoleTexture(gb.s, d);
  return { geo: g, mats: [
    new THREE.MeshLambertMaterial({ color: STEEL }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
  ] };
}

/** GB/T 97.1 平垫圈（w = [d1, d2, h]）。★ 整库版：圆柱 + 端盖孔洞贴图（零面数通孔）；
 *  真通孔几何只在 DIY/高模轮次需要。8 段 32 tris（Extrude 版 168 tris）。 */
export function buildPlainWasher(w) {
  const g = new THREE.CylinderGeometry(w[1] / 2, w[1] / 2, w[2], 12);
  g.rotateX(Math.PI / 2);                         // ★ 轴 Y→Z（漏转=垫圈躺倒）
  const cap = capHoleTexture(w[1], w[0]);
  return { geo: g, mats: [
    new THREE.MeshLambertMaterial({ color: STEEL }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
  ] };
}

/** GB/T 93 弹簧垫圈（w = [d1, d2, h]）。开口方向 = +X（示意）。 */
export function buildSpringWasher(w) {
  const g = springGeo(w[1], w[0], w[2]);
  tagMaterial(g, 0);
  return { geo: g, mats: [new THREE.MeshLambertMaterial({ color: 0x4a5560 })] };
}

/** HP1002 横斜撑垫圈 Φ42×Φ11×25（厚壁定位垫圈，整库版=圆柱+孔洞贴图端盖）。 */
export function buildBraceWasher() {
  const g = new THREE.CylinderGeometry(21.0, 21.0, 25.0, 12);
  g.rotateX(Math.PI / 2);                         // ★ 轴 Y→Z
  const cap = capHoleTexture(42.0, 11.0, "#7c848c");
  return { geo: g, mats: [
    new THREE.MeshLambertMaterial({ color: 0x7c848c }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
    new THREE.MeshLambertMaterial({ color: 0xffffff, map: cap }),
  ] };
}

/** 化学锚栓 M{d}×{L}（柱底脚/地轨锚固——BOM M16×250 含弹垫螺母，埋入 130、钻孔 Φ18）。
 *  结构（fastener_gb.anchor_chem 同款）：螺杆(螺纹贴图) + 药剂管(半透明,埋入段) +
 *  平垫 + 法兰螺母（露出段自下而上 = 底板16 + 平垫 + 螺母，烘焙一体）。
 *  螺杆 z 0..L；埋入段 z 0..embed。返回 { geo, mats }。 */
export function buildAnchorChem(gb, d, L, embed, washer16) {
  const parts = [], mats = [];
  // ① 螺杆（全螺纹外观 = 贴图）
  const rod = new THREE.CylinderGeometry(d / 2, d / 2, L, 8, 1);
  rod.rotateX(Math.PI / 2);                         // ★ 轴 Y→Z（漏转=锚杆躺倒，渲染验证抓到）
  rod.translate(0, 0, L / 2);                       // z 0..L
  tagMaterial(rod, 0);
  parts.push(rod);
  const tex = threadTexture();
  tex.repeat.set(Math.max(1, Math.round((Math.PI * d) / gb.P)),
                 Math.max(1, Math.round(L / gb.P)));
  mats.push(new THREE.MeshLambertMaterial({ color: 0xffffff, map: tex }));
  // ② 化学药剂管（玻璃管套埋入段，外径≈钻孔 Φ(d+2)——表示钻孔内树脂胶结）
  const cap = new THREE.CylinderGeometry(d / 2 + 1, d / 2 + 1, embed, 8, 1);
  cap.rotateX(Math.PI / 2);                         // ★ 轴 Y→Z
  cap.translate(0, 0, embed / 2);
  tagMaterial(cap, 1);
  parts.push(cap);
  mats.push(new THREE.MeshLambertMaterial({ color: 0xd9a441, transparent: true, opacity: 0.6 }));
  // ③ 露出段：平垫（GB/T 97.1 M16 17×30×3）——★ 垫在底脚底板顶面（世界 z=40，
  //    局部 = embed + 40；gen2 烘焙"底板16"贴地是与真实底板 24..40 错位的演示简化，
  //    gen3 修到真实位置：锚杆穿 Φ20 地脚孔+底板，螺母坐底板顶面）
  const w = ringGeo(washer16[1], washer16[0], washer16[2]);
  w.translate(0, 0, embed + 40.0);
  tagMaterial(w, 2);
  parts.push(w);
  mats.push(new THREE.MeshLambertMaterial({ color: STEEL }));
  // ④ 法兰螺母 M16
  const nf = ringGeo(gb.dc, d, gb.f);
  nf.translate(0, 0, embed + 40.0 + washer16[2]);
  tagMaterial(nf, 3);
  const nh = hexGeo(gb.s, gb.m - gb.f, d);
  nh.translate(0, 0, embed + 40.0 + washer16[2] + gb.f);
  tagMaterial(nh, 3);
  parts.push(nf, nh);
  mats.push(new THREE.MeshLambertMaterial({ color: STEEL_DARK }));
  const g = mergeGeoms(parts);
  /* ★ bbox 居中（与 gen2 registry 同约定）：居中后埋入段 = z −125..5，
   *   配合 rules usage.anchor.world_z=-5 → 埋入段世界 -130..0（地面 z=0）✔ */
  g.computeBoundingBox();
  const c = g.boundingBox.getCenter(new THREE.Vector3());
  g.translate(-c.x, -c.y, -c.z);
  return { geo: g, mats };
}

/* ---- 旧签名包装（兼容既有 import；几何升级为 GB 低模） ----
 *  BOLT/WASHER/NUT 码 = 梁连接 M10 套（Φ11 孔 → M10）。 */
export function buildBolt() {
  return buildHexBolt({ s: 16.0, k: 6.4, P: 1.5 }, 10, 25).geo;
}
export function buildWasher() {
  return buildPlainWasher([10.5, 20.0, 2.0]).geo;
}
export function buildNut() {
  return buildFlangeNut({ s: 16.0, m: 11.2, dc: 21.8, f: 1.8 }, 10).geo;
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

/** 横梁端部钩型挂齿组（★ 2026-12-03 用户亲授三视图定案）。
 *  面B（挂片 41×205 板）上 3 组"类三角开孔"区域 90° 折弯成钩齿（非挖空！），
 *  钩进立柱前面板水滴槽（世界高间距 75，让位 0.74）。
 *  【★★ 2026-12-03 三次修正（用户指令"自己对着图纸纠错"）】
 *  CAD 实测逐 y 切片（registry.json LB8020 面B 外侧 295 顶点）：
 *  - y=+6 切片 = 闭合椭圆弧（长半轴 9.6 × 短半轴 5.7）；
 *  - y=−14 切片 = 多圈同心弧，圈距 ≈3.25 = 板厚（图纸 R3.99/R0.74 = 相邻两圈！）；
 *  - z≈36 与 z≈54 两端都回到板面（开孔两侧 sheet 相连）；
 *  ⇒ 真形 = 板材在开孔处 **卷成的滚边钩（斜轴卷卷）**：
 *    卷轴在板平面内斜置 ~50°（自 Y 向 Z），卷圈外 R≈6.3、板厚 3.25、
 *    沿轴宽 ~16，卷心距面B ~0.3 → 凸出 6.6（CAD 实测 1001..1006.6），
 *    Y 带宽 ~22（CAD −15.8..+6.4，中心 −4.7）。
 *    二代"顶唇板+直挂板"与图纸斜条不符，报废。
 *  低模：300° 环形弧挤出（ExtrudeGeometry），旋 X(−40°) 让挤出向 = 斜置卷轴。
 *  注：registry 网格自带 1 个卷边但 z 位置是 gen2 自身错位（局部 +44.5 ≠ 教学
 *  三齿位 −78.5/−3.5/+71.5），按"用户亲授 > CAD"保留网格原样、3 齿按教学位摆放。
 *  局部系：+X = 朝立柱、Y = 片深、Z = 高（原点 = 齿/开孔中心，core 按 3 齿位实例化）。 */
export function buildBeamHook() {
  const T = 3.25;                     // 板厚（图纸挂片厚 3.25）
  const ROUT = 6.3, RIN = 3.05;       // 卷圈外/内半径（圈距=板厚；图纸同心弧 R3.99/R0.74 为相邻圈标注）
  const XC = 0.3;                     // 卷心距面B（CAD 实测凸出 6.6 = 0.3+6.3）
  const YC = -4.7;                    // 卷心 Y 偏置（CAD 带 −15.8..+6.4 的中心）
  const SLANT = 50;                   // 卷轴斜角（自 Y 向 Z，CAD 椭圆拟合）
  const LEN = 16;                     // 沿轴卷宽（CAD 椭圆反推）
  const ARC = 300;                    // 卷弧包角（°），缺口朝 −X（埋入板后侧，被板/梁端遮住）
  /* 2D 环形弧（shape XY 平面 = 卷圈平面），挤出沿 shape Z = 卷轴方向 */
  const gap = (360 - ARC) / 2;        // 缺口半角 30°，中心在 180°（−X 侧）
  const a0 = 180 + gap, a1 = 180 - gap + 360;   // 210° → 510°(=150°)，逆时针 300°
  const s = new THREE.Shape();
  s.absarc(0, 0, ROUT, a0 * Math.PI / 180, a1 * Math.PI / 180, false);
  s.absarc(0, 0, RIN, a1 * Math.PI / 180, a0 * Math.PI / 180, true);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: LEN, bevelEnabled: false, curveSegments: 7,
  });
  g.translate(0, 0, -LEN / 2);                       // 卷轴居中
  /* 挤出向(shape Z) → 斜置卷轴 (0, cos50°, sin50°)：rotateX(−40°)
     （推导：rotX(α) 把 z 轴映到 (0,−sinα,cosα)，令 = (0,cos50,sin50) ⇒ α=−40°；
       同时 shape Y → (0,sin50,−cos50) = 卷平面内的板面内垂直方向 ✓） */
  g.rotateX(-(90 - SLANT) * Math.PI / 180);
  g.translate(XC, YC, 0);                            // 卷心 (0.3, −4.7, 0)
  g.computeVertexNormals();
  return g;
}
/** 轻量合并（单材质、全 groups→0）：fastener_family 风格。 */
function mergeN2(list) {
  let vcount = 0;
  const prepd = list.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    ng.clearGroups();
    ng.addGroup(0, ng.attributes.position.count, 0);
    return ng;
  });
  vcount = prepd.reduce((s2, g) => s2 + g.attributes.position.count, 0);
  const pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3);
  const out = new THREE.BufferGeometry();
  let o = 0;
  prepd.forEach((g, i) => {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    out.addGroup(o, n, i);
    o += n;
  });
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  return out;
}
