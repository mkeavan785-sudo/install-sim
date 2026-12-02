/* ============================================================================
 * gen3/core.js —— 渲染核心（场景/数据/实例组装/图层/相机/地坪/拾取/高亮）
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
 *
 * 【2026-12-02 UI/操作设计移植（开发日志七项改造 → gen3）】
 *   ② 滚轮 zoomSpeed 2.4 + zoomToCursor（朝鼠标缩放）+ minDistance 20（贴得近小件）
 *   ③ 右键让给业务（选轴心/移件）→ mouseButtons.RIGHT=-1，平移改中键
 *   ⑥ 真比例地坪：内容包围盒 + 3m 施工余量，5m 网格 + 工地黄线双边界 + 四角角标
 *      + 长宽尺寸标注（可改长宽/90°旋转/颜色 —— rebuildSite）
 *   通用飞行 flyTo(pos,tgt,dur)：单击构件 420ms 拉近等 UI 共用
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

/** 零件码 → 中文名（详情面板用；与 BOM/识别表口径一致） */
export const CODE_NAME = {
  ZP1110: "立柱底脚", ZB4015: "立柱下节", ZB4016: "立柱上节",
  ZP3181: "对接外套", ZP5010: "垫板", ZP6106: "柱顶件",
  HB2002: "斜撑", HB2002_UP: "斜撑(上段)", HB2002_LAST: "斜撑(末段)", HB2002_H: "横撑",
  LB8020: "承载横梁(LB8007抱合梁)", LP0101: "挂片(重型)",
  BOLT: "六角螺栓 M10", WASHER: "平垫圈", NUT: "六角螺母",
};

/** 文字精灵（地坪长宽尺寸标注；移植 frame_stage.makeTextSprite） */
function makeTextSprite(text, opt = {}) {
  const cv = document.createElement("canvas");
  cv.width = 1024; cv.height = 256;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, 1024, 256);
  ctx.font = `bold ${opt.size || 110}px "Consolas","Microsoft YaHei",monospace`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = opt.color || "#ffd76a";
  ctx.fillText(text, 512, 128);
  const tex = new THREE.CanvasTexture(cv);
  tex.anisotropy = 4;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  const w = opt.width || 6000;
  sp.scale.set(w, w / 4, 1);
  return sp;
}

/** 创建渲染核心。返回 { scene, camera, renderer, controls, layers, stats, setView } */
export function createCore(container) {
  const scene = new THREE.Scene();
  /* 【2026-12-02 做亮堂点】深灰实验室底 → 工地亮蓝灰天空（与 gen2 场景同色系），
     材料本色在亮背景下对比清晰、白天观感 */
  scene.background = new THREE.Color(0x9fb3c8);
  scene.fog = new THREE.Fog(0x9fb3c8, 80000, 300000);

  const camera = new THREE.PerspectiveCamera(45, 1, 10, 500000);
  camera.up.set(0, 0, 1);                       // ★ Z-up（warehouse 坐标系）

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
  /* 【滚轮灵敏度（开发日志七项-7）】默认 1.0 每格只缩 5% 太迟钝 → 2.4；
     zoomToCursor 朝鼠标位置缩放更符合直觉；minDistance 500→20，
     否则贴不到 25mm 垫圈这类小件（单击构件看细节就看不到细节）。 */
  controls.zoomSpeed = 2.4;
  controls.zoomToCursor = true;
  controls.minDistance = 20;
  controls.maxDistance = 200000;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.screenSpacePanning = true;
  /* 【右键让给业务（七项-3/5：右键=选轴心/移件）】OrbitControls 没有"禁用"取值，
     RIGHT 传 -1 时 switch 落不到 case → STATE.NONE，右键完整让给 ui.js；
     平移改中键。 */
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: -1 };
  /* ★ 相机/target 必须有初值：position=(0,0,0) 与 target 重合时
     OrbitControls.update() 计算球坐标会出现 0/0 ⇒ NaN（黑屏根因） */
  camera.position.set(40000, -55000, 30000);
  controls.target.set(37800, 6700, 9000);
  controls.update();

  /* 【2026-12-02 提亮】半球光 0.9→1.25（地面反光色调同步提亮），
     主阳光 1.1→1.4，补光 0.35→0.5，再补一盏环境底光防底面死黑 */
  scene.add(new THREE.HemisphereLight(0xe8f0f8, 0x8a95a3, 1.25));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(30000, -40000, 50000);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xcfe0f0, 0.5);
  fill.position.set(-40000, 30000, 20000);
  scene.add(fill);
  const fill2 = new THREE.DirectionalLight(0xfff2df, 0.3);
  fill2.position.set(-20000, 45000, 8000);
  scene.add(fill2);

  /* ============================================================
   * 真比例地坪（七项-6，移植 buildSite；Z-up：PlaneGeometry 天然平躺在 XY）
   * SITE 可变（属性面板改长宽/旋转/颜色后 rebuildSite 重建）。
   * 尺寸在 load() 里按内容包围盒 + 3m 施工余量确定 —— 1:1 真实比例。
   * ============================================================ */
  const SITE = { length: 100000, width: 40000, rot: 0, color: "#a8afb4", gridStep: 5000,
                 cx: 37800, cy: 6700 };
  const siteGroup = new THREE.Group();
  siteGroup.rotation.z = THREE.MathUtils.degToRad(SITE.rot);
  scene.add(siteGroup);
  let slabMesh = null;

  function buildSite() {
    while (siteGroup.children.length) siteGroup.remove(siteGroup.children[0]);
    const L = SITE.length, W = SITE.width;
    const hl = L / 2, hw = W / 2;
    // ① 混凝土地坪（颜色可改；receiveShadow 未开——用户要求无阴影）
    slabMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(L, W),
      new THREE.MeshLambertMaterial({ color: SITE.color }));
    slabMesh.userData.isGround = true;
    siteGroup.add(slabMesh);
    // ② 5m 网格（1 格 = 5m 实际尺寸）
    const gpts = [];
    for (let x = -hl; x <= hl + 1; x += SITE.gridStep) gpts.push(x, -hw, 0.5, x, hw, 0.5);
    for (let y = -hw; y <= hw + 1; y += SITE.gridStep) gpts.push(-hl, y, 0.5, hl, y, 0.5);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute("position", new THREE.Float32BufferAttribute(gpts, 3));
    siteGroup.add(new THREE.LineSegments(gg,
      new THREE.LineBasicMaterial({ color: 0x9aa2a8, transparent: true, opacity: 0.3 })));
    // ③ 场地边界：工地黄线双框（外框 + 内框 300mm）+ 四角 L 形角标（图纸惯例）
    const border = (inset, opacity) => {
      const a = hl - inset, b = hw - inset;
      const p = [new THREE.Vector3(-a, -b, 1), new THREE.Vector3(a, -b, 1),
                 new THREE.Vector3(a, b, 1), new THREE.Vector3(-a, b, 1),
                 new THREE.Vector3(-a, -b, 1)];
      siteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(p),
        new THREE.LineBasicMaterial({ color: 0xf3c518, transparent: true, opacity })));
    };
    border(0, 0.95);
    border(300, 0.55);
    const mark = 2500;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const p = [new THREE.Vector3(sx * hl, sy * (hw - mark), 1),
                 new THREE.Vector3(sx * hl, sy * hw, 1),
                 new THREE.Vector3(sx * (hl - mark), sy * hw, 1)];
      siteGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(p),
        new THREE.LineBasicMaterial({ color: 0xf3c518, transparent: true, opacity: 0.9 })));
    }
    // ④ 长宽尺寸标注
    const dimL = makeTextSprite(`${Math.round(L)} mm`, {});
    dimL.position.set(0, -hw - 1800, 1200);
    siteGroup.add(dimL);
    const dimW = makeTextSprite(`${Math.round(W)} mm`, {});
    dimW.position.set(-hl - 2200, 0, 1200);
    siteGroup.add(dimW);
  }
  buildSite();

  /* 图层组（按大类） */
  const layers = {};
  for (const k of ["upright", "brace", "beam", "bracket", "fastener"]) {
    layers[k] = new THREE.Group();
    layers[k].visible = true;
    scene.add(layers[k]);
  }

  const geoCache = new Map();
  const braceGeoCache = new Map();
  const matsCache = new Map();
  const meshes = new Map();      // code → InstancedMesh（拾取/高亮/移件共用）
  const codeBBox = new Map();    // code → 局部包围盒（实例矩阵变换后即世界包围盒）
  /* 实例总表（core 作用域）：code → { layer, list, mesh }；load() 填充，
     ui.js/mobile.js 经返回值 instances 读写实例位置与数量 */
  const instances = new Map();
  let whData = null;                           // warehouse 原始数据（load 后可用）

  /** 加载布局 → 组装 InstancedMesh。onProgress(pct, text) 汇报进度。 */

  /* ============================================================ 每码几何工厂
   * load()（整库）与 diy.js（特写）共用 —— 「同一事实只写一遍」。
   * 返回 { geo, mats }；几何/材质均按 code(+L) 缓存。 */
  function buildCodeGeo(code, L) {
    let geo, mats;
    if (code === "ZB4015" || code === "ZB4016") {
      const k = "col" + L;
      if (!geoCache.has(k)) geoCache.set(k, buildColumn(L));
      geo = geoCache.get(k);
      const mk = "mats:" + code + ":" + L;
      if (!matsCache.has(mk)) {
        const faceTex = columnFaceTexture(), legTex = columnLegTexture();
        faceTex.repeat.set(1, L / DIMS.pitch);
        legTex.repeat.set(1, L / DIMS.pitch);
        matsCache.set(mk, [mat(DIMS.color[code]), std(faceTex), std(legTex)]);
      }
      mats = matsCache.get(mk);
    } else if (code.startsWith("HB2002")) {
      const BL = { HB2002: 1444, HB2002_UP: 1515, HB2002_LAST: 1413, HB2002_H: 1308 }[code];
      if (!braceGeoCache.has(code)) braceGeoCache.set(code, buildBrace(BL));
      geo = braceGeoCache.get(code);
      mats = matsCache.get("mats:" + code) ||
        matsCache.set("mats:" + code, [mat(DIMS.color[code])]).get("mats:" + code);
    } else if (code === "LB8020") {
      if (!geoCache.has("beam")) geoCache.set("beam", buildBeamBody(1998));
      geo = geoCache.get("beam");
      /* ★ 单面 C 断面（官方"80单面抱合梁"）：上下钩爪即挂齿，单材质 */
      mats = matsCache.get("mats:LB8020") ||
        matsCache.set("mats:LB8020", [mat(DIMS.color.LB8020)]).get("mats:LB8020");
    } else if (code === "LP0101") {
      if (!geoCache.has("brk")) geoCache.set("brk", buildBracket());
      geo = geoCache.get("brk");
      mats = matsCache.get("mats:LP0101") ||
        matsCache.set("mats:LP0101", [mat(DIMS.color.BRACKET), std(bracketFaceTexture())])
          .get("mats:LP0101");
    } else if (code === "BOLT" || code === "WASHER" || code === "NUT") {
      const gk = "fx:" + code;
      if (!geoCache.has(gk)) {
        geoCache.set(gk, code === "BOLT" ? buildBolt() : code === "WASHER" ? buildWasher() : buildNut());
      }
      geo = geoCache.get(gk);
      mats = matsCache.get("mats:FX") ||
        matsCache.set("mats:FX", [mat(DIMS.color.BOLT)]).get("mats:FX");
    } else {
      const gk = "box:" + code;
      if (!geoCache.has(gk)) geoCache.set(gk, buildSimpleBox(code));
      geo = geoCache.get(gk);
      mats = matsCache.get("mats:" + code) ||
        matsCache.set("mats:" + code, [mat(DIMS.color[code] || "#8a9098")]).get("mats:" + code);
    }
    return { geo, mats };
  }

  async function load(onProgress = () => {}) {
    const t0 = performance.now();
    onProgress(5, "读取布局数据…");
    const wh = await (await fetch("./data.json")).json();
    whData = wh;                               // diy.js 取邻居/榀片数据用
    const S = wh.summary, bayW = S["货格宽"];

    /* 实例表直接用 core 作用域的 instances（ui.js 可读写实例位置） */
    const put = (code, layer, x, y, z, rx = 0, ry = 0, rz = 0, geoKey = null) => {
      if (!instances.has(code)) instances.set(code, { layer, list: [] });
      instances.get(code).list.push({ x, y, z, rx, ry, rz, geoKey });
    };
    /* 内容包围盒（X/Y）→ 地坪真比例尺寸（七项-6：内容 + 3m 施工余量） */
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;

    onProgress(25, "解析立柱分段…");
    for (const col of wh.columns) {
      const isFront = col.id.endsWith("-F");
      const rz = isFront ? 180 : 0;              // 面板朝排外（F柱 Z180 / B柱 0，gen2 已验证）
      /* 【★ 2026-12-02 装配纠错（对齐 gen2 buildFrameAssembly 已验证值）】
       *   底脚 ZP1110：U套腹板贴立柱前面板 → Y 偏移 ∓37（F柱−37/B柱+37，CAD 实测 37）；
       *   对接套 ZP3181：旋转与立柱**相反**（F柱0/B柱180），无 Y 偏移（gen2 sy=fy）；
       *   顶件 ZP6106：顶板偏片内 ∓91（F柱−91/B柱+91），旋转同样与立柱相反；
       *   垫板/柱段随立柱 rz。 */
      minX = Math.min(minX, col.x); maxX = Math.max(maxX, col.x);
      minY = Math.min(minY, col.y); maxY = Math.max(maxY, col.y);
      for (const st of col.stack) {
        let dy = 0, rzThis = rz;
        if (st.code === "ZP1110") dy = isFront ? -37 : 37;
        else if (st.code === "ZP3181") { rzThis = isFront ? 0 : 180; }  // 对接套无 Y 偏移（gen2: sy=fy）
        else if (st.code === "ZP6106") { rzThis = isFront ? 0 : 180; dy = isFront ? -91 : 91; }
        if (st.code === "ZB4015" || st.code === "ZB4016")
          put(st.code, "upright", col.x, col.y, st.z0, 0, 0, rz, "col" + (st.z1 - st.z0));
        else
          put(st.code, "upright", col.x, col.y + dy, (st.z0 + st.z1) / 2, 0, 0, rzThis);
      }
    }

    onProgress(45, "解析斜撑链…");
    /* 【★ 2026-12-02 之字形纠错】布点表的 side（F/B）决定斜撑 lean 方向 ——
     *   F=低端在前柱（rx=deg，gen2 upDir=−1 基准）/ B=低端在后柱（rx=−deg，镜像基准）。
     *   之前 data.json 导出丢了 side ⇒ 整库斜撑顺边倒（之字形装成平行 ////）。
     *   x 偏移 ∓14：斜撑截面让出立柱腿位（gen2 sideX=upDir*14）。 */
    const braceCode = (L) =>
      L === 1394 ? "HB2002" : L === 1465 ? "HB2002_UP" : L === 1363 ? "HB2002_LAST" : "HB2002_H";
    for (const br of wh.braces) {
      const side = br.side || "F";
      put(braceCode(br.L), "brace", br.x + (side === "F" ? -14 : 14), br.y, br.z,
          side === "F" ? br.deg : -br.deg, 0, 90);
    }

    onProgress(60, "解析横梁与挂片…");
    for (const b of wh.beams) {
      const cx = b.x + bayW / 2;                 // warehouse 梁 x = 榀片 x
      /* ★ 单面 C 开口必须抱向立柱面板：
         front 梁（柱面板 y=col.y，柱体朝 −Y）⇒ 梁腹板在面板外侧(y>)，开口 −Y
           ⇒ ry=180（绕长轴 X 的竖直翻转？否——绕 Y 翻 Z，高不变 ✔）
         back 梁 ⇒ 开口 +Y ⇒ ry=0
         （不能用 rx=180：会把顶板加强筋翻到底部——断面上下不对称） */
      put("LB8020", "beam", cx, b.y, b.z_top, 0, b.side === "front" ? 180 : 0, 0);
      const zk = b.z_top + 42;                   // 最顶孔 = 梁高中心 +42（=挂片孔147 → 802）
      /* 【★★ 2026-12-02 挂片朝向纠错（CAD 实测 · 开发日志 2026-12-01 方向确认）】
       *   挂片背板厚 3.25 **沿排方向 X**（主视图实测 X∈[28.4,31.6]）——
       *   旧版按 11-30 结论装成法向沿片深（转了 90°），是错的。
       *   正确：背板 ⊥ 排方向，贴在立柱 Ω 型腿**侧面**（x=榀片中心±30，腿 |X|=26..28）；
       *   钩爪从背板背面伸 12.7 跨过腿勾住（指向榀片中心）；
       *   板宽 65 沿片深 Y、高 205 沿 Z；两 Φ11 孔 z = 梁高中心 −33 / +42（727/802）。
       *   Euler(0,90,90)：局部 X→Y / Y→Z / Z→X —— 左端挂片齿朝 −X（指向榀片中心）；
       *   Euler(0,270,90)：右端挂片镜像，齿朝 +X。两端各自指向所在榀片中心。 */
      const holeZs = [zk - 75, zk];              // = 727 / 802（★75 孔距）
      for (const px of [b.x + 30, b.x + bayW - 30]) {
        const left = px === b.x + 30;
        put("LP0101", "bracket", px, b.y, zk, 0, left ? 90 : 270, 90);
        /* 梁-柱连接螺栓（CAD 三级装配树：螺栓轴沿排方向 X，头朝跨中可见）：
         *   每端 2 孔各一套（2 孔 × 2 端 × 8400 梁 = 33600 = BOM 紧固件数 ✔）
         *   六角头 → 平垫 → 挂片背板 → 立柱腿壁 → 法兰螺母（位置偏移照搬 gen2 已验证值） */
        const dir = left ? 1 : -1;               // 跨中方向
        for (const hz of holeZs) {
          put("BOLT", "fastener", px, b.y, hz, 0, dir * 90, 0);
          put("WASHER", "fastener", px + dir * 5, b.y, hz, 0, dir * 90, 0);
          put("NUT", "fastener", px - dir * 12, b.y, hz, 0, dir * 90, 0);
        }
      }
    }

    onProgress(80, "生成参数化几何…");
    const dummy = new THREE.Object3D();
    const euler = new THREE.Euler();
    let triTotal = 0, nInst = 0;
    for (const [code, { layer, list }] of instances) {
      /* 柱段长度取自 geoKey（"col"+L）；其余码几何固定 */
      const L = list[0].geoKey ? +list[0].geoKey.slice(3) : 0;
      const { geo, mats } = buildCodeGeo(code, L);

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
      /* 拾取/聚焦/高亮用：每码 mesh + 局部包围盒（实例矩阵变换后即世界包围盒） */
      geo.computeBoundingBox();
      meshes.set(code, im);
      codeBBox.set(code, geo.boundingBox.clone());
      triTotal += (geo.groups.reduce((s, g) => s + g.count, 0) / 3) * list.length;
      nInst += list.length;
    }

    /* 地坪按内容包围盒 + 3m 施工余量（真比例 1:1），居中覆盖内容 */
    SITE.cx = (minX + maxX) / 2; SITE.cy = (minY + maxY) / 2;
    SITE.length = Math.ceil((maxX - minX + 6000) / 1000) * 1000;
    SITE.width = Math.ceil((maxY - minY + 6000) / 1000) * 1000;
    siteGroup.position.set(SITE.cx, SITE.cy, 0);
    buildSite();

    onProgress(100, "就绪");
    /* mesh 引用回填实例表（diy.js ghost 用 rec.mesh.geometry） */
    for (const [code, rec] of instances) rec.mesh = meshes.get(code);
    const stats = {
      order: wh.project, summary: S, nInst, triTotal,
      seconds: (performance.now() - t0) / 1000,
      perCode: [...instances.entries()].map(([code, v]) => ({ code, layer: v.layer, n: v.list.length })),
    };
    return stats;
  }

  /* ============================================================ 相机飞行 */
  /* 通用缓动飞行（smoothstep；飞行期间禁用 controls 避免 damping 覆盖）。
     开发日志：单击构件要"瞬间拉近"用 420ms；俯瞰/复位等用 600~900ms 从容节奏。 */
  let flyAnim = null;
  function flyTo(pos, target, durMs = 600) {
    flyAnim = {
      startPos: camera.position.clone(), endPos: pos.clone(),
      startTarget: controls.target.clone(), endTarget: target.clone(),
      t0: performance.now(), dur: durMs,
    };
    controls.enabled = false;
  }
  function tickFly() {
    if (!flyAnim) return;
    const t = Math.min(1, (performance.now() - flyAnim.t0) / flyAnim.dur);
    const e = t * t * (3 - 2 * t);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, e);
    controls.target.lerpVectors(flyAnim.startTarget, flyAnim.endTarget, e);
    if (t >= 1) { flyAnim = null; controls.enabled = true; }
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
    flyTo(new THREE.Vector3(...v.pos), new THREE.Vector3(...v.tgt),
          !dur || dur <= 0 ? 0 : dur);
    if (!dur || dur <= 0) {                     // ★ dur=0 直接落位（除零→NaN 防御）
      flyAnim = null; controls.enabled = true;
      camera.position.set(...v.pos);
      controls.target.set(...v.tgt);
      controls.update();
    }
  }

  /* ============================================================ 场地坐标互转（七项-5/6） */
  /* 地坪左下角为原点、X 沿长边、Y 沿宽边、Z 向上，单位 mm；
     地坪旋转/平移后 worldToSite 自动换算（siteGroup 逆变换）。 */
  function worldToSite(v) {
    const p = siteGroup.worldToLocal(v.clone());
    return { x: p.x + SITE.length / 2, y: p.y + SITE.width / 2, z: p.z };
  }
  function siteToWorld(x, y, z) {
    const p = new THREE.Vector3(x - SITE.length / 2, y - SITE.width / 2, z);
    return siteGroup.localToWorld(p);
  }

  /* ============================================================ 拾取（命中判定与状态响应分层 · R-14） */
  /* pickAt 只回答"点到了什么"，不改任何状态 —— 单击/双击/右键各自决定怎么响应。
     目标 = 可见图层的 InstancedMesh + 地坪。返回：
       { type:"comp",   mesh, instanceId, code, point }   命中构件实例
       { type:"ground", point }                            命中地坪
       null                                                落空 */
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function pickAt(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const targets = [];
    if (slabMesh) targets.push(slabMesh);
    for (const k of Object.keys(layers)) {
      if (!layers[k].visible) continue;
      for (const ch of layers[k].children) targets.push(ch);
    }
    const hits = raycaster.intersectObjects(targets, false);
    if (!hits.length) return null;
    const h = hits[0];
    if (h.object === slabMesh) return { type: "ground", point: h.point.clone() };
    return { type: "comp", mesh: h.object, instanceId: h.instanceId,
             code: h.object.userData.code, point: h.point.clone() };
  }

  /* ---- 实例世界包围盒（geo 局部 bbox × 实例矩阵）---- */
  const _m4 = new THREE.Matrix4();
  function instanceBBox(code, i, out = new THREE.Box3()) {
    const mesh = meshes.get(code);
    mesh.getMatrixAt(i, _m4);
    return out.copy(codeBBox.get(code)).applyMatrix4(_m4);
  }

  /* ---- 实例移动（右键拖件/坐标编辑共用；更新 list + instanceMatrix）---- */
  const _dummy = new THREE.Object3D();
  const _euler = new THREE.Euler();
  function setInstancePos(code, i, x, y, z) {
    const it = instances.get(code).list[i];
    setInstanceTransform(code, i, x, y, z, it.rx, it.ry, it.rz);
  }

  /** 写回实例位姿（DIY 应用：位置 + 欧拉角，度）。 */
  function setInstanceTransform(code, i, x, y, z, rx, ry, rz) {
    const it = instances.get(code).list[i];
    it.x = x; it.y = y; it.z = z;
    it.rx = rx; it.ry = ry; it.rz = rz;
    _dummy.position.set(x, y, z);
    _euler.set(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180);
    _dummy.setRotationFromEuler(_euler);
    _dummy.updateMatrix();
    meshes.get(code).setMatrixAt(i, _dummy.matrix);
    meshes.get(code).instanceMatrix.needsUpdate = true;
  }

  /* ---- 同码高亮（七项-2 双击"看来路"的 gen3 适配：来路=同码全库实例族）----
     setColorAt 首次调用会把 instanceColor 缓冲零初始化（=黑），
     所以必须先全部刷白再点金。 */
  let hlCode = null;
  function highlightCode(code) {
    for (const [c, mesh] of meshes) {
      if (!mesh.instanceColor && c !== code) continue;
      const n = instances.get(c).list.length;
      const gold = new THREE.Color(0xffd76a), white = new THREE.Color(0xffffff);
      for (let i = 0; i < n; i++)
        mesh.setColorAt(i, c === code ? gold : white);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    hlCode = code;
  }
  function clearHighlight() { if (hlCode) highlightCode(null); hlCode = null; }

  function resize() {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  }

  /* 暂停渲染循环（测试/后台标签页用：主线程让出，拾取/数据逻辑照常跑） */
  let renderPaused = false;
  function pauseRender(v) { renderPaused = !!v; }

  function animate() {
    requestAnimationFrame(animate);
    if (renderPaused) return;
    tickFly();
    controls.update();
    renderer.render(scene, camera);
  }

  return {
    scene, camera, renderer, controls, layers, load, setView, resize, animate, VIEWS,
    flyTo, pickAt, SITE, siteGroup, buildSite, worldToSite, siteToWorld,
    instances, meshes, codeBBox, instanceBBox, setInstancePos,
    setInstanceTransform, buildCodeGeo,
    highlightCode, clearHighlight, pauseRender,
    get whData() { return whData; },
  };
}
