/* ============================================================================
 * gen3/rules.js —— 模型规律库消费层
 * ----------------------------------------------------------------------------
 * 【单一事实源】model_rules.json 由 platform/tools/export_model_rules.py 从
 *   spec_catalog.py / beam_step.py（CAD 实测常量 + 闭合自检）导出。
 *   改规律 = 改 spec_catalog + 重跑导出器；gen3 的 JS **不再手写任何实测数字**。
 * 【运用点】core.js 装配偏移/螺栓规则 / diy.js 孔位+装配说明+吸附相位 / selfCheck。
 * ==========================================================================*/
let RULES = null;

export async function loadRules() {
  if (RULES) return RULES;
  RULES = await (await fetch("./model_rules.json?v=20261211d")).json();
  return RULES;
}

export function getRules() {
  if (!RULES) throw new Error("model_rules 未加载（loadRules 未调用）");
  return RULES;
}
