/* ============================================================================
 * gen3/diy.js —— DIY 特写模式（★ 独立场景 · 用户 2026-12-02 需求）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「右键选中物体，可以进入DIY模式，我们可以把它移动和任意摆弄，还可以选中它的
 *    孔位，选择是否安装螺栓螺母，以及控制它与其他结构件怎么安装，
 *    这个功能可以在独立的特写视角的场景内使用。当前版本的系统不需要安装动画」
 *
 * 【设计】
 *   · 独立 Scene + 独立 renderer/相机（全屏覆盖层），退出即销毁，不影响整库场景；
 *   · 进入：右键点构件（或详情面板按钮）→ 特写场景载入该实例的**真实位姿**；
 *   · 邻居 ghost：按 warehouse 数据找它的真实安装对象（柱段/榀片/梁/挂片），
 *     半透明摆在真实相对位置 —— 「控制它与其他结构件怎么安装」的直观基准；
 *   · 孔位标记：spec 已验证孔位（柱面板 75 网格相位52 / 挂片两 Φ11 / 对接套 4 行 /
     底脚套孔 / 斜撑端孔），点击标记 → 该孔独立开关螺栓+垫圈+螺母（可翻头侧）；
 *   · 摆弄：拖动（固定水平面 + 绝对平移，R-15 铁律）/ 面板填坐标 / 旋转行 /
 *     吸附 75mm 孔网（相位按码不同：柱40 梁10 挂片/斜撑52）；
 *   · 应用：位姿写回整库实例（setInstanceTransform）；螺栓开关仅特写沙盒生效
 *     （整库紧固件是整批 InstancedMesh，实例级增删待后续版本）；
 *   · 无安装动画（用户明确当前版本不需要）。
 * ==========================================================================*/
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { DIMS } from "./spec.js";
import { buildBolt, buildWasher, buildNut } from "./parts.js";
import { CODE_NAME } from "./core.js";

const $ = (s) => document.querySelector(s);
const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

/** 每码安装关系说明（全部出自开发记录已验证结论） */
const MATING = {
  "ZB4015": "下节立柱 40..11290。前面板 Φ11 孔网：x=±30、z≡52(mod 75)；腿孔沿排方向。与底脚(40 基准)/对接套/上节对插，斜撑端孔与腿孔同轴。",
  "ZB4016": "上节立柱 11300..21425，经对接套+垫板与下节对插（片深一致 1350）。孔网同下节。",
  "LP0101": "挂于立柱 Ω 腿**侧面**（榀片中心 ±30）：背板 3.25⊥排方向，钩爪跨腿( |X|=26..28 )勾住；2×M10 沿排方向穿背板→腿壁（孔 z=梁高中心 −33/+42，★75）。横梁两端各一片兜底。",
  "LB8020": "80 单面抱合梁：C 口抱立柱面板，跨相邻两榀（L=2040，榀距 2100）；梁高中心 z=760+1650k；两端挂片兜底，梁钩爪即挂齿。",
  "HB2002": "下节斜撑（L=1444，跨片深 1258、抬升 600）：连接前后两柱；端孔与柱腿孔同轴，长螺栓 M10×60 贯穿两斜撑端孔+柱腿。之字形 F/B 交替。",
  "HB2002_UP": "上节斜撑（抬升 750）：同下节连接方式，孔位链 11619+750k。",
  "HB2002_LAST": "末根斜撑（抬升 525）：收头件。",
  "HB2002_H": "横撑（水平，跨片深 1258）：四道 z=202/11002/11602/21127。",
  "ZP1110": "柱底脚：U 套腹板贴立柱前面板（Y 偏移 ∓37）；2×M10 穿 Φ12 套孔(世界 z=127/202)→前面板 Φ11 锁紧；地脚化锚腹板侧 x=±95。",
  "ZP3181": "对接外套：跨柱段接缝 11045..11535（旋转与立柱相反）；8×M12 穿套腹板→立柱前面板（孔 4 行，从套底 20/170/320/470）。",
  "ZP5010": "垫板 11290..11300：接缝正中，随立柱。",
  "ZP6106": "柱顶件：顶板水平盖柱顶（21425..21731），U 套竖直向下插柱型腔；旋转与立柱相反。",
};

/** 每码孔位定义（★ 局部坐标 = registry/DIY 几何局部系；axis=孔轴；出自 R-19/R-20 定案） */
function holeDefs(code, L) {
  const out = [];
  if (code === "ZB4015" || code === "ZB4016") {
    // 前面板 Φ11 孔网：x=±30、局部 z≡12(mod 75)（世界 52 − 底脚40）；孔轴=片深外侧 −Y
    const n = Math.floor((L - 12) / 75) + 1;
    for (let k = 0; k < n; k++)
      for (const sx of [-30, 30])
        out.push({ pos: [sx, 0, 12 + 75 * k], axis: [0, -1, 0], d: 11,
                   label: `前面板孔 Φ11（x=${sx}，z=${12 + 75 * k}）` });
  } else if (code === "LP0101") {
    // registry 局部：X=排 ±20.5（面B 宽 41.01）、Y=高 ±102.5、Z=片深 ±34.1
    // 2×Φ11 在面B（贴前面板，孔轴=片深）：孔心 x=24.25−20.5=3.75、y=72/147−102.5
    for (const [hy, nm] of [[-30.5, "Φ11 竖向调节孔（z=72）"], [44.5, "Φ11 螺栓孔（z=147）"]])
      out.push({ pos: [3.75, hy, -32.4], axis: [0, 0, -1], d: 11, label: nm });
  } else if (code === "ZP3181") {
    // 套孔 4 行（套底+20/170/320/470 → 局部 z −225/−75/75/225），x=±30，Φ12，腹板面 y=−46
    for (const z of [-225, -75, 75, 225])
      for (const sx of [-30, 30])
        out.push({ pos: [sx, -46, z], axis: [0, -1, 0], d: 12,
                   label: `套孔 Φ12（x=${sx}，套底+${z + 245}）` });
  } else if (code === "ZP1110") {
    // Φ12 套孔 ×4：孔轴沿片深；registry 放置中心 = 底脚堆叠中心+24 ⇒ 孔 z 局部 = 127−124.5 / 202−124.5
    for (const z of [2.5, 77.5])
      for (const sx of [-30, 30])
        out.push({ pos: [sx, 60, z], axis: [0, 1, 0], d: 12,
                   label: `Φ12 套孔（x=${sx}，世界 z=${124.5 + z}）` });
  } else if (code.startsWith("HB2002") && code !== "HB2002_H") {
    // 端孔 ×2：孔轴沿排（长螺栓贯穿两斜撑端孔+柱腿）；registry X=长 ±L/2，孔距 = L−50
    for (const ex of [-1, 1])
      out.push({ pos: [ex * (L / 2 - 25), 0, 0], axis: [1, 0, 0], d: 10,
                 label: `端孔 Φ10（${ex < 0 ? "低" : "高"}端，长螺栓贯穿）` });
  }
  // LB8020（挂片已烘焙）/ 横撑 / 垫板：无独立孔位标记
  return out;
}

/** 吸附相位（世界 z ≡ phase mod 75；出自孔网相位链） */
const SNAP_PHASE = { LP0101: 52, LB8020: 10, ZB4015: 40, ZB4016: 40,
                     HB2002: 52, HB2002_UP: 52, HB2002_LAST: 52 };

/** DIY 允许的码（紧固件是附件，不进特写） */
const DIY_OK = (code) => !/^(BOLT|WASHER|NUT)$/.test(code);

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
  let partCode = null, partId = -1, partStartPos = null, partStartEuler = null;
  let holeMarkers = [];            // { mesh, def, boltGroup, headFlip }
  let ghosts = [];                 // { mesh, kind }
  let ray = new THREE.Raycaster();
  let dragPlane = null, dragStart = null, dragging = false, partPos0 = null;
  let snapOn = true;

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
  async function enter(code, instanceId) {
    if (!DIY_OK(code)) { alert("紧固件是附件，不进 DIY 特写。请选柱/梁/挂片/斜撑/底脚等结构件。"); return; }
    if (active) exit();
    await ensureRegistry();
    const rec = core.instances.get(code);
    const it = rec.list[instanceId];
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
    const body = new THREE.Mesh(geo, mats);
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
    const ctr = new THREE.Vector3(0, 0, 0);
    const d = Math.max(size * 2.2, 700);
    camera.position.set(partStartPos.x + d * 0.75, partStartPos.y - d * 0.75, partStartPos.z + d * 0.55);
    camera.up.set(0, 0, 1);
    controls.target.copy(partStartPos);
    controls.update();

    /* 覆盖层 */
    $("#diyOverlay").classList.add("open");
    $("#diyName").textContent = (CODE_NAME[code] || code) + " · #" + instanceId;
    $("#diyCode").textContent = code;
    $("#diyMating").textContent = MATING[code] || "";
    snapOn = SNAP_PHASE[code] !== undefined;
    renderer.domElement.style.touchAction = "none";
    $("#diyViewport").appendChild(renderer.domElement);
    resize();
    active = true;
    animate();
    diyView("iso");
    openXform();
    wireHoleList();
  }

  function exit() {
    active = false;
    $("#diyOverlay").classList.remove("open");
    $("#diyHolePanel").classList.remove("open");
    renderer.domElement.remove();
    for (const o of dyn) scene.remove(o);
    dyn = [];
    holeMarkers = []; ghosts = []; part = null; selHole = -1;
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
      // 梁 → 两端柱全套 + 两端挂片
      const bay = wh.summary["货格宽"];
      for (const cx of [p.x - bay / 2 + 0, p.x + bay / 2]) {
        const col = findCol(cx, p.y);
        if (col) for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
      }
      /* 挂片已烘焙进 registry 梁网格（背靠背成对跨骑梁端），库里无独立实例 */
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

  /* ------------------------------------------------------------ 孔位标记 */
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

  function toggleBolt(i) {
    const h = holeMarkers[i];
    if (h.boltGroup) { part.remove(h.boltGroup); h.boltGroup = null; return; }
    const grp = new THREE.Group();
    const a = new THREE.Vector3(...h.def.axis).normalize().multiplyScalar(h.headFlip ? -1 : 1);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), a);
    const scale = h.def.d >= 12 ? 1.2 : 1;
    const mk = (geo, off) => {
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x8a9098 }));
      m.quaternion.copy(q); m.scale.setScalar(scale);
      m.position.set(...h.def.pos).addScaledVector(a, off);
      return m;
    };
    grp.add(mk(buildBolt(), 8));
    grp.add(mk(buildWasher(), 3));
    grp.add(mk(buildNut(), -12));
    part.add(grp);
    h.boltGroup = grp;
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

  /* ------------------------------------------------------------ 变换面板 */
  function openXform() {
    const p = part.position;
    const e = new THREE.Euler().setFromQuaternion(part.quaternion, "XYZ");
    const body = $("#diyXform");
    body.innerHTML = "";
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
    body.appendChild(numRow("X", p.x, 10, (v) => { p.x = v; refreshHolePanels(); }));
    body.appendChild(numRow("Y", p.y, 10, (v) => { p.y = v; refreshHolePanels(); }));
    body.appendChild(numRow("Z", p.z, 10, (v) => { p.z = v; refreshHolePanels(); }));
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
    body.appendChild(rotRow);
    const snap = document.createElement("label");
    snap.className = "chkrow";
    snap.innerHTML = `<input type="checkbox" ${snapOn ? "checked" : ""}> 位置吸附 75mm 孔网（相位 ${SNAP_PHASE[partCode] ?? "—"}）`;
    snap.querySelector("input").addEventListener("change", (e) => { snapOn = e.target.checked; });
    body.appendChild(snap);
    const note = document.createElement("div");
    note.className = "pnote";
    note.textContent = "拖动 = 沿水平面移动；孔位标记（青色圆环）可点击；应用后位姿写回整库该实例。";
    body.appendChild(note);
  }
  function refreshHolePanels() { /* 孔标记挂在 part 下，随组移动，无需刷新 */ }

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

  renderer.domElement.addEventListener("pointerdown", (e) => {
    if (!active || e.button !== 0) return;
    const hit = pickAt(e);
    if (hit && hit.type === "hole") { selectHole(hit.idx); return; }
    if (hit && hit.type === "part") {
      /* R-15：固定水平面 + 起始位置绝对平移；拖动期间禁相机 */
      const bb = new THREE.Box3().setFromObject(part);
      const c = bb.getCenter(new THREE.Vector3());
      dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -c.z);
      const r = renderer.domElement.getBoundingClientRect();
      ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      ray.setFromCamera(ndc, camera);
      const p0 = new THREE.Vector3();
      if (!ray.ray.intersectPlane(dragPlane, p0)) return;
      dragStart = p0; partPos0 = part.position.clone();
      dragging = true;
      controls.enabled = false;
      e.preventDefault();
    }
  });

  renderer.domElement.addEventListener("pointermove", (e) => {
    if (!active || !dragging) return;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    ray.setFromCamera(ndc, camera);
    if (Math.abs(ray.ray.direction.z) < 1e-4) return;
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(dragPlane, p)) return;
    const delta = p.clone().sub(dragStart);
    part.position.copy(partPos0).add(delta);
  });

  renderer.domElement.addEventListener("pointerup", (e) => {
    if (dragging) {
      dragging = false;
      controls.enabled = true;
      snapZ();
      openXform();
    }
  });
  renderer.domElement.addEventListener("contextmenu", (e) => e.preventDefault());

  function resize() {
    const box = $("#diyViewport");
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  addEventListener("resize", () => { if (active) resize(); });

  /* ------------------------------------------------------------ 工具栏按钮 */
  /* 视角预设：正视（沿片深）/ 侧视（沿排）/ 轴测 —— 产品化操作 */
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
    if (!part) return;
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
  addEventListener("keydown", (e) => { if (active && e.key === "Escape") exit(); });

    return { enter, exit, get active() { return active; },
    get _dbg() { return { scene, ghosts, holeMarkers, part, camera, renderer, controls }; } };
}
