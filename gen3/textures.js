/* ============================================================================
 * gen3/textures.js —— 贴图示意（★ 开孔/复杂机构的低成本画法）
 * ----------------------------------------------------------------------------
 * 【原则（用户定的）】
 *   三角孔、圆孔 → 画"完全一致的贴图示意"：三角形的黑块 / 圆的黑块。
 *   挂齿等复杂机构 → 等大小长方形 + 形状类似贴图。
 *   贴图孔位 = 穿模白名单：螺栓/挂齿允许在孔位处穿入。
 *
 * 【周期平铺】立柱孔网是 75mm 周期 ⇒ 每种贴图只画**一个周期段**（256×256），
 *   用 texture.repeat 沿高度平铺。显存几乎为零、孔永远清晰。
 * ==========================================================================*/
import * as THREE from "three";
import { DIMS } from "./spec.js";

const REPEAT = 256;   // 一个 75mm 周期段的贴图边长（px）

/** 周期段坐标换算：mm（0..75 高、0..100 宽）→ 贴图像素 */
function px(mm, scale = REPEAT / DIMS.pitch) { return mm * scale; }

/** 立柱前面板周期贴图：Φ11 圆孔黑块 ×2 + 水滴槽黑三角 ×2。
 *  v=0 对应距段底 0；孔心距段底 12；槽尖 38、槽顶 69。 */
export function columnFaceTexture() {
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = REPEAT;
  const g = cv.getContext("2d");
  g.fillStyle = "#00000000"; g.clearRect(0, 0, cv.width, cv.height);
  const cx = cv.width / 2;
  const colHalf = px(DIMS.hole_col / 2);          // 两列孔 ±30mm
  const holeR = px(DIMS.hole_d / 2);              // Φ11
  const yHole = px(DIMS.hole_phase_local);        // 距段底 12
  // 圆孔 ×2
  g.fillStyle = "#14161a";
  for (const sx of [-1, 1]) {
    g.beginPath();
    g.arc(cx + sx * colHalf, cv.height - yHole, holeR, 0, Math.PI * 2);
    g.fill();
  }
  // 水滴槽（三角）×2：上宽 12、下尖 4、长 31；画成倒三角黑块
  const yTip = px(DIMS.slot_tip_phase_local);     // 38（距段底）
  const yTop = px(DIMS.slot_tip_phase_local + DIMS.slot_len); // 69
  const wTop = px(DIMS.slot_top_w) / 2, wTip = px(DIMS.slot_tip_w) / 2;
  for (const sx of [-1, 1]) {
    const x0 = cx + sx * colHalf;
    g.beginPath();
    g.moveTo(x0 - wTop, cv.height - yTop);
    g.lineTo(x0 + wTop, cv.height - yTop);
    g.lineTo(x0 + wTip, cv.height - yTip);
    g.lineTo(x0 - wTip, cv.height - yTip);
    g.closePath(); g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** 立柱腿侧孔周期贴图：单列 Φ11 黑块（距段底 29）。窄条 64×256。 */
export function columnLegTexture() {
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 256;
  const g = cv.getContext("2d");
  g.clearRect(0, 0, cv.width, cv.height);
  const holeR = px(DIMS.hole_d / 2, 256 / DIMS.pitch);
  const y = cv.height - px(DIMS.leg_hole_phase_local, 256 / DIMS.pitch);
  g.fillStyle = "#14161a";
  g.beginPath(); g.arc(cv.width / 2, y, holeR, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** 挂片面B贴图：3 组**钩形缺口**（开口向下的 U 形钩——横梁挂齿穿过缺口嵌入
 *  立柱三角孔，结构关系表咬合链；不是圆点）+ 2 个 Φ11 孔 + R6 孔。
 *  挂片高 205，不周期平铺 → 单张贴图 128×1024。 */
export function bracketFaceTexture() {
  const b = DIMS.bracket;
  const W = 128, H = 1024;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.clearRect(0, 0, W, H);
  const sx = W / b.faceB_row, sy = H / b.h;      // px per mm
  const X = (mm) => mm * sx, Y = (mm) => H - mm * sy;
  g.fillStyle = "#14161a";
  // 3 组钩形缺口：U 形钩（开口朝下），钩宽 ≈2R、深 ≈2R（让位轮廓示意）
  for (const hy of b.hooks.ys) {
    const x0 = X(b.hole_x), y0 = Y(hy);
    const w = b.hooks.r * 2.3 * sx, d = b.hooks.r * 2.0 * sy;
    g.beginPath();
    g.moveTo(x0 - w / 2, y0);                    // 左上
    g.lineTo(x0 - w / 2, y0 + d);                // 左壁向下
    g.lineTo(x0 - w / 6, y0 + d);                // 底左
    g.lineTo(x0 - w / 6, y0 + d * 0.45);         // 内壁（钩尖）
    g.lineTo(x0 + w / 6, y0 + d * 0.45);
    g.lineTo(x0 + w / 6, y0 + d);                // 底右
    g.lineTo(x0 + w / 2, y0 + d);                // 右壁
    g.lineTo(x0 + w / 2, y0);
    g.closePath(); g.fill();
  }
  // 2 个 Φ11 螺栓孔（最顶 147 = 螺栓孔）
  for (const hy of b.hole_ys) {
    g.beginPath(); g.arc(X(b.hole_x), Y(hy), DIMS.hole_d / 2 * sx, 0, Math.PI * 2); g.fill();
  }
  // R6 孔（高 188，示意）
  g.beginPath(); g.arc(X(b.faceB_row * 0.6), Y(188), 6 * sx, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  return tex;
}

/** 梁端挂齿示意贴图：等大小长方形 + 齿形纹理（画竖条纹示意钩爪）。 */
export function beamTeethTexture() {
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 128;
  const g = cv.getContext("2d");
  g.fillStyle = "#00000000"; g.clearRect(0, 0, cv.width, cv.height);
  // 竖条纹：示意挂齿的钩爪轮廓（黑条 = 齿，透底 = 缝）
  g.fillStyle = "#20242a";
  for (let i = 0; i < 3; i++) g.fillRect(8 + i * 20, 0, 12, cv.height);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
