/* ============================================================================
 * gen3/study.js —— 识图工作台（★ 2026-12-03 半 AI 半人工建模训练流）
 * ----------------------------------------------------------------------------
 * 【需求原话（2026-12-03）】
 *   「DIY 模式改为导入物料库系统，有图纸有模型以及你的建模和安装逻辑，
 *    然后留有自定义我替你解读图纸的框，我帮你补全怎么修模型。
 *    对于每个构件在物料模型你最好根据它的几何构成，拆分成用 ABCD 等字母划分的
 *    小结构，然后按视角可选三视图视角，让我方便让你理解是哪个视角的哪个部分。
 *    对于物料图纸，根据当前的图纸对图纸标记文字，每张图的每一块它是三视图的
 *    哪个面，写上文字。我们接下来半 AI 半人工的建模工作很重要，
 *    是我在完善你的 CAD 识图能力和精准建模能力，你要做好完美吸收的准备。」
 *
 * 【设计】
 *   · 视图吸附：每码定义三视图相机方向（registry 局部系！各码不同，逐码标注），
 *     点击即把 DIY 相机吸到该视图正方向，与 *_anno.png 标注图纸并排对照；
 *   · ABCD 拆解：按几何构成把 CAD 实体网格三角形逐面片归类（谓词 = 实测坐标），
 *     每个字母一个颜色高亮层，点字母按钮 → 其余部分半透明幽灵；
 *   · 解读框：按视图/拆解分节预填「AI 当前理解」，用户直接改 → localStorage 持久，
 *     一键导出 JSON（发给 AI 即被吸收进下一轮建模）；
 *   · 逻辑区：每码建模/安装逻辑 + 每个拆解件的尺寸出处。
 * ==========================================================================*/

import * as THREE from "three";
import { getRules } from "./rules.js";

const $ = (s) => document.querySelector(s);

/* ---- 每码识图数据（视图方向 = registry 局部系；regions 谓词 = CAD 实测坐标） ---- */
const STUDY = {
  LB8020: {
    name: "承载横梁总成（LB8007 抱合梁 + 两端挂片）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0],
        img: "LB8007_front_anno.png",
        desc: "相机在 +Y 朝 −Y 看：梁长水平（中段折断）、高竖直。面A 大部分可见（宽 45 实体），" +
              "搭接区(20)被立柱遮挡为虚线；齿形 = 透过立柱水滴槽看到的卷边钩。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "LB8007_side_anno.png",
        desc: "沿梁轴(+X)从右端看：65(片深)×205 = 挂片全貌；中央 S 形双实线 = 梁体 C 截面端面投影" +
              "（49×80）；圆 I 处 = 挂齿区（卷边钩凸向立柱）；虚线 U = 立柱水滴槽（板后隐藏）。" },
      { id: "top", label: "俯视", dir: [0, 0, 1],
        img: "LB8007_top_anno.png",
        desc: "从上(+Z)往下看：梁宽 49 水平带；两端 L 形 = 挂片两面折角（横腿=面A 沿排 65、" +
              "竖腿=面B 沿片深 41）；端部圆点 = 卷边钩/抱腿钩爪投影（待确认）。" },
      { id: "iso", label: "轴测", dir: [0.75, -0.75, 0.55],
        img: "LB8007_front_anno.png",
        desc: "斜 45° 轴测：同时看到梁体 C 开口、两端挂片 L 形折角与卷边钩伸出方向。" },
    ],
    regions: [
      { id: "A", name: "梁体（单面 C 抱合梁 49×80×1.5t×L1956）", color: 0xd88a3a,
        fn: (x, y, z) => Math.abs(x) < 975 && y > -31 && y < 35 && z > -105 && z < 105,
        note: "★(L+42)=1998 总成、梁体 L=1956；C 开口抱向立柱面板（front 排开口 −Y / back 排 +Y，" +
              "禁 rx=180——断面上下不对称）；端面与挂片焊接（接触避孔·注意包角）。" },
      { id: "B", name: "面B 板（41×205×3.25 贴立柱前面板）×2", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(x) >= 975 && Math.abs(x) < 1001.5 && y >= -31.5 && y < 25 &&
                         z >= -103 && z <= 103,
        note: "贴立柱前面板（面板 ⊥X、带水滴槽）；板上 3 组类三角区 = 卷边钩齿根部（非挖空）；" +
              "M10 螺栓孔（Φ11）×2/端，孔距 75@局部 72/147，装配只装最顶孔。" },
      { id: "C", name: "面A 板（65×205×3.25 贴腿外侧）×2", color: 0x4fb286,
        fn: (x, y, z) => y < -31.5 && y > -40 && Math.abs(x) >= 950 && z >= -103 && z <= 103,
        note: "贴立柱腿外侧（腿外面 ⊥Y）；正视被立柱遮挡部分呈虚线；此面才真正连接梁体（焊接）。" },
      { id: "D", name: "卷边钩（挂齿）×3×2 = 6", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(x) >= 1001.5 && Math.abs(x) < 1021 && y > -31.5 && y < 25 &&
                         z >= -103 && z <= 103,
        note: "开孔处板材 90° 折弯卷成的斜轴滚卷钩：卷轴板面内斜置 ~50°、卷圈外 R6.3/内 R3.05" +
              "（圈距=板厚，图纸 R3.99/R0.74=相邻两圈）、凸出面B 6.6、Y 带 22（心 −4.7）；" +
              "齿位局部 −78.5/−3.5/+71.5（间距 75）；齿尖入水滴槽让位 0.74、越榀片平面 4。" },
      { id: "E", name: "其余/过渡面（焊接包角等）", color: 0x8a9098,
        fn: () => true,
        note: "以上谓词未命中的面片——多为折角过渡与焊接区。若你发现我分错类，请在解读框写明" +
              "『哪个视图的哪块应归入哪个字母』。" },
    ],
    logic:
      "【安装逻辑】梁端卷边钩对准立柱前面板水滴槽 → 沿排向推入（齿尖穿槽、越榀片平面 4）→ " +
      "下落锁挂（卷边钩口咬槽底，让位 0.74）→ M10 螺栓×4 只装最顶孔背靠背夹腿（垫圈+法兰螺母）。\n" +
      "【建模逻辑】registry LB8020 = gen2 beam_step CAD 实体（梁体+挂片+1 个卷边烘焙）；gen3 整库用 " +
      "LB8020 实例 + BHOOK 卷卷×50400（buildBeamHook 斜轴滚卷，三次修正见 parts.js 注释）。\n" +
      "【已知疑点】① registry 自带卷边在局部 z+44.5，与教学齿位 −78.5/−3.5/+71.5 不符（gen2 遗留）；" +
      "② 卷轴斜置 50° 的朝向（上斜/下斜）请用正视/侧视核对；③ 卷圈是否完整 300° 闭合待你确认。",
  },
  LP0101: {
    name: "挂片（重型·单件）",
    views: [
      { id: "front", label: "正视", dir: [0, 0, 1],
        img: "LP0101_L001_SYA4_H.png",
        desc: "沿片深(+Z)看：背板 41×205 正对，挂齿朝观察者伸出；Ø11 孔与齿中心线共线。（方向待确认）" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "LP0101_L001_SYA4_H.png",
        desc: "沿排向(+X)看：205 高 × 片深厚。折臂与齿的侧影。（方向待确认）" },
      { id: "top", label: "俯视", dir: [0, 1, 0],
        img: "LP0101_L001_SYA4_H.png",
        desc: "从上(+Y=高方向)往下：41 排向 × 片深。（方向待确认）" },
    ],
    regions: [
      { id: "A", name: "背板（41.01×205×3.25）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(z) <= 2.6,
        note: "面B 贴立柱前面板；板厚 3.25 沿片深（R-20 实测 X∈[28.4,31.6] → 局部 z±1.625）。" },
      { id: "B", name: "底部折臂（41×45，R4 外角）", color: 0x4fb286,
        fn: (x, y, z) => y < -92 && Math.abs(z) > 2.6,
        note: "90° 水平折臂 45 长（零件图 L 视图），托梁底。（粗拆——边界待你纠正）" },
      { id: "C", name: "挂齿 ×3（臂 21×厚 3.8）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(z) > 2.6 && y >= -92 &&
          (Math.abs(y - (23.981 - 102.5)) < 10 || Math.abs(y - (98.943 - 102.5)) < 10 ||
           Math.abs(y - (173.942 - 102.5)) < 10),
        note: "齿中心线 23.981/98.943/173.942（与 Ø11 孔共线 ★）；齿厚 3.8、臂长 21（A-A 剖）；" +
              "钩口 0.9±1 / R10 / R5；穿过立柱水滴槽钩挂（相位差 5.44）。（粗拆——待你纠正）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true,
        note: "未命中面片。若归类有误请写明『哪个视图哪块应归入哪个字母』。" },
    ],
    logic:
      "【装配逻辑】挂片焊接在梁端（跨骑梁端·接触避孔）；卷边钩/挂齿穿立柱水滴槽锁挂；" +
      "M10 螺栓孔背靠背夹腿紧固。\n【疑点】挂齿形状——零件图 A-A 剖标 臂21×厚3.8，但 LB8020 整体 CAD " +
      "实测为斜轴滚卷钩（R6.3 卷圈）：两者是同一构件的不同表达还是两代结构？请用解读框裁定。",
  },
};

/** 默认数据（无专用拆解的码） */
function defaultStudy(code, R) {
  return {
    name: code + "（" + ((R || {}).mating && R.mating[code] ? "见装配说明" : "物料库构件") + "）",
    views: [
      { id: "front", label: "正视", dir: [0, 0, 1], img: null,
        desc: "默认 +Z 方向（该码局部系未标注，待你在解读框写明正确视向后我来改）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "默认 +X 方向（待确认）。" },
      { id: "top", label: "俯视", dir: [0, 1, 0], img: null, desc: "默认 +Y 方向（待确认）。" },
    ],
    regions: [
      { id: "A", name: "整体（尚未拆解——请用解读框教我）", color: 0xd88a3a, fn: () => true,
        note: "该码还没有几何拆分。请写明：这个件由哪几块构成（名称+大致位置），我下一轮按你的拆法定制 ABCD。" },
    ],
    logic: (R && R.mating[code]) || "（model_rules 暂无该码装配说明——请在解读框补充）",
  };
}

/* ============================================================ 控制器 */
export function createStudy(api) {
  /* api = { getCode, getPart, getBody, getCam, getGeo, isCAD, modifyMode, toast } */
  let regionMeshes = [];          // 高亮层（挂在 part 组内）
  let activeRegion = null;
  let curView = null;
  const meshCache = new Map();    // code → [{ id, mesh }]

  /* ---- 按谓词把索引网格拆成每区域非索引几何 ---- */
  function buildRegionMeshes(code) {
    if (meshCache.has(code)) return meshCache.get(code);
    const src = api.getGeo();
    if (!src) return null;
    /* 非索引几何（参数化件）→ 生成顺序索引；索引几何直接用 */
    let pos = src.attributes.position.array, idx;
    if (src.index) idx = src.index.array;
    else { idx = new Uint32Array(pos.length / 3); for (let i = 0; i < idx.length; i++) idx[i] = i; }
    const nor = src.attributes.normal ? src.attributes.normal.array : null;
    const defs = getDefs(code).regions;
    /* ★ 逐顶点归类 + 三角形三顶点同区才入区：
     *   registry 网格稀疏三角化，L 折角处存在横跨两面的大三角形——
     *   按质心归类会让整片分错（正视幽灵态出现"蝶形"伪影）。
     *   跨区大三角形一律归兜底 E（过渡面），视觉灰淡不干扰。 */
    const vRegion = new Array(pos.length / 3);
    for (let i = 0; i < vRegion.length; i++) {
      const o = i * 3;
      let id = "E";
      for (const d of defs) { if (d.fn(pos[o], pos[o + 1], pos[o + 2])) { id = d.id; break; } }
      vRegion[i] = id;
    }
    const buckets = new Map(defs.map((d) => [d.id, []]));
    for (let t = 0; t < idx.length; t += 3) {
      const a = vRegion[idx[t]], b2 = vRegion[idx[t + 1]], c = vRegion[idx[t + 2]];
      const id = (a === b2 && b2 === c) ? a : "E";
      const arr = buckets.get(id);
      for (let k = 0; k < 3; k++) {
        const o = idx[t + k] * 3;
        arr.push(pos[o], pos[o + 1], pos[o + 2]);
        if (nor) arr.push(nor[o], nor[o + 1], nor[o + 2]);
      }
    }
    const out = defs.map((d) => {
      /* arr 布局：[pos×3, nor×3] 每顶点交错（无 nor 时步长 3） */
      const stride = nor ? 6 : 3;
      const raw = buckets.get(d.id) || [];
      const n = raw.length / stride;
      const g = new THREE.BufferGeometry();
      const pa = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        pa[i * 3] = raw[i * stride]; pa[i * 3 + 1] = raw[i * stride + 1];
        pa[i * 3 + 2] = raw[i * stride + 2];
      }
      g.setAttribute("position", new THREE.BufferAttribute(pa, 3));
      if (nor) {
        const na = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          na[i * 3] = raw[i * stride + 3]; na[i * 3 + 1] = raw[i * stride + 4];
          na[i * 3 + 2] = raw[i * stride + 5];
        }
        g.setAttribute("normal", new THREE.BufferAttribute(na, 3));
      } else g.computeVertexNormals();
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
        color: d.color, side: THREE.DoubleSide, transparent: true, opacity: 1,
      }));
      m.userData.regionId = d.id;
      return { id: d.id, mesh: m };
    });
    meshCache.set(code, out);
    return out;
  }

  function getDefs(code) {
    return STUDY[code] || defaultStudy(code, getRules());
  }

  /* ---- 高亮切换 ---- */
  function highlight(id) {
    const part = api.getPart();
    if (!part) return;
    if (api.modifyMode()) { api.toast("请先退出「模型修正模式」再使用拆解高亮"); return; }
    activeRegion = id;
    const body = api.getBody();
    const list = regionMeshes.length ? regionMeshes : (regionMeshes = mountMeshes());
    if (!list.length) return;
    body.visible = list.length ? false : body.visible;
    for (const { id: rid, mesh } of list) {
      mesh.visible = true;
      mesh.material.opacity = !id || rid === id ? 1 : 0.3;
      mesh.material.emissive && mesh.material.emissive.setHex(
        rid === id ? 0x27303a : 0x000000);
    }
  }
  function mountMeshes() {
    const part = api.getPart();
    const code = api.getCode();
    const list = buildRegionMeshes(code) || [];
    for (const { mesh } of list) part.add(mesh);
    return list;
  }
  function unmount() {
    const part = api.getPart();
    for (const { mesh } of regionMeshes) {
      part && part.remove(mesh);
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    regionMeshes = [];
    activeRegion = null;
    const body = api.getBody();
    if (body) body.visible = true;
  }

  /* ---- 视图吸附 ---- */
  function snapView(v) {
    const part = api.getPart();
    const { camera, controls } = api.getCam();
    const c = part.position.clone();
    const bb = new THREE.Box3().setFromObject(api.getBody() || part);
    /* 视距按包围盒对角线 ×0.8（1.5× 会把 2m 梁推得太远，画面只剩细条） */
    const d = Math.max(bb.getSize(new THREE.Vector3()).length() * 0.8, 500);
    const dir = new THREE.Vector3(...v.dir).normalize().multiplyScalar(d);
    camera.position.copy(c).add(dir);
    controls.target.copy(c);
    controls.update();
    curView = v;
    /* 同步图纸与说明 */
    const img = $("#stuImg");
    if (v.img) { img.src = "./drawings/" + v.img; img.style.display = "block"; }
    else { img.removeAttribute("src"); img.style.display = "none"; }
    $("#stuImgNone").style.display = v.img ? "none" : "block";
    $("#stuViewDesc").textContent = v.label + "：" + v.desc;
    document.querySelectorAll("#stuViews button").forEach((b) =>
      b.classList.toggle("on", b.dataset.view === v.id));
  }

  /* ---- 展板内容（enter/切码后调用） ---- */
  function refresh() {
    const code = api.getCode();
    if (!code) return;
    unmount();
    const defs = getDefs(code);
    const R = (window.__core && window.__core.rules) || {};
    /* 视图按钮 */
    $("#stuViews").innerHTML = defs.views.map((v) =>
      `<button data-view="${v.id}" class="holebtn">${v.label}</button>`).join(" ");
    $("#stuViews").querySelectorAll("button").forEach((b) => {
      b.onclick = () => snapView(defs.views.find((v) => v.id === b.dataset.view));
    });
    /* 拆解按钮 */
    $("#stuRegions").innerHTML = defs.regions.map((d) =>
      `<button data-rid="${d.id}" class="holebtn"><i style="display:inline-block;width:10px;height:10px;` +
      `border-radius:2px;background:#${d.color.toString(16).padStart(6, "0")};margin-right:5px"></i>` +
      `${d.id} · ${d.name}</button>`).join("");
    $("#stuRegions").querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        const d = defs.regions.find((x) => x.id === b.dataset.rid);
        highlight(activeRegion === d.id ? null : d.id);
        $("#stuRegionNote").textContent =
          (activeRegion === d.id ? "已高亮：" : "") + d.id + " · " + d.name + " —— " + d.note;
      };
    });
    $("#stuRegionNote").textContent = "点击字母按钮高亮对应结构（其余变半透明），再对照标注图纸写解读。";
    /* 三视图模型小样（点击切换主视口视角，与图纸联动） */
    renderTriptych(defs);
    /* 逻辑区 */
    $("#stuLogic").textContent = defs.logic;
    /* 解读框：预填 AI 当前理解（按视图+拆解分节），用户改完保存 */
    const key = "gen3_study_" + code;
    const ta = $("#stuText");
    if (!localStorage.getItem(key)) ta.value = makeTemplate(defs);
    else ta.value = localStorage.getItem(key);
    $("#stuSave").onclick = () => {
      localStorage.setItem(key, ta.value);
      $("#stuStat").textContent = "✓ 解读已保存（" + new Date().toLocaleTimeString() + "）——刷新不丢失";
    };
    /* 导出全部解读 JSON（发给 AI 即被吸收） */
    $("#stuExport").onclick = () => {
      const all = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith("gen3_study_")) all[k.slice(11)] = localStorage.getItem(k);
      }
      const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "gen3_study_notes.json";
      a.click();
      $("#stuStat").textContent = "✓ 已导出 gen3_study_notes.json —— 把文件内容发给 AI 即可吸收";
    };
    /* 默认吸到正视 */
    snapView(defs.views[0]);
  }

  /** 解读框模板 = AI 当前理解分节（用户逐节纠正） */
  function makeTemplate(defs) {
    const L = [];
    for (const v of defs.views) L.push(`【${v.label}】${v.desc}`);
    for (const d of defs.regions) L.push(`【拆解${d.id} ${d.name}】${d.note}`);
    L.push("【其他纠正】（自由填写：尺寸/方向/形状/装配……）");
    return L.join("\n\n");
  }

  /* ---- 三视图模型小样（★ 用户需求「配所有模型、三视图模型」）：
   *   共享离屏渲染器，对当前构件几何按各视图方向出小图；点击 = 主视口吸附该视图 ---- */
  let triR = null, triScene = null, triCam = null;
  function renderTriptych(defs) {
    const box = $("#stuTri");
    box.innerHTML = "";
    const geo = api.getGeo();
    if (!geo) { box.innerHTML = '<div class="pnote">（该码暂无几何）</div>'; return; }
    if (!triR) {
      triR = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      triR.setSize(210, 150);
      triR.setClearColor(0x0d1117);
      triScene = new THREE.Scene();
      triScene.add(new THREE.HemisphereLight(0xcfd8e3, 0x2a2f36, 1.05));
      const dl = new THREE.DirectionalLight(0xffffff, 1.6);
      dl.position.set(1, -1.4, 1.6);
      triScene.add(dl);
      triCam = new THREE.PerspectiveCamera(38, 210 / 150, 1, 1e5);
      triCam.up.set(0, 0, 1);
    }
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const c = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3()).length();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
      color: 0xd88a3a, side: THREE.DoubleSide,
    }));
    mesh.position.set(-c.x, -c.y, -c.z);          // 居中（借用 mesh.position 平移）
    triScene.add(mesh);
    for (const v of defs.views.slice(0, 3)) {      // 正/侧/俯 三视图
      const dirN = new THREE.Vector3(...v.dir).normalize();
      const dir = dirN.clone().multiplyScalar(Math.max(size * 1.15, 300));
      triCam.position.copy(dir);
      /* up 通用化：视线接近 ±Z（俯/仰视）时改用 Y 作屏幕上方向，否则 Z */
      triCam.up.set(0, 0, 1);
      if (Math.abs(dirN.z) > 0.9) triCam.up.set(0, 1, 0);
      triCam.lookAt(0, 0, 0);
      triR.render(triScene, triCam);
      const url = triR.domElement.toDataURL("image/png");
      const cell = document.createElement("div");
      cell.style.cssText = "cursor:pointer;text-align:center";
      cell.innerHTML = `<img src="${url}" style="width:130px;border-radius:6px;background:#0d1117">` +
        `<div style="color:#8a94a2;font-size:11px">${v.label}</div>`;
      cell.addEventListener("click", () => snapView(v));
      box.appendChild(cell);
    }
    triScene.remove(mesh);
  }

  return { refresh, highlight, dispose: unmount,
    get activeRegion() { return activeRegion; }, get curView() { return curView; } };
}
