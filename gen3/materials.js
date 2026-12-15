/* ============================================================================
 * gen3/materials.js —— 物料库面板（2026-12-02 用户需求）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「我们把物料的全部模型展示截图或特写小样，放到右侧，配上名字和编号，
 *    右击展开还能看到详细数据、图纸，还能拖动导入到场景中，可以选择拖动为
 *    单结构件或输入数量，配对应的物料箱导入，如果是立柱等大的结构，
 *    按互联网打包方式，堆叠打包物料包，导入场景。」
 *
 * 【实现】
 *   · 小样：registry 减面网格离屏渲染 128×128（一次生成缓存）；
 *   · 条目：小样 + 名称 + 编号 + 全库数量；点击展开 = 详细数据（外形尺寸/孔位/
 *     装配说明）+ 图纸缩略 + 导入行（数量输入 / 单件拖拽把手）；
 *   · 导入：小件 = 托盘 + 网格堆放；立柱/梁/斜撑等大件 = 「互联网打包」——
 *     每包 5 件横排 + 黄色打包带 + 包皮盒，多包堆叠第二层；
 *   · 导入物 = 独立 Group 挂 layers.imported（pickAt 自动拾取），可选中、
 *     右键拖动移位、属性面板移除；HTML5 拖拽 = 落点即放一件。
 * ==========================================================================*/
import * as THREE from "three";
import { CODE_NAME } from "./core.js";
import { getRules } from "./rules.js";
import { drawingOf, buildUnderstanding } from "./modules.js";

const $ = (s) => document.querySelector(s);

/** 物料目录（展示顺序 = 施工上架顺序） */
const CATALOG = [
  "ZP5010", "ZP1110", "ZP3181", "ZB4015", "ZB4016", "ZP6106",
  "HB2002", "HB2002_UP", "HB2002_LAST", "HB2002_H", "LB8020",
  "ANCHOR_M16", "HP1002",
  "BOLT", "BOLT_L", "BOLT_M12", "WASHER", "WASHER_M12", "SPRING_W10", "NUT", "NUT_M12",
];

/** 大件 = 打包堆叠（立柱段/梁/斜撑）；其余 = 托盘小件 */
const BULK = new Set(["ZB4015", "ZB4016", "LB8020", "HB2002", "HB2002_UP", "HB2002_LAST", "HB2002_H"]);
const PACK_OF = 5;                      // 每包件数（打包带捆扎）

/* ---- registry 减面网格（小样渲染 + 导入几何） ---- */
let regDec = null;
const geoCache = new Map();
async function ensureRegistry() {
  if (regDec) return;
  regDec = await (await fetch("./registry_dec.json?v=20261211d")).json();
}
function decodeRegistry(entry) {
  const bin = window.atob(entry.P64);
  const n = bin.length / 4;
  const pv = new Int32Array(n);
  for (let i = 0; i < n; i++)
    pv[i] = (bin.charCodeAt(i*4) | bin.charCodeAt(i*4+1) << 8 |
             bin.charCodeAt(i*4+2) << 16 | bin.charCodeAt(i*4+3) << 24);
  const q = entry.quant || 0.1;
  const P = new Float32Array(n);
  for (let i = 0; i < n; i++) P[i] = pv[i] * q;
  const fb = window.atob(entry.F64);
  const fn = fb.length / 4;
  /* ★ 索引必须 UNSIGNED（Int32 → drawElements gl.INT 非法 → 静默不画） */
  const fv = new Uint32Array(fn);
  for (let i = 0; i < fn; i++)
    fv[i] = (fb.charCodeAt(i*4) | fb.charCodeAt(i*4+1) << 8 |
             fb.charCodeAt(i*4+2) << 16 | fb.charCodeAt(i*4+3) << 24);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(P, 3));
  g.setIndex(new THREE.BufferAttribute(fv, 1));
  g.computeVertexNormals();
  return g;
}
/** ★ core 由 createMaterials 传入（模块作用域拿不到实例） */
function itemGeo(core, code) {
  if (regDec && regDec[code]) {
    if (!geoCache.has(code)) geoCache.set(code, decodeRegistry(regDec[code]));
    return geoCache.get(code);
  }
  return core.buildCodeGeo(code, 0).geo;
}

/** 家族信息（model_rules.fastener.family）—— 标记/标准/备注展示 */
let FAMILY = null;
function famOf(code) { return (FAMILY || []).find((f) => f.code === code) || null; }

/* ============================================================ 创建物料库 */
/* ============================================================ 分类目录 */
const CATS = [
  { id: "struct", name: "立柱系统", codes: ["ZP5010", "ZP1110", "ZP3181", "ZB4015", "ZB4016", "ZP6106"] },
  { id: "beam", name: "梁与挂片", codes: ["LB8020", "LP0101"] },
  { id: "brace", name: "支撑", codes: ["HB2002", "HB2002_UP", "HB2002_LAST", "HB2002_H"] },
  /* 紧固件三大类（2026-12-02 用户知识库：GB 国标 + DIN 全款） */
  { id: "fbolt", name: "螺栓", codes: ["BOLT", "BOLT_L", "BOLT_H", "HX70", "HX70F", "HX70P",
      "FLANGE_B", "CARRIAGE", "ANCHOR_L", "ANCHOR_M16", "STUD", "U_BOLT", "EYE_BOLT", "TBOLT", "WING_B"] },
  { id: "fnut", name: "螺母", codes: ["NUT", "NUT1_M10", "NUT2_M12", "NUT_THIN", "NUT_NYLON",
      "NUT_SLOT", "NUT_CAP", "NUT_ROUND", "NUT_WELD", "NUT_T", "NUT_WING", "NUT_SQ", "NUT_M12"] },
  { id: "fwash", name: "垫圈", codes: ["WASHER", "WASHER_M12", "SPRING_W10", "SPRING_L",
      "WASHER_TOOTH", "WASHER_STOP", "WASHER_DISC", "HP1002"] },
];

/** 家族信息（model_rules.fastener.family）—— 标记/标准/备注展示 */
/* ============================================================ 创建物料库 */
export function createMaterials(core, diy) {
  let built = false;
  const importedRoots = [];               // 已导入的物料包/托盘根
  const smallRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  smallRenderer.setSize(128, 128);

  /** 离屏渲染小样（一次一码，缓存 dataURL；深色底 = 白色小件看得清） */
  const thumbCache = new Map();
  function thumbnail(code) {
    if (thumbCache.has(code)) return thumbCache.get(code);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a2027);
    const cam = new THREE.PerspectiveCamera(40, 1, 1, 100000);
    scene.add(new THREE.HemisphereLight(0xe8f0f8, 0x5a636e, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(3000, -4000, 5000);
    scene.add(sun);
    const g = itemGeo(core, code);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xc9d2da, side: THREE.DoubleSide }));
    scene.add(m);
    const bb = new THREE.Box3().setFromObject(m);
    const c = bb.getCenter(new THREE.Vector3());
    const r = bb.getSize(new THREE.Vector3()).length() / 2;
    const d = (r / Math.tan(40 * Math.PI / 180 / 2)) * 1.25;
    cam.position.set(c.x + d * 0.7, c.y - d * 0.7, c.z + d * 0.5);
    cam.up.set(0, 0, 1);
    cam.lookAt(c);
    smallRenderer.render(scene, cam);
    const url = smallRenderer.domElement.toDataURL();
    thumbCache.set(code, url);
    return url;
  }

  /* ---- 导入摆放 ---- */
  const impColor = (code) =>
    /^ZB/.test(code) ? 0x4a7fb5 : code === "LB8020" ? 0xd88a3a :
    code.startsWith("HB") ? 0x5a9e8f : /^ZP/.test(code) ? 0x8a9098 :
    /ANCHOR/.test(code) ? 0x7a8694 : /HP1002|WASHER|SPRING/.test(code) ? 0x8a929a :
    /NUT/.test(code) ? 0x99a1a9 : 0x9aa0a8;
  let stageXCursor = null;               // 摆放游标（沿场地后缘排布）

  function nextStageSpot(width) {
    const S = core.SITE;
    if (stageXCursor === null) stageXCursor = S.cx - 12000;
    const x = stageXCursor;
    stageXCursor += width + 600;
    if (stageXCursor > S.cx + 14000) { stageXCursor = S.cx - 12000; }
    const y = S.cy + S.width / 2 - 1800;
    return { x, y };
  }

  /* ---- 虚影轮廓 + 文字标签（2026-12-02 用户需求：导入物找不到 →
   *    虚影轮廓示意摆放位置和大小 + 名牌 + 导入即自动飞过去） ---- */
  function labelSprite(text) {
    const cv = document.createElement("canvas");
    cv.width = 512; cv.height = 128;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "rgba(10,14,18,.82)";
    ctx.roundRect ? (ctx.beginPath(), ctx.roundRect(4, 20, 504, 88, 14), ctx.fill())
                  : ctx.fillRect(4, 20, 504, 88);
    ctx.font = 'bold 52px "Microsoft YaHei",sans-serif';
    ctx.fillStyle = "#ffd76a";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 64);
    const tex = new THREE.CanvasTexture(cv);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    return sp;
  }

  function addGhostOutline(root, code, n) {
    /* 每个实体 mesh 加亮黄棱线（虚影轮廓：远看即可辨认位置与大小） */
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xffd76a, transparent: true, opacity: 0.85 });
    const bb = new THREE.Box3().setFromObject(root);
    const size = bb.getSize(new THREE.Vector3());
    root.traverse((o) => {
      if (o.isMesh && o.userData.imported) {
        const e = new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry, 20), edgeMat);
        o.add(e);                                   // 跟随子件变换（放倒/堆叠）
      }
    });
    /* 地面虚线框（摆放占位） */
    const gw = Math.max(size.x, 800) + 300, gd = Math.max(size.y, 800) + 300;
    const gpt = [
      new THREE.Vector3(-gw / 2, -gd / 2, 2), new THREE.Vector3(gw / 2, -gd / 2, 2),
      new THREE.Vector3(gw / 2, gd / 2, 2), new THREE.Vector3(-gw / 2, gd / 2, 2),
      new THREE.Vector3(-gw / 2, -gd / 2, 2)];
    const gl = new THREE.Line(new THREE.BufferGeometry().setFromPoints(gpt),
      new THREE.LineDashedMaterial({ color: 0xffd76a, dashSize: 180, gapSize: 120, transparent: true, opacity: 0.8 }));
    gl.computeLineDistances();
    root.add(gl);
    /* 名牌（码 × 数量），悬在包顶 */
    const sp = labelSprite(`${CODE_NAME[code] || code} ×${n}（${code}）`);
    const w = Math.min(Math.max(size.x * 0.45, 1200), 3000);   // 名牌收敛：过大遮屏
    sp.scale.set(w, w / 4, 1);
    sp.position.set(0, 0, size.z + 500);
    root.add(sp);
    root.userData.ghostOutline = gl;
  }

  /** 定位：飞过去 + 轮廓脉冲 2 次 */
  function locate(root) {
    const bb = new THREE.Box3().setFromObject(root);
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const r = Math.max(size.length() / 2, 400);
    const d = (r / Math.tan((core.camera.fov * Math.PI / 180) / 2)) * 1.4;
    const dir = core.camera.position.clone().sub(core.controls.target).normalize();
    core.flyTo(c.clone().add(dir.multiplyScalar(d)), c, 600);
    /* 脉冲：名牌/轮廓闪两下 */
    let t = 0;
    const iv = setInterval(() => {
      t++;
      root.traverse((o) => {
        if (o.isLineSegments || o.isLine)
          o.material.opacity = (t % 2 === 1) ? 0.15 : 0.85;
        if (o.isSprite) o.material.opacity = (t % 2 === 1) ? 0.2 : 1;
      });
      if (t >= 4) { clearInterval(iv); }
    }, 350);
  }

  /** 导入 n 件：大件打包堆叠 / 小件托盘网格；完成后自动定位 + toast */
  function importItems(code, n, opts = {}) {
    n = Math.max(1, Math.min(999, n | 0));
    const geo = itemGeo(core, code);
    const mat = new THREE.MeshLambertMaterial({ color: impColor(code), side: THREE.DoubleSide });
    const bb = new THREE.Box3().setFromObject(new THREE.Mesh(geo));
    const sz = bb.getSize(new THREE.Vector3());
    const root = new THREE.Group();
    root.userData.importedRoot = true;
    root.userData.codeName = `${CODE_NAME[code] || code} ×${n}`;

    if (BULK.has(code) && n > 1) {
      /* ---- 大件「互联网打包」：每包 5 件横排 + 黄色打包带 + 堆叠 ---- */
      const nPacks = Math.ceil(n / PACK_OF);
      const perRow = Math.min(nPacks, 6);
      const itemLen = sz.z, itemH = sz.x, itemW = sz.y;
      const pitch = itemLen + 80;
      for (let pk = 0; pk < nPacks; pk++) {
        const pack = new THREE.Group();
        const cnt = Math.min(PACK_OF, n - pk * PACK_OF);
        for (let i = 0; i < cnt; i++) {
          const mesh = new THREE.Mesh(geo, mat);
          mesh.rotation.z = Math.PI / 2;                    // 放倒
          mesh.position.set((i - (cnt - 1) / 2) * pitch, 0, 0);
          mesh.userData.imported = { root, code };
          pack.add(mesh);
        }
        const packW = cnt * pitch, packD = itemH + 100, packH = itemW + 100;
        const bandGeo = new THREE.BoxGeometry(90, packD + 20, packH + 20);
        const bandMat = new THREE.MeshLambertMaterial({ color: 0xe6c02f, transparent: true, opacity: 0.55 });
        for (const bx of [-packW / 2 + 200, packW / 2 - 200]) {
          const band = new THREE.Mesh(bandGeo, bandMat);
          band.position.set(bx, 0, 0);
          pack.add(band);
        }
        const row = Math.floor(pk / perRow), col = pk % perRow;
        pack.position.set((col - (Math.min(nPacks, perRow) - 1) / 2) * (packW + 400), row * (packH + 80), 0);
        root.add(pack);
      }
    } else {
      /* ---- 小件：托盘 + 网格堆放 ---- */
      const pallet = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(sz.x, 400) + 150, Math.max(sz.y, 400) + 150, 60),
        new THREE.MeshLambertMaterial({ color: 0x7a6a52 }));
      pallet.position.z = 30;
      root.add(pallet);
      const per = Math.min(n, 12);
      for (let i = 0; i < n; i++) {
        const mesh = new THREE.Mesh(geo, mat);
        const col = i % 4, row = Math.floor((i % per) / 4), lay = Math.floor(i / per);
        mesh.position.set((col - 1.5) * (sz.x + 60), (row - 1) * (sz.y + 60), 60 + lay * (sz.z + 40));
        mesh.userData.imported = { root, code };
        root.add(mesh);
      }
    }
    const spot = nextStageSpot(6000);
    root.position.set(spot.x, spot.y, 40);
    addGhostOutline(root, code, n);
    if (!core.layers.imported) {
      core.layers.imported = new THREE.Group();
      core.layers.imported.userData.code = "imported";
      core.scene.add(core.layers.imported);
    }
    core.layers.imported.add(root);
    importedRoots.push(root);
    if (!opts.silent) {
      locate(root);
      toast(`已导入 ${CODE_NAME[code] || code} ×${n} → 场地后缘暂存区（黄框虚影处，已定位）`);
      refreshImportedTab();
    }
    return root;
  }

  /** 移除导入物（属性面板「移除」/ 已导入清单） */
  function remove(root) {
    if (!root) return;
    if (core.layers.imported) core.layers.imported.remove(root);
    const i = importedRoots.indexOf(root);
    if (i >= 0) importedRoots.splice(i, 1);
    refreshImportedTab();
  }

  /* ---- toast 提示（导入反馈） ---- */
  let toastTimer = null;
  function toast(text) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 4500);
  }

  /* ---- 面板 UI ---- */
  const CAT_NAMES = { struct: "立柱系统", beam: "梁与挂片", brace: "支撑", fx: "紧固件" };
  async function build() {
    if (built) return;
    await ensureRegistry();
    const R = getRules();
    FAMILY = R.fastener?.family || [];
    const list = $("#matList");
    list.innerHTML = "";
    for (const cat of CATS) {
      const head = document.createElement("div");
      head.className = "matCat";
      head.textContent = CAT_NAMES[cat.id];
      head.dataset.cat = cat.id;
      list.appendChild(head);
      for (const code of cat.codes) {
        const item = document.createElement("div");
        item.className = "matItem";
        item.dataset.code = code;
        item.dataset.cat = cat.id;
        item.dataset.name = CODE_NAME[code] || code;
        const img = document.createElement("img");
        img.src = thumbnail(code);
        img.alt = code;
        item.appendChild(img);
        const mi = document.createElement("div");
        mi.className = "mi";
        const cnt = core.instances.get(code)?.list.length || 0;
        const fam = famOf(code);
        mi.innerHTML = `<b>${CODE_NAME[code] || code}</b>` +
          `<em class="codebadge">${code}</em>` +
          `<span class="cnt">库内 ${cnt.toLocaleString()} 件</span>` +
          (fam ? `<span class="mark">${fam.mark}</span>` : "");
        item.appendChild(mi);
        const chev = document.createElement("span");
        chev.className = "chev"; chev.textContent = "▾";
        item.appendChild(chev);
        /* 展开详情（平滑） */
        const det = document.createElement("div");
        det.className = "matDetail";
        const dg = drawingOf(code);
        const holes = R.holes[code] || [];
        /* 理解与反馈（与 DIY 展板共享 localStorage） */
        const und = buildUnderstanding(code, R, { fromCAD: !!(regDec && regDec[code]) });
        const fbK = "gen3_diy_feedback_" + code;
        let fbs = [];
        try { fbs = JSON.parse(localStorage.getItem(fbK)) || []; } catch {}
        const b2 = new THREE.Box3().setFromObject(new THREE.Mesh(itemGeo(core, code)));
        const s2 = b2.getSize(new THREE.Vector3());
        det.innerHTML =
          `<div class="irow"><span>外形尺寸</span><b>${s2.x.toFixed(0)} × ${s2.y.toFixed(0)} × ${s2.z.toFixed(0)} mm</b></div>` +
          (holes.length ? `<div class="irow"><span>已验证孔位</span><b>${holes.length} 组</b></div>` : "") +
          (fam ? `<div class="irow"><span>标准</span><b>${fam.std}</b></div>` +
                 `<div class="irow"><span>标记写法</span><b>${fam.mark}</b></div>` +
                 `<div class="pnote">${fam.note}</div>` : "") +
          (R.mating[code] ? `<div class="pnote">${R.mating[code]}</div>` : "") +
          (dg ? `<img class="dwg" src="./drawings/${dg}" alt="图纸">` : `<div class="pnote">（无图纸渲染档）</div>`) +
          `<div class="matImport">` +
          `<button class="stp" data-d="-1">−</button>` +
          `<input type="number" value="1" min="1" max="999" title="导入数量（件）">` +
          `<button class="stp" data-d="1">+</button>` +
          `<button class="imp">导入场景</button></div>` +
          `<div class="matImport2">` +
          `<button class="grab" draggable="true" title="按住拖到 3D 场景里松手，即放一件">✋ 拖拽单件入场景</button>` +
          `<button class="diyv" title="进入 DIY 特写（可分解修缮）">🔧 DIY 特写</button></div>` +
          /* 【2026-12-02 用户需求】理解和反馈在物料库每个构件下也有一份
             （与 DIY 展板共享 localStorage，同一事实只写一遍） */
          `<details class="undfb"><summary>🧠 AI 建模理解 / 我的反馈</summary>` +
          `<div class="psec">AI 理解（具体到模块尺寸出处，可编辑纠正）</div>` +
          `<textarea class="undTa" style="min-height:120px">${und.replace(/</g, "&lt;")}</textarea>` +
          `<div style="display:flex;gap:4px;margin:4px 0">` +
          `<button class="usave holebtn" style="flex:1">保存理解</button>` +
          `<button class="ureset holebtn" style="flex:1">还原 AI 版</button></div>` +
          `<div class="psec">反馈（持久，刷新不消除）</div>` +
          `<textarea class="fbTa" placeholder="写你对这个构件结构的纠正……"></textarea>` +
          `<button class="fbadd holebtn" style="width:100%;margin-top:4px">追加反馈</button>` +
          `<div class="fbList2">${fbs.map((f2) =>
            `<div class="fbrow"><span class="fbts">${f2.ts}</span><div class="fbtxt">${f2.text.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div></div>`).join("") || '<div class="pnote">（暂无）</div>'}</div>` +
          `</details>`;
        item.appendChild(det);
        item.addEventListener("click", (e) => {
          if (e.target.tagName === "BUTTON" || e.target.tagName === "INPUT") return;
          const open = det.classList.toggle("open");
          item.classList.toggle("exp", open);
          chev.textContent = open ? "▴" : "▾";
        });
        det.querySelectorAll(".stp").forEach((b) => {
          b.addEventListener("click", (e) => {
            e.stopPropagation();
            const inp = det.querySelector("input");
            inp.value = Math.max(1, Math.min(999, (parseInt(inp.value) || 1) + (+b.dataset.d)));
          });
        });
        det.querySelector(".imp").addEventListener("click", (e) => {
          e.stopPropagation();
          importItems(code, parseInt(det.querySelector("input").value) || 1);
        });
        det.querySelector(".diyv").addEventListener("click", (e) => {
          e.stopPropagation();
          if (diy) { close(); diy.enter(code, -1); }     // -1 = 虚拟样本
        });
        /* 理解/反馈接线（共享 DIY 的 localStorage 键） */
        const ukK = "gen3_diy_understand_" + code;
        det.querySelector(".usave").addEventListener("click", () => {
          localStorage.setItem(ukK, det.querySelector(".undTa").value);
          det.querySelector(".usave").textContent = "✓ 已保存";
        });
        det.querySelector(".ureset").addEventListener("click", () => {
          localStorage.removeItem(ukK);
          det.querySelector(".undTa").value = und;
        });
        det.querySelector(".fbadd").addEventListener("click", () => {
          const ta = det.querySelector(".fbTa");
          const text = ta.value.trim();
          if (!text) return;
          fbs.push({ ts: new Date().toLocaleString(), text });
          localStorage.setItem(fbK, JSON.stringify(fbs));
          ta.value = "";
          det.querySelector(".fbList2").innerHTML = fbs.map((f2) =>
            `<div class="fbrow"><span class="fbts">${f2.ts}</span><div class="fbtxt">${f2.text.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div></div>`).join("");
        });
        det.querySelector(".grab").addEventListener("dragstart", (e) => {
          e.dataTransfer.setData("text/plain", "import:" + code);
          e.dataTransfer.effectAllowed = "copy";
        });
        list.appendChild(item);
      }
    }
    /* 已导入清单 tab */
    const impTab = document.createElement("div");
    impTab.id = "matImported";
    impTab.style.display = "none";
    list.appendChild(impTab);
    built = true;
  }

  /* ---- 已导入清单（定位/删除） ---- */
  function refreshImportedTab() {
    const box = $("#matImported");
    if (!box) return;
    box.innerHTML = importedRoots.length
      ? importedRoots.map((r, i) =>
          `<div class="impRow"><b>${r.userData.codeName || "物料"}</b>
            <button class="holebtn" data-loc="${i}">定位</button>
            <button class="holebtn" data-del="${i}">删除</button></div>`).join("")
      : '<div class="pnote">（尚未导入任何物料 —— 在「全部/分类」里点「导入场景」或拖拽）</div>';
    box.querySelectorAll("[data-loc]").forEach((b) => {
      b.addEventListener("click", () => locate(importedRoots[+b.dataset.loc]));
    });
    box.querySelectorAll("[data-del]").forEach((b) => {
      b.addEventListener("click", () => remove(importedRoots[+b.dataset.del]));
    });
  }

  function setFilter(f, tab) {
    const list = $("#matList");
    list.querySelectorAll(".matItem").forEach((it) => {
      const okTab = tab === "all" || tab === "imported" || it.dataset.cat === tab;
      const q = (tab === "imported") ? "" : f.trim();
      const okQ = !q || it.dataset.name.includes(q) || it.dataset.code.toLowerCase().includes(q.toLowerCase());
      it.style.display = okTab && okQ ? "" : "none";
    });
    list.querySelectorAll(".matCat").forEach((h) => {
      h.style.display = tab === "all" || tab === "imported" ? "" :
        (h.dataset.cat === tab ? "" : "none");
    });
    const imp = $("#matImported");
    if (imp) imp.style.display = tab === "imported" ? "block" : "none";
  }

  function open() {
    $("#matPanel").classList.add("open");
    build().then(() => refreshImportedTab());
  }
  function close() { $("#matPanel").classList.remove("open"); }
  $("#btnMat").addEventListener("click", () =>
    $("#matPanel").classList.contains("open") ? close() : open());
  $("#matClose").addEventListener("click", close);
  /* 搜索 + 分类 tab */
  $("#matSearch").addEventListener("input", (e) => {
    const active = document.querySelector("#matTabs button.on");
    setFilter(e.target.value, active ? active.dataset.tab : "all");
  });
  document.querySelectorAll("#matTabs button").forEach((b) => {
    b.addEventListener("click", () => {
      document.querySelectorAll("#matTabs button").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
      setFilter($("#matSearch").value, b.dataset.tab);
    });
  });

  /* 场景画布接受拖放：落点 = 地面拾取点（拖入的单件也带虚影轮廓） */
  core.renderer.domElement.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes("text/plain")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
  });
  core.renderer.domElement.addEventListener("drop", (e) => {
    const d = e.dataTransfer.getData("text/plain");
    if (!d.startsWith("import:")) return;
    e.preventDefault();
    const code = d.slice(7);
    const r = core.renderer.domElement.getBoundingClientRect();
    const nd = new THREE.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(nd, core.camera);
    const p = new THREE.Vector3();
    const slab = core.slabMesh();
    if (slab && ray.ray.intersectPlane(
        new THREE.Plane(new THREE.Vector3(0, 0, 1), -slab.position.z), p)) {
      const geo = itemGeo(core, code);
      const mat = new THREE.MeshLambertMaterial({ color: impColor(code), side: THREE.DoubleSide });
      const root = new THREE.Group();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.imported = { root, code };
      root.add(mesh);
      root.userData.importedRoot = true;
      root.position.set(p.x, p.y, 40);
      addGhostOutline(root, code, 1);
      root.userData.codeName = CODE_NAME[code] || code;
      if (!core.layers.imported) {
        core.layers.imported = new THREE.Group();
        core.scene.add(core.layers.imported);
      }
      core.layers.imported.add(root);
      importedRoots.push(root);
      refreshImportedTab();
      toast(`已放 1 件 ${CODE_NAME[code] || code} 到落点（黄框虚影处）`);
    } else {
      importItems(code, 1);
    }
  });

  return { open, close, importItems, remove, locate,
    get importedRoots() { return importedRoots; } };
}
