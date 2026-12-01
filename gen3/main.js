/* ============================================================================
 * gen3/main.js —— 桌面大屏版入口（★ core.js 薄壳，不再自带几何实现）
 * ----------------------------------------------------------------------------
 * 【2026-12-01 教训兑现】此前 main.js 自带一份几何实现（双面⊓旧梁），
 *   core.js（手机版用）改对了而桌面版没跟上 → "同一事实写了两遍"再次翻车。
 *   ⇒ 现在桌面版与手机版共用 core.js，本文件只剩 UI 与调试接口。
 * ==========================================================================*/
import { createCore } from "./core.js";

const hud = document.querySelector("#hud");

async function main() {
  const t0 = performance.now();
  const core = createCore(document.getElementById("gl"));
  window.__core = core;

  /* 调试接口（兼容旧测试脚本） */
  window.__setcam = (px, py, pz, tx, ty, tz) => {
    core.camera.position.set(px, py, pz);
    core.controls.target.set(tx, ty, tz);
    core.controls.update();
  };
  window.__setview = (name, dur) => core.setView(name, dur);

  hud.textContent = "加载布局数据…";
  const stats = await core.load((pct, text) => {
    hud.textContent = `${text} ${pct}%`;
  });

  const S = stats.summary;
  hud.innerHTML =
    `订单 ${stats.order} · ${S["储位"]} 储位 · 实例 ${stats.nInst.toLocaleString()} · ` +
    `三角面 ≈ ${(stats.triTotal / 1e4).toFixed(0)} 万 · 就绪 ${stats.seconds.toFixed(1)}s<br>` +
    `<span style="color:#7fd1a0">★ 第三代：参数化低模 + 贴图开孔（穿模白名单）</span>`;

  core.setView("all", 0);
  core.animate();
  core.resize();
  addEventListener("resize", () => core.resize());
}

main().catch((e) => {
  hud.innerHTML = `<span style="color:#ff7b6b">载入失败：${e.message}</span>`;
  console.error(e);
});
