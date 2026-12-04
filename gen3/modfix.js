/* ============================================================================
 * gen3/modfix.js —— 模型修改意见通道（★ 2026-12-04 用户需求）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「建立一条通道，可以准确定位我对哪个模型进行了什么修改，可以一键导出保存，
 *    然后你在后续聊天中会优先查阅导出地址的文件，并修缮模型，
 *    我建议建一个模型修改意见文件夹在我们工作文件夹内」
 *
 * 【实现】File System Access API：
 *   · 「绑定意见文件夹」= showDirectoryPicker 选一次（选到 工作目录/模型修改意见/），
 *     句柄存 IndexedDB —— 之后每次导出不再弹窗，一键直写该文件夹；
 *   · 「一键导出修改意见」= 把全部反馈按 条目 精确落盘，每条都带
 *     { 模型码, 拆解块, 类型, 文本, 时间 }，AI 可逐条定位修缮；
 *   · 落盘两个文件：模型修改意见.json（机器全量快照）+ 模型修改意见_<时间戳>.md（人话可读）；
 *   · 浏览器不支持/未绑定时退化为下载（用户手动放进文件夹）。
 * ==========================================================================*/

const DB_NAME = "gen3_modfix", STORE = "handles", KEY = "dir";

/* ---- IndexedDB：持久化文件夹句柄（授权一次长期有效） ---- */
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const rq = indexedDB.open(DB_NAME, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
    rq.onsuccess = () => {
      const tx = rq.result.transaction(STORE, mode);
      const out = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(out && "result" in out ? out.result : out);
      tx.onerror = () => reject(tx.error);
    };
    rq.onerror = () => reject(rq.error);
  });
}
const getHandle = () => idb("readonly", (s) => s.get(KEY));
const setHandle = (h) => idb("readwrite", (s) => { s.put(h, KEY); });

/** 确保句柄有读写权限（需要用户手势；返回 null = 未绑定/被拒） */
async function ensurePermission(handle) {
  if (!handle) return null;
  const q = await handle.queryPermission({ mode: "readwrite" });
  if (q === "granted") return handle;
  const r = await handle.requestPermission({ mode: "readwrite" });
  return r === "granted" ? handle : null;
}

/** 绑定意见文件夹（按钮手势内调用）。返回文件夹名或 null。 */
export async function pickFolder() {
  if (!window.showDirectoryPicker) throw new Error("此浏览器不支持直写文件夹（请用 Chrome/Edge），将退化为下载模式");
  const handle = await window.showDirectoryPicker({ id: "gen3modfix", mode: "readwrite" });
  await setHandle(handle);
  return handle.name;
}

/** 读取已绑定的文件夹名（未绑定返回 null） */
export async function boundFolderName() {
  try {
    const h = await getHandle();
    return h ? h.name : null;
  } catch { return null; }
}

/* ---- 从 localStorage 构建精确条目（每条 = 哪个模型 + 哪块 + 什么修改） ---- */
export function buildEntries() {
  const ls = localStorage;
  const entries = [];
  const regions = {};        // code → region 修正
  const feedbacks = {};      // code → 反馈数组
  const understands = {};    // code → 理解编辑
  const templates = {};      // code → 视图解读编辑
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (!k.startsWith("gen3_")) continue;
    const v = ls.getItem(k);
    if (k.startsWith("gen3_study_region_")) {
      /* gen3_study_region_<code>_<rid> = 拆解块纠正 */
      const rest = k.slice("gen3_study_region_".length);
      const code = rest.replace(/_[A-Z]+$/, "");
      const rid = rest.slice(code.length + 1);
      let text = v, ts = "";
      try { const o = JSON.parse(v); text = o.text; ts = o.ts || ""; } catch {}
      regions[code] = regions[code] || [];
      regions[code].push({ region: rid, text, ts });
    } else if (k.startsWith("gen3_diy_feedback_")) {
      const code = k.slice("gen3_diy_feedback_".length);
      try { feedbacks[code] = JSON.parse(v) || []; } catch {}
    } else if (k.startsWith("gen3_diy_understand_")) {
      understands[k.slice("gen3_diy_understand_".length)] = v;
    } else if (k.startsWith("gen3_study_")) {
      templates[k.slice("gen3_study_".length)] = v;
    }
  }
  let fixes = {};
  try { fixes = JSON.parse(ls.getItem("gen3_diy_fixes_v1")) || {}; } catch {}
  /* 汇成条目（按码归组） */
  const codes = new Set([...Object.keys(regions), ...Object.keys(feedbacks),
    ...Object.keys(understands), ...Object.keys(templates), ...Object.keys(fixes)]);
  for (const code of codes) {
    const item = { code, entries: [] };
    for (const r of regions[code] || [])
      item.entries.push({ kind: "拆解块纠正", region: r.region, text: r.text, ts: r.ts });
    for (const f of feedbacks[code] || [])
      item.entries.push({ kind: "反馈栏", text: f.text, ts: f.ts });
    if (understands[code]) item.entries.push({ kind: "理解编辑", text: understands[code] });
    if (templates[code]) item.entries.push({ kind: "视图解读", text: templates[code] });
    if (fixes[code]) item.entries.push({ kind: "已确认模型修正", ts: fixes[code].ts || "", mods: fixes[code].mods || {} });
    if (item.entries.length) entries.push(item);
  }
  return { exportedAt: new Date().toLocaleString(), models: entries };
}

/** 导出：绑定过文件夹 = 直写；否则退化为下载。返回 { where, json, md } */
export async function exportPack() {
  const pack = buildEntries();
  const json = JSON.stringify(pack, null, 2);
  const stamp = new Date().toISOString().slice(0, 16).replace(/[T:]/g, "_");
  /* 人话版 md：按模型归组逐条列 */
  let md = `# 模型修改意见（导出于 ${pack.exportedAt}）\n\n`;
  if (!pack.models.length) md += "（当前没有任何修改意见——在识图台/弹窗/反馈栏写下后会出现在这里）\n";
  for (const m of pack.models) {
    md += `## ${m.code}\n`;
    for (const e of m.entries)
      md += `- [${e.kind}]${e.region ? " 拆解块 " + e.region : ""}${e.ts ? "（" + e.ts + "）" : ""}：` +
            (e.mods ? "修正模块：" + JSON.stringify(e.mods) : (e.text || "").replace(/\n/g, " / ")) + "\n";
    md += "\n";
  }
  const files = [
    { name: "模型修改意见.json", data: json },
    { name: `模型修改意见_${stamp}.md`, data: md },
  ];
  const handle = await getHandle();
  if (handle && await ensurePermission(handle)) {
    for (const f of files) {
      const fh = await handle.getFileHandle(f.name, { create: true });
      const w = await fh.createWritable();
      await w.write(f.data);
      await w.close();
    }
    return { where: `文件夹「${handle.name}」`, json, md, n: pack.models.length };
  }
  /* 退化：下载 */
  for (const f of files) {
    const blob = new Blob([f.data], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    a.click();
  }
  return { where: "浏览器下载（未绑定意见文件夹——请点「绑定意见文件夹」后重新导出）", json, md, n: pack.models.length };
}
