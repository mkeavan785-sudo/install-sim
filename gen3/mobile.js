/* ============================================================================
 * gen3/mobile.js —— 手机版 UI（桌面端呈手机外框，移动端全屏）
 * ----------------------------------------------------------------------------
 * 【UI 模式（GitHub 调研后手写，零依赖）】
 *   · 底部 Tab Bar（4 页签：总览/图层/拼装/信息）—— Instagram 式导航
 *   · Bottom Sheet（构件详情：拖拽把手 + 半开/全开 snap + 点遮罩关）
 *   · 图层开关列表（可见性 + 实例数）
 *   · 视图 chips（全景/单榀/节点/俯视）
 * 【外框】桌面端：CSS 手机壳（390×844、圆角、刘海、状态栏）居中于深色桌面；
 *          移动端（pointer:coarse 或窄屏）：全屏。
 * ==========================================================================*/
import * as THREE from "three";
import { createCore } from "./core.js";

const $ = (s) => document.querySelector(s);

/* ------------------------------------------------------------ 外框适配 */
function fitFrame() {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const narrow = innerWidth < 760;
  document.body.classList.toggle("native", coarse || narrow);   // 全屏模式
}

/* ------------------------------------------------------------ 启动 */
async function boot() {
  fitFrame();
  addEventListener("resize", () => { fitFrame(); core.resize(); });

  const core = createCore($("#viewport"));
  window.__core = core;

  // 加载进度
  setStat("加载布局数据…");
  const stats = await core.load((pct, text) => setStat(`${text} ${pct}%`));

  // 顶部信息条
  $("#ordName").textContent = stats.order;
  $("#ordMeta").textContent =
    `${stats.summary["储位"]} 储位 · ${stats.summary["柱总高"]/1000}m 高 · ` +
    `${(stats.triTotal/1e4).toFixed(0)}万面 · ${stats.seconds.toFixed(1)}s`;

  core.setView("all", 0);
  core.animate();
  core.resize();

  setStat("就绪 · 单指旋转 / 双指缩放平移");
  setTimeout(() => setStat(""), 3500);

  wireTabs(core, stats);
  wireLayers(core, stats);
  wireViews(core);
  wireSheet(core);
}

function setStat(t) { $("#stat").textContent = t; }

/* ------------------------------------------------------------ Tab Bar */
function wireTabs(core, stats) {
  const pages = { overview: $("#pageOverview"), layers: $("#pageLayers"),
                  build: $("#pageBuild"), info: $("#pageInfo") };
  const panel = $("#panel");
  document.querySelectorAll(".tabbar button").forEach((btn) => {
    btn.onclick = () => {
      const on = btn.classList.contains("on");
      document.querySelectorAll(".tabbar button").forEach((b) => b.classList.remove("on"));
      if (on) { panel.classList.remove("open"); return; }   // 再点一次收起
      btn.classList.add("on");
      for (const k in pages) pages[k].classList.toggle("show", k === btn.dataset.page);
      panel.classList.add("open");
      if (btn.dataset.page === "layers") renderLayers(core, stats);
      if (btn.dataset.page === "build") renderBuild();
      if (btn.dataset.page === "info") renderInfo(stats);
    };
  });
}

/* ------------------------------------------------------------ 图层 */
const LAYER_LABEL = {
  upright: "立柱 / 底脚", brace: "斜撑 / 横撑", beam: "承载横梁",
  bracket: "挂片", fastener: "螺栓紧固件",
};
function renderLayers(core, stats) {
  const box = $("#pageLayers .list");
  box.innerHTML = "";
  for (const k of Object.keys(core.layers)) {
    const n = stats.perCode.filter((x) => x.layer === k).reduce((a, b) => a + b.n, 0);
    const row = document.createElement("label");
    row.className = "layerRow";
    row.innerHTML =
      `<span>${LAYER_LABEL[k]}</span><em>${n.toLocaleString()}</em>` +
      `<input type="checkbox" checked data-layer="${k}"><i></i>`;
    box.appendChild(row);
    row.querySelector("input").onchange = (e) => {
      core.layers[k].visible = e.target.checked;
    };
  }
}

/* ------------------------------------------------------------ 视图 chips */
function wireViews(core) {
  document.querySelectorAll("#pageOverview .chip").forEach((c) => {
    c.onclick = () => {
      document.querySelectorAll("#pageOverview .chip").forEach((x) => x.classList.remove("on"));
      c.classList.add("on");
      core.setView(c.dataset.view);
    };
  });
  $("#fabReset").onclick = () => core.setView("all");
}

/* ------------------------------------------------------------ 拼装（简化：分步显隐） */
let buildTimer = null;
async function renderBuild() {
  const box = $("#pageBuild");
  if (box.dataset.ready) return;
  box.dataset.ready = "1";
  const plan = await (await fetch("../assembly_plan.json")).json();
  const steps = plan.steps.filter((s) => s.count > 0);
  const list = $("#buildSteps");
  list.innerHTML = steps.map((s, i) =>
    `<div class="step" data-i="${i}"><b>${i + 1}</b><span>${s.title}</span><em>${s.count}</em></div>`).join("");
  let running = false, idx = 0;

  const setLayerVis = (visibleCodes) => {
    // 拼装模式：只显示已装步骤涉及的码
    for (const [code, im] of iterMeshes()) {
      im.visible = visibleCodes.has(code);
    }
  };
  function* iterMeshes() {
    for (const k of Object.keys(window.__core.layers))
      for (const ch of window.__core.layers[k].children) yield [ch.userData.code, ch];
  }

  $("#btnBuildStart").onclick = () => {
    if (running) return;
    running = true; idx = 0;
    const codes = new Set();
    setLayerVis(codes);
    buildTimer = setInterval(() => {
      if (idx >= steps.length) { clearInterval(buildTimer); running = false;
        $("#buildProg").textContent = "拼装演示完成"; return; }
      const s = steps[idx];
      codes.add(s.code);
      // 立柱类整层显示（分层逐步意义不大时按码显示即可）
      setLayerVis(codes);
      list.querySelectorAll(".step").forEach((el, i) =>
        el.classList.toggle("done", i <= idx));
      list.children[idx]?.scrollIntoView({ block: "nearest" });
      $("#buildProg").textContent = `第 ${idx + 1}/${steps.length} 步 · ${s.title}`;
      idx++;
    }, 900);
  };
  $("#btnBuildStop").onclick = () => { clearInterval(buildTimer); running = false; };
  $("#btnBuildReset").onclick = () => {
    clearInterval(buildTimer); running = false;
    setLayerVis(null);
    for (const [code, im] of iterMeshes()) im.visible = true;
    list.querySelectorAll(".step").forEach((el) => el.classList.remove("done"));
    $("#buildProg").textContent = "";
  };
}

/* ------------------------------------------------------------ 信息页 */
function renderInfo(stats) {
  const S = stats.summary;
  $("#pageInfo .list").innerHTML = [
    ["订单", stats.order], ["储位", S["储位"]],
    ["货格宽", S["货格宽"] + " mm"], ["片深", S["片深"] + " mm"],
    ["柱总高", S["柱总高"] + " mm"], ["立柱片", S["立柱片数"]],
    ["承载梁", stats.perCode.find(x=>x.code==="LB8020")?.n ?? "-"],
    ["斜撑", stats.perCode.filter(x=>x.code.startsWith("HB2002")).reduce((a,b)=>a+b.n,0)],
    ["实例总数", stats.nInst.toLocaleString()], ["三角面", (stats.triTotal/1e4).toFixed(0)+" 万"],
    ["就绪用时", stats.seconds.toFixed(2)+" s"],
  ].map(([k, v]) => `<div class="irow"><span>${k}</span><b>${v}</b></div>`).join("");
}

/* ------------------------------------------------------------ Bottom Sheet */
/* 【2026-12-02 交互升级（开发日志七项-2 移植）】
 *   单击构件 → 瞬间拉近看细节（420ms 保留视向）+ Bottom Sheet 显示详情与位置。
 *   沿用 R-23 的 Tab Bar / Sheet 结构，不重做。 */
function wireSheet(core) {
  const sheet = $("#sheet");
  const ray = new RaycastHelper(core);
  core.renderer.domElement.addEventListener("pointerup", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    /* 手势判定：位移 <6px 且时长 <600ms 才算点击（拖拽视角不触发） */
    const dx = e.clientX - (_downX || e.clientX), dy = e.clientY - (_downY || e.clientY);
    if (Math.hypot(dx, dy) >= 6) return;
    const hit = ray.pick(e);
    if (!hit) { sheet.classList.remove("open"); return; }
    /* 聚焦：按实例包围盒反算相机距离（与桌面 focusInstance 同一套几何） */
    const bb = core.instanceBBox(hit.code, hit.instanceId);
    if (!bb.isEmpty()) {
      const c = bb.getCenter(new THREE.Vector3());
      const size = bb.getSize(new THREE.Vector3());
      const r = Math.max(size.length() / 2, 60);
      const d = (r / Math.tan(core.camera.fov * Math.PI / 180 / 2)) * 1.15;
      const dir = core.camera.position.clone().sub(core.controls.target).normalize();
      core.flyTo(c.clone().add(dir.multiplyScalar(d)), c, 420);
    }
    const it = core.instances.get(hit.code).list[hit.instanceId];
    $("#sheetCode").textContent = hit.code;
    $("#sheetBody").innerHTML =
      `<div class="irow"><span>零件码</span><b>${hit.code}</b></div>` +
      `<div class="irow"><span>实例序号</span><b>#${hit.instanceId}</b></div>` +
      `<div class="irow"><span>位置</span><b>${Math.round(it.x)}, ${Math.round(it.y)}, ${Math.round(it.z)}</b></div>` +
      `<div class="irow"><span>备注</span><b>开孔为贴图示意 · 孔位允许穿模</b></div>`;
    sheet.classList.add("open");
  });
  $("#sheetClose").onclick = () => sheet.classList.remove("open");
  $("#sheetMask").onclick = () => sheet.classList.remove("open");
}
/* 点击手势起点（pointerdown 记录，pointerup 判定位移） */
let _downX = 0, _downY = 0;
document.addEventListener("pointerdown", (e) => { _downX = e.clientX; _downY = e.clientY; }, true);

/* 简易拾取：对每层 InstancedMesh 做 raycast */
function RaycastHelper(core) {
  const ray = new THREE.Raycaster();
  ray.far = 300000;
  return {
    pick(e) {
      const r = core.renderer.domElement.getBoundingClientRect();
      const nd = new THREE.Vector2(
        ((e.clientX - r.left) / r.width) * 2 - 1,
        -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(nd, core.camera);
      for (const k of Object.keys(core.layers)) {
        if (!core.layers[k].visible) continue;
        const hits = ray.intersectObjects(core.layers[k].children, false);
        if (hits.length) {
          const h = hits[0];
          return { code: h.object.userData.code, instanceId: h.instanceId, point: h.point };
        }
      }
      return null;
    },
  };
}

boot().catch((e) => { setStat("载入失败：" + e.message); console.error(e); });
