/* ============================================================================
 * gen3/core.js —— 渲染核心（★ 无 UI：场景/数据/实例组装/图层/相机预设）
 * ----------------------------------------------------------------------------
 * 【为什么抽出来】桌面版(main.js)与手机版(mobile.js)共用同一套渲染事实，
 *   「同一事实只写一遍」—— UI 各写各的，核心只有一个。
 *
 * 【图层】按大类分组（visible 可开关）：
 *   upright  立柱段 + 底脚/对接套/垫板/顶件
 *   brace    斜撑/横撑
 *   beam     承载梁
 *   bracket  挂片
 *   fastener 螺栓/垫圈/螺母
 * ==========================================================================*/
import * as THREE from "three";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { DIMS } from "./spec.js";
import {
  buildColumn, buildBrace, buildBeamBody, buildBracket,
  buildBolt, buildWasher, buildNut, buildSimpleBox,
} from "./parts.js";
import {
  columnFaceTexture, columnLegTexture, bracketFaceTexture, beamTeethTexture,
} from "./textures.js";

const mat = (color) => new THREE.MeshLambertMaterial({ color });
const std = (map, color = 0xffffff) =>
  new THREE.MeshLambertMaterial({ color, map, transparent: true, alphaTest: 0.15 });

/** 创建渲染核心。返回 { scene, camera, renderer, controls, layers, stats, setView } */
export function createCore(container) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151b);
  scene.fog = new THREE.Fog(0x11151b, 60000, 220000);

  const camera = new THREE.PerspectiveCamera(45, 1, 10, 500000);
  camera.up.set(0, 0, 1);                       // ★ Z-up（warehouse 坐标系）

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  /* ★ 相机/target 必须有初值：position=(0,0,0) 与 target 重合时
     OrbitControls.update() 计算球坐标会出现 0/0 ⇒ NaN（黑屏根因） */
  camera.position.set(40000, -55000, 30000);
  controls.target.set(37800, 6700, 9000);
  controls.update();

  scene.add(new THREE.HemisphereLight(0xcfd8e6, 0x30363f, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(30000, -40000, 50000);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9fb6d8, 0.35);
  fill.position.set(-40000, 30000, 20000);
  scene.add(fill);

  // 地面参考网格
  {
    const grid = new THREE.Group();
    const g1 = new THREE.GridHelper(120000, 1200, 0x2a323c, 0x1c2229);
    const g2 = new THREE.GridHelper(120000, 12, 0x3a4652, 0x3a4652);
    for (const g of [g1, g2]) { g.rotation.x = Math.PI / 2; grid.add(g); }
    grid.position.set(37800, 6700, 0);
    scene.add(grid);
  }

  /* 图层组（按大类） */
  const layers = {};
  for (const k of ["upright", "brace", "beam", "bracket", "fastener"]) {
    layers[k] = new THREE.Group();
    layers[k].visible = true;
    scene.add(layers[k]);
  }

  const geoCache = new Map();
  const braceGeoCache = new Map();

  /** 加载布局 → 组装 InstancedMesh。onProgress(pct, text) 汇报进度。 */
  async function load(onProgress = () => {}) {
    const t0 = performance.now();
    onProgress(5, "读取布局数据…");
    const wh = await (await fetch("./data.json")).json();
    const S = wh.summary, bayW = S["货格宽"];

    /* code → {list, layer} */
    const inst = new Map();
    const put = (code, layer, x, y, z, rx = 0, ry = 0, rz = 0, geoKey = null) => {
      if (!inst.has(code)) inst.set(code, { layer, list: [] });
      inst.get(code).list.push({ x, y, z, rx, ry, rz, geoKey });
    };

    onProgress(25, "解析立柱分段…");
    for (const col of wh.columns) {
      const isFront = col.id.endsWith("-F");
      const rz = isFront ? 180 : 0;              // 面板朝排外
      for (const st of col.stack) {
        if (st.code === "ZB4015" || st.code === "ZB4016")
          put(st.code, "upright", col.x, col.y, st.z0, 0, 0, rz, "col" + (st.z1 - st.z0));
        else
          put(st.code, "upright", col.x, col.y, (st.z0 + st.z1) / 2);
      }
    }

    onProgress(45, "解析斜撑链…");
    const braceCode = (L) =>
      L === 1394 ? "HB2002" : L === 1465 ? "HB2002_UP" : L === 1363 ? "HB2002_LAST" : "HB2002_H";
    for (const br of wh.braces) put(braceCode(br.L), "brace", br.x, br.y, br.z, br.deg, 0, 90);

    onProgress(60, "解析横梁与挂片…");
    for (const b of wh.beams) {
      const cx = b.x + bayW / 2;                 // warehouse 梁 x = 榀片 x
      /* ★ 单面 C 开口必须抱向立柱面板：
         front 梁（柱面板 y=col.y，柱体朝 −Y）⇒ 梁腹板在面板外侧(y>)，开口 −Y
           ⇒ ry=180（绕长轴 X 的竖直翻转？否——绕 Y 翻 Z，高不变 ✔）
         back 梁 ⇒ 开口 +Y ⇒ ry=0
         （不能用 rx=180：会把顶板加强筋翻到底部——断面上下不对称） */
      put("LB8020", "beam", cx, b.y, b.z_top, 0, b.side === "front" ? 180 : 0, 0);
      const front = b.side === "front";
      const sY = front ? 1 : -1;
      const zk = b.z_top + 42;                   // 最顶孔 = 梁高中心 +42
      for (const px of [b.x + 30, b.x + bayW - 30]) {
        put("LP0101", "bracket", px, b.y, zk, front ? -90 : 90, 0, front ? 180 : 0);
        put("BOLT", "fastener", 0, 0, 0);        // 占位防 undefined（下面覆盖）
        inst.get("BOLT").list.pop();
        put("BOLT", "fastener", px, b.y + sY * 6, zk, front ? -90 : 90, 0, 0);
        put("WASHER", "fastener", px, b.y + sY * 4, zk, front ? -90 : 90, 0, 0);
        put("NUT", "fastener", px, b.y - sY * 3, zk, front ? -90 : 90, 0, 0);
      }
    }

    onProgress(80, "生成参数化几何…");
    const dummy = new THREE.Object3D();
    const euler = new THREE.Euler();
    let triTotal = 0, nInst = 0;
    for (const [code, { layer, list }] of inst) {
      let geo, mats;
      if (code === "ZB4015" || code === "ZB4016") {
        const L = list[0].geoKey ? +list[0].geoKey.slice(3) : 0;
        const k = "col" + L;
        if (!geoCache.has(k)) geoCache.set(k, buildColumn(L));
        geo = geoCache.get(k);
        const faceTex = columnFaceTexture(), legTex = columnLegTexture();
        faceTex.repeat.set(1, L / DIMS.pitch);
        legTex.repeat.set(1, L / DIMS.pitch);
        mats = [mat(DIMS.color[code]), std(faceTex), std(legTex)];
      } else if (code.startsWith("HB2002")) {
        const L = { HB2002: 1444, HB2002_UP: 1515, HB2002_LAST: 1413, HB2002_H: 1308 }[code];
        if (!braceGeoCache.has(code)) braceGeoCache.set(code, buildBrace(L));
        geo = braceGeoCache.get(code);
        mats = [mat(DIMS.color[code])];
      } else if (code === "LB8020") {
        geo = buildBeamBody(1998);
        // ★ 单面 C 断面（官方"80单面抱合梁"）：上下钩爪即挂齿，单材质
        mats = [mat(DIMS.color.LB8020)];
      } else if (code === "LP0101") {
        geo = buildBracket(); mats = [mat(DIMS.color.BRACKET), std(bracketFaceTexture())];
      } else if (code === "BOLT") { geo = buildBolt(); mats = [mat(DIMS.color.BOLT)]; }
      else if (code === "WASHER") { geo = buildWasher(); mats = [mat(DIMS.color.BOLT)]; }
      else if (code === "NUT") { geo = buildNut(); mats = [mat(DIMS.color.BOLT)]; }
      else { geo = buildSimpleBox(code); mats = [mat(DIMS.color[code] || "#8a9098")]; }

      const im = new THREE.InstancedMesh(geo, mats, list.length);
      list.forEach((it, i) => {
        dummy.position.set(it.x, it.y, it.z);
        euler.set(it.rx * Math.PI / 180, it.ry * Math.PI / 180, it.rz * Math.PI / 180);
        dummy.setRotationFromEuler(euler);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.userData.code = code;
      layers[layer].add(im);
      triTotal += (geo.groups.reduce((s, g) => s + g.count, 0) / 3) * list.length;
      nInst += list.length;
    }

    onProgress(100, "就绪");
    const stats = {
      order: wh.project, summary: S, nInst, triTotal,
      seconds: (performance.now() - t0) / 1000,
      perCode: [...inst.entries()].map(([code, v]) => ({ code, layer: v.layer, n: v.list.length })),
    };
    return stats;
  }

  /* 相机视图预设（warehouse 坐标系；第一榀在 x 0..2100） */
  const VIEWS = {
    all:    { pos: [40000, -55000, 30000], tgt: [37800, 6700, 9000] },
    frame:  { pos: [1050, 9000, 16000],    tgt: [1050, 675, 9000] },
    node:   { pos: [1050, 4200, 1000],     tgt: [1050, 1350, 780] },
    top:    { pos: [37800, 6700, 90000],   tgt: [37800, 6700, 0] },
    close:  { pos: [300, 2400, 700],       tgt: [0, 1350, 560] },
  };
  function setView(name, dur = 600) {
    const v = VIEWS[name];
    if (!v) return;
    const p1 = new THREE.Vector3(...v.pos), t1 = new THREE.Vector3(...v.tgt);
    if (!dur || dur <= 0) {                       // ★ dur=0 直接落位（除零→NaN 防御）
      camera.position.copy(p1);
      controls.target.copy(t1);
      controls.update();
      return;
    }
    const p0 = camera.position.clone(), t0 = controls.target.clone();
    const start = performance.now();
    (function step() {
      const k = Math.min(1, (performance.now() - start) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      camera.position.lerpVectors(p0, p1, e);
      controls.target.lerpVectors(t0, t1, e);
      controls.update();
      if (k < 1) requestAnimationFrame(step);
    })();
  }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }

  return { scene, camera, renderer, controls, layers, load, setView, resize, animate, VIEWS };
}
