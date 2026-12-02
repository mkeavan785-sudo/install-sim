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
import { drawingOf } from "./modules.js";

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
  regDec = await (await fetch("./registry_dec.json")).json();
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

/* ============================================================ 创建物料库 */
export function createMaterials(core, diy) {
  let built = false;
  const importedRoots = [];               // 已导入的物料包/托盘根
  const smallRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  smallRenderer.setSize(128, 128);

  /** 离屏渲染小样（一次一码，缓存 dataURL） */
  function thumbnail(code) {
    const scene = new THREE.Scene();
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
    return smallRenderer.domElement.toDataURL();
  }

  /* ---- 导入摆放 ---- */
  const impColor = (code) =>
    /^ZB/.test(code) ? 0x4a7fb5 : code === "LB8020" ? 0xd88a3a :
    code.startsWith("HB") ? 0x5a9e8f : /^ZP/.test(code) ? 0x8a9098 :
    /ANCHOR/.test(code) ? 0x7a8694 : /HP1002|WASHER|SPRING/.test(code) ? 0x8a929a :
    0x9aa0a8;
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

  /** 导入 n 件：大件打包堆叠 / 小件托盘网格 */
  function importItems(code, n) {
    n = Math.max(1, Math.min(999, n | 0));
    const geo = itemGeo(core, code);
    const mat = new THREE.MeshLambertMaterial({ color: impColor(code), side: THREE.DoubleSide });
    const bb = new THREE.Box3().setFromObject(new THREE.Mesh(geo));
    const sz = bb.getSize(new THREE.Vector3());
    const root = new THREE.Group();
    root.userData.importedRoot = true;

    if (BULK.has(code) && n > 1) {
      /* ---- 大件「互联网打包」：每包 5 件横排 + 黄色打包带 + 堆叠 ---- */
      const nPacks = Math.ceil(n / PACK_OF);
      const perRow = Math.min(nPacks, 6);
      /* 单件沿 X 放倒（立柱段 Z 长转 X） */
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
        /* 黄色打包带 ×2（互联网打包视觉） */
        const bandGeo = new THREE.BoxGeometry(90, packD + 20, packH + 20);
        const bandMat = new THREE.MeshLambertMaterial({ color: 0xe6c02f, transparent: true, opacity: 0.55 });
        for (const bx of [-packW / 2 + 200, packW / 2 - 200]) {
          const band = new THREE.Mesh(bandGeo, bandMat);
          band.position.set(bx, 0, 0);
          pack.add(band);
        }
        /* 包位置：一行 6 包，第二行堆叠在上 */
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
    if (!core.layers.imported) {
      core.layers.imported = new THREE.Group();
      core.layers.imported.userData.code = "imported";
      core.scene.add(core.layers.imported);
    }
    core.layers.imported.add(root);
    importedRoots.push(root);
    return root;
  }

  /** 移除导入物（属性面板「移除」） */
  function remove(root) {
    if (!root) return;
    if (core.layers.imported) core.layers.imported.remove(root);
    const i = importedRoots.indexOf(root);
    if (i >= 0) importedRoots.splice(i, 1);
  }

  /* ---- 面板 UI ---- */
  async function build() {
    if (built) return;
    await ensureRegistry();
    const R = getRules();
    const list = $("#matList");
    list.innerHTML = "";
    const counts = {};
    for (const code of CATALOG)
      counts[code] = core.instances.get(code)?.list.length || 0;
    for (const code of CATALOG) {
      const item = document.createElement("div");
      item.className = "matItem";
      const img = document.createElement("img");
      img.src = thumbnail(code);
      img.alt = code;
      item.appendChild(img);
      const mi = document.createElement("div");
      mi.className = "mi";
      mi.innerHTML = `<b>${CODE_NAME[code] || code}</b><em>编号 ${code}</em>` +
        `<span class="cnt">库内 ${counts[code].toLocaleString()} 件</span>`;
      item.appendChild(mi);
      /* 展开详情 */
      const det = document.createElement("div");
      det.className = "matDetail";
      det.style.display = "none";
      const dg = drawingOf(code);
      const holes = R.holes[code] || [];
      det.innerHTML =
        `<div class="irow"><span>外形尺寸</span><b>${
          (() => { const b2 = new THREE.Box3().setFromObject(new THREE.Mesh(itemGeo(core, code)));
            const s2 = b2.getSize(new THREE.Vector3());
            return `${s2.x.toFixed(0)} × ${s2.y.toFixed(0)} × ${s2.z.toFixed(0)} mm`; })()}</b></div>` +
        (holes.length ? `<div class="irow"><span>已验证孔位</span><b>${holes.length} 组</b></div>` : "") +
        (R.mating[code] ? `<div class="pnote">装配：${R.mating[code]}</div>` : "") +
        (dg ? `<img src="./drawings/${dg}" alt="图纸">` : `<div class="pnote">（无图纸渲染档）</div>`) +
        `<div class="matImport">` +
        `<button class="diyv" title="进入 DIY 特写（可分解修缮，虚拟样本）">🔧 DIY</button>` +
        `<input type="number" value="1" min="1" max="999" title="导入数量">` +
        `<button class="imp">导入场景</button>` +
        `<button class="grab" draggable="true" title="拖到场景中放一件（单件）">✋ 拖拽</button></div>`;
      item.appendChild(det);
      item.addEventListener("click", (e) => {
        if (e.target.tagName === "BUTTON" || e.target.tagName === "INPUT") return;
        det.style.display = det.style.display === "none" ? "block" : "none";
      });
      det.querySelector(".diyv").addEventListener("click", (e) => {
        e.stopPropagation();
        if (diy) { close(); diy.enter(code, -1); }     // -1 = 虚拟样本
      });
      det.querySelector(".imp").addEventListener("click", (e) => {
        e.stopPropagation();
        const n = parseInt(det.querySelector("input").value) || 1;
        importItems(code, n);
        det.querySelector("input").value = 1;
      });
      /* HTML5 拖拽：把手 → 场景落点放单件 */
      det.querySelector(".grab").addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", "import:" + code);
        e.dataTransfer.effectAllowed = "copy";
      });
      list.appendChild(item);
    }
    built = true;
  }

  function open() { $("#matPanel").classList.add("open"); build(); }
  function close() { $("#matPanel").classList.remove("open"); }
  $("#btnMat").addEventListener("click", () =>
    $("#matPanel").classList.contains("open") ? close() : open());
  $("#matClose").addEventListener("click", close);

  /* 场景画布接受拖放：落点 = 地面拾取点 */
  core.renderer.domElement.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes("text/plain")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; }
  });
  core.renderer.domElement.addEventListener("drop", (e) => {
    const d = e.dataTransfer.getData("text/plain");
    if (!d.startsWith("import:")) return;
    e.preventDefault();
    const code = d.slice(7);
    /* 落点 = 射线与地坪交点 */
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
      if (!core.layers.imported) {
        core.layers.imported = new THREE.Group();
        core.scene.add(core.layers.imported);
      }
      core.layers.imported.add(root);
      importedRoots.push(root);
    } else {
      importItems(code, 1);
    }
  });

  return { open, close, importItems, remove,
    get importedRoots() { return importedRoots; } };
}
