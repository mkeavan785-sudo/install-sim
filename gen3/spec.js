/* ============================================================================
 * gen3/spec.js —— 参数真值（★ 单一来源，移植自 platform/parts/ 全套 CAD 实测）
 * ----------------------------------------------------------------------------
 * 【第三代核心原则】
 *   ① 几何全部**前端参数化生成**（零烘焙网格）⇒ 换订单/改尺寸零成本
 *   ② 开孔/复杂机构用**贴图示意**（黑块），不做真实布尔 ⇒ 面数降 1000 倍
 *   ③ 贴图孔位 = **穿模白名单**：螺栓/挂齿等允许在孔位处穿入（孔只是示意）
 *
 * 【数据出处】全部 CAD 实测，与 platform/parts/spec_catalog.py 逐项对齐；
 *   改这里之前先读 docs/交接说明.md 的「已定案不要动的模型结构」。
 * ==========================================================================*/

export const DIMS = {
  // ---- Ω 立柱截面（upright_omega.py DIMS，图纸标注实测）----
  W: 100.0,          // 总宽（两脚外表面）
  H: 63.0,           // 总深（到翻边最高点）
  t: 2.0,            // 板厚 "2t"
  opening: 52.0,     // 两腿内面间距 ★52
  y_leg_bot: 34.0,   // 腿下端 / 斜边上端
  y_leg_top: 58.0,   // 腿上端 / 翻边根部
  y_foot_top: 25.0,  // 斜边下端 / 脚上端
  lip_run: 5.0,      // 翻边水平投影
  rib_base: 18.0,    // 加强筋底宽
  rib_top: 9.0,      // 加强筋顶宽
  rib_h: 3.5,        // 加强筋高
  // ---- 立柱孔位（周期 75，★ 距段底的相位对两张立柱段通用）----
  pitch: 75.0,       // 孔网母尺 ★75
  hole_col: 60.0,    // 两列孔中心距 ★60（离两边各 20）
  hole_d: 11.0,      // 圆孔 Φ11
  // 【★ 相位推导（自洽，勿改）】
  //   本地（段底为 0）最末圆孔中心 = bot_to_last = 12
  //   ZB4015 长 11250 = 75×150、ZB4016 长 10125 = 75×135 ⇒ 段长都是 75 整数倍
  //   ⇒ "距段底 12 + 75k" 的贴图周期平铺自动满足世界相位 z ≡ 52 (mod 75)
  //     （ZB4015 段底 z0=40：40+12=52 ✔）
  hole_phase_local: 12.0,
  slot_top_w: 12.0,  // 水滴槽顶宽
  slot_tip_w: 4.0,   // 槽底尖宽
  slot_len: 31.0,    // 槽顶→槽尖
  //   槽相位：槽尖距段底 = L − (top_to_slot 6 + slot_len 31) mod 75
  //   L=11250 ⇒ −37 mod 75 = 38 ⇒ 槽尖在 38、槽顶在 69（距段底）
  slot_tip_phase_local: 38.0,
  leg_hole_phase_local: 29.0,  // 腿侧孔距段底相位（腿孔 29 mod 75）
  leg_hole_y: 46.0,  // 腿孔在截面深度方向的位置（斜撑端板插这里）

  // ---- C 卷边斜撑截面（coarse_library._c_lip_pts）----
  brace: { h: 40.0, w: 24.0, t: 1.8, lip: 7.0 },

  // ---- 抱合梁断面（★ 2026-12-01 官方零件图纠错：LB8007 = 80「单面」抱合梁
  //      Single piece，49W×80H×1.5t×(L−8)——不是双面对抱 ⊓！
  //      双面版把「同一货格前后两根梁」错焊成了一根的断面。
  //      单面 C：腹板(壁 20..21.5) + 顶板(到 −20.5) + 底板(到 −21)
  //      + 上下钩爪(伸到 ±24.5，总宽 49 ✓)——钩爪勾进挂片缺口/立柱三角孔。
  //      常量全部 CAD 实测（beam_step.py）。开口朝 +X，实例旋转决定朝向。）----
  beam: {
    topHalfX: 20.5, topY0: 37.0, topY1: 38.5, topY2: 40.0,
    wallXOut: 21.5, wallXIn: 20.0, wallY0: -16.56, wallY1: 1.56,
    hookXA: 23.0, hookXB: 24.5,
    hookY: [-36.5, -21.64, 6.64, 21.55],   // 下钩下/下钩上/上钩下/上钩上
    botHalfX: 21.0, botY0: -40.0, botY1: -38.5,
  },

  // ---- 挂片 LP0101（★ 官方零件图定案 2026-12-01，勿改）----
  // 局部系：X=排方向、Y=高、Z=片深；面1 法向沿片深，含齿面朝 −Z（立柱正面外侧）
  bracket: {
    h: 205.0,            // 竖板高（主视图 205）
    th: 3.25,            // 板厚 ★3.25（官方图；旧"全高折边板"系误读已删）
    w: 65.0,             // 面1 宽 65（A-W 轮廓 −60..0，两端 5×5 倒角，低模省略倒角）
    chamfer: 5.0,        // 两端 5×5 倒角（存档，低模未做）
    hole_x: 24.25,       // Φ11 孔心距原点侧边 24.25（★齿厚度中心线与之共线 0.2 内）
    hole_ys: [72, 147],  // 两孔高 ★75 孔距；147 = 螺栓孔（沿片深穿立柱前面板）
    hole_d: 11.0,        // Φ11
    flange: { len: 45.0, t: 3.25, r: 4.0 },  // ★ 底部 90° 水平折臂 45（R4±1 外角→低模直角）
    //     折臂朝 +Z（离开立柱面板）——朝 −Z 会穿面板，物理不可能；
    //     （零件图 L 视图中爪形凸起与折臂同侧的读法存疑，已按物理约束定向外）
    // 3 组齿爪：齿厚 ★3.8、折臂长 ★21（A-A 剖视）、钩口 0.9±1 / R10 / R5（A旋转详图）
    //   齿厚度中心线 = Ø11 孔中心线（官方图 0.2 内）⇒ dx=0；
    //   齿高 11 ≤ 水滴槽宽 12（齿爪穿槽钩挂立柱槽尖，相位差 5.44 已闭合）；
    //   齿爪朝 −Z（伸向立柱、穿槽钩挂）= 穿模白名单
    teeth: { th: 3.8, arm: 21.0, hgt: 11.0, dx: 0.0,
             ys: [23.981, 98.943, 173.942], gap: 0.9, rBig: 10, rSmall: 5 },
  },

  // ---- 紧固件 ----
  bolt: { dia: 10.0, headAcross: 16.0, headH: 6.5, len: 29.0 },

  // ---- 颜色（沿第二代 registry 配色）----
  /* ★ 2026-12-10 行业配色（用户指令 12-11 恢复原配色）：
   *   蓝柱片 RAL5015 / 橙梁+挂片 RAL2004 / 底脚深炭灰 / 紧固件锌白 / 层板镀锌浅灰。 */
  color: {
    ZP1110: "#3f454d", ZB4015: "#2f6fb2", ZB4016: "#2f6fb2",
    ZP3181: "#2f6fb2", ZP5010: "#2f6fb2", ZP6106: "#2f6fb2",
    HB2002: "#2f6fb2", HB2002_UP: "#2f6fb2", HB2002_LAST: "#2f6fb2", HB2002_H: "#2f6fb2",
    LB8020: "#e25303", BRACKET: "#e25303", BOLT: "#b8c4cc", SHELF: "#cfd6dc",
    GB2016: "#2f6fb2", GB2110: "#2f6fb2", GB1028: "#2f6fb2",
    DB3161: "#2f6fb2", A1016301: "#e25303",
    LB8023: "#e25303", LB8024: "#e25303", LB8020A: "#e25303",
  },
};

/* ---------------------------------------------------------------- 截面点 */

/** Ω 立柱截面轮廓（移植 upright_omega.section_polygon，XY 平面、前面板 y=0）。 */
export function omegaSection(d = DIMS) {
  const t = d.t, W = d.W, H = d.H, op = d.opening;
  const xi = op / 2, xo = op / 2 + t;
  const xf = W / 2, xfi = W / 2 - t;
  const yb = d.y_leg_bot, yt = d.y_leg_top, yf = d.y_foot_top;
  const rb = d.rib_base / 2, rt = d.rib_top / 2, rh = d.rib_h;
  const run = d.lip_run, rise = H - d.y_leg_top;

  // 直线一般式交点（移植 _inter）
  function inter(l1, l2) {
    const [[x1, y1], [x2, y2]] = l1, [[x3, y3], [x4, y4]] = l2;
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    const a = x1 * y2 - y1 * x2, b = x3 * y4 - y3 * x4;
    return [(a * (x3 - x4) - (x1 - x2) * b) / den,
            (a * (y3 - y4) - (y1 - y2) * b) / den];
  }
  // 把线段 ab 沿法线平移 dist（移植 _shift）
  function shift(a, b, nx, ny, dist) {
    return [[a[0] + nx * dist, a[1] + ny * dist], [b[0] + nx * dist, b[1] + ny * dist]];
  }
  // 求线段 ab 的、指向 toward 一侧的单位法线（移植 normal_toward）
  function normalToward(a, b, toward) {
    const dx = b[0] - a[0], dy = b[1] - a[1], ln = Math.hypot(dx, dy);
    let nx = -dy / ln, ny = dx / ln;
    if ((toward[0] - a[0]) * nx + (toward[1] - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
    return [nx, ny];
  }

  const mid = [0, 20];
  // 斜边外表面：(腿外面,yb)→(脚外面,yf)，内表面向型腔平移 t
  const flareO = [[xo, yb], [xf, yf]];
  let n = normalToward(...flareO, mid);
  const flareI = shift(...flareO, n[0], n[1], t);
  const pLegFlareI = inter(flareI, [[xi, 0], [xi, 1]]);
  const pFootFlareI = inter(flareI, [[xfi, 0], [xfi, 1]]);
  // 翻边：外 (xo,yt)→(xo+run, yt+rise)
  const lipO = [[xo, yt], [xo + run, yt + rise]];
  n = normalToward(...lipO, [xi, yt]);
  const lipI = shift(...lipO, n[0], n[1], t);
  const pTipI = inter(lipI, [[0, H], [1, H]]);
  const pTipO = [pTipI[0] - n[0] * t, pTipI[1] - n[1] * t];
  const pLegLipI = inter(lipI, [[xi, 0], [xi, 1]]);
  // 加强筋斜边内表面
  const ribO = [[rt, rh], [rb, 0]];
  n = normalToward(...ribO, [0, 10]);
  const ribI = shift(...ribO, n[0], n[1], t);
  const pWebRibI = inter(ribI, [[0, t], [1, t]]);
  const pRibTopI = inter(ribI, [[0, rh + t], [1, rh + t]]);

  const mir = (p) => [-p[0], p[1]];
  const rChain = [[xo, yb], [xo, yt], pTipO, pTipI, pLegLipI, pLegFlareI,
                  pFootFlareI, [xfi, t]];
  const pts = [[-xf, 0], [-rb, 0], [-rt, rh], [rt, rh], [rb, 0], [xf, 0], [xf, yf]];
  pts.push(...rChain);
  pts.push(pWebRibI, pRibTopI, mir(pRibTopI), mir(pWebRibI));
  pts.push(...[...rChain].reverse().map(mir));
  pts.push([-xf, yf]);
  return pts;
}

/** C 卷边截面（斜撑，开口 +Y，唇朝腔内）。(X=宽24, Y=高40) */
export function cLipSection({ h = 40, w = 24, t = 1.8, lip = 7 } = DIMS.brace) {
  const p = [[0, 0], [w, 0]];
  if (lip > 0) p.push([w, lip], [w - t, lip], [w - t, t]);
  else p.push([w, t]);
  p.push([t, t], [t, h - t]);
  if (lip > 0) p.push([w - t, h - t], [w - t, h - lip], [w, h - lip]);
  p.push([w, h], [0, h]);
  return p;
}

/** 抱合梁断面（★ 单面 C——官方 LB8007「80单面抱合梁 Single piece」49W×80H×1.5t）。
 *  从 beam_step._beam_body_profile 的 CAD 实测点列取「右半 + 顶板/底板 + 壁内面闭合」。
 *  轮廓 (X=断面宽, Y=高)，开口朝 +X（实例旋转使开口抱向立柱面板）。 */
export function beamSection(b = DIMS.beam) {
  const [hy0, hy1, hy2, hy3] = b.hookY;
  const P = (x, y) => [x, y];
  return [
    // ---- 顶板外表面：左端 → 右（壁外）----
    P(-b.topHalfX, b.topY2), P(b.wallXOut, b.topY2),
    // ---- 顶板下到上钩爪（钩爪外片斜边 + 端头 + 内片）----
    P(b.wallXOut, b.topY0),
    P(b.hookXB, hy3), P(b.hookXA, hy3), P(b.hookXA, hy2), P(b.hookXB, hy2),
    P(b.wallXOut, hy2),
    // ---- 壁外表面下行（壁 20..21.5 = 1.5 厚 ✓ 官方 1.5t）----
    P(b.wallXOut, b.wallY1), P(b.wallXIn, b.wallY1),
    P(b.wallXIn, b.wallY0), P(b.wallXOut, b.wallY0),
    // ---- 壁外 → 下钩爪（同上钩爪形状）----
    P(b.wallXOut, hy1), P(b.hookXB, hy1), P(b.hookXA, hy1), P(b.hookXA, hy0),
    P(b.hookXB, hy0), P(b.wallXOut, hy0),
    // ---- 底板：内表面 → 外表面 → 跨到开口对面 ----
    P(b.botHalfX, b.botY1), P(b.botHalfX, b.botY0),
    P(-b.botHalfX, b.botY0), P(-b.botHalfX, b.botY1),
    // ---- 回到壁内表面（开口侧）上行 ----
    P(b.wallXIn, b.botY1), P(b.wallXIn, b.topY0),
    // ---- 顶板内表面回到左端，闭合（开口朝 +X）----
    P(-b.topHalfX, b.topY0),
  ];
}

/** 挂片各板盒参数（低模示意；与 parts.buildBracket 保持同一事实）。
 *  局部系：X=排方向、Y=高、Z=片深；含齿面朝 −Z。 */
export function bracketBoxes() {
  const b = DIMS.bracket;
  return {
    face1:  { x: [0, b.w], y: [0, b.h], z: [-b.th, 0] },                    // 面1（含齿含孔）
    flange: { x: [0, b.w], y: [0, b.flange.t], z: [0, b.flange.len - b.th] }, // 底部折臂 45（朝 +Z 外伸）
    teeth:  b.teeth.ys.map((ty) => ({ x: [b.hole_x + b.teeth.dx - b.teeth.th / 2,
                                          b.hole_x + b.teeth.dx + b.teeth.th / 2],
                                      y: [ty - b.teeth.hgt / 2, ty + b.teeth.hgt / 2],
                                      z: [-b.th - b.teeth.arm, -b.th] })),
  };
}
