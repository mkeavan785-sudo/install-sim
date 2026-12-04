/* ============================================================================
 * gen3/main.js —— 桌面大屏版入口（core.js 渲染事实 + ui.js 七项交互）
 * ----------------------------------------------------------------------------
 * 【分层】core.js=场景/实例/拾取命中（无 UI），ui.js=交互状态响应，
 *          main.js=装配入口 —— 「同一事实只写一遍」。
 * ==========================================================================*/
import { createCore } from "./core.js";
import { installUI } from "./ui.js";
import { createDiy } from "./diy.js";
import { createMaterials } from "./materials.js";
import { wireUndoKeys } from "./undo.js";

async function main() {
  const core = createCore(document.getElementById("gl"));
  window.__core = core;

  /* 调试接口（兼容旧测试脚本） */
  window.__setcam = (px, py, pz, tx, ty, tz) => {
    core.camera.position.set(px, py, pz);
    core.controls.target.set(tx, ty, tz);
    core.controls.update();
  };
  window.__setview = (name, dur) => core.setView(name, dur);

  const hudBody = document.getElementById("hudBody");
  hudBody.textContent = "加载布局数据…";
  const stats = await core.load((pct, text) => {
    hudBody.textContent = `${text} ${pct}%`;
  });

  const S = stats.summary;
  hudBody.innerHTML =
    `<b style="color:#e6ebf2">${stats.order}</b><br>` +
    `${S["储位"]} 储位 · 实例 ${stats.nInst.toLocaleString()} · ` +
    `三角面 ≈ ${(stats.triTotal / 1e4).toFixed(0)} 万 · 就绪 ${stats.seconds.toFixed(1)}s<br>` +
    `<span style="color:#7fd1a0">★ 第三代：参数化低模 + 贴图开孔（穿模白名单）</span>` +
    `<br><span style="color:#79838f">地坪 ${core.SITE.length}×${core.SITE.width} mm（真比例 1:1）</span>`;

  core.setView("all", 0);
  core.animate();
  core.resize();
  addEventListener("resize", () => core.resize());

  /* 七项交互 + DIY 特写模式 + 物料库面板 */
  const diy = createDiy(core);
  const materials = createMaterials(core, diy);
  installUI(core, diy, materials);
  window.__diy = diy;
  window.__materials = materials;
  /* 📚 识图物料库：第一幕全构件浏览 → 点击进第二幕识图工作台 */
  document.getElementById("btnStudyLib").addEventListener("click", () => diy.showLibrary());
  document.getElementById("goLib").addEventListener("click", () => diy.showLibrary());   // 左上角固定入口
  wireUndoKeys();          // ★ 全场景 Ctrl+Z 撤销 / Ctrl+Shift+Z 重做
}

main().catch((e) => {
  document.getElementById("hudBody").innerHTML =
    `<span style="color:#ff7b6b">载入失败：${e.message}</span>`;
  console.error(e);
});
