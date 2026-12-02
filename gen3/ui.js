/* ============================================================================
 * gen3/ui.js —— 桌面版交互层（开发日志【2026-12-01 七项改造】移植到 gen3）
 * ----------------------------------------------------------------------------
 * 【契约（与 frame_stage 同一套操作设计）】
 *   左键拖     → 旋转（OrbitControls）
 *   中键拖     → 平移（右键已让给业务）
 *   滚轮       → 朝鼠标位置缩放（zoomSpeed 2.4，core 已配）
 *   左键单击   → 构件瞬间拉近看细节（420ms 保留视向）+ 打开物料详情面板
 *   左键双击   → 高亮同码全部实例（"来路"的 gen3 适配：来路=同码全库实例族）
 *   右键点构件 → 设为临时旋转轴心 + 选中；按住拖动 = 在水平面移动该实例
 *   右键点地坪 → 选中地坪（属性面板改长宽 / 90° 旋转 / 颜色）
 *   右键空白   → 取消选择 + 轴心复位到整库中心
 *   所有面板   → 可 × 关闭 + 标题栏拖动（panels.js，R-14 命中/响应分层）
 *
 * 【拖动两铁律（R-15，gen2 踩过的 10 倍位移失真）】
 *   ① 固定水平面 + 绝对平移：拖动平面抓取瞬间定死，位移 = 起始位置 + 地面位移，
 *      不累加、不依赖包围盒；
 *   ② 拖动期间相机锁死（绝不能 followPivot），松手后才同步轴心。
 * ==========================================================================*/
import * as THREE from "three";
import { createFloatingPanel, numberRow } from "./panels.js";
import { CODE_NAME } from "./core.js";
import { getRules } from "./rules.js";
import { pushUndo } from "./undo.js";

const $ = (s) => document.querySelector(s);

/* ---------------------------------------------------------- 面板控制器 */
function setupPanels() {
  const panelCtrl = createFloatingPanel($("#panel"), {});
  const propCtrl = createFloatingPanel($("#propPanel"), { onClose: () => clearSelection() });
  /* HUD 信息条也按需求①可关可拖 */
  const hudCtrl = createFloatingPanel($("#hud"), {});
  return { panelCtrl, propCtrl, hudCtrl };
}

/** 官方零件图（物料 PDF 渲染档，gen3/drawings/）—— 有图才给缩略 */
const DRAWING = {
  LB8020: "LB8020_SYA4_H.png",
  HB2002: "HB2002_SYA4_H.png", HB2002_UP: "HB2002_SYA4_H.png",
  HB2002_LAST: "HB2002_SYA4_H.png", HB2002_H: "HB2002_SYA4_H.png",
  LP0101: "LP0101_L001_SYA4_H.png",
  ZP1110: "ZP1110_SYA4_H.png",
  ZP6106: "ZP6106_SYA4_H.png",
};

/* ---------------------------------------------------------- 安装入口 */
export function installUI(core, diy, materials) {
  const { camera, controls, renderer } = core;
  const dom = renderer.domElement;
  const { panelCtrl, propCtrl } = setupPanels();

  /* ============ 选中态 / 临时旋转轴心（七项-3/5） ============ */
  let selected = null;      // { kind:"comp"|"ground", code?, instanceId?, mesh? }
  let pivotUser = false;
  let pivotInst = null;     // 轴心跟随的实例 { code, instanceId }

  /** 整库中心（未指定轴心时的默认轴心） */
  function rackCenter() {
    const s = core.SITE;
    return new THREE.Vector3(s.cx, s.cy, 9000);
  }

  /** 平移 target 并同步平移 camera —— 只改 target 视角会"跳"一下（R-15 同源教训） */
  function shiftTarget(newTarget) {
    const delta = newTarget.clone().sub(controls.target);
    controls.target.copy(newTarget);
    camera.position.add(delta);
  }

  function setPivotAt(worldPoint, inst = null) {
    shiftTarget(worldPoint);
    pivotUser = true;
    pivotInst = inst;
    updatePivotChip();
  }

  function resetPivot() {
    pivotUser = false;
    pivotInst = null;
    shiftTarget(rackCenter());
    updatePivotChip();
  }

  /** 物体被拖动后轴心跟随（拖动期间绝不调用 —— R-15 铁律②） */
  function followPivot() {
    if (!pivotInst) return;
    const bb = core.instanceBBox(pivotInst.code, pivotInst.instanceId);
    if (bb.isEmpty()) return;
    shiftTarget(bb.getCenter(new THREE.Vector3()));
    updatePivotChip();
  }

  function updatePivotChip() {
    const el = $("#pivotTxt");
    if (!el) return;
    const s = core.worldToSite(controls.target);
    el.textContent = pivotUser
      ? `轴心 ${Math.round(s.x)}, ${Math.round(s.y)}`
      : "轴心 = 库区中心";
  }
  $("#pivotChip").addEventListener("click", resetPivot);
  updatePivotChip();

  /* ============ 主视角记忆（2026-12-02 用户需求：点击空白回归完整主视角） ============ */
  /** 进入特写（聚焦/DIY）前的相机位 —— 点空白即飞回这里；再次从主视角聚焦时重记 */
  let homeView = null;
  function saveHome() {
    homeView = { pos: camera.position.clone(), tgt: controls.target.clone() };
  }
  function goHome() {
    if (!homeView) { core.setView("all", 500); return; }
    core.flyTo(homeView.pos, homeView.tgt, 500);
    homeView = null;
  }

  /* ============ 单击聚焦（七项-2） ============ */
  /** 按实例包围盒反算相机距离（r/tan(fov/2)×1.15），保留当前视向不翻转 */
  function focusInstance(code, instanceId) {
    const bb = core.instanceBBox(code, instanceId);
    if (bb.isEmpty()) return;
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const r = Math.max(size.length() / 2, 60);
    const fov = camera.fov * Math.PI / 180;
    const d = (r / Math.tan(fov / 2)) * 1.15;
    const dir = camera.position.clone().sub(controls.target).normalize();
    core.flyTo(c.clone().add(dir.multiplyScalar(d)), c, 420);
  }

  /* ============ 详情面板（单击打开；双击补同码信息） ============ */
  function openInfoPanel(code, instanceId, highlight = false) {
    const rec = core.instances.get(code);
    const it = rec.list[instanceId];
    const bb = core.instanceBBox(code, instanceId);
    const c = bb.getCenter(new THREE.Vector3());
    const s = core.worldToSite(c);
    $("#pName").textContent = CODE_NAME[code] || code;
    $("#pCode").textContent = code + (highlight ? " · 全库同码已高亮" : "");
    const body = $("#pBody");
    body.innerHTML = "";
    const sec = document.createElement("div");
    sec.className = "psec";
    sec.textContent = "场地坐标（mm，X 沿库区长边 / Y 沿宽边 / Z 向上）";
    body.appendChild(sec);
    for (const [label, v] of [["X", s.x], ["Y", s.y], ["Z", s.z]]) {
      const row = document.createElement("div");
      row.className = "irow";
      row.innerHTML = `<span>${label}</span><b>${Math.round(v)}</b>`;
      body.appendChild(row);
    }
    const meta = document.createElement("div");
    meta.className = "irow";
    meta.innerHTML =
      `<span>所在图层</span><b>${rec.layer}</b>` +
      `<span>全库数量</span><b>${rec.list.length.toLocaleString()}</b>`;
    body.appendChild(meta);
    /* ---- 完整控制面板：物料数据（model_rules 单一事实源） ---- */
    const R = getRules();
    const bb2 = bb.getSize(new THREE.Vector3());
    const dims = document.createElement("div");
    dims.className = "irow";
    dims.innerHTML =
      `<span>外形尺寸</span><b>${bb2.x.toFixed(0)} × ${bb2.y.toFixed(0)} × ${bb2.z.toFixed(0)} mm</b>`;
    body.appendChild(dims);
    const holesN = (R.holes[code] || []).length;
    if (holesN) {
      const hr = document.createElement("div");
      hr.className = "irow";
      hr.innerHTML = `<span>已验证孔位</span><b>${holesN} 组（详见 DIY 特写）</b>`;
      body.appendChild(hr);
    }
    if (R.mating[code]) {
      const mt = document.createElement("div");
      mt.className = "pnote";
      mt.textContent = "装配：" + R.mating[code];
      body.appendChild(mt);
    }
    const drawFile = DRAWING[code];
    if (drawFile) {
      const img = document.createElement("img");
      img.src = "./drawings/" + drawFile;
      img.alt = "零件图";
      img.className = "dwg";
      img.title = "点击放大查看官方零件图";
      img.addEventListener("click", () => window.open(img.src, "_blank"));
      body.appendChild(img);
    }
    const diyBtn = document.createElement("button");
    diyBtn.className = "diybtn";
    diyBtn.textContent = "🔧 进入 DIY 特写模式";
    diyBtn.addEventListener("click", () => { panelCtrl.hide(); diy.enter(code, instanceId); });
    body.appendChild(diyBtn);
    const note = document.createElement("div");
    note.className = "pnote";
    note.textContent = highlight
      ? "同码实例已金色高亮（双击切换）。"
      : "双击 = 高亮全库同码。";
    body.appendChild(note);
    panelCtrl.show();
  }

  function focusImported(hit) {
    const root = hit.mesh.userData.imported.root;
    const bb = new THREE.Box3().setFromObject(root);
    if (bb.isEmpty()) return;
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const r = Math.max(size.length() / 2, 300);
    const fov = camera.fov * Math.PI / 180;
    const d = (r / Math.tan(fov / 2)) * 1.3;
    const dir = camera.position.clone().sub(controls.target).normalize();
    core.flyTo(c.clone().add(dir.multiplyScalar(d)), c, 420);
  }

  /* ============ 属性面板（坐标精确摆放 / 地面参数，七项-5/6） ============ */
  let _propLastT = 0;
  function refreshPropThrottled() {
    const now = performance.now();
    if (now - _propLastT < 80) return;      // 拖动时 12 次/秒，不每帧重建 DOM（丢焦点）
    _propLastT = now;
    openPropPanel();
    /* 【2026-12-02 用户需求】主场景选中构件的详情面板也要实时更新坐标 */
    if (selected && selected.kind === "comp" && $("#panel").classList.contains("open"))
      openInfoPanel(selected.code, selected.instanceId, false);
  }

  function openPropPanel() {
    const o = selected;
    if (!o) return;
    const body = $("#ppBody");
    $("#ppName").textContent =
      o.kind === "ground" ? "水泥地坪" : (CODE_NAME[o.code] || o.code);
    $("#ppCode").textContent = o.kind === "ground" ? "SITE" : o.code;

    if (o.kind === "imported") {
      /* ---- 导入物料包：移除 / 90° 旋转 ---- */
      body.innerHTML = "";
      const sec = document.createElement("div");
      sec.className = "psec";
      sec.textContent = "导入物料（" + (CODE_NAME[o.code] || o.code) + "）";
      body.appendChild(sec);
      const rot = document.createElement("button");
      rot.className = "holebtn"; rot.textContent = "↻ 90° 旋转";
      rot.addEventListener("click", () => {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);
        o.root.quaternion.premultiply(q);
      });
      body.appendChild(rot);
      const del = document.createElement("button");
      del.className = "holebtn"; del.textContent = "✕ 移除（Delete 键同效）";
      del.style.marginTop = "6px";
      del.addEventListener("click", () => {
        materials.remove(o.root);
        clearSelection();
      });
      body.appendChild(del);
      const note = document.createElement("div");
      note.className = "pnote";
      note.textContent = "按住右键拖动可整体移动该包/托盘；物料库（📦）可再次导入。";
      body.appendChild(note);
      propCtrl.show();
      return;
    }

    if (o.kind === "ground") {
      /* ---- 地面参数：长宽 / 90° 旋转 / 颜色（与 gen2 同一套） ---- */
      const S = core.SITE;
      body.innerHTML = "";
      const sec = document.createElement("div");
      sec.className = "psec";
      sec.textContent = "场地尺寸（真实比例 1:1）";
      body.appendChild(sec);
      body.appendChild(numberRow("长 (X)", S.length, {
        step: 1000, min: 10000, unit: "mm",
        onChange: (v) => { S.length = v; core.buildSite(); },
      }));
      body.appendChild(numberRow("宽 (Y)", S.width, {
        step: 1000, min: 10000, unit: "mm",
        onChange: (v) => { S.width = v; core.buildSite(); },
      }));
      const chk = document.createElement("label");
      chk.className = "chkrow";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = S.rot === 90;
      cb.addEventListener("change", () => {
        S.rot = cb.checked ? 90 : 0;
        core.siteGroup.rotation.z = THREE.MathUtils.degToRad(S.rot);
      });
      chk.appendChild(cb);
      chk.appendChild(document.createTextNode("旋转 90°"));
      body.appendChild(chk);
      const cs = document.createElement("div");
      cs.className = "psec"; cs.textContent = "地坪颜色";
      body.appendChild(cs);
      const sw = document.createElement("div");
      sw.className = "swatch";
      const COLORS = ["#8f979d", "#a8afb4", "#c2c7ca", "#6d757b", "#9c8f7d", "#b0a396"];
      for (const c of COLORS) {
        const d = document.createElement("div");
        d.className = "sw" + (S.color === c ? " on" : "");
        d.style.background = c;
        d.addEventListener("click", () => {
          S.color = c; core.buildSite();
          sw.querySelectorAll(".sw").forEach((x) => x.classList.remove("on"));
          d.classList.add("on");
        });
        sw.appendChild(d);
      }
      body.appendChild(sw);
      const note = document.createElement("div");
      note.className = "pnote";
      note.textContent = "地坪 = 内容包围盒 + 3m 施工余量；5m 网格 + 工地黄线双边界，长宽可改。";
      body.appendChild(note);
    } else {
      /* ---- 构件：场地坐标 X/Y/Z 可填（右键拖件之外的第二种摆位方式） ---- */
      const bb = core.instanceBBox(o.code, o.instanceId);
      const s = core.worldToSite(bb.getCenter(new THREE.Vector3()));
      body.innerHTML = "";
      const sec = document.createElement("div");
      sec.className = "psec";
      sec.textContent = "场地坐标（mm，可直接填值精确摆放）";
      body.appendChild(sec);
      const apply = (nx, ny, nz) => {
        const w = core.siteToWorld(nx, ny, nz);
        const cur = core.instanceBBox(o.code, o.instanceId)
          .getCenter(new THREE.Vector3());
        const it = core.instances.get(o.code).list[o.instanceId];
        core.setInstancePos(o.code, o.instanceId,
          it.x + w.x - cur.x, it.y + w.y - cur.y, it.z + w.z - cur.z);
        followPivot();
        openPropPanel();
      };
      body.appendChild(numberRow("X", s.x, { step: 10, unit: "mm", onChange: (v) => apply(v, s.y, s.z) }));
      body.appendChild(numberRow("Y", s.y, { step: 10, unit: "mm", onChange: (v) => apply(s.x, v, s.z) }));
      body.appendChild(numberRow("Z", s.z, { step: 10, unit: "mm", onChange: (v) => apply(s.x, s.y, v) }));
      /* 【2026-12-02 用户需求】移动 / 删除 / 复制 三按钮 */
      const btnRow = document.createElement("div");
      btnRow.className = "btnrow";
      const mkBtn = (txt, fn, cls = "holebtn") => {
        const b = document.createElement("button");
        b.className = cls; b.textContent = txt;
        b.addEventListener("click", () => fn());
        btnRow.appendChild(b);
        return b;
      };
      mkBtn("✂ 复制", () => {
        const r = core.copyInstance(o.code, o.instanceId);
        pushUndo({ label: `复制 ${o.code}`,
          undo: () => { const rec = core.instances.get(o.code);
            core.removeInstance(o.code, rec.list.length - 1); },
          redo: () => core.copyInstance(o.code, o.instanceId) });
        clearSelection();
      });
      mkBtn("✕ 删除", () => {
        const snap = core.removeInstance(o.code, o.instanceId);
        pushUndo({ label: `删除 ${o.code}`,
          undo: () => core.restoreInstance(snap),
          redo: () => core.removeInstance(snap.code, snap.i) });
        clearSelection();
      }, "dangerbtn");
      body.appendChild(btnRow);
      const info = document.createElement("div");
      info.className = "pnote";
      info.textContent = "移动 = 按住右键拖动（水平面滑移）或上方坐标直接填值；Ctrl+Z 撤销。该实例同时是临时旋转轴心。";
      body.appendChild(info);
    }
    propCtrl.show();
  }

  /* ============ 选中 / 清除 ============ */
  function selectComp(hit) {
    selected = { kind: "comp", code: hit.code, instanceId: hit.instanceId, mesh: hit.mesh };
    openPropPanel();
  }
  /* ---- 导入物（物料库拖入的包/托盘）选中 ---- */
  function selectImported(hit) {
    const info = hit.mesh.userData.imported;
    selected = { kind: "imported", root: info.root, code: info.code };
    openPropPanel();
  }
  const isImported = (mesh) => !!(mesh && mesh.userData && mesh.userData.imported);
  function selectGround() {
    selected = { kind: "ground" };
    openPropPanel();
  }
  function clearSelection() {
    selected = null;
    if (propCtrl) propCtrl.hide();
    core.clearHighlight();
    updatePivotChip();
  }

  /* ============ 拾取响应（R-14：命中判定 pickAt 在 core，这里只做状态响应） ============ */
  function onSinglePick(hit) {
    if (!hit) {
      /* 【2026-12-02 用户需求】点击空白 = 回归完整主视角（特写前自动记忆的位置） */
      clearSelection();
      goHome();
      return;
    }
    if (hit.type === "ground") { selectGround(); return; }
    if (isImported(hit.mesh)) {
      /* 导入物料包：聚焦 + 属性面板（移除/旋转），不进 DIY */
      if (!homeView) saveHome();
      selectImported(hit);
      focusImported(hit);
      return;
    }
    /* 单击构件 → 瞬间拉近看细节 + 详情面板（不画来路，双击才高亮同码）。
       首次从主视角聚焦时记下 home —— 之后点空白就能回得来 */
    if (!homeView) saveHome();
    focusInstance(hit.code, hit.instanceId);
    openInfoPanel(hit.code, hit.instanceId, false);
  }

  function onDoublePick(hit) {
    if (!hit || hit.type !== "comp") return;
    /* 【2026-12-02 用户需求】双击结构 = 完整控制面板（同码高亮 + 物料数据 +
       孔位表 + 装配说明 + 图纸缩略 + DIY 入口） */
    core.highlightCode(hit.code);
    openInfoPanel(hit.code, hit.instanceId, true);
  }

  /* ============ 右键：选轴心 + 拖动移件（七项-3/5） ============ */
  let _rightState = null;

  function onRightDown(e) {
    const hit = core.pickAt(e.clientX, e.clientY);
    if (!hit) {
      /* 右键空白 → 取消选择 + 轴心复位到库区中心 */
      clearSelection();
      resetPivot();
      return;
    }
    if (hit.type === "ground") {
      selectGround();
      setPivotAt(hit.point, null);
      _rightState = { hit, moved: false };
      return;
    }
    /* 【★ 2026-12-02 DIY 模式】右键点构件 = 进入独立特写 DIY 场景（用户需求原话）。
       自由摆弄/孔位/螺栓开关/安装关系都在特写场景内完成（见 diy.js）；
       右键空白仍是轴心复位。 */
    if (isImported(hit.mesh)) {
      /* 导入物：右键 = 选中 + 水平面拖动（移动整包/托盘） */
      selectImported(hit);
      const root = hit.mesh.userData.imported.root;
      const bb = new THREE.Box3().setFromObject(root);
      const c = bb.getCenter(new THREE.Vector3());
      const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -c.z);
      const p0 = new THREE.Vector3();
      const ray = new THREE.Raycaster();
      const nd = new THREE.Vector2(
        ((e.clientX - dom.getBoundingClientRect().left) / dom.clientWidth) * 2 - 1,
        -((e.clientY - dom.getBoundingClientRect().top) / dom.clientHeight) * 2 + 1);
      ray.setFromCamera(nd, camera);
      if (!ray.ray.intersectPlane(dragPlane, p0)) return;
      _rightState = { imported: { root, startPos: root.position.clone() },
        plane: dragPlane, startPoint: p0.clone(), moved: false };
      return;
    }
    if (hit.type === "comp") {
      if (!homeView) saveHome();          // 进 DIY 前记住主视角，退出后点空白可回
      clearSelection();
      diy.enter(hit.code, hit.instanceId);
      _rightState = null;
      return;
    }
    selectComp(hit);
    const bb = core.instanceBBox(hit.code, hit.instanceId);
    if (!bb.isEmpty()) setPivotAt(bb.getCenter(new THREE.Vector3()),
                                  { code: hit.code, instanceId: hit.instanceId });
    /* 准备拖动：【铁律①】固定水平面（z=实例中心高）+ 记录起始位置，之后纯平移 */
    const c = bb.getCenter(new THREE.Vector3());
    const dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -c.z);
    const p0 = new THREE.Vector3();
    /* 抓取点 = 右键按下瞬间的鼠标射线与拖动平面的交点（客户区坐标 → NDC） */
    const ray = new THREE.Raycaster();
    const nd = new THREE.Vector2(
      ((e.clientX - dom.getBoundingClientRect().left) / dom.clientWidth) * 2 - 1,
      -((e.clientY - dom.getBoundingClientRect().top) / dom.clientHeight) * 2 + 1);
    ray.setFromCamera(nd, camera);
    if (!ray.ray.intersectPlane(dragPlane, p0)) p0.copy(hit.point);
    const it = core.instances.get(hit.code).list[hit.instanceId];
    _rightState = {
      hit, plane: dragPlane, startPoint: p0.clone(),
      startPos: new THREE.Vector3(it.x, it.y, it.z),
      moved: false,
    };
  }

  function onRightUp() {
    if (_rightState && _rightState.moved && _rightState.imported) {
      const st = _rightState;
      const end = st.imported.root.position.clone();
      pushUndo({ label: "移动导入物料",
        undo: () => { st.imported.root.position.copy(st.imported.startPos); },
        redo: () => { st.imported.root.position.copy(end); } });
      openPropPanel();
      _rightState = null;
      return;
    }
    if (_rightState && _rightState.moved && _rightState.hit.type === "comp") {
      /* 松手后才允许轴心跟随（拖动期间相机锁死 —— R-15 铁律②） */
      const st = _rightState;
      const it = core.instances.get(st.hit.code).list[st.hit.instanceId];
      const end = { x: it.x, y: it.y, z: it.z };
      pushUndo({ label: `移动 ${st.hit.code}#${st.hit.instanceId}`,
        undo: () => core.setInstancePos(st.hit.code, st.hit.instanceId, st.startPos.x, st.startPos.y, st.startPos.z),
        redo: () => core.setInstancePos(st.hit.code, st.hit.instanceId, end.x, end.y, end.z) });
      followPivot();
      openPropPanel();
    }
    _rightState = null;
  }

  /* 右键拖动：固定平面 + 绝对平移（delta.z 恒 0，Z 不会漂；不累加，不失真） */
  dom.addEventListener("pointermove", (e) => {
    if (!_rightState || e.buttons === 0) return;
    const st = _rightState;
    if (st.imported) {
      /* 导入物整体拖动（R-15：固定平面 + 绝对平移） */
      const rect = dom.getBoundingClientRect();
      const nd = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(nd, camera);
      const p = new THREE.Vector3();
      if (!ray.ray.intersectPlane(st.plane, p)) return;
      const delta = p.clone().sub(st.startPoint);
      if (delta.lengthSq() < 0.01) return;
      st.moved = true;
      st.imported.root.position.copy(st.imported.startPos).add(delta);
      return;
    }
    if (st.hit.type !== "comp") return;
    const rect = dom.getBoundingClientRect();
    const nd = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(nd, camera);
    if (Math.abs(ray.ray.direction.z) < 1e-4) return;   // 射线近平行水平面时不拖
    const p = new THREE.Vector3();
    if (!ray.ray.intersectPlane(st.plane, p)) return;
    const delta = p.clone().sub(st.startPoint);
    if (delta.lengthSq() < 0.01) return;
    st.moved = true;
    const it = core.instances.get(st.hit.code).list[st.hit.instanceId];
    core.setInstancePos(st.hit.code, st.hit.instanceId,
      st.startPos.x + delta.x, st.startPos.y + delta.y, st.startPos.z);
    refreshPropThrottled();
  });

  /* ============ 单击/双击判定（260ms 时间窗 + 8px 位移窗） ============ */
  const DBL_MS = 260;
  let _downX = 0, _downY = 0, _downT = 0;
  let _lastClickT = 0, _lastClickX = 0, _lastClickY = 0;

  dom.addEventListener("pointerdown", (e) => {
    _downX = e.clientX; _downY = e.clientY; _downT = performance.now();
    if (e.button === 2) {
      e.preventDefault();
      onRightDown(e);
    }
  });

  dom.addEventListener("pointerup", (e) => {
    const dx = e.clientX - _downX, dy = e.clientY - _downY;
    const dt = performance.now() - _downT;
    const moved = Math.hypot(dx, dy) >= 6;
    if (e.button === 2) { onRightUp(moved); return; }
    if (moved || dt >= 600) return;               // 是拖拽，不是点击
    const now = performance.now();
    const isDbl = (now - _lastClickT < DBL_MS) &&
                  (Math.hypot(e.clientX - _lastClickX, e.clientY - _lastClickY) < 8);
    _lastClickT = now; _lastClickX = e.clientX; _lastClickY = e.clientY;
    const hit = core.pickAt(e.clientX, e.clientY);
    if (isDbl) onDoublePick(hit);
    else onSinglePick(hit);
  });

  addEventListener("keydown", (e) => {
    if (e.key === "Delete" && selected && selected.kind === "imported") {
      materials.remove(selected.root);
      clearSelection();
    }
  });

  /* 屏蔽浏览器右键菜单（右键已用于业务） */
  dom.addEventListener("contextmenu", (e) => e.preventDefault());

  /* ============ 工具栏 3 按钮（R-21 原则：一键生成是主页面，工具栏不喧宾夺主） ============ */
  $("#btnAll").onclick = () => { core.setView("all"); homeView = null; };
  $("#btnTop").onclick = () => core.setView("top");
  $("#btnFront").onclick = () => core.setView("frame");

  return { clearSelection, resetPivot };
}
