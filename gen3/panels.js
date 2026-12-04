/* ============================================================
 * 通用浮层面板系统 —— 可拖动 + 可关闭
 * ============================================================
 * 【为什么单独成文件】
 *   frame_stage.js 已近 1200 行；"面板可拖动 / 可关闭"这类**与场景无关的
 *   UI 机制**独立出来，由 esbuild 一并打进 frame_stage_app.js
 *   （产物仍是单文件 IIFE，file:// 双击可开，不破坏现有部署方式）。
 *
 * 【设计要点】
 *   ① 拖动：按住面板标题把手拖动；位置限制在视口内（不会拖出屏幕找不回来）。
 *      首次拖动时把 right/bottom 定位换算成 left/top ——
 *      因为 #panel 用 transform:translateX 做滑入动画，
 *      left/top（位置）与 transform（动画）可以共存，互不干扰。
 *   ② 关闭：× 按钮 → hide()，并回调 onClose（业务侧决定要不要复位选中态）。
 *      关闭 ≠ 销毁，面板内容保留，下次 show() 立即可用。
 *   ③ 层级：拖动时置顶（z-index 提升），避免被别的面板压住。
 *   ④ 触屏兼容：用 Pointer Events，鼠标/触摸同一套代码路径。
 */

/** 让一个元素可拖动（相对视口）。返回解除函数。 */
export function makeDraggable(panel, handle, opts = {}) {
  const onStart = opts.onStart || null;
  const onMove = opts.onMove || null;
  const onEnd = opts.onEnd || null;
  /** 拖动时把元素抬到最上层 */
  const raise = () => {
    const z = 60;
    if (parseInt(panel.style.zIndex || "0", 10) < z) panel.style.zIndex = String(z);
  };
  /** 首次拖动：把 right/bottom 定位换算成 left/top，并冻结当前视觉位置
   *  ★ 缩放面板（transform scale, origin top-right）需补偿：视觉 left = 逻辑 left − w×(s−1) */
  const normalize = () => {
    if (panel.dataset.dragNorm) return;
    const r = panel.getBoundingClientRect();
    const s = parseFloat(panel.dataset.scale || "1");
    panel.style.left = `${r.left + panel.offsetWidth * (s - 1)}px`;
    panel.style.top = `${r.top}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.dataset.dragNorm = "1";
  };
  let dragging = false, dx = 0, dy = 0;

  const down = (e) => {
    // 只响应主键；按钮上的点击不触发拖动
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target.closest("button, input, select, textarea, a")) return;
    dragging = true;
    normalize();
    const r = panel.getBoundingClientRect();
    dx = e.clientX - r.left;
    dy = e.clientY - r.top;
    panel.classList.add("dragging");
    raise();
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* 某些浏览器不支持捕获 */ }
    if (onStart) onStart(e);
    e.preventDefault();
  };
  const move = (e) => {
    if (!dragging) return;
    const w = panel.offsetWidth, h = panel.offsetHeight;
    // 限制在视口内：至少留 24px 可见，避免拖丢
    const maxX = Math.max(0, window.innerWidth - w - 8);
    const maxY = Math.max(0, window.innerHeight - h - 8);
    const x = Math.min(Math.max(-w + 60, e.clientX - dx), maxX);
    const y = Math.min(Math.max(0, e.clientY - dy), maxY);
    panel.style.left = `${x}px`;
    panel.style.top = `${y}px`;
    if (onMove) onMove(e, x, y);
  };
  const up = (e) => {
    if (!dragging) return;
    dragging = false;
    panel.classList.remove("dragging");
    try { handle.releasePointerCapture(e.pointerId); } catch (_) { /* 已释放 */ }
    if (onEnd) onEnd(e);
  };

  handle.addEventListener("pointerdown", down);
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", up);
  handle.addEventListener("pointercancel", up);
  // 标题把手不触发浏览器默认的文本选择/拖拽
  handle.style.userSelect = "none";
  handle.style.touchAction = "none";
  handle.style.cursor = "move";

  return () => {
    handle.removeEventListener("pointerdown", down);
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", up);
    handle.removeEventListener("pointercancel", up);
  };
}

/**
 * 浮层面板控制器：包住"显示/隐藏 + 关闭按钮 + 拖动"三件事。
 * @param {HTMLElement} panel  面板根元素
 * @param {object} opt
 *   opt.handle    标题把手元素（省略则用 .phead）
 *   opt.closeBtn  关闭按钮元素（省略则找 .pclose）
 *   opt.onClose   关闭时回调
 *   opt.onShow    显示时回调
 */
/** 面板缩放手柄（右下角拖动）。两种模式（2026-12-04 用户反馈）：
 *  · 默认 = 拉长面板（宽高 stretch，老行为）；
 *  · opts.scale = 整体缩放（transform: scale，面板+内容等比放大缩小——
 *    组件展板用这种，"不是仅仅拉长面板，而是整个面板和对应的内容放大缩小"） */
function makeResizable(panel, opts = {}) {
  if (panel.querySelector(".prs")) return;                 // 已有手柄
  const h = document.createElement("div");
  h.className = "prs";
  h.title = opts.scale ? "拖动 = 整个面板及内容等比放大缩小" : "拖动缩放面板";
  panel.appendChild(h);
  h.addEventListener("pointerdown", (e) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    if (opts.scale) {
      const s0 = parseFloat(panel.dataset.scale || "1");
      const mv = (ev) => {
        const s = Math.max(0.6, Math.min(2.6,
          s0 + (ev.clientX - x0) / 450 + (ev.clientY - y0) / 700));
        panel.dataset.scale = s;
        panel.style.transformOrigin = opts.origin || "top right";
        panel.style.transform = `scale(${s})`;
      };
      const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
      addEventListener("pointermove", mv);
      addEventListener("pointerup", up);
      return;
    }
    const r = panel.getBoundingClientRect();
    const w0 = r.width, h0 = panel.offsetHeight;
    const mv = (ev) => {
      const w = Math.max(200, Math.min(760, w0 + ev.clientX - x0));
      const ht = Math.max(120, Math.min(innerHeight - 40, h0 + ev.clientY - y0));
      panel.style.width = w + "px";
      panel.style.height = ht + "px";
      const body = panel.querySelector(".pbody");
      if (body) body.style.maxHeight = (ht - 40) + "px";   // body 随面板高度伸缩
    };
    const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); };
    addEventListener("pointermove", mv);
    addEventListener("pointerup", up);
  });
}

export function createFloatingPanel(panel, opt = {}) {
  makeResizable(panel, opt);
  const handle = opt.handle || panel.querySelector(".phead");
  const closeBtn = opt.closeBtn || panel.querySelector(".pclose");
  let shown = panel.classList.contains("open");

  if (handle) makeDraggable(panel, handle);
  if (closeBtn) {
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      api.hide();
      if (opt.onClose) opt.onClose();
    });
  }

  const api = {
    get shown() { return shown; },
    show() {
      panel.classList.add("open");
      shown = true;
      // 首次显示时抬到可拖动的层级
      if (!panel.style.zIndex) panel.style.zIndex = "26";
      if (opt.onShow) opt.onShow();
    },
    hide() {
      panel.classList.remove("open");
      shown = false;
    },
    toggle() { shown ? api.hide() : api.show(); },
    /** 复位到初始位置（清除拖动留下的 left/top） */
    reset() {
      delete panel.dataset.dragNorm;
      panel.style.left = "";
      panel.style.top = "";
      panel.style.right = "";
      panel.style.bottom = "";
    },
  };
  return api;
}

/**
 * 数字输入行：标签 + input，change 时回调。
 * 面板里"坐标编辑 / 长宽编辑"都用它，保证样式一致。
 * @param {string} label
 * @param {number} value
 * @param {object} opt { step, min, max, unit, onChange }
 */
export function numberRow(label, value, opt = {}) {
  const row = document.createElement("div");
  row.className = "numrow";
  const lb = document.createElement("label");
  lb.textContent = label;
  const inp = document.createElement("input");
  inp.type = "number";
  inp.value = String(Math.round(value * 100) / 100);
  if (opt.step !== undefined) inp.step = String(opt.step);
  if (opt.min !== undefined) inp.min = String(opt.min);
  if (opt.max !== undefined) inp.max = String(opt.max);
  inp.addEventListener("change", () => {
    const v = parseFloat(inp.value);
    if (!isFinite(v)) { inp.value = String(Math.round(value * 100) / 100); return; }
    if (opt.onChange) opt.onChange(v);
  });
  row.appendChild(lb);
  row.appendChild(inp);
  if (opt.unit) {
    const u = document.createElement("span");
    u.className = "unit";
    u.textContent = opt.unit;
    row.appendChild(u);
  }
  return row;
}
