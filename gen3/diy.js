/* ============================================================================
 * gen3/diy.js —— DIY 特写模式（★ 独立场景 · 2026-12-02 模型修正模式升级）
 * ----------------------------------------------------------------------------
 * 【需求原话（2026-12-02）】
 *   「右键选中物体进入 DIY 模式，移动和任意摆弄，选中孔位选择是否安装螺栓螺母，
 *    控制它与其他结构件怎么安装 —— 独立特写视角场景内使用。」
 *   「利用好 DIY 模式：横梁=两挂片+一梁体三个模块，挂片再分解出开孔位置和挂齿等
 *    7 个模块。模型修正模式可以将它分解开，出现类似三维软件建模的控制键，
 *    手动修缮模型，实时显示结构尺寸和距离方便对照图纸修改，连孔位都可调 ——
 *    贴图/布尔的孔不方便执行就用圆的黑色球体示意开孔位置及与其他边缘的距离。」
 *   「DIY 也是特写模式，右侧展板显示该组件的图纸、参数、可选可控面板、
 *    当前建模方式和理解、安装方式，留有反馈栏（我写的字不会被刷新消除）。」
 *   「你可以放心吸收我建的 DIY 模式的模型（我按了确认键的才算，否则不认）。」
 *
 * 【设计】
 *   · 独立 Scene + renderer/相机（全屏覆盖层），退出销毁动态对象；
 *   · 修正模式（modules.js 分解定义）：主角 CAD 网格隐藏 → 参数化模块盒显示
 *     （尺寸标注出处），模块可选中/拖动/改尺寸，实时尺寸与邻距标注（HTML overlay）；
 *   · 孔位黑球：修正模式下孔位渲染为黑色球体，可沿板面拖动，实时显示到板边缘距离；
 *   · ✓确认修正：模块/孔位修改经 localStorage 持久（gen3_diy_fixes_v1），
 *     下次进入该码自动应用 —— 「按了确认键的才算」；
 *   · 右侧展板 tab：装配（ghost+孔位螺栓）/ 图纸（官方零件图 PNG）/
 *     参数（model_rules 单一事实源）/ 我的理解（可编辑，localStorage）/
 *     反馈（追加式列表，localStorage 持久永不因刷新消除）；
 *   · 无安装动画（用户明确不需要）。
 * ==========================================================================*/
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { DIMS } from "./spec.js";
import {
  buildHexBolt, buildFlangeNut, buildPlainWasher,
  buildSpringWasher, buildAnchorChem,
} from "./parts.js";
import { CODE_NAME } from "./core.js";
import { getRules } from "./rules.js";
import { decompDefs, hasDecomp, drawingOf, buildUnderstanding } from "./modules.js";
import { createStudy } from "./study.js";
import { createLibrary } from "./lib.js";
import { pushUndo } from "./undo.js";

const $ = (s) => document.querySelector(s);
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** 每码孔位定义 —— ★ 来自 model_rules.holes（spec_catalog 导出，单一事实源）。
 *  坐标系 = registry/DIY 几何局部系。 */
function holeDefs(code, L) {
  const defs = getRules().holes[code] || [];
  return defs.map((d) => ({ ...d, boltGroup: null, headFlip: false }));
}

/** 吸附相位：model_rules.meta.snap_phase（按码推导：柱40/梁10/挂片斜撑52） */
let SNAP_PHASE = null;

/** DIY 允许的码（紧固件是附件，不进特写） */
const DIY_OK = (code) => !/^(BOLT|WASHER|NUT)$/.test(code);

/* ---- localStorage 持久（反馈栏/理解/确认修正 —— 刷新不消除） ---- */
const FIX_KEY = "gen3_diy_fixes_v1";
const loadFixes = () => { try { return JSON.parse(localStorage.getItem(FIX_KEY)) || {}; } catch { return {}; } };
const saveFixes = (f) => localStorage.setItem(FIX_KEY, JSON.stringify(f));

/* ============================================================ 创建 DIY 控制器 */
export function createDiy(core, ui) {
  let active = false;
  let regFullData = null;
  const regGeoCache = new Map();
  async function ensureRegistry() {
    if (regFullData) return;
    regFullData = await (await fetch("./registry.json")).json();
  }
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
  /** DIY 主角/ghost 一律用全精度 CAD 实体网格（可用的码） */
  function diyGeo(code) {
    if (regFullData && regFullData[code]) {
      if (!regGeoCache.has(code)) regGeoCache.set(code, decodeRegistry(regFullData[code]));
      return { geo: regGeoCache.get(code), fromCAD: true };
    }
    const it0 = core.instances.get(code)?.list[0];
    const L = it0?.geoKey ? +it0.geoKey.slice(3) : 0;
    return { geo: core.buildCodeGeo(code, L).geo, fromCAD: false };
  }
  let part = null;                 // 特写主角（Group）
  let body = null;                 // 主角 CAD 网格（修正模式隐藏）
  let partCode = null, partId = -1, partStartPos = null, partStartEuler = null;
  let holeMarkers = [];            // { mesh, def, boltGroup, headFlip }
  let ghosts = [];                 // { mesh, kind }
  let ray = new THREE.Raycaster();
  let dragPlane = null, dragStart = null, dragging = false, dragPos0 = null;
  let dragTarget = null;           // "part" | {kind:"module",i} | {kind:"sphere",i}
  let snapOn = true;
  /* ---- 变换 Gizmo / 开孔工具（2026-12-02 用户需求：选中结构出现旋转/移动轴，
   *      开孔工具点板面生成孔位，孔位可选装螺栓螺母——非面板僵化控制） ---- */
  let gizmo = null;                // { group, obj }（挂在选中对象上，局部轴跟随）
  let gizmoMode = "move";          // "move" | "rotate"
  let holeTool = false;            // 开孔工具开关
  let gizmoDrag = null;            // { kind:"move"|"rot", axis, obj, t0, angle0, plane }
  let holeToolDown = null;         // 开孔：down 时的命中（up 未拖动才落孔）

  /* ---- 模型修正模式状态 ---- */
  let modifyMode = false;
  let modules = [];                // { mesh, edge, def }（def = decompDefs 元素副本）
  let selModule = -1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fb3c8);
  const baseGroup = new THREE.Group();          // 常驻（光照），exit 不删
  scene.add(baseGroup);
  baseGroup.add(new THREE.HemisphereLight(0xe8f0f8, 0x8a95a3, 1.3));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(3000, -4000, 5000);
  baseGroup.add(sun);
  const fill = new THREE.DirectionalLight(0xcfe0f0, 0.5);
  fill.position.set(-4000, 3000, 2000);
  baseGroup.add(fill);
  let dyn = [];                                 // 动态对象（exit 统一移除）

  const camera = new THREE.PerspectiveCamera(45, 1, 1, 100000);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: -1 };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

  function animate() {
    if (!active) return;
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }

  /* ------------------------------------------------------------ 进入 / 退出 */
  async function enter(code, instanceId, fromLib = false) {
    if (!fromLib && !DIY_OK(code)) { alert("紧固件是附件，不进 DIY 特写。请选柱/梁/挂片/斜撑/底脚等结构件。"); return; }
    if (active) exit();
    await ensureRegistry();
    SNAP_PHASE = getRules().meta.snap_phase;
    const rec = core.instances.get(code);
    /* 虚拟实例：物料库等入口可直接对任意码进 DIY（挂片已烘焙进梁、库里无独立实例，
     * 用户仍需分解修正它 → 摆在场地暂存位，位姿=正置；应用按钮自动禁用） */
    let virtual = false;
    let it = rec && rec.list[instanceId];
    if (!it) {
      virtual = true;
      const S = core.SITE;
      it = { x: S.cx - 9000, y: S.cy + S.width / 2 - 1800, z: 1200,
             rx: 0, ry: 0, rz: 0, geoKey: null };
      instanceId = -1;
    }
    partCode = code; partId = instanceId;
    partStartPos = new THREE.Vector3(it.x, it.y, it.z);
    partStartEuler = new THREE.Euler(it.rx * D2R, it.ry * D2R, it.rz * D2R, "XYZ");

    /* 主角：全精度 CAD 实体网格（R-19/R-20 接盘），按真实位姿摆 */
    const L = it.geoKey ? +it.geoKey.slice(3) : 0;
    const { geo: geoP, mats: matsP } = core.buildCodeGeo(code, L);
    const dg = diyGeo(code);
    const geo = dg.fromCAD ? dg.geo : geoP;
    /* ★ 单材质（数组材质+无 groups = 拾取永不命中） */
    const mats = dg.fromCAD ? new THREE.MeshLambertMaterial({ color: 0xd88a3a, side: THREE.DoubleSide }) : matsP;
    part = new THREE.Group();
    body = new THREE.Mesh(geo, mats);
    part.add(body);
    part.position.copy(partStartPos);
    part.quaternion.setFromEuler(partStartEuler);
    scene.add(part); dyn.push(part);

    /* 地面参考网格（在主角高度平面）+ 轴线 */
    const size = new THREE.Box3().setFromObject(part).getSize(new THREE.Vector3()).length();
    const grid = new THREE.GridHelper(Math.max(2000, size * 2), 20, 0x7c8a99, 0x5f6d7c);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(partStartPos.x, partStartPos.y, 0);
    scene.add(grid); dyn.push(grid);

    buildGhosts();
    buildHoles(code, L);   // L 仅柱段用（孔网数量）

    /* 相机：取景主角 */
    const d = Math.max(size * 2.2, 700);
    camera.position.set(partStartPos.x + d * 0.75, partStartPos.y - d * 0.75, partStartPos.z + d * 0.55);
    camera.up.set(0, 0, 1);
    controls.target.copy(partStartPos);
    controls.update();

    /* 覆盖层：第二幕（详情工作台） */
    $("#diyOverlay").classList.add("open");
    $("#diyOverlay").classList.remove("lib-home");
    $("#diyName").textContent = (CODE_NAME[code] || code) + " · #" + instanceId;
    $("#diyCode").textContent = code;
    snapOn = SNAP_PHASE[code] !== undefined;
    renderer.domElement.style.touchAction = "none";
    $("#diyViewport").appendChild(renderer.domElement);
    resize();
    active = true;
    animate();
    diyView("iso");
    openXform();
    wireHoleList();
    buildRightTabs();
    refreshGizmo();          // ★ 选中即出现移动/旋转轴（用户需求：非面板僵化控制）

    /* 【★ 确认过的修正自动应用】用户按过「✓确认修正」的码，进入即生效 */
    const fx = loadFixes()[code];
    if (fx) {
      await toggleModify(true);
      $("#diyApplyStat").textContent =
        "✓ 已应用你确认的修正（" + (fx.ts || "").slice(0, 16).replace("T", " ") + "）";
    }
  }

  function exit() {
    active = false;
    $("#diyOverlay").classList.remove("open");
    $("#diyOverlay").classList.remove("lib-home");
    $("#diyHolePanel").classList.remove("open");
    renderer.domElement.remove();
    study.dispose();                       // 拆解高亮层随主角退场
    for (const o of dyn) scene.remove(o);
    dyn = [];
    holeMarkers = []; ghosts = []; part = null; body = null; selHole = -1;
    modifyMode = false; modules = []; selModule = -1;
    detachGizmo(); holeTool = false; $("#diyHoleTool").classList.remove("on");
    const dd = $("#diyDims"); if (dd) dd.style.display = "none";
  }

  /* ============================================================ 模型修正模式 */
  /** 分解/合并切换：主角 CAD 网格 ↔ 参数化模块盒（modules.js 定义） */
  async function toggleModify(on) {
    /* enter 是异步的（fetch registry）——过早调用会静默失效，等主角就绪 */
    let tries = 0;
    while (!part && tries++ < 100) await new Promise((r) => setTimeout(r, 50));
    if (!part) return;
    if (on && !hasDecomp(partCode) && !confirm("该码暂无专用分解定义，将以「单模块=CAD 本体」模式修正（可改位姿/尺寸）。继续？")) return;
    modifyMode = on;
    $("#diyModify").classList.toggle("on", on);
    body.visible = !on;
    for (const h of holeMarkers) h.mesh.visible = !on;   // 修正模式用黑球替代圆环
    if (on) buildModules(); else destroyModules();
    wireHoleList();
    if (!on) { selModule = -1; $("#diyDims").style.display = "none"; openXform(); }
  }

  function buildModules() {
    destroyModules();
    const defs = decompDefs(partCode);
    if (defs) {
      for (const raw of defs) {
        const def = { ...raw };
        if (def.type === "holes") {
          /* 孔位组 → 黑色球体（用户原话：圆的黑色球体示意开孔位置） */
          def.spheres = (raw.pos || []).map((p) => [...p]);
        } else {
          def.curSize = [...raw.size];
          def.curPos = [...raw.pos];
        }
        modules.push({ def, mesh: null, edge: null });
      }
    } else {
      /* 单模块：CAD 本体包围盒作初始模块 */
      const bb = new THREE.Box3().setFromObject(body);
      const sz = bb.getSize(new THREE.Vector3());
      const c = bb.getCenter(new THREE.Vector3());
      modules.push({ def: { id: "body", name: "本体（单模块）", color: 0xd88a3a, type: "solid",
        curSize: [sz.x, sz.y, sz.z], curPos: c.toArray(), note: "CAD 实体网格包围盒" }, mesh: null, edge: null });
    }
    rebuildModuleMeshes();
    /* 已确认修正回放 */
    const fx = loadFixes()[partCode];
    if (fx) {
      for (const m of modules) {
        const f = fx.mods?.[m.def.id];
        if (f) {
          if (f.size && m.def.type === "solid") m.def.curSize = [...f.size];
          if (f.pos && m.def.type === "solid") m.def.curPos = [...f.pos];
          if (m.def.type === "holes" && f.spheres) m.def.spheres = f.spheres.map((p) => [...p]);
        }
      }
      rebuildModuleMeshes();
    }
  }

  function rebuildModuleMeshes() {
    for (const m of modules) {
      if (m.def.type !== "solid") continue;
      if (m.mesh) { part.remove(m.mesh); m.mesh.geometry.dispose(); }
      const g = new THREE.BoxGeometry(...m.def.curSize);
      const mat = new THREE.MeshLambertMaterial({ color: m.def.color, transparent: true, opacity: 0.94 });
      m.mesh = new THREE.Mesh(g, mat);
      m.mesh.position.set(...m.def.curPos);
      if (m.def.curRot) m.mesh.quaternion.setFromEuler(new THREE.Euler(...m.def.curRot));
      m.mesh.userData.moduleIdx = modules.indexOf(m);
      /* 黑色棱线（三维软件建模观感） */
      if (m.edge) { part.remove(m.edge); m.edge.geometry.dispose(); }
      m.edge = new THREE.LineSegments(new THREE.EdgesGeometry(g),
        new THREE.LineBasicMaterial({ color: 0x1a1d21 }));
      m.edge.position.copy(m.mesh.position);
      part.add(m.mesh); part.add(m.edge);
    }
    /* 孔位黑球（修正模式）：挂在 part 下，位置=def.spheres（局部） */
    for (const m of modules) {
      if (m.def.type !== "holes") continue;
      for (const s of m.spheres || []) if (s) part.remove(s);
      m.spheres = (m.def.spheres || []).map((p, i) => {
        const sp = new THREE.Mesh(new THREE.SphereGeometry((m.def.d || 10) / 2, 14, 10),
          new THREE.MeshBasicMaterial({ color: 0x0c0c0c }));
        sp.position.set(...p);
        sp.userData = { sphereMod: modules.indexOf(m), sphereIdx: i };
        part.add(sp);
        return sp;
      });
    }
  }

  function destroyModules() {
    for (const m of modules) {
      if (m.mesh) { part.remove(m.mesh); m.mesh.geometry.dispose(); }
      if (m.edge) { part.remove(m.edge); m.edge.geometry.dispose(); }
      for (const s of m.spheres || []) if (s) { part.remove(s); s.geometry.dispose(); }
    }
    modules = [];
  }

  function selectModule(i) {
    selModule = i;
    modules.forEach((m, j) => {
      if (m.mesh) m.mesh.material.color.set(j === i ? 0xffd76a : m.def.color);
    });
    if (i >= 0) { openModulePanel(i); updateDims(i); }
    else { const dd = $("#diyDims"); if (dd) dd.style.display = "none"; openXform(); }
    refreshGizmo();
  }
  /* 修正模式开关后也要刷新 gizmo */
  const _origToggleModify = toggleModify;

  /** 选中模块的「建模控制键」面板：位置步进/数值 + 尺寸可改 */
  function openModulePanel(i) {
    const m = modules[i];
    const body = $("#diyXform");
    body.innerHTML = "";
    const title = document.createElement("div");
    title.className = "psec";
    title.textContent = m.def.name;
    body.appendChild(title);
    const numRow = (label, v, step, onChange) => {
      const row = document.createElement("div");
      row.className = "numrow";
      const lb = document.createElement("label"); lb.textContent = label;
      const inp = document.createElement("input");
      inp.type = "number"; inp.value = String(Math.round(v * 10) / 10); inp.step = String(step);
      inp.addEventListener("change", () => { const val = parseFloat(inp.value); if (isFinite(val)) onChange(val); });
      row.appendChild(lb); row.appendChild(inp);
      const u = document.createElement("span"); u.className = "unit"; u.textContent = "mm";
      row.appendChild(u);
      return row;
    };
    const stepRow = (label, get, set, step) => {
      const row = document.createElement("div");
      row.className = "numrow";
      const lb = document.createElement("label"); lb.textContent = label;
      row.appendChild(lb);
      for (const [txt, dv] of [["−" + step, -step], ["+" + step, step]]) {
        const b = document.createElement("button");
        b.className = "rotbtn"; b.textContent = txt;
        b.addEventListener("click", () => {
          const before = get();
          set(before + dv);
          pushUndo({ label: "模块步进",
            undo: () => { set(before); rebuildModuleMeshes(); },
            redo: () => { set(before + dv); rebuildModuleMeshes(); } });
          openModulePanel(i); updateDims(i);
        });
        row.appendChild(b);
      }
      return row;
    };
    const p = m.def.curPos;
    const axes = ["X", "Y", "Z"];
    axes.forEach((ax, k) => {
      body.appendChild(numRow("位置 " + ax, p[k], 5,
        (v) => { m.def.curPos[k] = v; rebuildModuleMeshes(); updateDims(i); }));
      body.appendChild(stepRow("步进 " + ax, () => p[k], (v) => { p[k] = v; rebuildModuleMeshes(); }, 5));
    });
    const sec2 = document.createElement("div");
    sec2.className = "psec"; sec2.textContent = "模块尺寸（可改，对照图纸修缮）";
    body.appendChild(sec2);
    m.def.curSize.forEach((sv, k) => {
      body.appendChild(numRow("尺寸 " + axes[k], sv, 1,
        (v) => { m.def.curSize[k] = Math.max(0.5, v); rebuildModuleMeshes(); updateDims(i); }));
    });
    const note = document.createElement("div");
    note.className = "pnote";
    note.textContent = m.def.note || "";
    body.appendChild(note);
    const hint = document.createElement("div");
    hint.className = "pnote";
    hint.textContent = "拖动模块 = 沿水平面移动；改完按顶栏「✓ 确认修正」才会保存（下次进入自动应用）。";
    body.appendChild(hint);
  }

  /** 实时尺寸/距离标注（HTML overlay，用户对照图纸修改的核心） */
  function updateDims(i) {
    const box = $("#diyDims");
    if (!box) return;
    if (!modifyMode || i < 0 || !modules[i]) { box.style.display = "none"; return; }
    const m = modules[i];
    const rows = [];
    if (m.def.type === "solid") {
      const [sx, sy, sz] = m.def.curSize;
      rows.push(`尺寸 <b>${sx.toFixed(1)} × ${sy.toFixed(1)} × ${sz.toFixed(1)}</b> mm`);
      const p = m.def.curPos;
      rows.push(`中心偏移 <b>(${p[0].toFixed(1)}, ${p[1].toFixed(1)}, ${p[2].toFixed(1)})</b>`);
      /* 与其他实体模块的间隙（局部 AABB 各轴最近距离） */
      const bbA = new THREE.Box3().setFromCenterAndSize(
        new THREE.Vector3(...p), new THREE.Vector3(sx, sy, sz));
      let nearest = null;
      modules.forEach((o, j) => {
        if (j === i || o.def.type !== "solid") return;
        const bbB = new THREE.Box3().setFromCenterAndSize(
          new THREE.Vector3(...o.def.curPos), new THREE.Vector3(...o.def.curSize));
        let gap = Infinity, axis = "";
        for (const [k, ax] of [["0","X"],["1","Y"],["2","Z"]]) {
          const g = Math.max(bbB.min[k] - bbA.max[k], bbA.min[k] - bbB.max[k]);
          if (g < gap) { gap = g; axis = ax; }
        }
        if (!nearest || gap < nearest.gap) nearest = { gap, axis, name: o.def.name.split(" ")[0] };
      });
      if (nearest) rows.push(`最近邻距 <b>${nearest.gap.toFixed(1)} mm（${nearest.axis} 轴 → ${nearest.name}）</b>`);
    } else {
      /* 孔位球：到参照板（plate 模块 / 第一个实体模块）边缘的距离 */
      const ref = modules.find((o) => o.def.id === "plate") ||
                  modules.find((o) => o.def.type === "solid");
      m.def.spheres.forEach((p, k) => {
        if (ref) {
          const half = ref.def.curSize.map((v) => v / 2);
          const c = ref.def.curPos;
          rows.push(`球${k + 1} 边距 <b>ΔX ${(p[0] - (c[0] - half[0])).toFixed(1)} / ` +
            `${(c[0] + half[0] - p[0]).toFixed(1)}，ΔY ${(p[1] - (c[1] - half[1])).toFixed(1)} / ` +
            `${(c[1] + half[1] - p[1]).toFixed(1)}</b> mm`);
        } else rows.push(`球${k + 1} 位置 <b>(${p.map((v) => v.toFixed(1)).join(", ")})</b>`);
      });
    }
    box.innerHTML = rows.map((r) => `<div class="dimrow">${r}</div>`).join("");
    box.style.display = "block";
  }

  /* ------------------------------------------------------------ 邻居 ghost
   * 数据驱动：按码在 warehouse 里找真实安装对象，摆回真实相对位置。 */
  function buildGhosts() {
    const wh = core.whData;
    /* 【对比度】ghost 颜色须与亮色天空拉开档次，否则半透明后隐形 */
    const ghostMat = new THREE.MeshLambertMaterial({
      color: 0x1d4f7e, transparent: true, opacity: 0.42, depthWrite: false });
    const addGhost = (code2, id, kind) => {
      const rec = core.instances.get(code2);
      if (!rec || !rec.list[id]) return;
      const it = rec.list[id];
      const dg = diyGeo(code2);
      const m = new THREE.Mesh(dg.fromCAD ? dg.geo : rec.mesh.geometry, ghostMat);
      const e = new THREE.Euler(it.rx * D2R, it.ry * D2R, it.rz * D2R, "XYZ");
      m.quaternion.setFromEuler(e);
      /* ★ DIY 场景统一用世界坐标（part/相机/ghost 同一空间）——
         之前 ghost 用了相对坐标（减 partStartPos），全被甩到库外看不见 */
      m.position.set(it.x, it.y, it.z);
      m.userData.ghostKind = kind;
      m.frustumCulled = false;               // 共享几何 boundingSphere 推定异常时兜底
      scene.add(m); ghosts.push(m); dyn.push(m);
    };
    const findCol = (cx, cy) => (wh.columns.find(c => Math.abs(c.x - cx) < 1 && Math.abs(c.y - cy) < 1));
    const stackIds = (col) => {
      // 柱段实例：core 里 ZB4015/4016 按 code 分组、底脚等按 code —— 用位置匹配
      const out = [];
      for (const st of col.stack) {
        const code2 = st.code;
        const rec = core.instances.get(code2);
        if (!rec) continue;
        const z = (st.code === "ZB4015" || st.code === "ZB4016") ? st.z0 : (st.z0 + st.z1) / 2;
        const dy = st.code === "ZP1110" ? (col.id.endsWith("-F") ? -37 : 37)
                 : st.code === "ZP3181" || st.code === "ZP6106" ? (col.id.endsWith("-F") ? -37 : 37) : 0;
        const i = rec.list.findIndex(q => Math.abs(q.x - col.x) < 1 &&
          Math.abs(q.y - col.y - dy) < 2 && Math.abs(q.z - z) < 2);
        if (i >= 0) out.push([code2, i]);
      }
      return out;
    };
    const p = partStartPos;
    if (partCode === "LP0101") {
      // 挂片 → 所在柱全套 + 所跨梁
      const col = findCol(p.x - 30, p.y) || findCol(p.x + 30, p.y);
      if (col) for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
      const bay = wh.summary["货格宽"];
      const beamRec = core.instances.get("LB8020");
      const bi = beamRec.list.findIndex(q => Math.abs(q.x - (p.x - 30 + bay / 2)) < 2 &&
        Math.abs(q.y - p.y) < 1 && Math.abs(q.z - (p.z - 42)) < 2);
      if (bi >= 0) addGhost("LB8020", bi, "横梁");
    } else if (partCode === "LB8020") {
      // 梁 → 两端柱全套（挂片已烘焙进 registry 梁网格）
      const bay = wh.summary["货格宽"];
      for (const cx of [p.x - bay / 2 + 0, p.x + bay / 2]) {
        const col = findCol(cx, p.y);
        if (col) for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
      }
    } else if (partCode.startsWith("HB2002")) {
      // 斜撑 → 所在榀片两柱全套
      const fr = wh.braces.find(b2 => Math.abs(b2.y - p.y) < 2 && Math.abs(b2.z - (partStartPos.z)) < 2);
      const frameId = fr ? fr.frame : null;
      for (const col of wh.columns.filter(c2 => c2.frame === frameId))
        for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
    } else if (/^ZP/.test(partCode)) {
      // 附件 → 所在柱全套 + 同榀片另一柱
      const col = findCol(p.x, p.y - 0) || wh.columns[0];
      const myFrame = col ? col.frame : null;
      for (const c2 of wh.columns.filter(c2 => c2.frame === myFrame))
        for (const [c3, i] of stackIds(c2)) addGhost(c3, i, "立柱段");
    } else {
      // 柱段 → 整个榀片（本柱 + 另一柱 + 斜撑/横撑全套）
      const col = findCol(p.x, p.y) || wh.columns[0];
      for (const c2 of wh.columns.filter(c2 => c2.frame === col.frame))
        for (const [c3, i] of stackIds(c2)) addGhost(c3, i, "立柱段");
      for (const br of wh.braces.filter(b2 => b2.frame === col.frame)) {
        const rec = core.instances.get(braceCodeOf(br.L));
        if (!rec) continue;
        const i = rec.list.findIndex(q => Math.abs(q.x - br.x) < 20 && Math.abs(q.y - br.y) < 1 && Math.abs(q.z - br.z) < 2);
        if (i >= 0) addGhost(braceCodeOf(br.L), i, "斜撑/横撑");
      }
    }
    function braceCodeOf(L) {
      return L === 1394 ? "HB2002" : L === 1465 ? "HB2002_UP" : L === 1363 ? "HB2002_LAST" : "HB2002_H";
    }
    /* ghost 面板开关列表 */
    const kinds = [...new Set(ghosts.map(g => g.userData.ghostKind))];
    const box = $("#diyGhosts");
    box.innerHTML = "";
    for (const k of kinds) {
      const row = document.createElement("label");
      row.className = "chkrow";
      const cb = document.createElement("input");
      cb.type = "checkbox"; cb.checked = true;
      cb.addEventListener("change", () => {
        for (const g of ghosts) if (g.userData.ghostKind === k) g.visible = cb.checked;
      });
      row.appendChild(cb);
      row.appendChild(document.createTextNode(`ghost：${k}`));
      box.appendChild(row);
    }
    if (!kinds.length) box.innerHTML = '<div class="pnote">（无邻居）</div>';
  }

  /* ------------------------------------------------------------ 孔位标记（普通模式：青色圆环） */
  function buildHoles(code, L) {
    holeMarkers = [];
    const defs = holeDefs(code, L);
    const mkGeo = new THREE.TorusGeometry(9, 1.6, 8, 24);
    defs.forEach((def, idx) => {
      const a = new THREE.Vector3(...def.axis).normalize();
      const m = new THREE.Mesh(mkGeo, new THREE.MeshBasicMaterial({ color: 0x35d0ff }));
      m.position.set(...def.pos).addScaledVector(a, 2);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), a);
      m.userData.holeIdx = idx;
      part.add(m);
      holeMarkers.push({ mesh: m, def, boltGroup: null, headFlip: false });
    });
    wireHoleList();
  }

  function wireHoleList() {
    const box = $("#diyHoles");
    box.innerHTML = "";
    if (modifyMode) {
      /* 修正模式：显示模块列表（点选模块 = 建模控制键） */
      $("#diyHolesSec").textContent = "分解模块（点选 = 建模控制键）";
      const sec = document.createElement("div");
      box.appendChild(sec);
      modules.forEach((m, i) => {
        const row = document.createElement("div");
        row.className = "irow hole-row";
        row.innerHTML = `<span>${i + 1}</span><b style="font-weight:400;flex:1">${m.def.name}</b>`;
        row.addEventListener("click", () => selectModule(i));
        box.appendChild(row);
      });
      return;
    }
    $("#diyHolesSec").textContent = "孔位（点击标记或行）";
    if (!holeMarkers.length) {
      box.innerHTML = '<div class="pnote">（该码无已验证孔位数据）</div>';
      return;
    }
    holeMarkers.forEach((h, i) => {
      const row = document.createElement("div");
      row.className = "irow hole-row";
      row.innerHTML = `<span>${i + 1}</span><b style="font-weight:400;flex:1">${h.boltGroup ? "●" : "○"} ${h.def.label}</b>`;
      const btn = document.createElement("button");
      btn.className = "holebtn";
      btn.textContent = h.boltGroup ? "拆螺栓" : "装螺栓";
      btn.addEventListener("click", () => { toggleBolt(i); wireHoleList(); });
      row.appendChild(btn);
      box.appendChild(row);
      row.addEventListener("click", (e) => { if (e.target === btn) return; selectHole(i); });
    });
  }

  /** 孔径 → 紧固件配套（GB 低模 + 螺纹贴图；Φ11→M10 / Φ12→M12 / Φ18+→化学锚栓） */
  function fastenerSet(d) {
    const F = getRules().fastener;
    if (d >= 18)
      return [buildAnchorChem(F.gb[16], 16, 250, F.usage.anchor.embed, F.washer[16])];
    if (d >= 12)
      return [buildHexBolt(F.gb[12], 12, 40), buildPlainWasher(F.washer[12]),
              buildSpringWasher(F.spring[12] || F.spring[10]), buildFlangeNut(F.gb[12], 12)];
    return [buildHexBolt(F.gb[10], 10, 25), buildPlainWasher(F.washer[10]),
            buildSpringWasher(F.spring[10]), buildFlangeNut(F.gb[10], 10)];
  }
  function toggleBolt(i) {
    const h = holeMarkers[i];
    if (h.boltGroup) {
      const grp = h.boltGroup;
      part.remove(grp); h.boltGroup = null;
      pushUndo({ label: "拆螺栓",
        undo: () => { part.add(grp); h.boltGroup = grp; },
        redo: () => { part.remove(grp); h.boltGroup = null; } });
      return;
    }
    const grp = new THREE.Group();
    const a = new THREE.Vector3(...h.def.axis).normalize().multiplyScalar(h.headFlip ? -1 : 1);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), a);
    /* 沿孔轴依次排布：头 → 杆穿板 → 平垫/弹垫 → 法兰螺母（化锚=一体几何） */
    const set = fastenerSet(h.def.d);
    let off;
    if (set.length === 1) {
      const r = set[0];
      const m = new THREE.Mesh(r.geo, r.mats);
      m.quaternion.copy(q);
      m.position.set(...h.def.pos);
      grp.add(m);
    } else {
      const [bolt, washer, spring, nut] = set;
      const mk = (res, o) => {
        const m = new THREE.Mesh(res.geo, res.mats);
        m.quaternion.copy(q);
        m.position.set(...h.def.pos).addScaledVector(a, o);
        grp.add(m);
        return m;
      };
      const plateT = 3.25 + 3.8;               // 背板+齿厚（示意夹层）
      mk(bolt, plateT / 2 + 8);                // 头在外侧
      mk(washer, plateT / 2 + 3);              // 平垫贴头
      mk(spring, -plateT / 2 - 2);             // 弹垫在内侧（螺母下）
      mk(nut, -plateT / 2 - 8);                // 法兰螺母
    }
    part.add(grp);
    h.boltGroup = grp;
    pushUndo({ label: "装螺栓",
      undo: () => { part.remove(grp); h.boltGroup = null; },
      redo: () => { part.add(grp); h.boltGroup = grp; } });
  }

  let selHole = -1;
  function selectHole(i) {
    selHole = i;
    const h = holeMarkers[i];
    if (!h) { $("#diyHolePanel").classList.remove("open"); return; }
    holeMarkers.forEach((m, j) => m.mesh.material.color.set(j === i ? 0xffd76a : 0x35d0ff));
    $("#diyHoleName").textContent = h.def.label;
    $("#diyHoleInfo").innerHTML =
      `<div class="irow"><span>孔径</span><b>Φ${h.def.d}</b></div>` +
      `<div class="irow"><span>孔轴</span><b>[${h.def.axis.join(", ")}]</b></div>` +
      `<div class="irow"><span>状态</span><b>${h.boltGroup ? "已装螺栓+垫圈+螺母" : "未装"}</b></div>`;
    $("#diyHolePanel").classList.add("open");
  }
  $("#diyHoleClose").addEventListener("click", () => {
    $("#diyHolePanel").classList.remove("open");
    if (selHole >= 0 && holeMarkers[selHole]) holeMarkers[selHole].mesh.material.color.set(0x35d0ff);
    selHole = -1;
  });
  $("#diyHoleToggle").addEventListener("click", () => {
    if (selHole >= 0) { toggleBolt(selHole); selectHole(selHole); wireHoleList(); }
  });
  $("#diyHoleFlip").addEventListener("click", () => {
    if (selHole >= 0 && holeMarkers[selHole].boltGroup) {
      holeMarkers[selHole].headFlip = !holeMarkers[selHole].headFlip;
      toggleBolt(selHole); toggleBolt(selHole);   // 拆了按新头侧重装
      selectHole(selHole);
    }
  });

  /* ============================================================ 变换 Gizmo
   * 三维软件式操作：选中结构 → 出现三色移动箭头 / 三色旋转圆环（局部轴跟随），
   * 拖箭头沿轴移动、拖环绕轴旋转 —— 取代"面板填数字"的僵化控制（数字面板保留作微调）。 */
  const GIZ_AXES = [[1, 0, 0, 0xff5555, "X"], [0, 1, 0, 0x55cc55, "Y"], [0, 0, 1, 0x5599ff, "Z"]];

  function detachGizmo() {
    if (gizmo) { gizmo.group.parent?.remove(gizmo.group); gizmo = null; gizmoTarget = null; }
  }
  let gizmoTarget = null;

  function attachGizmo(obj, target) {
    detachGizmo();
    if (!obj) return;
    const group = new THREE.Group();
    group.renderOrder = 999;                          // ★ 最后绘制：防止被透明模块覆盖
    for (const [x, y, z, col] of GIZ_AXES) {
      const dir = new THREE.Vector3(x, y, z);
      const mk = () => new THREE.MeshBasicMaterial({ color: col, transparent: true,
        opacity: 0.92, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
      if (gizmoMode === "move") {
        const line = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 150, 6), mk());
        line.position.copy(dir.clone().multiplyScalar(75));
        line.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        const cone = new THREE.Mesh(new THREE.ConeGeometry(10, 28, 10), mk());
        cone.position.copy(dir.clone().multiplyScalar(164));
        cone.quaternion.copy(line.quaternion);
        line.userData.gizmoAxis = dir.clone();
        cone.userData.gizmoAxis = dir.clone();
        line.renderOrder = 999; cone.renderOrder = 999;
        group.add(line, cone);
      } else {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(100, 4, 6, 42), mk());
        ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
        ring.userData.gizmoAxis = dir.clone();
        ring.renderOrder = 999;
        group.add(ring);
      }
    }
    obj.add(group);
    gizmo = { group, obj };
    gizmoTarget = target;
  }

  /** 把 Gizmo 挂到当前选中目标（模块优先，否则整件） */
  function refreshGizmo() {
    if (selModule >= 0 && modules[selModule]?.mesh)
      attachGizmo(modules[selModule].mesh, { kind: "module", i: selModule });
    else if (part && !modifyMode)
      attachGizmo(body, { kind: "part" });
    else detachGizmo();
  }

  /** 光射线与轴线最近点参数（Gizmo 拖动数学：取 t = 轴上参数） */
  function rayAxisParam(ray, origin, axisW) {
    const w0 = origin.clone().sub(ray.origin);
    const a = ray.direction.dot(ray.direction);      // =1 归一
    const b = ray.direction.dot(axisW);
    const c = axisW.dot(axisW);
    const d = ray.direction.dot(w0);
    const e = axisW.dot(w0);
    const den = a * c - b * b;
    if (Math.abs(den) < 1e-6) return 0;
    return (b * d - c * e) / den;                    // axis 参数 t
  }

    /* ------------------------------------------------------------ 变换面板（整件位姿） */
  function openXform() {
    const p = part.position;
    const bodyEl = $("#diyXform");
    bodyEl.innerHTML = "";
    const numRow = (label, v, step, onChange) => {
      const row = document.createElement("div");
      row.className = "numrow";
      const lb = document.createElement("label"); lb.textContent = label;
      const inp = document.createElement("input");
      inp.type = "number"; inp.value = String(Math.round(v * 10) / 10); inp.step = String(step);
      inp.addEventListener("change", () => {
        const val = parseFloat(inp.value);
        if (isFinite(val)) onChange(val);
      });
      row.appendChild(lb); row.appendChild(inp);
      const u = document.createElement("span"); u.className = "unit"; u.textContent = "mm";
      row.appendChild(u);
      return row;
    };
    bodyEl.appendChild(numRow("X", p.x, 10, (v) => { p.x = v; }));
    bodyEl.appendChild(numRow("Y", p.y, 10, (v) => { p.y = v; }));
    bodyEl.appendChild(numRow("Z", p.z, 10, (v) => { p.z = v; }));
    const rotRow = document.createElement("div");
    rotRow.className = "numrow";
    rotRow.innerHTML = "<label>旋转</label>";
    for (const ax of ["X", "Y", "Z"]) {
      const b = document.createElement("button");
      b.className = "rotbtn"; b.textContent = ax + "↻90°";
      b.addEventListener("click", () => {
        const q = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(ax === "X" ? 1 : 0, ax === "Y" ? 1 : 0, ax === "Z" ? 1 : 0), Math.PI / 2);
        part.quaternion.premultiply(q);
        openXform();
      });
      rotRow.appendChild(b);
    }
    bodyEl.appendChild(rotRow);
    const snap = document.createElement("label");
    snap.className = "chkrow";
    snap.innerHTML = `<input type="checkbox" ${snapOn ? "checked" : ""}> 位置吸附 75mm 孔网（相位 ${SNAP_PHASE[partCode] ?? "—"}）`;
    snap.querySelector("input").addEventListener("change", (e) => { snapOn = e.target.checked; });
    bodyEl.appendChild(snap);
    const note = document.createElement("div");
    note.className = "pnote";
    note.textContent = hasDecomp(partCode)
      ? "拖动 = 沿水平面移动；点顶栏「模型修正模式」可分解成模块逐一修缮（对照图纸，实时显示尺寸/距离）。"
      : "拖动 = 沿水平面移动；孔位标记（青色圆环）可点击；应用后位姿写回整库该实例。";
    bodyEl.appendChild(note);
  }

  function snapZ() {
    if (!snapOn) return;
    const ph = SNAP_PHASE[partCode];
    if (ph === undefined) return;
    part.position.z = Math.round((part.position.z - ph) / 75) * 75 + ph;
  }

  /* ------------------------------------------------------------ 指针交互 */
  const ndc = new THREE.Vector2();
  function pickAt(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    /* 修正模式：孔位黑球优先 → 模块盒 */
    if (modifyMode) {
      const sph = [];
      for (const m of modules) for (const s of m.spheres || []) sph.push(s);
      if (sph.length) {
        const hits = ray.intersectObjects(sph, false);
        if (hits.length) return { type: "sphere", mod: hits[0].object.userData.sphereMod,
          idx: hits[0].object.userData.sphereIdx };
      }
      const meshes = modules.filter(m => m.mesh).map(m => m.mesh);
      if (meshes.length) {
        const hits = ray.intersectObjects(meshes, false);
        if (hits.length) return { type: "module", idx: hits[0].object.userData.moduleIdx,
          point: hits[0].point.clone() };
      }
      return null;
    }
    if (holeMarkers.length) {
      const hits = ray.intersectObjects(holeMarkers.map(h => h.mesh), false);
      if (hits.length) return { type: "hole", idx: hits[0].object.userData.holeIdx };
    }
    if (part) {
      const hits = ray.intersectObjects(part.children, false);
      if (hits.length) return { type: "part", point: hits[0].point.clone() };
    }
    return null;
  }

  function eventNdc(e) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
  }

  /** 世界位移 → part 局部位移（模块/球是 part 子对象，part 可能带旋转） */
  function worldDeltaToLocal(delta) {
    return delta.clone().applyQuaternion(part.quaternion.clone().invert());
  }

  renderer.domElement.addEventListener("pointerdown", (e) => {
    if (!active || e.button !== 0) return;
    /* 【① Gizmo 优先】拖移动箭头/旋转圆环 */
    if (gizmo) {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObjects(gizmo.group.children, false);
      if (hits.length) {
        const axisL = hits[0].object.userData.gizmoAxis.clone();
        const objWQ = gizmo.obj.getWorldQuaternion(new THREE.Quaternion());
        const axisW = axisL.clone().applyQuaternion(objWQ).normalize();
        const objWPos = gizmo.obj.getWorldPosition(new THREE.Vector3());
        if (gizmoMode === "move") {
          const t0 = rayAxisParam(ray, objWPos, axisW);
          gizmoDrag = { kind: "move", axisL, axisW, obj: gizmo.obj, target: gizmoTarget,
            t0, origin0: objWPos.clone() };
        } else {
          /* 旋转：光射到 ⊥ 轴且过中心的平面，量角度 */
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axisW, objWPos);
          const p = new THREE.Vector3();
          if (ray.ray.intersectPlane(plane, p)) {
            const ang0 = Math.atan2(
              p.clone().sub(objWPos).projectOnPlane(axisW).dot(
                new THREE.Vector3(0, 0, 1).cross(axisW).lengthSq() > 0
                  ? new THREE.Vector3(0, 1, 0).cross(axisW).normalize() : new THREE.Vector3(1, 0, 0)),
              p.clone().sub(objWPos).projectOnPlane(axisW).dot(
                axisW.clone().cross(new THREE.Vector3(0, 1, 0)).lengthSq() > 0.01
                  ? axisW.clone().cross(new THREE.Vector3(0, 1, 0)).normalize()
                  : new THREE.Vector3(1, 0, 0).cross(axisW).normalize()));
            gizmoDrag = { kind: "rot", axisL, axisW, obj: gizmo.obj, target: gizmoTarget,
              plane, center: objWPos.clone(), ang0 };
          }
        }
        dragging = true; controls.enabled = false;
        e.preventDefault();
        return;
      }
    }
    /* 【② 开孔工具】down 记录命中，up 未拖动才落孔（避免误拖） */
    if (holeTool) {
      const hit = pickAt(e);
      if (hit && (hit.type === "module" || hit.type === "part")) {
        holeToolDown = { e: { clientX: e.clientX, clientY: e.clientY } };
        e.preventDefault();
        return;
      }
    }
    const hit = pickAt(e);
    if (hit && hit.type === "hole") { selectHole(hit.idx); return; }
    if (hit && hit.type === "sphere") {
      /* 黑球拖动：拖动平面 = 过球心、法线=孔轴（世界系） */
      const m = modules[hit.mod];
      const p0w = m.spheres[hit.idx].getWorldPosition(new THREE.Vector3());
      const axW = new THREE.Vector3(...(m.def.axis || [0, 0, -1])).normalize()
        .applyQuaternion(part.quaternion);
      dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(axW, p0w);
      eventNdc(e);
      const p0 = new THREE.Vector3();
      if (!ray.ray.intersectPlane(dragPlane, p0)) return;
      dragStart = p0; dragPos0 = p0.clone();
      dragTarget = { kind: "sphere", mod: hit.mod, idx: hit.idx, sphereStart: [...m.def.spheres[hit.idx]] };
      dragging = true; controls.enabled = false;
      selectModule(hit.mod);
      e.preventDefault();
      return;
    }
    if (hit && hit.type === "module") {
      /* 模块拖动：固定水平面（模块中心高）+ 绝对平移（R-15 铁律） */
      const m = modules[hit.idx];
      const c = m.mesh.getWorldPosition(new THREE.Vector3());
      dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -c.z);
      eventNdc(e);
      const p0 = new THREE.Vector3();
      if (!ray.ray.intersectPlane(dragPlane, p0)) return;
      dragStart = p0; dragPos0 = p0.clone();
      dragTarget = { kind: "module", idx: hit.idx, posStart: [...m.def.curPos] };
      dragging = true; controls.enabled = false;
      selectModule(hit.idx);
      e.preventDefault();
      return;
    }
    if (hit && hit.type === "part") {
      /* R-15：固定水平面 + 起始位置绝对平移；拖动期间禁相机 */
      const bb = new THREE.Box3().setFromObject(part);
      const c = bb.getCenter(new THREE.Vector3());
      dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -c.z);
      eventNdc(e);
      const p0 = new THREE.Vector3();
      if (!ray.ray.intersectPlane(dragPlane, p0)) return;
      dragStart = p0; dragPos0 = p0.clone();
      dragTarget = { kind: "part", posStart: part.position.clone() };
      dragging = true;
      controls.enabled = false;
      e.preventDefault();
    }
  });

  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!active || !dragging) return;
    eventNdc(e);
    if (gizmoDrag) {
      if (gizmoDrag.kind === "move") {
        const t = rayAxisParam(ray, gizmoDrag.origin0, gizmoDrag.axisW);
        const deltaW = gizmoDrag.axisW.clone().multiplyScalar(t - gizmoDrag.t0);
        const dL = worldDeltaToLocal(deltaW);
        if (gizmoDrag.target.kind === "module") {
          const m = modules[gizmoDrag.target.i];
          if (!m.def.curPos0) m.def.curPos0 = [...m.def.curPos];
          m.def.curPos = m.def.curPos0.map((v, k) => v + dL.getComponent(k));
          m.mesh.position.set(...m.def.curPos);
          if (m.edge) m.edge.position.set(...m.def.curPos);
          updateDims(gizmoDrag.target.i);
        } else {
          if (!gizmoDrag.pos0) gizmoDrag.pos0 = part.position.clone();
          part.position.copy(gizmoDrag.pos0).add(deltaW);
        }
      } else {
        const p = new THREE.Vector3();
        if (!ray.ray.intersectPlane(gizmoDrag.plane, p)) return;
        const v = p.clone().sub(gizmoDrag.center);
        const ang = Math.atan2(
          v.dot(gizmoDrag.axisW.clone().cross(new THREE.Vector3(0, 0, 1)).normalize()),
          v.dot(gizmoDrag.axisW.clone().cross(new THREE.Vector3(0, 1, 0)).normalize()));
        const dq = ang - gizmoDrag.ang0;
        const q = new THREE.Quaternion().setFromAxisAngle(gizmoDrag.axisW, dq);
        if (gizmoDrag.target.kind === "module") {
          const m = modules[gizmoDrag.target.i];
          if (!m.def.curRot0) m.def.curRot0 = m.mesh.quaternion.clone();
          m.mesh.quaternion.copy(gizmoDrag.curRot0 || m.def.curRot0).premultiply(
            new THREE.Quaternion().setFromAxisAngle(gizmoDrag.axisL, dq));
        } else {
          if (!gizmoDrag.q0) gizmoDrag.q0 = part.quaternion.clone();
          part.quaternion.copy(gizmoDrag.q0).premultiply(q);
        }
      }
      return;
    }
    if (Math.abs(ray.ray.direction.z) < 1e-4 && dragTarget && dragTarget.kind !== "sphere") return;
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(dragPlane, p)) return;
    const deltaW = p.clone().sub(dragStart);
    if (!dragTarget) return;
    if (dragTarget.kind === "module") {
      const m = modules[dragTarget.idx];
      const dL = worldDeltaToLocal(deltaW);
      m.def.curPos = dragTarget.posStart.map((v, k) => v + dL.getComponent(k));
      m.mesh.position.set(...m.def.curPos);
      m.edge.position.set(...m.def.curPos);
      updateDims(dragTarget.idx);
    } else if (dragTarget.kind === "sphere") {
      const m = modules[dragTarget.mod];
      const dL = worldDeltaToLocal(deltaW);
      const np = dragTarget.sphereStart.map((v, k) => v + dL.getComponent(k));
      m.def.spheres[dragTarget.idx] = np;
      m.spheres[dragTarget.idx].position.set(...np);
      updateDims(dragTarget.mod);
    } else {
      part.position.copy(dragTarget.posStart).add(deltaW);
    }
  });

  renderer.domElement.addEventListener("pointerup", (e) => {
    /* 【Gizmo 收尾】位姿变更入撤销栈 */
    if (gizmoDrag) {
      const gd = gizmoDrag;
      if (gd.kind === "move") {
        if (gd.target.kind === "module") {
          const m = modules[gd.target.i];
          const end = [...m.def.curPos];
          pushUndo({ label: "移动模块",
            undo: () => { m.def.curPos = [...gd.pos0 || m.def.curPos0]; rebuildModuleMeshes(); },
            redo: () => { m.def.curPos = end; rebuildModuleMeshes(); } });
          delete m.def.curPos0;
        } else if (gd.pos0) {
          const end = part.position.clone();
          pushUndo({ label: "移动构件",
            undo: () => part.position.copy(gd.pos0),
            redo: () => part.position.copy(end) });
        }
      } else {
        if (gd.target.kind === "module") {
          const m = modules[gd.target.i];
          const endQ = m.mesh.quaternion.clone();
          const q0 = gd.curRot0 || m.def.curRot0;
          m.def.curRot = new THREE.Euler().setFromQuaternion(endQ, "XYZ").toArray().slice(0, 3);
          pushUndo({ label: "旋转模块",
            undo: () => { m.mesh.quaternion.copy(q0); },
            redo: () => m.mesh.quaternion.copy(endQ) });
        } else if (gd.q0) {
          const endQ = part.quaternion.clone();
          pushUndo({ label: "旋转构件",
            undo: () => part.quaternion.copy(gd.q0),
            redo: () => part.quaternion.copy(endQ) });
        }
      }
      gizmoDrag = null;
      dragging = false; controls.enabled = true;
      return;
    }
    /* 【开孔工具落孔】down↔up 位移 < 4px 才算点选 */
    if (holeTool && holeToolDown) {
      const moved = Math.hypot(e.clientX - holeToolDown.e.clientX, e.clientY - holeToolDown.e.clientY) < 4;
      holeToolDown = null;
      if (moved) {
        const r = renderer.domElement.getBoundingClientRect();
        ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
        ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
        ray.setFromCamera(ndc, camera);
        const targets = modifyMode
          ? modules.filter(m => m.mesh).map(m => m.mesh)
          : [body];
        const hits = ray.intersectObjects(targets, false);
        if (hits.length) {
          const o = hits[0].object;
          const nWorld = hits[0].face.normal.clone().transformDirection(o.matrixWorld);
          const partQI = part.quaternion.clone().invert();
          const axis = nWorld.applyQuaternion(partQI).normalize();      // part 局部孔轴（朝外）
          const pos = part.worldToLocal(hits[0].point.clone()).add(axis.clone().multiplyScalar(2));
          const def = { pos: [pos.x, pos.y, pos.z], axis: [axis.x, axis.y, axis.z],
                        d: 11, label: "自定义孔（开孔工具）", custom: true };
          const m = new THREE.Mesh(new THREE.TorusGeometry(9, 1.6, 8, 24),
            new THREE.MeshBasicMaterial({ color: 0xff9c35 }));
          m.position.set(...def.pos).addScaledVector(new THREE.Vector3(...def.axis), 2);
          m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1),
            new THREE.Vector3(...def.axis).normalize());
          m.userData.holeIdx = holeMarkers.length;
          part.add(m);
          holeMarkers.push({ mesh: m, def, boltGroup: null, headFlip: false });
          const idx = holeMarkers.length - 1;
          pushUndo({ label: "开孔",
            undo: () => { part.remove(m); holeMarkers.splice(idx, 1); wireHoleList(); },
            redo: () => { part.add(m); holeMarkers.splice(idx, 0, { mesh: m, def, boltGroup: null, headFlip: false }); wireHoleList(); } });
          wireHoleList();
          toast2("已开孔（橙色标记）——点击标记即可装螺栓螺母");
        }
      }
      return;
    }
    if (dragging) {
      dragging = false;
      controls.enabled = true;
      if (dragTarget) {
        if (dragTarget.kind === "part") {
          snapZ();
          if (!part.position.equals(dragTarget.posStart)) {
            const end = part.position.clone();
            pushUndo({ label: "移动构件",
              undo: () => part.position.copy(dragTarget.posStart),
              redo: () => part.position.copy(end) });
          }
        }
        if (dragTarget.kind === "module") {
          const m = modules[dragTarget.idx];
          const end = [...m.def.curPos];
          pushUndo({ label: "移动模块",
            undo: () => { m.def.curPos = [...dragTarget.posStart]; rebuildModuleMeshes(); },
            redo: () => { m.def.curPos = end; rebuildModuleMeshes(); } });
          openModulePanel(dragTarget.idx);
        }
        if (dragTarget.kind === "sphere") updateDims(dragTarget.mod);
      }
      dragTarget = null;
    }
  });
  let toastT2 = null;
  function toast2(t) {
    const el = $("#diyApplyStat");
    el.textContent = t;
    clearTimeout(toastT2);
    toastT2 = setTimeout(() => { el.textContent = ""; }, 3500);
  }
  renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

  /* ---- 识图工作台（★ 2026-12-03 半 AI 半人工建模训练流）：
   *   视图吸附 + ABCD 拆解高亮 + 解读框（用户纠正 AI 理解 → 导出 JSON 回灌） ---- */
  const study = createStudy({
    getCode: () => partCode,
    getPart: () => part,
    getBody: () => body,
    getCam: () => ({ camera, controls }),
    getGeo: () => { const g = diyGeo(partCode); return g ? g.geo : null; },
    isCAD: () => !!(regFullData && regFullData[partCode]),
    modifyMode: () => modifyMode,
    toast: toast2,
  });

  /* ---- 识图物料库 · 第一幕（★ 2026-12-03 重写 DIY 为两幕式物料库） ---- */
  const library = createLibrary({
    enterFromLib: (code) => enter(code, -1, true),   // 库内点击 = 虚拟样本进第二幕
    getGeoFor: (code) => { const g = diyGeo(code); return g ? g.geo : null; },
    getCount: (code) => (core.instances.get(code)?.list.length || 0),
  });
  /** 打开第一幕：物料全浏览（先退当前特写释放内存） */
  function showLibrary() {
    if (active) exit();
    $("#diyOverlay").classList.add("open", "lib-home");
    library.openHome();
  }
  $("#diyBack").addEventListener("click", showLibrary);
  $("#libClose").addEventListener("click", () => $("#diyOverlay").classList.remove("open", "lib-home"));

  function resize() {
    const box = $("#diyViewport");
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  addEventListener("resize", () => { if (active) resize(); });

  /* ------------------------------------------------------------ 右侧展板（tab）
   * 【用户需求】图纸 / 参数 / 我的理解（建模方式）/ 反馈栏（不被刷新消除） */
  function buildRightTabs() {
    const R = getRules();
    $("#diyCode2").textContent = partCode;
    $("#diyMating").textContent = R.mating[partCode] || "（model_rules 无该码装配说明）";
    /* 图纸 */
    const dwg = drawingOf(partCode);
    $("#dwgImg").src = dwg ? "./drawings/" + dwg : "";
    $("#dwgImg").style.display = dwg ? "block" : "none";
    $("#dwgNone").style.display = dwg ? "none" : "block";
    /* 参数（与图纸同栏） */
    const holes = R.holes[partCode] || [];
    $("#tabPar").innerHTML =
      `<div class="psec">外形（registry CAD 实体）</div>` +
      `<div class="irow"><span>全库数量</span><b>${(core.instances.get(partCode)?.list.length || 0).toLocaleString()}</b></div>` +
      (holes.length
        ? `<div class="psec">已验证孔位（model_rules）</div>` +
          holes.map((h, i) => `<div class="irow"><span>#${i + 1}</span><b>${h.label}</b></div>`).join("")
        : `<div class="pnote">（无独立孔位定义——挂片孔位已烘焙进梁实体）</div>`);
    /* 我的理解（★ 具体化：每模块尺寸出处/装配链/孔位/疑点——用户指正"理解太笼统"） */
    const uk = "gen3_diy_understand_" + partCode;
    const auto = buildUnderstanding(partCode, R,
      { fromCAD: !!(regFullData && regFullData[partCode]) });
    const ta = $("#undText");
    ta.value = localStorage.getItem(uk) || auto;
    ta.dataset.auto = auto;
    $("#undSave").onclick = () => {
      localStorage.setItem(uk, ta.value);
      $("#undStat").textContent = "✓ 已保存（" + new Date().toLocaleTimeString() + "）";
    };
    $("#undReset").onclick = () => { ta.value = auto; localStorage.removeItem(uk); };
    /* 反馈栏（追加式列表，localStorage —— 用户写的字永不因刷新消除） */
    refreshFeedback();
    /* 识图工作台（视图吸附/ABCD 拆解/解读框） */
    study.refresh();
  }

  const fbKey = () => "gen3_diy_feedback_" + partCode;
  function loadFeedback() {
    try { return JSON.parse(localStorage.getItem(fbKey())) || []; } catch { return []; }
  }
  function refreshFeedback() {
    const list = loadFeedback();
    const box = $("#fbList");
    box.innerHTML = list.length
      ? list.map((f, i) =>
          `<div class="fbrow"><span class="fbts">${f.ts}</span><div class="fbtxt">${f.text.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>` +
          `<button class="holebtn" data-i="${i}">删除</button></div>`).join("")
      : '<div class="pnote">（暂无反馈 —— 写下你对这个组件结构的理解/纠错，刷新不会丢失）</div>';
    box.querySelectorAll("button").forEach((b) => {
      b.onclick = () => { const l = loadFeedback(); l.splice(+b.dataset.i, 1);
        localStorage.setItem(fbKey(), JSON.stringify(l)); refreshFeedback(); };
    });
  }
  $("#fbAdd").addEventListener("click", () => {
    const ta = $("#fbText");
    const text = ta.value.trim();
    if (!text) return;
    const l = loadFeedback();
    l.push({ ts: new Date().toLocaleString(), text });
    localStorage.setItem(fbKey(), JSON.stringify(l));
    ta.value = "";
    refreshFeedback();
  });

  /* tab 切换 */
  document.querySelectorAll("#diyTabs button").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll("#diyTabs button").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      for (const t of ["Asm", "Dwg", "Und", "Stu"])
        $("#tab" + t).style.display = b.dataset.tab === t.toLowerCase() ? "block" : "none";
    });
  });

  /* ------------------------------------------------------------ 工具栏按钮 */
  function diyView(kind) {
    if (!part) return;
    const bb = new THREE.Box3().setFromObject(part);
    const size = bb.getSize(new THREE.Vector3()).length();
    const d = Math.max(size * 1.6, 500);
    const c = part.position.clone();
    const P = {
      front:  [0, 0, d],         // 沿片深看（面B/孔位正对）
      side:   [d, 0, 0],         // 沿排看（面A/腿侧）
      iso:    [d * 0.75, -d * 0.75, d * 0.55],
    }[kind];
    camera.position.set(c.x + P[0], c.y + P[1], c.z + P[2]);
    controls.target.copy(c);
    controls.update();
  }
  $("#diyViewFront").addEventListener("click", () => diyView("front"));
  $("#diyViewSide").addEventListener("click", () => diyView("side"));
  $("#diyViewIso").addEventListener("click", () => diyView("iso"));
  $("#diyExit").addEventListener("click", exit);
  $("#diyApply").addEventListener("click", () => {
    if (!part || partId < 0) { $("#diyApplyStat").textContent = "（虚拟样本无库位，无需应用位姿）"; return; }
    const e = new THREE.Euler().setFromQuaternion(part.quaternion, "XYZ");
    core.setInstanceTransform(partCode, partId,
      part.position.x, part.position.y, part.position.z,
      Math.round(e.x * R2D * 100) / 100, Math.round(e.y * R2D * 100) / 100, Math.round(e.z * R2D * 100) / 100);
    $("#diyApplyStat").textContent = "✓ 已应用到位姿 #" + partId + "（" + new Date().toLocaleTimeString() + "）";
  });
  $("#diyReset").addEventListener("click", () => {
    if (!part) return;
    part.position.copy(partStartPos);
    part.quaternion.setFromEuler(partStartEuler);
    openXform();
  });
  $("#diyAlign").addEventListener("click", () => {
    /* 对齐安装位：位置回到起始位姿 + 吸附孔网 */
    part.position.copy(partStartPos);
    part.quaternion.setFromEuler(partStartEuler);
    snapZ();
    openXform();
  });
  /* 模型修正模式开关 */
  $("#diyModify").addEventListener("click", () => toggleModify(!modifyMode));
  /* 变换模式：移动轴 / 旋转轴 */
  $("#diyMove").addEventListener("click", () => {
    gizmoMode = "move";
    $("#diyMove").classList.add("on"); $("#diyRotate").classList.remove("on");
    refreshGizmo();
  });
  $("#diyRotate").addEventListener("click", () => {
    gizmoMode = "rotate";
    $("#diyRotate").classList.add("on"); $("#diyMove").classList.remove("on");
    refreshGizmo();
  });
  /* 开孔工具 */
  $("#diyHoleTool").addEventListener("click", () => {
    holeTool = !holeTool;
    $("#diyHoleTool").classList.toggle("on", holeTool);
    toast2(holeTool ? "开孔工具已启用：点击构件表面即生成孔位（可装螺栓螺母）" : "开孔工具已关闭");
  });
  /* 【★ 确认修正】只有按了确认键的修改才算数 —— localStorage 持久 + 下次自动应用 */
  $("#diyConfirm").addEventListener("click", () => {
    if (!part || !modifyMode) { alert("请先开启「模型修正模式」并修改模块，再按确认。"); return; }
    const all = loadFixes();
    const rec = { ts: new Date().toISOString(), mods: {} };
    for (const m of modules) {
      if (m.def.type === "solid")
        rec.mods[m.def.id] = { pos: [...m.def.curPos], size: [...m.def.curSize] };
      else if (m.def.type === "holes")
        rec.mods[m.def.id] = { spheres: m.def.spheres.map((p) => [...p]) };
    }
    all[partCode] = rec;
    saveFixes(all);
    $("#diyApplyStat").textContent =
      "★ 修正已确认并保存 —— 下次进入「" + partCode + "」将自动应用（" +
      new Date().toLocaleTimeString() + "）";
  });
  addEventListener("keydown", (e) => { if (active && e.key === "Escape") exit(); });

  return { enter, exit, toggleModify, showLibrary, get active() { return active; },
    get modifyMode() { return modifyMode; },
    get study() { return study; },
    get _dbg() { return { scene, ghosts, holeMarkers, modules, part, camera, renderer, controls }; } };
}
