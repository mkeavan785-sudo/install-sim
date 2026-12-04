/* ============================================================================
 * gen3/modfix.js —— 模型修改意见通道（★ 2026-12-04 用户需求）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「建立一条通道，可以准确定位我对哪个模型进行了什么修改，可以一键导出保存，
 *    然后你在后续聊天中会优先查阅导出地址的文件，并修缮模型，
 *    我建议建一个模型修改意见文件夹在我们工作文件夹内」
 *
 * 【实现】File System Access API：
 *   · ★ 保存即直写（2026-12-04 用户定稿）：点任一「保存」按钮（弹窗纠正/反馈栏/解读框）
 *     = 自动全量落盘本地「模型修改意见」文件夹——首次保存会当场弹一次选文件夹
 *     （授权一次长期有效，句柄存 IndexedDB），之后静默直写；
 *   · 每条意见精确带 { 模型码, 拆解块, 类型, 文本, 时间 }，AI 可逐条定位修缮；
 *     "对应指向的模型" = 条目里的 模型码+拆解块（AI 据此反查 registry/建模代码）；
 *   · 落盘两个固定文件（每次整体覆盖为最新）：模型修改意见.json（机器快照）+
 *     模型修改意见.md（人话可读）；「一键导出修改意见」按钮保留为手动兜底；
 *   · 浏览器不支持/未绑定时退化为暂存本地（localStorage），绑定后任何一次保存
 *     或导出都会把暂存内容全部带出。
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

/* ★ 会话级句柄缓存（2026-12-04 加固）：idb 在部分环境会整体楔死（无头/隐私模式/
   存储被禁），句柄一旦拿到就缓存在内存——本会话后续所有保存 0 依赖 idb */
let sessionHandle = null;

/** Promise 超时竞速（超时返回 fallback，不抛错） */
function withTimeout(p, ms, fallback = null) {
  return Promise.race([
    p,
    new Promise((res) => setTimeout(() => res(fallback), ms)),
  ]);
}

/** 解析可写句柄：内存缓存 → idb 恢复（3s 超时降级）→ 需要时弹选窗。
 *  返回句柄或 null（调用方按未绑定处理）。 */
async function resolveHandle(interactive) {
  if (sessionHandle) {
    const ok = await withTimeout(ensurePermission(sessionHandle), 5000);
    return ok === null ? null : ok;
  }
  let handle = await withTimeout(getHandle(), 3000);            // idb 楔死 → 3s 视为未绑定
  if (handle) handle = await withTimeout(ensurePermission(handle), 5000);
  const canPrompt = !!(window.showDirectoryPicker && !window.__modfixSkipPrompt &&
    (!navigator.userActivation || navigator.userActivation.isActive));
  if (!handle && interactive && canPrompt) {
    try {
      handle = await window.showDirectoryPicker({ id: "gen3modfix", mode: "readwrite" });
      try { await withTimeout(setHandle(handle), 3000); }       // 持久化失败不阻断本次直写
      catch (_) { window.__modfixSkipPrompt = true; }
    } catch (e) {
      if (e && (e.name === "AbortError" || e.name === "NotAllowedError" || e.name === "SecurityError"))
        window.__modfixSkipPrompt = true;
      handle = null;
    }
  }
  if (handle) sessionHandle = handle;                           // 缓存进会话
  return handle;
}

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
  sessionHandle = handle;
  try { await withTimeout(setHandle(handle), 3000); } catch (_) {}   // 持久化失败不阻断绑定
  return handle.name;
}

/** 读取已绑定的文件夹名（未绑定返回 null） */
export async function boundFolderName() {
  if (sessionHandle) return sessionHandle.name;
  try {
    const h = await withTimeout(getHandle(), 3000);
    if (h) sessionHandle = h;
    return h ? h.name : null;
  } catch { return null; }
}

/* ---- 从 localStorage 构建精确条目（每条 = 哪个模型 + 哪块 + 什么修改） ---- */
export function buildEntries() {
  const ls = localStorage;
  const entries = [];
  const regions = {};        // code → region 修正
  const xforms = {};         // code → 文字调节累计变换（变换记录）
  const feedbacks = {};      // code → 反馈数组
  const understands = {};    // code → 理解编辑
  const templates = {};      // code → 视图解读编辑
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (!k.startsWith("gen3_")) continue;
    const v = ls.getItem(k);
    if (k.startsWith("gen3_study_region_")) {
      const rest = k.slice("gen3_study_region_".length);
      /* ★ gen3_study_region_xform_<code>_<rid> = 文字调节累计变换
         （2026-12-04 bug 修复：旧解析把 xform 键误判为拆解块纠正，
          code 变成 "xform_LB8020" 生成垃圾条目——现单独解析为「变换记录」） */
      if (rest.startsWith("xform_")) {
        const code = rest.slice("xform_".length).replace(/_[A-Z]+$/, "");
        const rid = rest.slice("xform_".length + code.length + 1);
        try {
          const o = JSON.parse(v) || {};
          const txt = ["dx", "dy", "dz"].map((a) => o[a] ? a + "=" + o[a] + "mm" : null)
            .concat(["rx", "ry", "rz"].map((a) => o[a] ? a + "=" + o[a] + "°" : null))
            .filter(Boolean).join(" ") || "（零变换）";
          (xforms[code] = xforms[code] || []).push({ region: rid, text: txt, ts: o.ts || "" });
        } catch {}
        continue;
      }
      /* gen3_study_region_<code>_<rid> = 拆解块纠正 */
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
  const codes = new Set([...Object.keys(regions), ...Object.keys(xforms), ...Object.keys(feedbacks),
    ...Object.keys(understands), ...Object.keys(templates), ...Object.keys(fixes)]);
  for (const code of codes) {
    const item = { code, entries: [] };
    for (const r of regions[code] || [])
      item.entries.push({ kind: "拆解块纠正", region: r.region, text: r.text, ts: r.ts });
    for (const x of xforms[code] || [])
      item.entries.push({ kind: "变换记录", region: x.region, text: x.text, ts: x.ts });
    for (const f of feedbacks[code] || [])
      item.entries.push({ kind: "反馈栏", text: f.text, ts: f.ts });
    if (understands[code]) item.entries.push({ kind: "理解编辑", text: understands[code] });
    if (templates[code]) item.entries.push({ kind: "视图解读", text: templates[code] });
    if (fixes[code]) item.entries.push({ kind: "已确认模型修正", ts: fixes[code].ts || "", mods: fixes[code].mods || {} });
    if (item.entries.length) entries.push(item);
  }
  return { exportedAt: new Date().toLocaleString(), models: entries };
}

/** 打包成落盘文件（json 全量快照 + 人话 md，固定文件名——每次保存整体覆盖为最新） */
function packFiles(pack) {
  const json = JSON.stringify(pack, null, 2);
  let md = `# 模型修改意见（更新于 ${pack.exportedAt}）\n\n`;
  if (!pack.models.length) md += "（当前没有任何修改意见——在识图台/弹窗/反馈栏写下后会出现在这里）\n";
  for (const m of pack.models) {
    md += `## ${m.code}\n`;
    for (const e of m.entries)
      md += `- [${e.kind}]${e.region ? " 拆解块 " + e.region : ""}${e.ts ? "（" + e.ts + "）" : ""}：` +
            (e.mods ? "修正模块：" + JSON.stringify(e.mods) : (e.text || "").replace(/\n/g, " / ")) + "\n";
    md += "\n";
  }
  return [
    { name: "模型修改意见.json", data: json },
    { name: "模型修改意见.md", data: md },
  ];
}

async function writeFiles(handle, files) {
  for (const f of files) {
    const fh = await handle.getFileHandle(f.name, { create: true });
    const w = await fh.createWritable();
    await w.write(f.data);
    await w.close();
  }
}

/** ★ 保存即直写（2026-12-04 用户定稿）：点保存意见 = 直接落盘本地文件夹。
 *  调用方先写好自己的 localStorage 键再调本函数——全量快照自动带上。
 *  interactive=true 且未绑定时当场弹一次选文件夹（保存点击=用户手势，可弹）；
 *  用户取消后本会话不再打扰（__modfixSkipPrompt）。返回 { ok, where }。 */
export async function flushToFile(interactive = true) {
  const pack = buildEntries();
  const files = packFiles(pack);
  const handle = await resolveHandle(interactive);
  if (!handle)
    return { ok: false, where: "未绑定意见文件夹（点「绑定意见文件夹」后，保存即自动直写）" };
  try {
    await writeFiles(handle, files);
    return { ok: true, where: `文件夹「${handle.name}」` };
  } catch (e) {
    return { ok: false, where: "写入失败：" + (e.message || e) + "（内容已暂存本地）" };
  }
}

/** 导出（手动兜底按钮）：绑定过 = 直写固定文件名；否则退化下载。返回 { where, n } */
export async function exportPack() {
  const pack = buildEntries();
  const files = packFiles(pack);
  const handle = await resolveHandle(true);
  if (handle) {
    await writeFiles(handle, files);
    return { where: `文件夹「${handle.name}」`, n: pack.models.length };
  }
  /* 退化：下载 */
  for (const f of files) {
    const blob = new Blob([f.data], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = f.name;
    a.click();
  }
  return { where: "浏览器下载（未绑定意见文件夹）", n: pack.models.length };
}
