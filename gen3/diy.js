/* ============================================================================
 * gen3/diy.js —— 第二幕「构件详情工作台」（★ 2026-12-04 按用户反馈精简重写）
 * ----------------------------------------------------------------------------
 * 【需求原话（2026-12-04）】
 *   「视角控制和选择以及结构选中后的移动旋转太反人类，基本都是伪功能。
 *    小块拆解：横梁拆为 A挂片1、B梁体、C挂片2；柱底脚拆为 A上部、B底板……
 *    这些小区块可以被独立选中，选中还有 AI 的文字理解弹窗。
 *    三视图切换在这个控制面板上，还有对应的 AI 理解、预留可编辑文本栏。
 *    删除导航栏的：开孔、两轴、复位位姿、对齐安装位、模型修正模式、
 *    应用位姿到整库；摆弄栏也删了。」
 *
 * 【本轮精简】
 *   ✂ 删除：Gizmo 移动/旋转轴、开孔工具+孔位面板、模型修正模式+确认修正、
 *     位姿拖拽/吸附、对齐/复位/应用整库、摆弄栏、实时尺寸标注 —— 全部伪功能下线；
 *   ✅ 保留并强化：OrbitControls 环绕 + 识图台（三视图吸附/标注图纸/ABCD 拆解/
 *     AI 逻辑/解读框）+ 邻居 ghost + **3D 点选小块 → AI 理解弹窗（可编辑保存）**；
 *   ✅ 组件展板 = 可拖动 + 右下角可拉大缩小的浮层面板（panels.js）。
 * ==========================================================================*/
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { CODE_NAME } from "./core.js";
import { getRules } from "./rules.js";
import { buildUnderstanding, drawingOf } from "./modules.js";
import { createStudy } from "./study.js";
import { createLibrary, LIB_CODES } from "./lib.js";
import { createFloatingPanel } from "./panels.js";
import { pickFolder, boundFolderName, exportPack, flushToFile } from "./modfix.js";

const $ = (s) => document.querySelector(s);
const D2R = Math.PI / 180;

/* ---- localStorage 持久（解读/理解 —— 刷新不消除） ---- */
const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };

/* ============================================================ 创建 DIY 控制器 */
export function createDiy(core) {
  let active = false;
  let regFullData = null;
  const regGeoCache = new Map();
  async function ensureRegistry() {
    if (regFullData) return;
    regFullData = await (await fetch("./registry.json?v=20261211d")).json();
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
    /* ★ 索引必须 UNSIGNED 类型：Int32Array 索引 → drawElements gl.INT 非法 → 整网格静默不画 */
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
  /** 主角/ghost 几何：优先全精度 CAD 网格，否则参数化 */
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
  let body = null;                 // 主角 CAD 网格
  let partCode = null, partId = -1, partStartPos = null, partStartEuler = null;
  let ghosts = [];                 // { mesh, kind }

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
    study.tickFly();          // ★ 识图台视角平滑飞行（全景 flyTo 同款）
    renderer.render(scene, camera);
  }

  function toast(t) {
    const el = $("#diyApplyStat");
    el.textContent = t;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.textContent = ""; }, 3500);
  }

  /* ------------------------------------------------------------ 进入 / 退出 */
  async function enter(code, instanceId, fromLib = false) {
    if (active) exit();
    await ensureRegistry();
    const rec = core.instances.get(code);
    /* 虚拟样本：物料库等入口可对任意码进工作台（摆在场地暂存位，位姿=正置） */
    let it = rec && rec.list[instanceId];
    if (!it) {
      const S = core.SITE;
      it = { x: S.cx - 9000, y: S.cy + S.width / 2 - 1800, z: 1200,
             rx: 0, ry: 0, rz: 0, geoKey: null };
      instanceId = -1;
    }
    partCode = code; partId = instanceId;
    partStartPos = new THREE.Vector3(it.x, it.y, it.z);
    partStartEuler = new THREE.Euler(it.rx * D2R, it.ry * D2R, it.rz * D2R, "XYZ");

    /* 主角：全精度 CAD 实体网格（可用的码），按真实位姿摆 */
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

    /* 地面参考网格（在主角高度平面） */
    const size = new THREE.Box3().setFromObject(part).getSize(new THREE.Vector3()).length();
    const grid = new THREE.GridHelper(Math.max(2000, size * 2), 20, 0x7c8a99, 0x5f6d7c);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(partStartPos.x, partStartPos.y, 0);
    scene.add(grid); dyn.push(grid);

    buildGhosts();

    /* 相机：取景主角 */
    const d = Math.max(size * 2.2, 700);
    camera.position.set(partStartPos.x + d * 0.75, partStartPos.y - d * 0.75, partStartPos.z + d * 0.55);
    camera.up.set(0, 0, 1);
    controls.target.copy(partStartPos);
    controls.update();

    /* 覆盖层：第二幕（详情工作台） */
    $("#diyOverlay").classList.add("open");
    $("#diyOverlay").classList.remove("lib-home");
    $("#diyName").textContent = (CODE_NAME[code] || code) + (instanceId >= 0 ? " · #" + instanceId : " · 虚拟样本");
    $("#diyCode").textContent = code;
    renderer.domElement.style.touchAction = "none";
    $("#diyViewport").appendChild(renderer.domElement);
    resize();
    active = true;
    animate();
    buildRightTabs();        // → study.refresh()（默认吸附正视 + 三视图小图 + 拆解）
  }

  function exit() {
    active = false;
    $("#diyOverlay").classList.remove("open");
    $("#diyOverlay").classList.remove("lib-home");
    hidePop();
    renderer.domElement.remove();
    study.dispose();                       // 拆解高亮层随主角退场
    for (const o of dyn) scene.remove(o);
    dyn = [];
    ghosts = []; part = null; body = null; spawned = [];
  }

  /* ------------------------------------------------------------ 邻居 ghost（真实相对位置） */
  function buildGhosts() {
    const wh = core.whData;
    if (!wh) return;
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
      m.position.set(it.x, it.y, it.z);    // DIY 场景统一世界坐标
      m.userData.ghostKind = kind;
      m.frustumCulled = false;
      scene.add(m); ghosts.push(m); dyn.push(m);
    };
    const findCol = (cx, cy) => (wh.columns.find(c => Math.abs(c.x - cx) < 1 && Math.abs(c.y - cy) < 1));
    const stackIds = (col) => {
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
      const col = findCol(p.x - 30, p.y) || findCol(p.x + 30, p.y);
      if (col) for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
      const bay = wh.summary["货格宽"];
      const beamRec = core.instances.get("LB8020");
      const bi = beamRec.list.findIndex(q => Math.abs(q.x - (p.x - 30 + bay / 2)) < 2 &&
        Math.abs(q.y - p.y) < 1 && Math.abs(q.z - (p.z - 42)) < 2);
      if (bi >= 0) addGhost("LB8020", bi, "横梁");
    } else if (partCode === "LB8020") {
      const bay = wh.summary["货格宽"];
      for (const cx of [p.x - bay / 2, p.x + bay / 2]) {
        const col = findCol(cx, p.y);
        if (col) for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
      }
    } else if (partCode.startsWith("HB2002")) {
      const fr = wh.braces.find(b2 => Math.abs(b2.y - p.y) < 2 && Math.abs(b2.z - partStartPos.z) < 2);
      const frameId = fr ? fr.frame : null;
      for (const col of wh.columns.filter(c2 => c2.frame === frameId))
        for (const [c2, i] of stackIds(col)) addGhost(c2, i, "立柱段");
    } else if (/^ZP/.test(partCode)) {
      const col = findCol(p.x, p.y) || wh.columns[0];
      const myFrame = col ? col.frame : null;
      for (const c2 of wh.columns.filter(c2 => c2.frame === myFrame))
        for (const [c3, i] of stackIds(c2)) addGhost(c3, i, "立柱段");
    } else {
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
    if (!kinds.length) box.innerHTML = '<div class="pnote">（虚拟样本无邻居）</div>';
  }

  function resize() {
    const box = $("#diyViewport");
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }
  addEventListener("resize", () => { if (active) resize(); });

  /* ------------------------------------------------------------ 识图工作台 */
  const study = createStudy({
    getCode: () => partCode,
    getPart: () => part,
    getBody: () => body,
    getCam: () => ({ camera, controls }),
    getGeo: () => { const g = diyGeo(partCode); return g ? g.geo : null; },
    isCAD: () => !!(regFullData && regFullData[partCode]),
    modifyMode: () => false,
    toast,
    onRegionSelect: (rid) => rid ? showPop(rid) : hidePop(),   // 面板点选也弹 AI 理解
  });

  /* ---- 3D 点选小块 → AI 理解弹窗（★ 本轮核心交互） ----
   *  OrbitControls 左键 = 旋转；点击（位移 <5px）= 拾取拆解块。 */
  let downXY = null;
  renderer.domElement.addEventListener("pointerdown", (e) => {
    downXY = [e.clientX, e.clientY];
  });
  renderer.domElement.addEventListener("pointerup", (e) => {
    if (!downXY || !part) return;
    const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]);
    downXY = null;
    if (moved > 5 || e.button !== 0) return;      // 拖动=旋转视角，不是点选
    const regionMeshes = part.children.filter(c => c.userData && c.userData.regionId);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(
      (e.clientX - renderer.domElement.getBoundingClientRect().left) / renderer.domElement.clientWidth * 2 - 1,
      -((e.clientY - renderer.domElement.getBoundingClientRect().top) / renderer.domElement.clientHeight * 2 - 1)
    ), camera);
    const hits = ray.intersectObjects(regionMeshes.length ? regionMeshes : [body], false);
    if (!hits.length) { hidePop(); return; }
    const rid = hits[0].object.userData.regionId || null;
    if (rid) { study.select(rid); showPop(rid); }
    else hidePop();
  });

  /** AI 理解弹窗：拆解块的 AI 理解 + 你上次的纠正 + 可编辑解读（localStorage 持久）
   *  ★ 2026-12-04 反馈机制优化④：弹窗显示『你上次的纠正』——之前只显示 AI 版，
   *    用户纠正完自己都看不到（设计缺陷④） */
  function showPop(rid) {
    const defs = study.getDefs();
    const d = defs.regions.find(x => x.id === rid);
    if (!d) return;
    const key = `gen3_study_region_${partCode}_${rid}`;
    /* ★ 2026-12-04 存储带时间戳（JSON {text,ts}）——意见导出条目可精确定位时间；兼容旧纯文本 */
    let saved = localStorage.getItem(key), savedTs = "";
    if (saved) { try { const o = JSON.parse(saved); saved = o.text; savedTs = o.ts || ""; } catch {} }
    $("#popName").textContent = `${rid} · ${d.name}`;
    $("#popAi").textContent = d.note;
    $("#popPrev").style.display = saved ? "block" : "none";
    $("#popPrev").textContent = (savedTs ? `（${savedTs}）` : "") + "你上次的纠正：" + (saved || "");
    const ta = $("#popEdit");
    ta.value = saved || "";
    ta.placeholder = `在这里纠正/补充你对「${d.name}」的理解，保存后我来吸收……`;
    /* ★ 保存即直写（2026-12-04 用户定稿）：点保存 = 意见立刻落盘本地
       「模型修改意见」文件夹（首保存弹一次选文件夹，授权长期有效），
       条目精确指向 {模型码 LB8020, 拆解块 <rid>}——AI 新聊天开工先读该文件夹 */
    $("#popSave").onclick = async () => {
      localStorage.setItem(key, JSON.stringify({ text: ta.value, ts: new Date().toLocaleString() }));
      $("#popStat").textContent = "⏳ 正在写入意见文件夹…";
      const r = await flushToFile(true);
      $("#popStat").textContent = r.ok
        ? "✓ 已保存并直写" + r.where + " —— AI 下次开工优先读取此文件夹"
        : "✓ 已暂存本地（" + r.where + "）";
      $("#popStat").style.color = r.ok ? "#7ee2a8" : "#e8c47a";
      $("#popPrev").style.display = ta.value ? "block" : "none";
      $("#popPrev").textContent = "你上次的纠正：" + ta.value;
    };
    /* ---- 文字调节（★ XYZ 轴 + 顺/逆时针旋转，与 3D 轴指示贴合） ---- */
    const xf = (rid2, t) => { study.applyXform(rid2, t); };
    const readT = () => ({
      dx: parseFloat($("#xfDx").value) || 0, dy: parseFloat($("#xfDy").value) || 0,
      dz: parseFloat($("#xfDz").value) || 0,
      rx: parseFloat($("#xfRx").value) || 0, ry: parseFloat($("#xfRy").value) || 0,
      rz: parseFloat($("#xfRz").value) || 0,
    });
    $("#xfApply").onclick = () => { xf(rid, readT()); };
    $("#popUndoXf").onclick = () => {
      ["Dx","Dy","Dz","Rx","Ry","Rz"].forEach(a => $("#xf" + a).value = "");
      toast("输入已清空（变换已生效的需用反向数值抵消）");
    };
    /* 快捷顺/逆时针 ±90°：↻=顺时针（从轴正向看为 −90°），↺=逆时针（+90°） */
    document.querySelectorAll("#stuPop [data-rot]").forEach((b) => {
      b.onclick = () => {
        const ax = b.dataset.rot.slice(0, 1).toLowerCase();
        const t = { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 };
        t["r" + ax] = b.dataset.rot.slice(1) === "+" ? 90 : -90;
        xf(rid, t);
        $("#popXf").textContent = `已绕 ${ax.toUpperCase()} 轴${t["r"+ax] > 0 ? "逆" : "顺"}时针旋转 90°（累计见下方）`;
      };
    });
    $("#stuRegionNote").textContent = d.id + " · " + d.name + " —— " + d.note;
    $("#stuPop").classList.add("open");
  }
  function hidePop() { $("#stuPop").classList.remove("open"); }
  $("#popClose").addEventListener("click", hidePop);

  /* ---- 模型修改意见通道（★ 2026-12-04）：绑定文件夹 + 一键精确落盘 ---- */
  async function refreshModfixStat() {
    const name = await boundFolderName();
    $("#modfixStat").textContent = name
      ? `✓ 已绑定意见文件夹「${name}」——导出将直接写入`
      : "（未绑定意见文件夹——绑定后导出将直接写入工作目录）";
  }
  $("#modfixBind").addEventListener("click", async () => {
    try {
      const name = await pickFolder();
      await refreshModfixStat();
      toast(`✓ 已绑定意见文件夹「${name}」——后续导出一键直写`);
    } catch (err) {
      if (err && err.name !== "AbortError")
        toast("绑定失败：" + (err.message || err) + "（仍可用下载模式）");
    }
  });
  $("#modfixExport").addEventListener("click", async () => {
    try {
      const r = await exportPack();
      $("#modfixStat").textContent =
        `✓ ${new Date().toLocaleTimeString()} 已导出 ${r.n} 个模型的修改意见 → ${r.where}`;
      toast("修改意见已导出：" + r.where);
    } catch (err) {
      toast("导出失败：" + (err.message || err));
    }
  });
  refreshModfixStat();

  /* ---- DIY 默认物料库栏（★ 2026-12-04 用户需求：点击物料即放入画面） ----
   *  左侧栏列出全部物料（名称+编号）；点击 = 该物料以临时演示件放入当前 3D 画面，
   *  退出工作台自动清空（不入整库、不写回实例）。 */
  let spawned = [];
  function spawnPart(code) {
    if (!part) return;
    const dg = diyGeo(code);
    if (!dg || !dg.geo) { toast("该物料暂无几何"); return; }
    const mats = dg.fromCAD
      ? new THREE.MeshLambertMaterial({ color: 0x3d9dbf, side: THREE.DoubleSide })
      : core.buildCodeGeo(code, 0).mats;
    const m = new THREE.Mesh(dg.geo, mats);
    /* 放置：围绕主角外圈环形摆放（半径=主角尺寸，黄金角逐件错开），中心对齐环形点 */
    const bbP = new THREE.Box3().setFromObject(part);
    const s = bbP.getSize(new THREE.Vector3()).length();
    dg.geo.computeBoundingBox();
    const cGeo = dg.geo.boundingBox.getCenter(new THREE.Vector3());
    const ang = spawned.length * 2.39996;             // 黄金角均匀散开
    const r = Math.max(s * 0.85, 500);
    m.position.set(
      partStartPos.x + Math.cos(ang) * r - cGeo.x,
      partStartPos.y + Math.sin(ang * 1.7) * r * 0.12 - cGeo.y,
      partStartPos.z + Math.sin(ang) * r - cGeo.z);
    m.userData.spawn = true;
    scene.add(m); dyn.push(m); spawned.push(m);
    $("#diyLibCount").textContent = spawned.length;
    toast("已放入画面：" + (CODE_NAME[code] || code) + "（临时演示件 · 退出即清）");
  }
  $("#diyLibClear").addEventListener("click", () => {
    for (const m of spawned) scene.remove(m);
    dyn = dyn.filter(o => !o.userData || !o.userData.spawn);
    spawned = [];
    $("#diyLibCount").textContent = "0";
    toast("已清空临时演示件");
  });
  (function buildLibSide() {
    const list = $("#diyLibList");
    list.innerHTML = "";
    for (const code of LIB_CODES) {
      const row = document.createElement("div");
      row.className = "libRow";
      row.innerHTML = `<b>${(CODE_NAME[code] || code).replace(/</g, "&lt;")}</b>` +
        `<span>${code}</span>`;
      row.addEventListener("click", () => spawnPart(code));
      list.appendChild(row);
    }
  })();

  /* ---- 识图物料库 · 第一幕 ---- */
  const library = createLibrary({
    enterFromLib: (code) => enter(code, -1, true),
    getGeoFor: (code) => { const g = diyGeo(code); return g ? g.geo : null; },
    getCount: (code) => (core.instances.get(code)?.list.length || 0),
  });
  function showLibrary() {
    if (active) exit();
    $("#diyOverlay").classList.add("open", "lib-home");
    library.openHome();
  }
  $("#diyBack").addEventListener("click", showLibrary);
  $("#libClose").addEventListener("click", () => $("#diyOverlay").classList.remove("open", "lib-home"));
  $("#libBackMain").addEventListener("click", () => $("#diyOverlay").classList.remove("open", "lib-home"));

  /* ------------------------------------------------------------ 右侧展板（组件展板 = 可拖动 + 整体等比缩放） */
  createFloatingPanel($("#diyRight"), { scale: true, origin: "top right" });

  function buildRightTabs() {
    const R = getRules();
    $("#diyCode2").textContent = partCode;
    $("#diyMating").textContent = R.mating[partCode] || "（model_rules 无该码装配说明）";
    /* 图纸（标注版） */
    const dwg = study.drawingOf(partCode);
    $("#dwgImg").src = dwg ? "./drawings/" + dwg : "";
    $("#dwgImg").style.display = dwg ? "block" : "none";
    $("#dwgNone").style.display = dwg ? "none" : "block";
    /* 参数（与图纸同栏） */
    $("#tabPar").innerHTML =
      `<div class="psec">外形（registry CAD 实体）</div>` +
      `<div class="irow"><span>全库数量</span><b>${(core.instances.get(partCode)?.list.length || 0).toLocaleString()}</b></div>` +
      `<div class="psec">AI 建模理解（可编辑纠正）</div>` +
      `<textarea id="undText" style="min-height:130px"></textarea>` +
      `<div style="display:flex;gap:6px;margin-top:6px">` +
      `<button id="undSave" class="holebtn" style="flex:1">保存理解</button></div>` +
      `<div class="pnote" id="undStat"></div>`;
    const uk = "gen3_diy_understand_" + partCode;
    const ta = $("#undText");
    const auto = buildUnderstanding(partCode, R, { fromCAD: !!(regFullData && regFullData[partCode]) });
    ta.value = localStorage.getItem(uk) || auto;
    $("#undSave").onclick = () => {
      localStorage.setItem(uk, ta.value);
      $("#undStat").textContent = "✓ 已保存（" + new Date().toLocaleTimeString() + "）";
    };
    /* 反馈栏（追加式列表，localStorage —— 用户写的字永不因刷新消除） */
    refreshFeedback();
    /* 识图工作台（三视图吸附/ABCD 拆解/解读框） */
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
  $("#fbAdd").addEventListener("click", async () => {
    const ta = $("#fbText");
    const text = ta.value.trim();
    if (!text) return;
    const l = loadFeedback();
    l.push({ ts: new Date().toLocaleString(), text });
    localStorage.setItem(fbKey(), JSON.stringify(l));
    ta.value = "";
    refreshFeedback();
    /* ★ 保存即直写意见文件夹（与弹窗纠正同通道） */
    const r = await flushToFile(true);
    toast(r.ok ? "反馈已直写" + r.where : "反馈已暂存本地（" + r.where + "）");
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

  addEventListener("keydown", (e) => { if (active && e.key === "Escape") exit(); });

  return { enter, exit, showLibrary, get active() { return active; },
    get study() { return study; },
    get _dbg() { return { scene, ghosts, part, body, camera, renderer, controls }; } };
}
