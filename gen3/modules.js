/* ============================================================================
 * gen3/modules.js —— DIY「模型修正模式」分解定义（2026-12-02 用户需求）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「我们可以把横梁理解成两个挂片和一根柱子（梁体），三个模块，挂片再分解，
 *     可以再解开出来开孔位置和挂齿等7个模块。……出现类似三维软件建模的控制键，
 *     我们手动修缮模型，手动移动该模型的结构，甚至可以出现实时的结构尺寸和距离，
 *     方便对照图纸修改，连孔位都是可调的，如果贴图和布尔的孔不方便执行，
 *     那么我们可以使用圆的黑色球体示意开孔位置，以及和其他边缘的距离等等参数。」
 *
 * 【原则】
 *   · 模块 = 「我对该零件的当前理解」的参数化近似盒（用户可在 DIY 中手动移动修缮，
 *     按「✓ 确认修正」后经 localStorage 持久，且只有确认过的才算数）；
 *   · 尺寸数字标注出处（官方零件图 / spec_catalog），用户对照图纸修；
 *   · 孔位 = 黑色球体（可拖动），实时显示到板边缘距离。
 * ==========================================================================*/

/** 每码分解模块定义。局部系 = registry 网格局部系。
 *  size=[X,Y,Z]（mm），pos=模块中心（相对零件局部原点）。
 *  type: "solid"（实体模块）| "holes"（孔位组：渲染为黑色球体，可拖动调位置） */
export function decompDefs(code) {
  if (code === "LB8020") {
    /* 横梁 = 三个模块（用户原话：两挂片 + 一根梁体）。
     * registry 梁网格局部系：X=梁长(1998)，Y=片深，Z=高(80)。
     * 挂片跨骑在两端（孔位面 x=端面±30），背靠背成对 —— 尺寸出自 LP0101_L001 零件图：
     * 面A 65(片深)×205(高)×3.25(厚)，R-19/R-20 定案。 */
    return [
      { id: "beam", name: "梁体 LB8007（单面 C 抱合梁）", color: 0xd88a3a, type: "solid",
        size: [1900, 54, 80], pos: [0, 0, 0],
        note: "官方 LB8020_syA4_H：80单面抱合梁 49W×80H×1.5t×(L−8)；上下钩爪即挂齿" },
      { id: "tabL", name: "挂片 L（跨骑左端）", color: 0x3d9dbf, type: "solid",
        size: [65, 41.01, 205], pos: [-952, 0, 42],
        note: "面A 65×205×3.25（LP0101_L001 图）；背靠背成对之一，钩爪跨腿勾柱" },
      { id: "tabR", name: "挂片 R（跨骑右端）", color: 0x3d9dbf, type: "solid",
        size: [65, 41.01, 205], pos: [952, 0, 42],
        note: "镜像件 LP0101_R001；钩爪指向本榀片中心" },
    ];
  }
  if (code === "LP0101") {
    /* 挂片再分解 = 7 模块（用户原话：开孔位置和挂齿等7个模块）。
     * registry 局部系（R-19/R-20）：X=排向(41.01 宽) / Y=高(205) / Z=片深(厚 3.25+折臂)。
     * 中心 = 几何中心；孔心面B x=+3.75（hole_x 24.25 − 20.5）。 */
    const ty = [23.981, 98.943, 173.942];      // 齿中心线（=Ø11 孔中心线，★与孔共线）
    return [
      { id: "plate", name: "① 背板 41.01×205×3.25", color: 0x3d9dbf, type: "solid",
        size: [41.01, 205, 3.25], pos: [0, 0, 0],
        note: "面B（贴立柱前面板）；板厚 3.25 沿片深（R-20 实测 X∈[28.4,31.6]）" },
      { id: "flange", name: "② 底部折臂 41×45（R4 外角）", color: 0x4fb286, type: "solid",
        size: [41.01, 3.25, 45], pos: [0, -103, 22],
        note: "90° 水平折臂 45 长（零件图 L 视图），托梁底" },
      { id: "tooth1", name: "③ 挂齿 1（臂 21×厚 3.8）", color: 0xc9713d, type: "solid",
        size: [21, 12, 3.8], pos: [12, ty[0] - 102.5, 12],
        note: "齿厚★3.8、臂长★21（A-A 剖）、钩口 0.9±1/R10/R5" },
      { id: "tooth2", name: "④ 挂齿 2（臂 21×厚 3.8）", color: 0xc9713d, type: "solid",
        size: [21, 12, 3.8], pos: [12, ty[1] - 102.5, 12],
        note: "中心线与 Ø11 孔共线（★）" },
      { id: "tooth3", name: "⑤ 挂齿 3（臂 21×厚 3.8）", color: 0xc9713d, type: "solid",
        size: [21, 12, 3.8], pos: [12, ty[2] - 102.5, 12],
        note: "穿过立柱水滴槽钩挂（相位差 5.44）" },
      { id: "holes", name: "⑥ Φ11 螺栓孔组（2×）", color: 0x111111, type: "holes",
        pos: [[3.75, 72 - 102.5, -3.25], [3.75, 147 - 102.5, -3.25]],
        axis: [0, 0, -1], d: 11,
        note: "★75 孔距@72/147（主视图）；孔轴沿片深（R-19 恢复）——黑球可拖动调位" },
      { id: "slot", name: "⑦ 工艺孔/槽组（Ø10+R6+10×40槽）", color: 0x111111, type: "holes",
        pos: [[-12, 188 - 102.5, -3.25], [8, 188 - 102.5, -3.25], [0, -80, -3.25]],
        axis: [0, 0, -1], d: 10,
        note: "Ø10 工艺孔×2 + R6 大圆孔 + 底部 10×40 槽（示意图）" },
    ];
  }
  /* 其它码：单模块（= CAD 实体网格本体），仍可整体修正 */
  return null;
}

/** 有分解定义的码 */
export function hasDecomp(code) {
  return code === "LB8020" || code === "LP0101";
}

/** 官方零件图映射（gen3/drawings/） */
export function drawingOf(code) {
  return {
    LB8020: "LB8020_SYA4_H.png",
    HB2002: "HB2002_SYA4_H.png", HB2002_UP: "HB2002_SYA4_H.png",
    HB2002_LAST: "HB2002_SYA4_H.png", HB2002_H: "HB2002_SYA4_H.png",
    LP0101: "LP0101_L001_SYA4_H.png",
    ZP1110: "ZP1110_SYA4_H.png",
    ZP6106: "ZP6106_SYA4_H.png",
  }[code] || null;
}

/* ============================================================ 建模理解生成器
 * 【2026-12-02 用户指正"理解太笼统，难怪建模老是错"】理解必须具体到：
 *   每个模块的实际尺寸与出处、装配链、孔位、当前建模方式、已知疑点。
 *   DIY 展板与物料库条目共用本函数（同一事实只写一遍）。 */
export function buildUnderstanding(code, R, opts = {}) {
  const L = [];
  L.push("【建模方式】" + (opts.fromCAD
    ? "CAD 实体网格（registry 全精度 = gen2 beam_step.py/build123d 产物，verify_tab_bracket 21 项验收载体）"
    : "参数化低模（spec 尺寸 + 贴图开孔/孔洞贴图）"));
  const defs = decompDefs(code);
  if (defs) {
    L.push("【分解结构】（你在 DIY 修正模式里看到并手动修缮的模块）");
    for (const d of defs) {
      if (d.type === "solid")
        L.push(`  ${d.name}：尺寸 ${d.size.join("×")}mm，中心偏移 (${d.pos.join(", ")}) —— ${d.note}`);
      else
        L.push(`  ${d.name}：${(d.pos || []).length} 处，${d.note}`);
    }
  }
  if (R.mating[code]) L.push("【装配理解】" + R.mating[code]);
  const holes = R.holes[code] || [];
  if (holes.length) {
    L.push("【已验证孔位】");
    holes.forEach((h, i) => L.push(`  #${i + 1} ${h.label}（孔轴 [${h.axis.join(",")}]）`));
  }
  const pl = R.place[code];
  if (pl) L.push("【摆位规则】" + JSON.stringify(pl));
  L.push("【疑点登记】横梁 CAD 网格的挂片跨骑方向/抱腿钩爪角度仍待人工在修正模式里核验" +
    "（用户 2026-12-02 指正'横梁还是建的有问题'）；请在反馈栏写下你看到的实际结构。");
  return L.join("\n");
}
