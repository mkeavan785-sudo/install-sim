/* ============================================================================
 * gen3/core.js —— 渲染核心（场景/数据/实例组装/图层/相机/地坪/拾取/高亮）
 * ----------------------------------------------------------------------------
 * 【为什么抽出来】桌面版(main.js)与手机版(mobile.js)共用同一套渲染事实，
 *   「同一事实只写一遍」—— UI 各写各的，核心只有一个。
 *
 * 【图层】按大类分组（visible 可开关）：
 *   upright  立柱段 + 底脚/对接套/垫板/顶件
 *   brace    斜撑/横撑
 *   beam     承载梁
 *   bracket  挂片
 *   fastener 螺栓/垫圈/螺母
 *
 * 【2026-12-02 UI/操作设计移植（开发日志七项改造 → gen3）】
 *   ② 滚轮 zoomSpeed 2.4 + zoomToCursor（朝鼠标缩放）+ minDistance 20（贴得近小件）
 *   ③ 右键让给业务（选轴心/移件）→ mouseButtons.RIGHT=-1，平移改中键
 *   ⑥ 真比例地坪：内容包围盒 + 3m 施工余量，5m 网格 + 工地黄线双边界 + 四角角标
 *      + 长宽尺寸标注（可改长宽/90°旋转/颜色 —— rebuildSite）
 *   通用飞行 flyTo(pos,tgt,dur)：单击构件 420ms 拉近等 UI 共用
 * ==========================================================================*/
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { DIMS } from "./spec.js";
import * as ff from "./fastener_family.js";
import { loadRules, getRules } from "./rules.js";
import {
  buildColumn, buildBrace, buildBeamBody, buildBracket,
  buildBolt, buildWasher, buildNut, buildSimpleBox,
  buildHexBolt, buildFlangeNut, buildPlainWasher, buildSpringWasher,
  buildHexNut1, buildAnchorChem, buildBraceWasher, buildBeamHook,
  buildBeamBodyV7, buildBeamBodyV8, buildTabV7, buildLP0100, buildShelf,
} from "./parts.js";
import {
  columnFaceTexture, columnLegTexture, bracketFaceTexture, beamTeethTexture,
} from "./textures.js";

const mat = (color) => new THREE.MeshLambertMaterial({ color });
const std = (map, color = 0xffffff) =>
  new THREE.MeshLambertMaterial({ color, map, transparent: true, alphaTest: 0.15 });

/** 零件码 → 中文名（详情面板用；与 BOM/识别表口径一致） */
export const CODE_NAME = {
  ZP1110: "立柱底脚", ZB4015: "立柱下节", ZB4016: "立柱上节",
  ZP3181: "对接外套", ZP5010: "垫板", ZP6106: "柱顶件",
  HB2002: "斜撑", HB2002_UP: "斜撑(上段)", HB2002_LAST: "斜撑(末段)", HB2002_H: "横撑",
  LB8020: "承载横梁(LB8007抱合梁)", LP0101: "挂片(重型)",
  BOLT: "六角螺栓 M10×25", WASHER: "平垫圈 M10", NUT: "法兰螺母 M10",
  BOLT_L: "长螺栓 M10×60(斜撑贯穿)", BOLT_M12: "六角螺栓 M12×40",
  WASHER_M12: "平垫圈 M12", NUT_M12: "法兰螺母 M12",
  SPRING_W10: "弹簧垫圈 M10", HP1002: "斜撑大垫圈 Φ42×Φ11",
  ANCHOR_M16: "化学锚栓 M16×250(埋130)",
  BHOOK: "横梁钩型挂齿(折弯)",
  BOLT_H: "六角头螺栓(半牙)", HX70: "内六角圆柱头", HX70F: "沉头内六角", HX70P: "盘头内六角",
  FLANGE_B: "六角法兰螺栓", CARRIAGE: "马车螺栓(方颈)", ANCHOR_L: "地脚螺栓(L型)",
  STUD: "双头螺柱", U_BOLT: "U 型螺栓(抱箍)", EYE_BOLT: "吊环螺栓", TBOLT: "T 型螺栓",
  WING_B: "蝶形螺栓",
  NUT1_M10: "1 型六角螺母", NUT2_M12: "2 型加厚螺母", NUT_THIN: "薄六角螺母(0型)",
  NUT_NYLON: "尼龙防松螺母", NUT_SLOT: "开槽螺母", NUT_CAP: "盖形螺母", NUT_ROUND: "圆螺母",
  NUT_WELD: "四方焊接螺母", NUT_T: "T 型螺母", NUT_WING: "蝶形螺母", NUT_SQ: "四方螺母",
  SPRING_L: "轻型弹簧垫圈", WASHER_TOOTH: "齿形垫圈", WASHER_STOP: "止动垫圈", WASHER_DISC: "碟形弹簧垫圈",
};

/** 文字精灵（地坪长宽尺寸标注；移植 frame_stage.makeTextSprite） */
function makeTextSprite(text, opt = {}) {
  const cv = document.createElement("canvas");
  cv.width = 1024; cv.height = 256;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, 1024, 256);
  ctx.font = `bold ${opt.size || 110}px "Consolas","Microsoft YaHei",monospace`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = opt.color || "#ffd76a";
  ctx.fillText(text, 512, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const w = opt.width || 6000;
  sp.scale.set(w, w / 4, 1);
  return sp;
}

/** 创建渲染核心。返回 { scene, camera, renderer, controls, layers, stats, setView } */
export function createCore(container) {
  const scene = new THREE.Scene();
  /* 【2026-12-02 做亮堂点】深灰实验室底 → 工地亮蓝灰天空（与 gen2 场景同色系），
     材料本色在亮背景下对比清晰、白天观感 */
  scene.background = new THREE.Color(0x9fb3c8);
  scene.fog = new THREE.Fog(0x9fb3c8, 80000, 300000);

  const camera = new THREE.PerspectiveCamera(45, 1, 10, 500000);
  camera.up.set(0, 0, 1);                       // ★ Z-up（warehouse 坐标系）

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));   // ★12-11 性能：像素比封顶 1.5
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  /* 【滚轮灵敏度（开发日志七项-7）】默认 1.0 每格只缩 5% 太迟钝 → 2.4；
     zoomToCursor 朝鼠标位置缩放更符合直觉；minDistance 500→20，
     否则贴不到 25mm 垫圈这类小件（单击构件看细节就看不到细节）。 */
  controls.zoomSpeed = 2.4;
  controls.zoomToCursor = true;
  controls.minDistance = 20;
  controls.maxDistance = 200000;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.screenSpacePanning = true;
  /* 【右键让给业务（七项-3/5：右键=选轴心/移件）】OrbitControls 没有"禁用"取值，
     RIGHT 传 -1 时 switch 落不到 case → STATE.NONE，右键完整让给 ui.js；
     平移改中键。 */
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: -1 };
  /* ★ 相机/target 必须有初值：position=(0,0,0) 与 target 重合时
     OrbitControls.update() 计算球坐标会出现 0/0 ⇒ NaN（黑屏根因） */
  camera.position.set(40000, -55000, 30000);
  controls.target.set(37800, 6700, 9000);
  controls.update();

  /* 【2026-12-02 提亮】半球光 0.9→1.25（地面反光色调同步提亮），
     主阳光 1.1→1.4，补光 0.35→0.5，再补一盏环境底光防底面死黑 */
  scene.add(new THREE.HemisphereLight(0xe8f0f8, 0x8a95a3, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(30000, -40000, 50000);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xcfe0f0, 0.5);
  fill.position.set(-40000, 30000, 20000);
  scene.add(fill);
  const fill2 = new THREE.DirectionalLight(0xfff2df, 0.3);
  fill2.position.set(-20000, 45000, 8000);
  scene.add(fill2);

  /* ============================================================
   * 真比例地坪（七项-6，移植 buildSite；Z-up：PlaneGeometry 天然平躺在 XY）
   * SITE 可变（属性面板改长宽/旋转/颜色后 rebuildSite 重建）。
   * 尺寸在 load() 里按内容包围盒 + 3m 施工余量确定 —— 1:1 真实比例。
   * ============================================================ */
  const SITE = { length: 100000, width: 40000, rot: 0, color: "#a8afb4", gridStep: 5000,
                 cx: 37800, cy: 6700 };
  const siteGroup = new THREE.Group();
  siteGroup.rotation.z = THREE.MathUtils.degToRad(SITE.rot);
  scene.add(siteGroup);
  let slabMesh = null;

  function buildSite() {
    while (siteGroup.children.length) siteGroup.remove(siteGroup.children[0]);
    const L = SITE.length, W = SITE.width;
    const hl = L / 2, hw = W / 2;
    // ① 混凝土地坪（颜色可改；receiveShadow 未开——用户要求无阴影）
    slabMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(L, W),
      new THREE.MeshLambertMaterial({ color: SITE.color }));
    slabMesh.userData.isGround = true;
    siteGroup.add(slabMesh);
    // ② 5m 网格（1 格 = 5m 实际尺寸）
    const gpts = [];
    for (let x = -hl; x <= hl + 1; x += SITE.gridStep) gpts.push(x, -hw, 0.5, x, hw, 0.5);
    for (let y = -hw; y <= hw + 1; y += SITE.gridStep) gpts.push(-hl, y, 0.5, hl, y, 0.5);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.Float32BufferAttribute(gpts, 3));
    siteGroup.add(new THREE.LineSegments(gg,
      new THREE.LineBasicMaterial({ color: 0x9aa2a8, transparent: true, opacity: 0.3 })));
    // ③ 场地边界：工地黄线双框（外框 + 内框 300mm）+ 四角 L 形角标（图纸惯例）
    const border = (inset, opacity) => {
      const a = hl - inset, b = hw - inset;
      const p = [new THREE.Vector3(-a, -b, 1), new THREE.Vector3(a, -b, 1),
                 new THREE.Vector3(a, b, 1), new THREE.Vector3(-a, b, 1),
                 new THREE.Vector3(-a, -b, 1)];
      siteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(p),
        new THREE.LineBasicMaterial({ color: 0xf3c518, transparent: true, opacity })));
    };
    border(0, 0.95);
    border(300, 0.55);
    const mark = 2500;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [new THREE.Vector3(sx * hl, sy * (hw - mark), 1),
                 new THREE.Vector3(sx * hl, sy * hw, 1),
                 new THREE.Vector3(sx * (hl - mark), sy * hw, 1)];
      siteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(p),
        new THREE.LineBasicMaterial({ color: 0xf3c518, transparent: true, opacity: 0.9 })));
    }
    // ④ 长宽尺寸标注
    const dimL = makeTextSprite(`${Math.round(L)} mm`, {});
    dimL.position.set(0, -hw - 1800, 1200);
    siteGroup.add(dimL);
    const dimW = makeTextSprite(`${Math.round(W)} mm`, {});
    dimW.position.set(-hl - 2200, 0, 1200);
    siteGroup.add(dimW);
  }
  buildSite();

  /* 图层组（按大类） */
  const layers = {};
  for (const k of ["upright", "brace", "beam", "bracket", "fastener", "tiebar", "toprail", "hangbeam", "topbeam"]) {
    layers[k] = new THREE.Group();
    layers[k].visible = true;
    scene.add(layers[k]);
  }

  const geoCache = new Map();
  const braceGeoCache = new Map();
  const matsCache = new Map();
  const meshes = new Map();      // code → InstancedMesh（拾取/高亮/移件共用）
  const codeBBox = new Map();    // code → 局部包围盒（实例矩阵变换后即世界包围盒）
  /* 实例总表（core 作用域）：code → { layer, list, mesh }；load() 填充，
     ui.js/mobile.js 经返回值 instances 读写实例位置与数量 */
  const instances = new Map();
  let whData = null;                           // warehouse 原始数据（load 后可用）

  /** 加载布局 → 组装 InstancedMesh。onProgress(pct, text) 汇报进度。 */

  /* ============================================================ CAD 实体网格（registry）
   * 【2026-12-02 接盘】gen2 的 registry 是 CAD 实体级几何（beam_step.py step beam
   *   含挂片跨骑梁端、verify_tab_bracket 21 项全绿）—— gen3 告别方盒/近似断面：
   *   registry_dec.json = 减面版（整库 InstancedMesh 用，10.7M tris）
   *   registry.json     = 全精度版（DIY 特写用，仅渲染一两件） */
  let regDec = null, regFull = null;
  /* 【12-11 性能分级】构建进度：默认只建 25%（?p=25/50/100 URL 参数可调）——
   *   put() 按跨过滤：保留 x ≤ 前段跨位（建模进度沿库长推进），UI 三档按钮切换（页面重载） */
  const PROG = Math.min(1, Math.max(0.05, parseFloat(new URLSearchParams(location.search).get('p') || '25') / 100)) || 0.25;
  let bayLimitX = Infinity;
  function decodeRegistry(entry) {
    const bin = window.atob(entry.P64);
    const n = bin.length / 4;
    const pv = new Int32Array(n);
    for (let i = 0; i < n; i++)
      pv[i] = (bin.charCodeAt(i*4) | bin.charCodeAt(i*4+1) << 8 |
               bin.charCodeAt(i*4+2) << 16 | bin.charCodeAt(i*4+3) << 24);
    const q = entry.quant || 0.1;
    const P = new Float32Array(n);
    for (let i = 0; i < n; i++) P[i] = pv[i] * q;
    const fb = window.atob(entry.F64);
    const fn = fb.length / 4;
    /* ★ 索引必须 UNSIGNED 类型：Int32Array 索引 → drawElements gl.INT 非法 → 整网格静默不画
     *   （CPU raycast 正常，所以只有"拾取得到但看不见"这种诡异现象） */
    const fv = new Uint32Array(fn);
    for (let i = 0; i < fn; i++)
      fv[i] = (fb.charCodeAt(i*4) | fb.charCodeAt(i*4+1) << 8 |
               fb.charCodeAt(i*4+2) << 16 | fb.charCodeAt(i*4+3) << 24);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(P, 3));
    g.setIndex(new THREE.BufferAttribute(fv, 1));
    g.computeVertexNormals();
    return g;
  }
  const regGeoCache = new Map();
  function regGeo(code, full) {
    const src = full ? regFull : regDec;
    if (!src || !src[code]) return null;
    const k = (full ? "full:" : "dec:") + code;
    if (!regGeoCache.has(k)) regGeoCache.set(k, decodeRegistry(src[code]));
    return regGeoCache.get(k);
  }

  /* ============================================================ 每码几何工厂
   * load()（整库）与 diy.js（特写）共用 —— 「同一事实只写一遍」。
   * 返回 { geo, mats }；几何/材质均按 code(+L) 缓存。 */
  function buildCodeGeo(code, L) {
    let geo, mats;
    /* 【★★ 2026-12-10 建模工坊 v7 定稿反哺】LB8020 梁总成走参数化（工坊逐点同源），
     *   不再用 registry 旧网格（gen2 产物：挂片四处差异报废 + 卷边残迹）。
     *   TAB/TAB_L = 挂片左右件（buildTabV7），BHOOK 齿仍独立实例。 */
    if (code === "LB8023" || code === "LB8024") {
      /* 【12-11 反哺3】顶横梁层梁体：LB8023(非背拉列上梁)/LB8024(背拉列)——
       *   截面同 LB8020 C抱合 49×80（图纸专项剖面挂账，先用 V8 同形低模） */
      const k7 = "v8:" + code;
      if (!geoCache.has(k7)) geoCache.set(k7, buildBeamBodyV8());
      geo = geoCache.get(k7);
      const mk7 = "mats7:" + code;
      if (!matsCache.has(mk7)) matsCache.set(mk7, mat(DIMS.color[code] || DIMS.color.LB8020));
      mats = matsCache.get(mk7);
      return { geo, mats };
    }
    if (code === "LB8020" || code === "TAB" || code === "TAB_L" || code === "LP0100") {
      const k7 = "v7:" + code;
      if (!geoCache.has(k7)) geoCache.set(k7,
        code === "LB8020" ? buildBeamBodyV8()
        : code === "LP0100" ? buildLP0100() : buildTabV7(code === "TAB_L"));
      geo = geoCache.get(k7);
      const mk7 = "mats7:" + code;
      if (!matsCache.has(mk7)) {
        if (code === "LP0100") {
          /* [钢色本体, 暗色孔示意]——ExtrudeGeometry/Box 自带正确 groups，数组材质安全 */
          matsCache.set(mk7, [mat(DIMS.color.BRACKET), mat(0x111111)]);
        } else {
          const m2 = mat(code === "LB8020" ? DIMS.color.LB8020 : DIMS.color.BRACKET);
          m2.side = THREE.DoubleSide;      // 挂片薄板双面（内腔可见）
          matsCache.set(mk7, m2);
        }
      }
      mats = matsCache.get(mk7);
      return { geo, mats };
    }
    if (code === "SHELF") {
      /* 层板（★12-10 行业审视补建）：geoKey = "shelf"+W+"x"+D */
      const dms = String(L).slice(5).split("x");
      const k7 = "shelf:" + L;
      if (!geoCache.has(k7)) geoCache.set(k7, buildShelf(+dms[0], +dms[1]));
      geo = geoCache.get(k7);
      const mk7 = "mats:SHELF";
      if (!matsCache.has(mk7)) matsCache.set(mk7, mat(DIMS.color.SHELF));
      mats = matsCache.get(mk7);
      return { geo, mats };
    }
    const rg = regGeo(code, false);
    if (rg) {
      /* CAD 实体网格（整库减面版）：横梁(含挂片跨骑)/斜撑/底脚/对接套/顶件/垫板 */
      geo = rg;
      /* ★ 必须单材质（不可数组）：registry 几何无 groups，
       *   Mesh.raycast 对数组材质按 groups 遍历 → 空 groups = 拾取永不命中。
       *   CAD 网格三角形绕向不保证朝外 → DoubleSide 兜底渲染与拾取。 */
      const mk = "mats:" + code;
      if (!matsCache.has(mk)) {
        const m2 = mat(DIMS.color[code] || "#8a9098");
        m2.side = THREE.DoubleSide;
        matsCache.set(mk, m2);
      }
      mats = matsCache.get(mk);
      return { geo, mats };
    }
    if (code === "ZB4015" || code === "ZB4016") {
      const k = "col" + L;
      if (!geoCache.has(k)) geoCache.set(k, buildColumn(L));
      geo = geoCache.get(k);
      const mk = "mats:" + code + ":" + L;
      if (!matsCache.has(mk)) {
        const faceTex = columnFaceTexture(), legTex = columnLegTexture();
        faceTex.repeat.set(1, L / DIMS.pitch);
        legTex.repeat.set(1, L / DIMS.pitch);
        matsCache.set(mk, [mat(DIMS.color[code]), std(faceTex), std(legTex)]);
      }
      mats = matsCache.get(mk);
    } else if (code.startsWith("HB2002")) {
      const BL = { HB2002: 1444, HB2002_UP: 1515, HB2002_LAST: 1413, HB2002_H: 1308 }[code];
      if (!braceGeoCache.has(code)) braceGeoCache.set(code, buildBrace(BL));
      geo = braceGeoCache.get(code);
      mats = matsCache.get("mats:" + code) ||
        matsCache.set("mats:" + code, [mat(DIMS.color[code])]).get("mats:" + code);
    } else if (code === "LB8020") {
      if (!geoCache.has("beam")) geoCache.set("beam", buildBeamBody(1998));
      geo = geoCache.get("beam");
      /* ★ 单面 C 断面（官方"80单面抱合梁"）：上下钩爪即挂齿，单材质 */
      mats = matsCache.get("mats:LB8020") ||
        matsCache.set("mats:LB8020", [mat(DIMS.color.LB8020)]).get("mats:LB8020");
    } else if (code === "LP0101") {
      if (!geoCache.has("brk")) geoCache.set("brk", buildBracket());
      geo = geoCache.get("brk");
      mats = matsCache.get("mats:LP0101") ||
        matsCache.set("mats:LP0101", [mat(DIMS.color.BRACKET), std(bracketFaceTexture())])
          .get("mats:LP0101");
    } else if (/^(BOLT|WASHER|NUT|SPRING|HP1002|ANCHOR_M16|HX70|FLANGE_B|CARRIAGE|ANCHOR_L|STUD|U_BOLT|EYE_BOLT|TBOLT|WING_B|NUT2|NUT_THIN|NUT_NYLON|NUT_SLOT|NUT_CAP|NUT_ROUND|NUT_WELD|NUT_T|NUT_WING|NUT_SQ|WASHER_TOOTH|WASHER_STOP|WASHER_DISC|BHOOK)/.test(code)) {
      /* 【2026-12-02 紧固件族】GB 低模 + 螺纹贴图（用户指令）——尺寸全部来自
       *   model_rules.fastener（spec_catalog 单一事实源）。
       *   ★ mats 可能是数组（螺栓=钢+螺纹贴图）：参数化几何自带正确 groups，
       *     数组材质安全（"无 groups + 数组材质"的坑只影响 CAD registry 网格）。
       *   ★ 2026-12-03 补 BHOOK：此前正则漏了它 → 钩齿一直落到最外层 else
       *     渲染成 buildSimpleBox 默认 100×100×100 大方块（用户指正"一大块
       *     长方体"的真凶），钩形几何根本没被用到。 */
      const F = getRules().fastener;
      const gk = "fx:" + code;
      if (!geoCache.has(gk)) {
        let res;
        if (code === "BOLT") res = buildHexBolt(F.gb[10], 10, 25);
        else if (code === "BOLT_L") res = buildHexBolt(F.gb[10], 10, 60);
        else if (code === "BOLT_M12") res = buildHexBolt(F.gb[12], 12, 40);
        else if (code === "WASHER") res = buildPlainWasher(F.washer[10]);
        else if (code === "WASHER_M12") res = buildPlainWasher(F.washer[12]);
        else if (code === "SPRING_W10") res = buildSpringWasher(F.spring[10]);
        else if (code === "NUT") res = buildFlangeNut(F.gb[10], 10);
        else if (code === "NUT_M12") res = buildFlangeNut(F.gb[12], 12);
        else if (code === "HP1002") res = buildBraceWasher();
        else if (code === "ANCHOR_M16")
          res = buildAnchorChem(F.gb[16], 16, 250, F.usage.anchor.embed, F.washer[16]);
        /* ---- 全款家族（2026-12-02 用户知识库：GB/DIN 常用款，spec 见 model_rules.fastener.family） ---- */
        else if (code === "BOLT_H") res = ff.fHexBoltHalf(F.gb[12], 12, 50);
        else if (code === "HX70") res = ff.fSocketHead(F.gb[8], 8, 25);
        else if (code === "HX70F") res = ff.fFlatHead(F.gb[8], 8, 20);
        else if (code === "HX70P") res = ff.fPanHead(F.gb[6], 6, 16);
        else if (code === "FLANGE_B") res = ff.fFlangeBolt(F.gb[10], 10, 30);
        else if (code === "CARRIAGE") res = ff.fCarriage(F.gb[8], 8, 40);
        else if (code === "ANCHOR_L") res = ff.fAnchorL(F.gb[16], 16, 300);
        else if (code === "STUD") res = ff.fStud(F.gb[12], 12, 100);
        else if (code === "U_BOLT") res = ff.fUBolt(F.gb[12], 12, 60);
        else if (code === "EYE_BOLT") res = ff.fEyeBolt(F.gb[12], 12, 24);
        else if (code === "TBOLT") res = ff.fTBolt(F.gb[8], 8, 30);
        else if (code === "WING_B") res = ff.fWingBolt(F.gb[8], 8, 40);
        else if (code === "NUT1_M10") res = buildHexNut1(F.gb[10], 10);
        else if (code === "NUT2_M12") res = ff.fNut2(F.gb[12], 12);
        else if (code === "NUT_THIN") res = ff.fNutThin(F.gb[10], 10);
        else if (code === "NUT_NYLON") res = ff.fNutNylon(F.gb[10], 10);
        else if (code === "NUT_SLOT") res = ff.fNutSlot(F.gb[12], 12);
        else if (code === "NUT_CAP") res = ff.fNutCap(F.gb[10], 10);
        else if (code === "NUT_ROUND") res = ff.fNutRound(F.gb[20], 20);
        else if (code === "NUT_WELD") res = ff.fNutWeld(F.gb[10], 10);
        else if (code === "NUT_T") res = ff.fNutT(F.gb[8], 8);
        else if (code === "NUT_WING") res = ff.fNutWing(F.gb[8], 8);
        else if (code === "NUT_SQ") res = ff.fNutSq(F.gb[10], 10);
        else if (code === "SPRING_L") res = ff.fSpringL(F.spring[10]);
        else if (code === "WASHER_TOOTH") res = ff.fWasherTooth(F.washer[10]);
        else if (code === "WASHER_STOP") res = ff.fWasherStop(F.washer[16]);
        else if (code === "WASHER_DISC") res = ff.fWasherDisc(F.washer[10]);
        else if (code === "BHOOK") {
          /* ★ 横梁端部钩型挂齿（2026-12-03 用户教学：面B 类三角开孔 90° 折弯成钩齿）。
             整库低模：单齿 ~90 tris × 100,800 件（修 regex 前此分支从未生效过）。
             ★ 必须赋给 res（尾部统一 geoCache.set(gk, res)）——此前在分支内直接
             geoCache.set 又被尾部 undefined 覆盖，双重踩坑。 */
          res = { geo: buildBeamHook(), mats: mat(DIMS.color.LB8020) };
        }
        geoCache.set(gk, res);
      }
      const res = geoCache.get(gk);
      return { geo: res.geo, mats: res.mats };
    } else {
      const gk = "box:" + code;
      if (!geoCache.has(gk)) geoCache.set(gk, buildSimpleBox(code));
      geo = geoCache.get(gk);
      mats = matsCache.get("mats:" + code) ||
        matsCache.set("mats:" + code, [mat(DIMS.color[code] || "#8a9098")]).get("mats:" + code);
    }
    return { geo, mats };
  }

  async function load(onProgress = () => {}) {
    const t0 = performance.now();
    onProgress(5, "读取布局数据…");
    const wh = await (await fetch("./data.json?v=20261211d")).json();
    whData = wh;                               // diy.js 取邻居/榀片数据用
    regDec = await (await fetch("./registry_dec.json?v=20261211d")).json();  // CAD 实体减面网格
    await loadRules();                                           // ★ 规律库（单一事实源）
    const S = wh.summary, bayW = S["货格宽"];
    /* ★进度分级：bayLimitX = 前段跨界（progress × 全长 + 一跨余量，让末跨完整） */
    {
      const xsAll = [...new Set(wh.columns.map(c => c.x))].sort((a, b) => a - b);
      const keep = Math.max(1, Math.round(xsAll.length * PROG));
      bayLimitX = xsAll[Math.min(keep, xsAll.length) - 1] + bayW - 1;
    }

    /* 实例表直接用 core 作用域的 instances（ui.js 可读写实例位置） */
    const put = (code, layer, x, y, z, rx = 0, ry = 0, rz = 0, geoKey = null, quat = null) => {
      if (x > bayLimitX) return;                        // ★进度分级：库长方向只建前段
      if (!instances.has(code)) instances.set(code, { layer, list: [] });
      instances.get(code).list.push({ x, y, z, rx, ry, rz, geoKey, quat });
    };
    /* 内容包围盒（X/Y）→ 地坪真比例尺寸（七项-6：内容 + 3m 施工余量） */
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;

    onProgress(25, "解析立柱分段…");
    for (const col of wh.columns) {
      const isFront = col.id.endsWith("-F");
      const rz = isFront ? 180 : 0;              // 面板朝排外（F柱 Z180 / B柱 0，gen2 已验证）
      /* 【★ 2026-12-02 装配纠错（对齐 gen2 buildFrameAssembly 已验证值）】
       *   底脚 ZP1110：U套腹板贴立柱前面板 → Y 偏移 ∓37（F柱−37/B柱+37，CAD 实测 37）；
       *   对接套 ZP3181：旋转与立柱**相反**（F柱0/B柱180），无 Y 偏移（gen2 sy=fy）；
       *   顶件 ZP6106：顶板偏片内 ∓91（F柱−91/B柱+91），旋转同样与立柱相反；
       *   垫板/柱段随立柱 rz。 */
      minX = Math.min(minX, col.x); maxX = Math.max(maxX, col.x);
      minY = Math.min(minY, col.y); maxY = Math.max(maxY, col.y);
      /* 【★ 规则驱动】附件摆位数字全部来自 model_rules.place（spec_catalog 导出） */
      const R = getRules();
      for (const st of col.stack) {
        if (st.code === "ZB4015" || st.code === "ZB4016") {
          put(st.code, "upright", col.x, col.y, st.z0, 0, 0, rz, "col" + (st.z1 - st.z0));
          continue;
        }
        const pr = R.place[st.code] || { dy_front: 0, dy_back: 0, dz: 0, rz_front: 0, rz_back: 0 };
        put(st.code, "upright", col.x,
          col.y + (isFront ? pr.dy_front : pr.dy_back),
          (st.z0 + st.z1) / 2 + (pr.dz || 0),
          0, 0, isFront ? pr.rz_front : pr.rz_back);
        if (st.code === "ZP1110") {
          /* 【★ 化学锚栓 M16×250】4-Φ20 地脚孔只装腹板侧 2 根（开口侧 x=±80 备用空孔，
           *   gen2 frame_stage L1420 注释铁证）；埋入 130、钻孔 Φ18；
           *   z=-5：锚杆埋入段世界 -130..0（地面 z=0），露出段穿底板(16)+平垫+法兰螺母
           *   （烘焙在 buildAnchorChem 几何内）。局部地脚孔 y=-30，front 柱 rz=180 翻为 +30。 */
          const A = R.fastener.usage.anchor;
          const footY = col.y + (isFront ? pr.dy_front : pr.dy_back);
          const ady = isFront ? -A.dy_local : A.dy_local;
          for (const ax of [-A.x, A.x])
            put("ANCHOR_M16", "fastener", col.x + ax, footY + ady, A.world_z);
        }
      }
    }

    onProgress(45, "解析斜撑链…");
    /* 【★ 2026-12-02 接盘 gen2 frmBrace 四元数（逐字移植）】
     *   之字形 side(F/B) ↔ upDir(∓1)；C 口相向靠 n=(−upDir,0,0) 实现 ——
     *   之前用 Euler 近似把 C 口转成同向（斜撑安装错误的根源之一）。
     *   makeBasis(t,n,h)：局部 X→t（长度，沿抬升方向倾斜）、Y→n（24 宽沿排向）、
     *   Z→h（40 高在片深-高度平面）—— 与 registry 斜撑网格局部系一致。 */
    const braceCode = (L) =>
      L === 1394 ? "HB2002" : L === 1465 ? "HB2002_UP" : L === 1363 ? "HB2002_LAST" : "HB2002_H";
    const _m4 = new THREE.Matrix4();
    for (const br of wh.braces) {
      const side = br.side || "F";
      const code2 = braceCode(br.L);
      if (br.deg === 0 || br.up === null) {
        /* 横撑：水平沿片深，gen2 qZ(180)，位置在榀片中心（无 ∓14 让位） */
        put(code2, "brace", br.x, br.y, br.z, 0, 0, 180);
        continue;
      }
      const upDir = side === "F" ? -1 : 1;
      const a = Math.abs(br.deg) * Math.PI / 180;
      const C = Math.cos(a), S = Math.sin(a);
      const t = new THREE.Vector3(0, upDir * C, S);
      const n = new THREE.Vector3(-upDir, 0, 0);
      const h = new THREE.Vector3(0, -upDir * S, C);   // ★ 右手系 h=t×n（gen2 修正）
      const q = new THREE.Quaternion()
        .setFromRotationMatrix(new THREE.Matrix4().makeBasis(t, n, h));
      put(code2, "brace", br.x + upDir * getRules().place.brace.side_x,
          br.y, br.z, 0, 0, 0, null, q.toArray());
    }

    /* 【★ 2026-12-11 模块1反哺2：天轨/吊梁系统（沿巷道）】
     *   BOM 实据：天轨 DB3161 100×100×10t×8398L×35段（每线 9 段、DP5018 对接板×47≈45✓）；
     *   吊梁 A1016301 45×110×2.5t×2222L（每跨一根×5巷道，BOM 短梁196≈175✓）。
     *   台账「天轨/吊梁/集电轨沿巷道」+ texts 5 条巷道中心线；段上 1050 步距孔=吊梁挂点。
     *   高度推定挂账：天轨 z=21850（柱顶 21731 上方）、吊梁 z=21690——需 DXF/剖面核。 */
    {
      const AISLES = [4563.5, 10390.5, 16217.5, 22044.5, 27871.5];   // 巷道中心（组间 2527✓台账）
      const bayXs = [...new Set(wh.columns.map(c => c.x))].sort((a, b) => a - b);
      const nSeg = 9, step = 73500 / nSeg;                           // 8166.7（段长8398搭接于接头区）
      const qX = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
        new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
      for (const yA of AISLES) {
        for (let k = 0; k < nSeg; k++) {
          put("DB3161", "toprail", step * (k + 0.5), yA, 21850, 0, 0, 0, null, qX.toArray());
        }
        for (let bi = 0; bi < bayXs.length - 1; bi++) {
          put("A1016301", "hangbeam", (bayXs[bi] + bayXs[bi + 1]) / 2, yA, 21690,
              0, 0, 0, null, qX.toArray());
        }
      }
    }

    /* 【★ 2026-12-11 反哺3：顶横梁层（柱顶区 21275..21505）——安装图顶横梁组主视图实锤】
     *   构成（assembly_tree）：非背拉列 = LB8023(上)+LB8020(下) 双梁；背拉列 = LB8024 单梁
     *   +GB1028 D31×2140 斜拉×2（0.5732rad，端点锚位未证实=挂账待 DXF）。
     *   层高推定自块 bbox：上梁顶 21505（与顶件板 21500 齐平带）、下梁 21275..21355。
     *   布位：20 柱线 × 35 跨（与 18910 层同模式）；背拉列=y1350/1950（缺口两侧）共10线。 */
    {
      const BANKS2 = [0, 5827, 11654, 17481, 23308];
      const bayXs2 = [...new Set(wh.columns.map(c => c.x))].sort((a, b) => a - b);
      const gapLines = [];                                  // 背拉列（缺口两侧）
      const plainLines = [];                                // 非背拉列
      for (const g0 of BANKS2) {
        gapLines.push(g0 + 1350, g0 + 1950);
        plainLines.push(g0, g0 + 3300);
      }
      for (const y of plainLines) {
        for (let bi = 0; bi < bayXs2.length - 1; bi++) {
          const mx = (bayXs2[bi] + bayXs2[bi + 1]) / 2;
          put("LB8023", "topbeam", mx, y, 21484.5, 0, 0, 0);   // 上梁 41 高推定（顶 21505）
          put("LB8020A", "topbeam", mx, y, 21315, 0, 0, 0);    // 下梁（含端部装配，v7 同款）
        }
      }
      for (const y of gapLines) {
        for (let bi = 0; bi < bayXs2.length - 1; bi++) {
          const mx = (bayXs2[bi] + bayXs2[bi + 1]) / 2;
          put("LB8024", "topbeam", mx, y, 21315, 0, 0, 0);
        }
      }
    }

    /* 斜撑长螺栓（gen2：同一立柱侧孔位共用一套长螺栓 M10×60，贯穿两斜撑端孔+柱腿，
     *   轴沿排方向 X；垫圈 −X 头侧 / 螺母 +X）。端孔位 = 中心 ± C·half / ± S·half，
     *   half = L/2（data L 即孔距），C/S 取 |deg|；孔位按榀片去重。 */
    {
      const seen = new Set();
      for (const br of wh.braces) {
        if (br.deg === 0 || br.up === null) continue;   // 横撑无端孔
        const a = Math.abs(br.deg) * Math.PI / 180;
        const C = Math.cos(a), S = Math.sin(a);
        const upDir = (br.side || "F") === "F" ? -1 : 1;
        const half = br.L / 2;
        for (const sg of [-1, 1]) {
          const ey = br.y + sg * upDir * C * half;
          const ez = br.z + sg * S * half;
          const key = br.x + ":" + Math.round(ey) + ":" + Math.round(ez);  // ★ 含榀片 x
          if (seen.has(key)) continue;
          seen.add(key);
          const lb = getRules().place.brace.long_bolt;              // ★ 规则化
          /* 【2026-12-02 紧固件族】长螺栓 M10×60 贯穿 + HP1002 大垫圈 Φ42×Φ11×25
             （垫斜撑端孔与柱腿孔，CAD 实据）+ 法兰螺母 */
          put("BOLT_L", "fastener", br.x, ey, ez, 0, 90, 0);        // 轴沿排 X
          put("HP1002", "fastener", br.x + lb.washer_off, ey, ez, 0, 90, 0);
          put("NUT", "fastener", br.x + lb.nut_off, ey, ez, 0, 90, 0);
        }
      }
    }

    onProgress(60, "解析横梁与挂片…");
    for (const b of wh.beams) {
      const cx = b.x + bayW / 2;                 // warehouse 梁 x = 榀片 x
      /* ★ 单面 C 开口必须抱向立柱面板：
         front 梁（柱面板 y=col.y，柱体朝 −Y）⇒ 梁腹板在面板外侧(y>)，开口 −Y
           ⇒ ry=180（绕长轴 X 的竖直翻转？否——绕 Y 翻 Z，高不变 ✔）
         back 梁 ⇒ 开口 +Y ⇒ ry=0
         （不能用 rx=180：会把顶板加强筋翻到底部——断面上下不对称） */
      /* 【★★ 2026-12-02 接盘 R-19/R-20 定案（verify_tab_bracket 21/21 全绿）】
       *   registry LB8020 = gen2 beam_step.py 的 step beam（CAD 实体级）：
       *   梁体 LB8007（43~54×80，抱腿钩爪）+ 挂片跨骑梁端**全部烘焙在内**——
       *   gen3 不再单独放挂片实例、也不再放参数化梁体（之前的单面 C 断面是错的）。
       *   网格局部系 X=梁长 / Y=片深 / Z=挂片高，与整库摆位一致 → **无需旋转**；
       *   back 排开口朝另一侧 → rz=180（翻 X/Y，高度不动）。
       *   螺栓（R-19 验收器第 12 项）：**只装最顶孔**（z=梁高中心+42 = 802），
       *   轴沿**片深**（11-30 结论被 12-01 错改、R-19 恢复），4 颗/梁 = 33600 = BOM ✔ */
      /* 【★★ 2026-12-10 工坊 v7 参数化反哺】LB8020 = buildBeamBodyV7（C 梁 ±997.75）
       *   + TAB/TAB_L 挂片（buildTabV7）+ BHOOK 齿，几何原点=梁体中心=挂片中心，
       *   无 registry 的 −9 偏移；背板 +Y 开口 −Y（front rz=0 / back rz=180 整体翻转）。
       *   挂片局部原点 = 腿A 中心X / 内面Y0 → put y = b.y ± 24.5（腿A 内面贴梁腹板）；
       *   腿B ⊥X 贴梁端面（局部 X ∓28.125），back 梁 rz=180 翻 X/Y ⇒ 左右件互换：
       *   front 右端=TAB(腿B −X)/左端=TAB_L，back 反之。 */
      const backRz = b.side === "back" ? 180 : 0;
      const sY = b.side === "front" ? 1 : -1;          // 排外方向（F柱面板朝 +y）
      /* 【★★ 2026-12-10 用户四点指正修复】梁端装配按 gen2 真值+模块2 定案重摆：
       *   挂片 L 贴合柱【背板(前面板外面)+侧面(腿B包柱角棱边)】（用户原话）；
       *   挂片中心 = 柱心 ± 30（对准面板双排孔列 hole_col=60），put y = colY+sY·3.25
       *   （腿A 贴背板外面、rz=backRz 自动内外镜像）；腿B 包柱角（local ∓20）；
       *   钩齿 ×3 从挂片外面向排内凸出，嵌入面板水滴槽（slot tip 相位 78+40=78，
       *   齿 z=柱心列 679/754/829 ✓ 安装图 727/802 孔同列系）；齿 x=柱心±30；
       *   梁体 V8 长 2036.8 = 柱心距 2100 − 2×31.6，梁端抵挂片、双梁间隙 63.2 ✓。 */
      const colL = b.x, colR = b.x + bayW;             // 两端柱心
      /* 【★★ 12-11 用户令：梁端装配 = 模块1 LB8020_v7 定稿网格 LB8020A 原样反哺——
       *   梁+双挂片+6 J钩齿一体（训练结晶：腿B贴柱背板包柱角@±999.375、腿A中心
       *   ±1027.5贴梁腹板外、J钩齿×3建在腿A(齿位24/99/174,凸出+Y朝柱腿)、
       *   2-Ø11@72/147+Ø10工艺孔@188）。buildTabV7/BHOOK 参数化重组退役——
       *   用户：模块1训练很足，勿再重复做错。 */
      /* z−2.5：v7 网格齿(−78.5/−3.5/+71.5)落地柱槽相位 679/754/829（12-10 实测），
       *   腿A孔 +44.5−2.5=+42=柱孔行 802 ✓（网格内含挂片/齿，勿再参数化重组） */
      put("LB8020A", "beam", cx, b.y, b.z_top - 2.5, 0, 0, backRz);
      /* LP0100 锁定板 ×2/梁：竖边贴柱背板外面（colY+sY·52）、对准孔列（柱心） */
      put("LP0100", "beam", colR, b.y, b.z_top + 3, 0, 0, backRz);   // 竖边贴背板外面
      put("LP0100", "beam", colL, b.y, b.z_top + 3, 0, 0, backRz);
      /* 【12-10 用户铁律】图纸未画层板/围网=不存在——层板摆位删除，勿再瞎编 */
      /* ★12-11 训练定稿：每挂片 1 颗螺栓，穿腿A上孔（网格局部 x=±1027.5、z=+44.5）——
       *   栓轴沿片深 Y、rx=90·sY（头在 mouth 侧），杆穿腿A(24.5..27.75)入柱腿；
       *   自攻入柱腿无螺母（训练装配向，螺母退役） */
      for (const px of [cx - 1027.5, cx + 1027.5]) {
        put("BOLT", "fastener", px, b.y + sY * 30, b.z_top + 42, 90 * sY, 0, 0);
        put("WASHER", "fastener", px, b.y + sY * 22.5, b.z_top + 42, 90 * sY, 0, 0);
      }
    }

    /* 【★ 场景级数字验收器（12-10 用户"算法有问题"的算法升级）】?audit=1 时输出
     *   关键装配对位的实测数字：梁端 vs 挂片、双梁间隙、齿列 vs 柱面板孔列、
     *   柱顶件 vs 柱顶——验收不靠目测，靠场景里的数字。 */
    if (typeof location !== "undefined" && location.search.indexOf("audit") >= 0) {
      const pick = (c, n) => (instances.get(c) ? instances.get(c).list.slice(0, n) : []);
      const cnt = (c) => (instances.get(c) ? instances.get(c).list.length : 0);
      const beam0 = pick("LB8020A", 2), top = pick("ZP6106", 2), bolt = pick("BOLT", 4);
      const audit = {
        bayW: bayW,
        梁总成: beam0.map(o => [o.x, o.y, o.z, o.rz]),
        梁总成说明: "LB8020A=模块1 v7定稿网格(梁体1956+双挂片+6 J钩齿一体,腿A±1027.5,齿24/99/174)",
        螺栓: bolt.map(o => [o.x, o.y, o.z]),
        柱顶件: top.map(o => [o.x, o.y, o.z, o.rz]),
        柱x: wh.columns.slice(0, 3).map(c => c.x),
        天轨吊梁: { 天轨段: cnt("DB3161"), 吊梁: cnt("A1016301") },
        天轨吊梁期待: { 天轨段: "5巷道×9段=45", 吊梁: "35跨×5巷道=175" },
        顶横梁层: { LB8023: cnt("LB8023"), 顶下梁: cnt("LB8020A"), LB8024: cnt("LB8024") },
        顶横梁期待: { LB8023: "10线×35跨=350", 顶下梁: "350(另有承载层同码)", LB8024: "10线×35跨=350" },
        期待: {
          挂片: "v7定稿内置(腿B@±999.375包柱角,腿A@±1027.5,齿24/99/174)",
          螺栓x: "梁心±1027.5", 螺栓z: "梁层+42(=柱孔行802,腿A孔72)",
          柱顶件: "dy∓29对腔套入"
        }
      };
      audit.构建进度 = Math.round(PROG * 100) + "%"; window.__AUDIT__ = audit; console.log("AUDIT:" + JSON.stringify(audit));
    }
    onProgress(80, "生成参数化几何…");
    const dummy = new THREE.Object3D();
    const euler = new THREE.Euler();
    let triTotal = 0, nInst = 0;
    for (const [code, { layer, list }] of instances) {
      /* 柱段长度取自 geoKey（"col"+L）；其余码几何固定 */
      const gk0 = list[0].geoKey || "";
      const L = gk0.startsWith("col") ? +gk0.slice(3) : gk0;
      const { geo, mats } = buildCodeGeo(code, L);

      const im = new THREE.InstancedMesh(geo, mats, list.length);
      list.forEach((it, i) => {
        dummy.position.set(it.x, it.y, it.z);
        if (it.quat) dummy.quaternion.fromArray(it.quat);   // 斜撑 makeBasis 四元数
        else {
          euler.set(it.rx * Math.PI / 180, it.ry * Math.PI / 180, it.rz * Math.PI / 180);
          dummy.setRotationFromEuler(euler);
        }
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.userData.code = code;
      layers[layer].add(im);
      /* 拾取/聚焦/高亮用：每码 mesh + 局部包围盒（实例矩阵变换后即世界包围盒） */
      geo.computeBoundingBox();
      meshes.set(code, im);
      codeBBox.set(code, geo.boundingBox.clone());
      triTotal += (geo.groups.reduce((s, g) => s + g.count, 0) / 3) * list.length;
      nInst += list.length;
    }

    /* 地坪按内容包围盒 + 3m 施工余量（真比例 1:1），居中覆盖内容 */
    SITE.cx = (minX + maxX) / 2; SITE.cy = (minY + maxY) / 2;
    SITE.length = Math.ceil((maxX - minX + 6000) / 1000) * 1000;
    SITE.width = Math.ceil((maxY - minY + 6000) / 1000) * 1000;
    siteGroup.position.set(SITE.cx, SITE.cy, 0);
    buildSite();

    /* ---------- 运行时验收器（gen2 verify_* 精神：已闭合事实 = 可执行断言） ---------- */
    {
      const warn = [];
      const bolts = instances.get("BOLT");
      /* 梁螺栓 2/梁（12-11 训练定稿：每挂片 1 颗×2端）+ 斜撑长螺栓（每榀片独立孔位去重） */
      const nBeamBolts = 2 * wh.beams.length;
      const nBraceHoles = (() => { const seen2 = new Set();
        for (const br of wh.braces) {
          if (br.deg === 0 || br.up === null) continue;
          const a2 = Math.abs(br.deg) * Math.PI / 180, C2 = Math.cos(a2), S2 = Math.sin(a2);
          const ud = (br.side || "F") === "F" ? -1 : 1, hf = br.L / 2;
          for (const sg of [-1, 1])
            seen2.add(br.x + ":" + Math.round(br.y + sg * ud * C2 * hf) + ":" + Math.round(br.z + sg * S2 * hf));
        }
        return seen2.size; })();
      /* 分码计数（2026-12-02 紧固件族）：BOLT=梁螺栓 / BOLT_L=斜撑长螺栓 */
      if (bolts.list.length !== nBeamBolts)
        warn.push(`梁螺栓(BOLT) ${bolts.list.length} ≠ ${nBeamBolts}`);
      const nBL = instances.get("BOLT_L").list.length;
      if (nBL !== nBraceHoles)
        warn.push(`斜撑长螺栓(BOLT_L) ${nBL} ≠ 端孔 ${nBraceHoles}`);
      /* 化学锚栓：每柱底脚 2 根（720 柱 → 1440） */
      const nAnchor = instances.get("ANCHOR_M16").list.length;
      const nCols = wh.columns.length;
      if (nAnchor !== 2 * nCols)
        warn.push(`化学锚栓 ${nAnchor} ≠ 2×柱数 ${2 * nCols}`);
      const nHP = instances.get("HP1002").list.length;
      if (nHP !== nBraceHoles)
        warn.push(`HP1002 大垫圈 ${nHP} ≠ 斜撑端孔 ${nBraceHoles}`);
      /* 【12-11】钩型挂齿已内置 LB8020A 网格（v7 定稿：腿A上 3 齿/端）——BHOOK 独立实例退役，
       *   齿位/齿向由 registry 网格保证（建模工坊 LB8020_v7 = 用户训练定稿），不再运行时计数 */
      for (const b2 of bolts.list)
        if (Math.abs(((b2.z % 75) + 75) % 75 - 52) > 0.6)
          { warn.push(`螺栓 z=${b2.z} 相位 ≠ 52(mod75)`); break; }
      const zb = instances.get("ZB4015");
      if (Math.min(...zb.list.map(q => q.z)) !== 40)
        warn.push("下节立柱下端面 ≠ 40");
      const topC = instances.get("ZP6106").list[0].z;
      if (Math.abs((topC + 3) - 21500) > 1) warn.push(`顶板上表面 ${topC + 3} ≠ 21500`);   // v6 真形网格顶=局部+3
      const fN = wh.braces.filter(b3 => b3.side === "F" && b3.deg !== 0).length;
      const bN = wh.braces.filter(b3 => b3.side === "B" && b3.deg !== 0).length;
      if (Math.abs(fN - bN) > 720) warn.push("斜撑 F/B 不平衡");
      if (warn.length) console.warn("★ 模型验收器警告：\n- " + warn.join("\n- "));
      else console.log("★ 模型验收器：关键事实全部通过（梁螺栓2/梁·腿A孔/斜撑长螺栓/化锚1440/HP1002/相位52/柱底40/顶板上表面21500）");
    }

    onProgress(100, "就绪");
    /* mesh 引用回填实例表（diy.js ghost 用 rec.mesh.geometry） */
    for (const [code, rec] of instances) rec.mesh = meshes.get(code);
    const stats = {
      order: wh.project, summary: S, nInst, triTotal,
      seconds: (performance.now() - t0) / 1000,
      perCode: [...instances.entries()].map(([code, v]) => ({ code, layer: v.layer, n: v.list.length })),
    };
    return stats;
  }

  /* ============================================================ 相机飞行 */
  /* 通用缓动飞行（smoothstep；飞行期间禁用 controls 避免 damping 覆盖）。
     开发日志：单击构件要"瞬间拉近"用 420ms；俯瞰/复位等用 600~900ms 从容节奏。 */
  let flyAnim = null;
  function flyTo(pos, target, durMs = 600) {
    flyAnim = {
      startPos: camera.position.clone(), endPos: pos.clone(),
      startTarget: controls.target.clone(), endTarget: target.clone(),
      t0: performance.now(), dur: durMs,
    };
    controls.enabled = false;
  }
  function tickFly() {
    if (!flyAnim) return;
    const t = Math.min(1, (performance.now() - flyAnim.t0) / flyAnim.dur);
    const e = t * t * (3 - 2 * t);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, e);
    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, e);
    if (t >= 1) { flyAnim = null; controls.enabled = true; }
  }

  /* 相机视图预设（warehouse 坐标系；第一榀在 x 0..2100） */
  const VIEWS = {
    all:    { pos: [40000, -55000, 30000], tgt: [37800, 6700, 9000] },
    frame:  { pos: [1050, 9000, 16000],    tgt: [1050, 675, 9000] },
    node:   { pos: [1050, 4200, 1000],     tgt: [1050, 1350, 780] },
    top:    { pos: [37800, 6700, 90000],   tgt: [37800, 6700, 0] },
    close:  { pos: [300, 2400, 700],       tgt: [0, 1350, 560] },
  };
  function setView(name, dur = 600) {
    const v = VIEWS[name];
    if (!v) return;
    flyTo(new THREE.Vector3(...v.pos), new THREE.Vector3(...v.tgt),
          !dur || dur <= 0 ? 0 : dur);
    if (!dur || dur <= 0) {                     // ★ dur=0 直接落位（除零→NaN 防御）
      flyAnim = null; controls.enabled = true;
      camera.position.set(...v.pos);
      controls.target.set(...v.tgt);
      controls.update();
    }
  }

  /* ============================================================ 场地坐标互转（七项-5/6） */
  /* 地坪左下角为原点、X 沿长边、Y 沿宽边、Z 向上，单位 mm；
     地坪旋转/平移后 worldToSite 自动换算（siteGroup 逆变换）。 */
  function worldToSite(v) {
    const p = siteGroup.worldToLocal(v.clone());
    return { x: p.x + SITE.length / 2, y: p.y + SITE.width / 2, z: p.z };
  }
  function siteToWorld(x, y, z) {
    const p = new THREE.Vector3(x - SITE.length / 2, y - SITE.width / 2, z);
    return siteGroup.localToWorld(p);
  }

  /* ============================================================ 拾取（命中判定与状态响应分层 · R-14） */
  /* pickAt 只回答"点到了什么"，不改任何状态 —— 单击/双击/右键各自决定怎么响应。
     目标 = 可见图层的 InstancedMesh + 地坪。返回：
       { type:"comp",   mesh, instanceId, code, point }   命中构件实例
       { type:"ground", point }                            命中地坪
       null                                                落空 */
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function pickAt(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const targets = [];
    if (slabMesh) targets.push(slabMesh);
    for (const k of Object.keys(layers)) {
      if (!layers[k].visible) continue;
      for (const ch of layers[k].children) targets.push(ch);
    }
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    const h = hits[0];
    if (h.object === slabMesh) return { type: "ground", point: h.point.clone() };
    return { type: "comp", mesh: h.object, instanceId: h.instanceId,
             code: h.object.userData.code, point: h.point.clone() };
  }

  /* ---- 实例世界包围盒（geo 局部 bbox × 实例矩阵）---- */
  const _m4 = new THREE.Matrix4();
  function instanceBBox(code, i, out = new THREE.Box3()) {
    const mesh = meshes.get(code);
    mesh.getMatrixAt(i, _m4);
    return out.copy(codeBBox.get(code)).applyMatrix4(_m4);
  }

  /* ---- 实例移动（右键拖件/坐标编辑共用；更新 list + instanceMatrix）---- */
  const _dummy = new THREE.Object3D();
  const _euler = new THREE.Euler();
  function setInstancePos(code, i, x, y, z) {
    const it = instances.get(code).list[i];
    setInstanceTransform(code, i, x, y, z, it.rx, it.ry, it.rz);
  }

  /** 写回实例位姿（DIY 应用：位置 + 欧拉角，度）。 */
  function setInstanceTransform(code, i, x, y, z, rx, ry, rz) {
    const it = instances.get(code).list[i];
    it.x = x; it.y = y; it.z = z;
    it.rx = rx; it.ry = ry; it.rz = rz;
    _dummy.position.set(x, y, z);
    _euler.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
    _dummy.setRotationFromEuler(_euler);
    _dummy.updateMatrix();
    meshes.get(code).setMatrixAt(i, _dummy.matrix);
    meshes.get(code).instanceMatrix.needsUpdate = true;
  }

  /** 重建某码 InstancedMesh（实例表变更后调用——增删实例的唯一正确姿势）。
   *  ★ InstancedMesh.count 创建时固定：追加/删除实例必须整码重建。 */
  function rebuildCodeMesh(code) {
    const rec = instances.get(code);
    const old = meshes.get(code);
    if (old) {
      old.parent.remove(old);
      old.dispose();
    }
    const { geo, mats } = buildCodeGeo(code, rec.list[0]?.geoKey ? +rec.list[0].geoKey.slice(3) : 0);
    const im = new THREE.InstancedMesh(geo, mats, rec.list.length);
    rec.list.forEach((it, i) => {
      _dummy.position.set(it.x, it.y, it.z);
      if (it.quat) _dummy.quaternion.fromArray(it.quat);
      else {
        _euler.set(it.rx * Math.PI / 180, it.ry * Math.PI / 180, it.rz * Math.PI / 180);
        _dummy.setRotationFromEuler(_euler);
      }
      _dummy.updateMatrix();
      im.setMatrixAt(i, _dummy.matrix);
    });
    im.instanceMatrix.needsUpdate = true;
    im.userData.code = code;
    layers[rec.layer].add(im);
    meshes.set(code, im);
  }

  /** 删除实例（ui.js 删除按钮/撤销恢复）。返回被删实例快照（undo 用）。 */
  function removeInstance(code, i) {
    const rec = instances.get(code);
    const snap = { code, i, data: { ...rec.list[i] } };
    rec.list.splice(i, 1);
    if (!rec.list.length) {
      meshes.get(code)?.parent.remove(meshes.get(code));
      meshes.delete(code);
      codeBBox.delete(code);
    } else rebuildCodeMesh(code);
    return snap;
  }

  /** 恢复被删实例（undo）。 */
  function restoreInstance(snap) {
    const rec = instances.get(snap.code);
    if (!rec) return;
    rec.list.splice(Math.min(snap.i, rec.list.length), 0, snap.data);
    rebuildCodeMesh(snap.code);
  }

  /** 复制实例（偏移 +600mm 避免重叠）。返回 { code, newIndex }。 */
  function copyInstance(code, i, off = 600) {
    const rec = instances.get(code);
    const src = rec.list[i];
    const copy = { ...src, x: src.x, y: src.y + off, z: src.z };
    rec.list.push(copy);
    rebuildCodeMesh(code);
    return { code, newIndex: rec.list.length - 1 };
  }

  /* ---- 同码高亮（七项-2 双击"看来路"的 gen3 适配：来路=同码全库实例族）----
     setColorAt 首次调用会把 instanceColor 缓冲零初始化（=黑），
     所以必须先全部刷白再点金。 */
  let hlCode = null;
  function highlightCode(code) {
    for (const [c, mesh] of meshes) {
      if (!mesh.instanceColor && c !== code) continue;
      const n = instances.get(c).list.length;
      const gold = new THREE.Color(0xffd76a), white = new THREE.Color(0xffffff);
      for (let i = 0; i < n; i++)
        mesh.setColorAt(i, c === code ? gold : white);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    hlCode = code;
  }
  function clearHighlight() { if (hlCode) highlightCode(null); hlCode = null; }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  /* 暂停渲染循环（测试/后台标签页用：主线程让出，拾取/数据逻辑照常跑） */
  let renderPaused = false;
  function pauseRender(v) { renderPaused = !!v; }

  function animate() {
    requestAnimationFrame(animate);
    if (renderPaused) return;
    tickFly();
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    scene, camera, renderer, controls, layers, load, setView, resize, animate, VIEWS,
    flyTo, pickAt, raycaster, slabMesh: () => slabMesh, SITE, siteGroup, buildSite, worldToSite, siteToWorld,
    instances, meshes, codeBBox, instanceBBox, setInstancePos,
    setInstanceTransform, buildCodeGeo, rebuildCodeMesh,
    removeInstance, restoreInstance, copyInstance,
    highlightCode, clearHighlight, pauseRender,
    get whData() { return whData; },
  };
}
