/* ============================================================================
 * gen3/lib.js —— 识图物料库 · 第一幕「全部构件浏览」（2026-12-03 用户需求重写）
 * ----------------------------------------------------------------------------
 * 【需求原话】
 *   「重新写 DIY 模块，它变成了物料库，配所有模型、三视图模型，对应的三视图
 *    图纸，对应的建模 AI 理解逻辑，对应的安装 AI 理解，预留我可以编辑的文本框。
 *    进入该面板第一幕是模型物料全浏览配名称，无详细内容，点击可打开，
 *    全幕切换到该物料组件的三视图、图纸等模块。」
 *
 * 【设计】
 *   · 第一幕 = #libHome 全屏网格：全部构件小样 + 名称 + 编号（无详细内容）；
 *     小样 = DIY 全精度/CAD 网格离屏渲染（共享 1 个 WebGLRenderer，逐帧出图）；
 *   · 点击卡片 → 第二幕（既有 DIY 详情：三视口 + 识图台 + 装配/理解/反馈）；
 *   · 本模块只管第一幕；第二幕 = diy.enter() + study.refresh()（已有）。
 * ==========================================================================*/
import * as THREE from "three";
import { CODE_NAME } from "./core.js";

const $ = (s) => document.querySelector(s);

/** 物料目录（与 materials.js CATALOG 同序 = 施工上架顺序） */
export const LIB_CODES = [
  "ZP5010", "ZP1110", "ZP3181", "ZB4015", "ZB4016", "ZP6106",
  "HB2002", "HB2002_UP", "HB2002_LAST", "HB2002_H", "LB8020",
  "ANCHOR_M16", "HP1002",
  "BOLT", "BOLT_L", "BOLT_M12", "WASHER", "WASHER_M12", "SPRING_W10", "NUT", "NUT_M12",
];

export function createLibrary(api) {
  /* api = { enterFromLib(code), getGeoFor(code), getCount(code) } */
  let built = false;
  let R = null;                                   // 共享离屏渲染器
  let scene = null, cam = null;
  let dec = null;                                 // registry_dec（小样用轻量网格）
  const decGeoCache = new Map();
  const THUMB_W = 120, THUMB_H = 84;              // ★ 软渲染下小尺寸出图快 ~4×，CSS 放大

  /** 小样几何：优先 registry_dec（轻量·秒开），不在 dec 的码退回主几何 */
  function decodeDec(entry) {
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
  function getThumbGeo(code) {
    if (dec && dec[code]) {
      if (!decGeoCache.has(code)) decGeoCache.set(code, decodeDec(dec[code]));
      return decGeoCache.get(code);
    }
    return api.getGeoFor(code);                   // 参数化件走主几何
  }

  function ensureRenderer() {
    if (R) return;
    R = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    R.setSize(THUMB_W, THUMB_H);
    R.setClearColor(0x0d1117);
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xcfd8e3, 0x2a2f36, 1.05));
    const dl = new THREE.DirectionalLight(0xffffff, 1.6);
    dl.position.set(1, -1.4, 1.6);
    scene.add(dl);
    cam = new THREE.PerspectiveCamera(38, THUMB_W / THUMB_H, 1, 1e5);
    cam.up.set(0, 0, 1);
  }

  /** 离屏渲染单个小样（ISO 方向，bbox 取景居中） */
  function renderThumb(code) {
    const geo = getThumbGeo(code);
    if (!geo) return null;
    ensureRenderer();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      color: 0xd88a3a, side: THREE.DoubleSide,
    }));
    scene.add(mesh);
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3()).length();
    mesh.position.set(-c.x, -c.y, -c.z);          // 居中到原点
    const dir = new THREE.Vector3(0.8, -1, 0.62).normalize();
    cam.position.copy(dir.multiplyScalar(Math.max(size * 1.5, 260)));
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    R.render(scene, cam);
    const url = R.domElement.toDataURL("image/png");
    scene.remove(mesh);
    return url;
  }

  /** 打开第一幕（diy.showLibrary 已切 class） */
  async function openHome() {
    if (built) return;
    built = true;
    const grid = $("#libGrid");
    grid.innerHTML = "";
    try {
      /* ★ 小样用轻量 registry_dec（秒级）——全精度 registry.json 首次拉取 ~30s，
       *   只留给第二幕 enter()（CAD 特写必须全精度） */
      if (!dec) dec = await (await fetch("./registry_dec.json?v=20261211d")).json();
      for (const code of LIB_CODES) {
        const card = document.createElement("div");
        card.className = "libCard";
        card.dataset.code = code;
        const n = api.getCount(code);
        card.innerHTML =
          `<div class="libThumb"><img alt="${code}" loading="lazy"></div>` +
          `<div class="libName">${(CODE_NAME[code] || code).replace(/</g, "&lt;")}</div>` +
          `<div class="libCode">${code}${n ? " · 全库 " + n.toLocaleString() + " 件" : ""}</div>`;
        card.addEventListener("click", () => api.enterFromLib(code));
        grid.appendChild(card);
      }
      /* 小样逐个渲染（每帧一张，避免阻塞） */
      let i = 0;
      (function step() {
        const cards = grid.querySelectorAll(".libCard");
        if (i >= cards.length) return;
        const code = cards[i].dataset.code;
        const url = renderThumb(code);
        const img = cards[i].querySelector("img");
        if (url) img.src = url;
        else { cards[i].querySelector(".libThumb").textContent = "（无样）"; }
        i++;
        setTimeout(step, 16);
      })();
    } catch (err) {
      grid.innerHTML = '<div class="pnote" style="padding:24px;color:#ff7b6b">物料库初始化失败：' +
        String(err && err.message || err).replace(/</g, "&lt;") + "</div>";
      built = false;
    }
  }

  return { openHome };
}
