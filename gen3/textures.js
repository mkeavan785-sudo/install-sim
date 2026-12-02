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

/** 挂片面1贴图（★ 官方零件图定案 2026-12-01 重画，旧"U 形钩"已废）：
 *  3 组齿爪缺口轮廓（A旋转详图：钩口 0.9±1、R10/R5 —— 低模示意为带圆角的爪形黑块，
 *    内挖 0.9 细缝示意钩口）+ Ø11 螺栓孔×2（@72/147，★75）+ Ø10 工艺孔（顶下 17→y188）
 *  + 大圆工艺孔（中部 y≈117，内含 S 形齿爪投影示意）+ 底部 10×40 长圆槽（5 离底）。
 *  面1 高 205 不周期平铺 → 单张贴图 128×1024；孔位 = 穿模白名单。 */
export function bracketFaceTexture() {
  const b = DIMS.bracket;
  const W = 128, H = 1024;
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  g.clearRect(0, 0, W, H);
  const sx = W / b.w, sy = H / b.h;              // px per mm（X/Y 各自换算，两轴比例不同）
  const X = (mm) => mm * sx, Y = (mm) => H - mm * sy;
  g.fillStyle = "#14161a";
  // 3 组齿爪让位区：圆角黑块（宽 ≈ 水滴槽 12、高 ≈ 齿盒+钩部余量），
  // 中心在齿厚度中心线（=孔中心线 hole_x）；内挖 0.9 细缝示意钩口
  for (const ty of b.teeth.ys) {
    const cx = X(b.hole_x + b.teeth.dx), cy = Y(ty);
    const w = 12 * sx, hgt = (b.teeth.hgt + 5) * sy;
    g.beginPath();
    if (g.roundRect) g.roundRect(cx - w / 2, cy - hgt / 2, w, hgt, 4 * sx);
    else g.rect(cx - w / 2, cy - hgt / 2, w, hgt);
    g.fill();
    // 钩口 0.9：细亮缝（底色横线，示意爪尖与板面之间的嵌缝）
    g.fillStyle = "#2a2e34";                     // 近底色，弱化即可
    g.fillRect(cx - w / 2 + 2, cy - 0.45 * b.teeth.gap * sy, w - 4, Math.max(1, 0.9 * sy));
    g.fillStyle = "#14161a";
  }
  // 2 个 Φ11 螺栓孔（@72/147，最顶 147 = 螺栓孔）
  for (const hy of b.hole_ys) {
    g.beginPath(); g.arc(X(b.hole_x), Y(hy), b.hole_d / 2 * sx, 0, Math.PI * 2); g.fill();
  }
  // Ø10 工艺孔（顶下 17 → y=188）
  g.beginPath(); g.arc(X(b.hole_x), Y(188), 5 * sx, 0, Math.PI * 2); g.fill();
  // 大圆工艺孔（中部 y≈117）+ S 形齿爪投影示意（A-A 剖切区域）
  g.beginPath(); g.arc(X(b.hole_x), Y(117), 18 * sx, 0, Math.PI * 2);
  g.lineWidth = 2; g.strokeStyle = "#14161a"; g.stroke();
  // 底部 10×40 长圆槽（离底 5）
  const sx0 = X(b.hole_x), y0 = Y(45), y1 = Y(5);
  g.beginPath();
  if (g.roundRect) g.roundRect(sx0 - 5 * sx, y0, 10 * sx, y1 - y0, 5 * sx);
  else g.rect(sx0 - 5 * sx, y0, 10 * sx, y1 - y0);
  g.fill();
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

/** 螺纹贴图（2026-12-02 用户指令：巧妙用贴图避开螺旋牙型面数爆炸）。
 *  斜条纹 ≈ 螺旋牙型外观；repeat = 周向圈数 × 轴向圈数（按螺距 P）。
 *  出处：GB/T 5783 全螺纹螺栓外观；真牙型留待高模轮次（fastener_gb.py 同一简化决策）。 */
export function threadTexture(color = "#c8cdd3", dark = "#33383e") {
  /* 【2026-12-02 用户指正"螺栓建模有问题"】旧版对比弱（近白底+中灰线被光照洗掉）。
   *  新版：牙顶亮带 + 牙底深槽双线，60° 走向 ≈ 螺旋升角观感；线宽 3px 间距 9px = 细密牙型。 */
  const cv = document.createElement("canvas");
  cv.width = 64; cv.height = 64;
  const g = cv.getContext("2d");
  g.fillStyle = color; g.fillRect(0, 0, 64, 64);
  for (let y = -64; y < 132; y += 9) {
    g.strokeStyle = dark; g.lineWidth = 4;                 // 牙底（深槽）
    g.beginPath(); g.moveTo(-8, y); g.lineTo(72, y + 22); g.stroke();
    g.strokeStyle = "#eef1f4"; g.lineWidth = 1.5;          // 牙顶（高光）
    g.beginPath(); g.moveTo(-8, y - 3); g.lineTo(72, y + 19); g.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

/** 端盖孔洞贴图（2026-12-02 用户思路延伸：贴图避面数的极致用法）——
 *  圆柱端盖上画"中心黑圆"= 通孔错觉，面数零成本（真实通孔只在 DIY 全精度需要）。
 *  CylinderGeometry 端盖 UV = 单位圆内接于 UV [0,1]²，黑圆半径 = holeD/outerD × 0.5。 */
export function capHoleTexture(outerD, holeD, color = "#9aa2ab", dark = "#0a0c0e") {
  /* 【2026-12-02 强化对比】孔 = 纯黑 + 内壁渐变（深→灰，模拟孔内壁反光），
   *  外缘倒角双环（暗+亮），远看是"真孔"近看有立体感。 */
  const cv = document.createElement("canvas");
  cv.width = 128; cv.height = 128;
  const g = cv.getContext("2d");
  g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  const r = (holeD / outerD) * 64;
  /* 孔内壁：径向渐变（上亮下暗 = 孔内反光） */
  const grad = g.createRadialGradient(64, 64 - r * 0.4, r * 0.1, 64, 64, r);
  grad.addColorStop(0, "#3d444c");
  grad.addColorStop(0.5, "#1a1e23");
  grad.addColorStop(1, "#0a0c0e");
  g.fillStyle = grad;
  g.beginPath(); g.arc(64, 64, r, 0, Math.PI * 2); g.fill();
  /* 孔口倒角双环 */
  g.strokeStyle = "#565d64"; g.lineWidth = 2.5;
  g.beginPath(); g.arc(64, 64, r + 1.5, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = "#d3d8dd"; g.lineWidth = 1.5;
  g.beginPath(); g.arc(64, 64, r + 3.5, 0, Math.PI * 2); g.stroke();
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 8;
  return tex;
}
