/* ============================================================================
 * gen3/study.js —— 识图工作台（★ 2026-12-03/04 半 AI 半人工建模训练流）
 * ----------------------------------------------------------------------------
 * 【需求原话（2026-12-03，二次强调；2026-12-04 三次优化）】
 *   「对所有物料模型进行这样的处理，建模描述更详细更接近人话；每个构件按几何
 *    构成拆分成 ABCD 等字母小结构；按视角可选三视图视角；物料图纸标记文字，
 *    每张图的每一块写明它是三视图的哪个面。」
 *   「建模理解再优化、补充；对每个模块的接收和反馈机制也优化一下，
 *    检查有没有设计缺陷。」（2026-12-04）
 *
 * 【12-04 反馈机制优化（修 4 个设计缺陷）】
 *   ① ✂ 拆解层二次进入会用到已 dispose 的几何（缓存 bug）→ 缓存只挂/卸不释放；
 *   ② ✂ 反馈散落 5 类 localStorage 键，AI 吸收要挨个找 → 「导出 AI 吸收包」
 *      一次打包全部（解读/拆解纠正/理解/反馈/修正），并尝试复制到剪贴板；
 *   ③ ✂ 解读模板保存一次后，AI 更新永远到不了用户手里 → 加「还原最新 AI 版」；
 *   ④ ✂ 弹窗只显示 AI 版理解，用户已纠正的看不到 → 弹窗显示『你上次的纠正』。
 * 【本轮理解深化】每码 logic 七段式（人话）：
 *   这是什么·干什么 → 长什么样·ABCD 对照 → 怎么造 → 怎么装 → 我怎么建模 →
 *   容易错的地方/验收点 → 我拿不准的（等你拍板）。
 * ==========================================================================*/
import * as THREE from "three";
import { getRules } from "./rules.js";
import { drawingOf } from "./modules.js";

const $ = (s) => document.querySelector(s);

/* ---- 每码识图数据（视图方向 = registry 局部系逐码定义；谓词 = CAD 网格实测） ---- */
const STUDY = {

  /* ================= 承载横梁总成 ================= */
  LB8020: {
    name: "承载横梁总成（LB8007 抱合梁 + 两端挂片）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0],
        img: "LB8020_SYA4_H_anno.png",
        desc: "对应整梁图左上块【主视图】：相机在 +Y 朝 −Y 看。梁长水平(中段折断)、高竖直；" +
              "面A 可见宽 45（搭接区 20 被立柱遮挡为虚线）；齿形=透过立柱水滴槽看到的卷边钩。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "LB8020_SYA4_H_anno.png",
        desc: "对应整梁图右上块【左视图】：沿梁轴(+X)看。65(片深)×205=挂片全貌；中央 S 形双实线=" +
              "梁体 C 截面端面投影(49×80)；I 圈处=挂齿区；虚线=立柱水滴槽（板后隐藏）。" },
      { id: "top", label: "俯视", dir: [0, 0, 1],
        img: "LB8020_SYA4_H_anno.png",
        desc: "对应整梁图左下块【俯视图】：从上(+Z)往下看。49=梁宽水平带；两端 L 形=挂片两面折角" +
              "（横腿=面A 沿排 65、竖腿=面B 沿片深 45）；端部圆点=卷边钩/抱腿钩爪投影（待确认）。" },
      { id: "iso", label: "轴测", dir: [0.75, -0.75, 0.55],
        img: "LB8007_front_anno.png",
        desc: "斜 45° 轴测（辅助）：同时看到梁体 C 开口、两端挂片 L 折角与卷边钩伸出方向。" },
    ],
    regions: [
      /* ★ 2026-12-04 用户定稿粒度：横梁 = A挂片1 / B梁体 / C挂片2（宏块） */
      { id: "A", name: "挂片 1（左端 · L 形挂片整片，含卷边钩×3）", color: 0x3d9dbf,
        fn: (x, y, z) => x < -950,
        note: "左端的 L 形挂片整片：竖板（45×205 贴柱背板）+ 侧折臂（65×205 贴腿外侧）+" +
              "底部折臂，三个卷边钩从竖板卷出去。与梁体焊接（避孔、留意包角），挂齿穿过立柱" +
              "水滴槽承担整个梁端荷载，最顶 Φ11 孔穿 M10 螺栓锁紧。" },
      { id: "B", name: "梁体（单面 C 抱合梁 49×80×1.5t×L1956）", color: 0xd88a3a,
        fn: (x, y, z) => Math.abs(x) <= 950,
        note: "说白了就是一根 80 高、49 宽的槽钢（单面 C 口），跨在两榀立柱之间托货。" +
              "C 口必须抱向立柱面板（前排列开口朝 −Y、后排朝 +Y；不能上下翻转——断面不对称）。" },
      { id: "C", name: "挂片 2（右端 · L 形挂片整片，含卷边钩×3）", color: 0x4fb286,
        fn: (x, y, z) => x > 950,
        note: "右端的挂片，与挂片 1 镜像（官方分左右件 LP0101_L/R）。结构同 A：竖板+侧折臂+" +
              "卷边钩×3，方向镜像。" },
      { id: "E", name: "其余/过渡面（折角·焊接包角）", color: 0x8a9098,
        fn: () => true,
        note: "以上没归类的面片——大多是 L 折角的过渡区和焊缝。官方特别注明：包角位置要留意、" +
              "梁与挂片接触有孔处不得焊。若发现我分错类，请写明『哪个视图哪块应归入哪个字母』。" },
    ],
    logic:
      "【这是什么·干什么】货架的『搁板托梁』：两榀立柱之间横着的一根梁，托盘/货物直接压它身上。" +
      "总长 1998 = 梁体 1956 + 两端挂片各伸出 21。它和立柱之间不打一个安装螺丝位——靠挂片上的" +
      "三个卷边钩『插进水滴槽往下一挂』就锁住，螺栓只是防拉脱的保险。\n" +
      "【长什么样·ABCD 对照】A 挂片1（左端整片）：L 形折弯件，竖板 45×205 贴柱背板、侧折臂 " +
      "65×205 贴腿外侧、竖板上卷出 3 个卷边钩；B 梁体：49×80×1.5t 单面 C 抱合梁，C 口抱立柱；" +
      "C 挂片2（右端整片）：与 A 镜像。\n" +
      "【怎么造】厂里把 49×80×1.5 料带轧成单面 C 口梁 → 两片挂片料带（45×65×3.25）冲孔、折 L、" +
      "卷边 → 骑跨梁端焊接。官方红线：接触有孔处不得焊；包角位置要留意。\n" +
      "【怎么装】卷边钩对准水滴槽 → 沿排向推入（钩尖穿槽、越过榀片平面 4mm）→ 往下落 5.44 相位差" +
      "锁死 → M10 螺栓×4 只穿最顶孔，背靠背夹紧左右两根梁的挂片。\n" +
      "【我怎么建模】registry 一件式 CAD 网格（梁体+挂片烘焙）整库摆 8400 根；卷边钩另补参数化件 " +
      "buildBeamHook（50400 个，斜轴滚卷按切片实测建）。\n" +
      "【容易错/验收点】① C 口朝向前后排相反；② 挂齿中心线与 Ø11 孔共线（偏差≤0.2mm）；" +
      "③ 焊缝避开孔位。\n" +
      "【我拿不准的】① registry 自带卷边在局部 z+44.5，与教学齿位 −78.5/−3.5/+71.5 对不上（gen2 遗留）；" +
      "② 卷筒斜置 50° 的旋向；③ 明细表梁体写 (L-8)，与 ★(L+42)=1998 的 1956 差 8mm——预留量还是笔误？",
  },

  /* ================= 重型挂片（单件） ================= */
  LP0101: {
    name: "重型挂片（单件 · 75步距立柱 · 分左右件）",
    views: [
      { id: "front", label: "正视", dir: [0, 0, 1],
        img: "LP0101_L001_SYA4_H_anno.png",
        desc: "对应挂片图左上块【主视图】：背板 41×205 正对（沿片深看）。三个类三角齿形竖排、" +
              "2-Ø11 螺栓孔、WAP 冲压 Logo；★官方红线：两圆孔和三个齿的中心线偏差 ≤0.2mm。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "LP0101_L001_SYA4_H_anno.png",
        desc: "对应挂片图中上块【左视图(A-A 全剖)】：205 高 × 片厚方向。齿凸出背板（齿区板厚 3.8）、" +
              "两个 Ø10 工艺孔的位置。" },
      { id: "top", label: "俯视", dir: [0, 1, 0],
        img: "LP0101_L001_SYA4_H_anno.png",
        desc: "对应挂片图左下块【L 断面图】：L 折弯真形——背板 3.25 厚 + 底部折臂 45 长、90°、外角 R4±1。" },
    ],
    regions: [
      { id: "A", name: "背板（41×205×3.25）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(z) <= 2.6,
        note: "挂片的主体平板，贴立柱背板的面。孔和齿的中心线偏差 ≤0.2mm 就是冲它说的。" },
      { id: "B", name: "底部折臂（41×45，R4 外角）", color: 0x4fb286,
        fn: (x, y, z) => y < -92 && Math.abs(z) > 2.6,
        note: "背板底部往片深方向折出去的 45 长小臂，托住梁体下缘。（粗拆——折臂与齿的分界待你核对）" },
      { id: "C", name: "挂齿 ×3（齿臂★21×厚★3.8）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(z) > 2.6 && y >= -92 &&
          (Math.abs(y - (23.981 - 102.5)) < 10 || Math.abs(y - (98.943 - 102.5)) < 10 ||
           Math.abs(y - (173.942 - 102.5)) < 10),
        note: "三个挂齿，中心线距板底 23.98/98.94/173.94（间距 75，与 Ø11 孔共线）。A-A 剖真形：" +
              "齿臂 21 长、板厚加厚 3.8；钩口 0.9±1、R10/R5 过渡。穿立柱水滴槽钩挂（相位差 5.44）。" +
              "（粗拆——与整梁卷边钩是同一结构的两种画法还是两代结构，请你裁定）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true,
        note: "未命中面片。若归类有误请写明『哪个视图哪块应归入哪个字母』。" },
    ],
    logic:
      "【这是什么·干什么】横梁两端那块 L 形连接片的单件图。整库 16800 片（8400 梁×2），左右镜像成对，" +
      "横梁能不能『一挂就锁』全看它。\n" +
      "【长什么样·ABCD 对照】A 背板：41×205×3.25 平板，正对柱背板；B 底部折臂：45 长，托梁体下缘；" +
      "C 挂齿×3：从齿区折出，齿臂 21、厚 3.8。\n" +
      "【怎么造】45 宽料带 → 冲齿区/Ø11/Ø10 工艺孔 → 齿区折 90°（板厚局部轧到 3.8）→ 底部折臂 → " +
      "外角 R4。WAP Logo 冲压字深 0.2。\n" +
      "【怎么装】骑跨梁端焊接（避孔）→ 挂齿穿水滴槽 → 最顶孔 M10 螺栓。\n" +
      "【怎么造/验收】★齿与孔中心线偏差 ≤0.2mm（这是这零件最严的一条）。\n" +
      "【我怎么建模】registry 全精度网格（3312 顶点之一），挂齿真形按整梁切片反推的斜轴滚卷。\n" +
      "【我拿不准的】① 65/45 断面尺寸各对应哪块面；② 工艺孔 Ø10 的用途；③ 左右件的判定特征（哪个细节能一眼分辨左右）。",
  },

  /* ================= 垫板 ================= */
  ZP5010: {
    name: "垫板（50×60×10 小垫板）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "50×10 面正对（60 是厚度方向）——该码暂无官方图纸，方向按几何默认，请解读框纠正。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "60×10 面正对。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "50×60 大面正对。" },
    ],
    regions: [
      { id: "A", name: "整板（50×60×10 实心板）", color: 0xd88a3a, fn: () => true,
        note: "一块无孔实心方板，垫在构件之间调高度/找平用。没有可拆结构——若你实际见到它有孔或缺口，" +
              "请写明位置我来改。" },
    ],
    logic:
      "【这是什么·干什么】50×60×10 的小钢垫板，垫平/调隙用的通用件。\n" +
      "【长什么样】一块实心方板，无孔无折弯（registry 就 8 个顶点）。\n" +
      "【怎么造】钢板下料切四边，最简单的一道工序。\n" +
      "【怎么装】垫在需要调隙的两构件之间——具体垫位我还没从图纸上确认（待补项）。\n" +
      "【我怎么建模】BoxGeometry 完事，无近似损失。\n" +
      "【我拿不准的】它的安装位置——请在解读框告诉我它垫在哪两个件之间。",
  },

  /* ================= 立柱底脚 ================= */
  ZP1110: {
    name: "立柱底脚（两件式：柱底板 + 柱腿U型套 · 灌浆4孔）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0],
        img: "ZP1110_SYA4_H_anno.png",
        desc: "对应底脚图左上块【主视图】：U 型套宽 110 正对、总高 201、底板厚 16；" +
              "4-Ø12 是地脚化学锚栓的过孔（本项目实际只装腹板侧 2 孔×720 柱）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "ZP1110_SYA4_H_anno.png",
        desc: "对应底脚图右上块【左视图】：沿排向看——套深 50、套高 185，U 口朝上包住柱脚。" },
      { id: "top", label: "俯视", dir: [0, 0, 1],
        img: "ZP1110_SYA4_H_anno.png",
        desc: "对应底脚图左下块【俯视图】：底板 250×120 大面正对；中央 110 方管=柱插的 U 套口、" +
              "4-Ø20=底板过孔、★19±1 与 ★4 槽为灌浆/定位细节。" },
    ],
    regions: [
      /* ★ 2026-12-04 用户定稿粒度：底脚 = A上部(U套+筋) / B底板 */
      { id: "A", name: "上部（柱腿 U 型套 110×50×185 + 三角筋板）", color: 0x3d9dbf,
        fn: (x, y, z) => z >= -84,
        note: "柱子插进来的部分：方形套管焊在底板中央，柱下端插入后四周焊死；套身两排 Ø12 孔是" +
              "化学锚栓通道，四周三角筋加强。U 套与底板顶面之间留 40mm 灌浆层。" },
      { id: "B", name: "底板（250×120×16）", color: 0xd88a3a,
        fn: (x, y, z) => z < -84,
        note: "踩在地上的一块 16 厚大板，4 个 Ø12 锚栓孔灌浆锚固；底板顶面就是整库标高 z=40 的基准。" },
    ],
    logic:
      "【这是什么·干什么】柱子的『鞋』：柱不直接杵地，插进底脚 U 套焊死，底板用 4 颗化学锚栓锁地。" +
      "整库 720 柱 × 1 底脚，每个底脚就是整根柱的安装基准（z=40 标高从这里起算）。\n" +
      "【长什么样·ABCD 对照】A 上部：110×50×185 的方 U 套（插柱腔）+ 四周三角筋板；" +
      "B 底板：250×120×16 大板，4-Ø12 锚栓孔 + Ø20 过孔。\n" +
      "【怎么造】两件焊接：ZP2035 柱底板（120×16×250）+ ZP3051 柱腿 U 型套（110×50×185），先冲孔后焊。\n" +
      "【怎么装】套口朝上套柱 → 调直焊接 → 底板四孔灌浆埋 M16 化学锚栓 → 垫圈+螺母坐底板顶面。\n" +
      "【怎么造/验收】★19±1 与 ★4 槽是灌浆/定位细节；底板水平度决定整根柱的垂直度。\n" +
      "【我怎么建模】registry 全精度网格直接摆（底板/U套/筋都在内），锚栓 M16×250 是独立参数化件插腹板侧孔。\n" +
      "【我拿不准的】筋板是否四侧对称（网格只认出 y 负侧一层）；套壁 Ø12 与底板 Ø20 的对位关系。",
  },

  /* ================= 对接外套 ================= */
  ZP3181: {
    name: "柱对接外套（两段柱的接长套管）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "沿片深看：C 形开口断面朝观察者，490 长竖放。（该码暂无标注图纸，方向待你纠正）" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null,
        desc: "沿排向看：能看到 C 口的进深与端部孔。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null,
        desc: "从上往下看套管口：C 断面真形。" },
    ],
    regions: [
      { id: "A", name: "C 形套管主体（114×52×490）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(z) <= 60,
        note: "中段套管：柱与柱接长时，上下两段柱的端头都插进这个套里对接。断面和抱合梁同族（C 口）。" },
      { id: "B", name: "端部孔区 ×2（|z|>60）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(z) > 60,
        note: "套管两端的螺栓过孔区（实测端部 ±69..±81 有孔排布）——对接螺栓从这里穿。（粗拆）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic:
      "【这是什么·干什么】仓库 21.5m 高的柱是一节节接出来的：对接处外面套一层 C 形套管，螺栓穿透锁死，" +
      "接头强度全靠它。12 层柱共 720 个对接点。\n" +
      "【长什么样】114×52×490 的 C 断面套管（和抱合梁同族工艺），两端有孔排布。\n" +
      "【怎么造】C 型钢轧到 490 长 → 冲端部孔。\n" +
      "【怎么装】下段柱顶插入 → 上段柱底插入 → 对位 → 穿对接螺栓。\n" +
      "【我怎么建模】registry 全精度网格（2032 顶点）。\n" +
      "【我拿不准的】端部孔的数量与直径（网格读不出）；C 口朝向与柱断面的嵌套关系。",
  },

  /* ================= 柱顶件 ================= */
  ZP6106: {
    name: "柱顶部连接件（两件式：U型套 + 柱顶板 · 6孔Ø12）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0],
        img: "ZP6106_SYA4_H_anno.png",
        desc: "对应柱顶件图左上块【主视图】：U 套腔虚线可见、Ø12 工艺孔、A-A 剖切位置。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "ZP6106_SYA4_H_anno.png",
        desc: "对应柱顶件图右上块【A-A 剖视图】：110 顶板宽、90/65/50/40 各部、4 板厚、2-Ø14、" +
              "『焊两侧，包焊脚长10』。" },
      { id: "top", label: "俯视", dir: [0, 0, 1],
        img: "ZP6106_SYA4_H_anno.png",
        desc: "对应柱顶件图左下块【俯视图】：顶板大面 + 6-Ø12 孔（75 孔距）+ L 总长(折断)。" },
    ],
    regions: [
      { id: "A", name: "U 型套（插柱腔 50×40）", color: 0x3d9dbf,
        fn: (x, y, z) => y < 20,
        note: "柱顶插进来的腔体，四周焊死——柱子最顶上被这个套封口接高。（粗拆）" },
      { id: "B", name: "柱顶板（90×110×6 · 六孔）", color: 0x4fb286,
        fn: (x, y, z) => y >= 20,
        note: "顶部封板，6 个 Ø12 孔沿 75 孔距排布——上面要么接第二节柱，要么装横梁/附件。" +
              "（粗拆——板厚实测 ~4，与明细 6 差 2，请你核对）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic:
      "【这是什么·干什么】柱子的『帽子』：柱顶插进 U 型套焊接，套上封一块 90×110×6 顶板，板上 6 孔备用。\n" +
      "【长什么样·ABCD 对照】A U 型套（50×40 腔体）；B 柱顶板（90×110×6，6-Ø12@75）。\n" +
      "【怎么造】两件焊接：ZP6003 U 型套 + ZP6009 柱顶板；焊缝『两侧包焊脚长 10』。E 版图纸 2026-04 挪过工艺孔位。\n" +
      "【怎么装】柱顶插入对位 → 两侧焊 → 顶板朝上。整库规则：顶板上表面 = 柱顶 + 75（U 套插柱腔）。\n" +
      "【我怎么建模】registry 全精度网格直接摆。\n" +
      "【我拿不准的】顶板实测 4 厚 vs 明细 6 厚；2-Ø14 与 6-Ø12 的用途划分。",
  },

  /* ================= 斜撑家族 ================= */
  HB2002: {
    name: "斜撑（4024C 型钢 · 2孔Ø11 · 长轴沿 X）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0],
        img: "HB2002_SYA4_H_anno.png",
        desc: "对应斜撑图中部块【主视图】：撑长 L 横放(折断)、两端 2-Ø11 孔（距端 25）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0],
        img: "HB2002_SYA4_H_anno.png",
        desc: "对应斜撑图右侧块【断面图】：沿撑轴看端面——40×24 C 型钢真形（卷边 7、90°）。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: "HB2002_SYA4_H_anno.png",
        desc: "从上往下：24 宽窄带（辅助视角）。" },
    ],
    regions: [
      { id: "A", name: "撑体（40×24 C 型钢中段）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(x) <= 660,
        note: "一根 40 高、24 宽的 C 型钢：背面平板抗弯、开口卷边 7 定形。斜撑全部抗弯能力都在这一段。" },
      { id: "B", name: "端部连接段 ×2（压扁 + 2-Ø11 孔@25）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(x) > 660,
        note: "两端压扁再冲孔的连接段——C 型钢端部压平才能贴住柱腿；孔距端 25、两孔间距 ★(L-50)。" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic:
      "【这是什么·干什么】榀片两侧柱子之间的人字斜拉杆：把两根柱撑成三角形，货架不晃全靠它。" +
      "一根柱上有标准/上部/末根三种长度（HB2002/UP/LAST），一根横撑 HB2002_H。\n" +
      "【长什么样·ABCD 对照】A 撑体：40×24 C 型钢；B 端部连接段：两端压扁冲 2-Ø11 孔（距端 25）。\n" +
      "【怎么造】C 型钢轧到 L 长 → 两端压扁 → 冲 2-Ø11。\n" +
      "【怎么装】端板插进柱腿插孔（腿孔相位 29）→ 单颗螺栓穿 Ø11 → 榀片两侧严格交替（side F/B 交替" +
      "是整库验收规则之一，孔距×sin角 ∈ {600,750,525}）。\n" +
      "【我怎么建模】registry 全精度网格（560 顶点），整库 12960 根按角度摆（21 项验收已绿）。\n" +
      "【我拿不准的】压扁段确切长度与压扁后厚度；Ø11 孔到端头 25 是否含压扁让位。",
  },
  HB2002_UP: {
    name: "斜撑·上部段（4024C · 长轴沿 X · 比 HB2002 长 35）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: "HB2002_SYA4_H_anno.png",
        desc: "同 HB2002 主视图（同一张图纸，长度不同）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: "HB2002_SYA4_H_anno.png",
        desc: "同 HB2002 断面图（40×24 C 型）。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: "HB2002_SYA4_H_anno.png",
        desc: "从上往下窄带。" },
    ],
    regions: [
      { id: "A", name: "撑体（40×24 C 型钢中段）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(x) <= 695,
        note: "同 HB2002 撑体（UP 段更长）。" },
      { id: "B", name: "端部连接段 ×2（压扁 + 2-Ø11 孔）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(x) > 695,
        note: "端部压扁冲孔（UP 段端区 ±695 起）。（粗拆）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic: "【这是什么·干什么】和 HB2002 同一根 C 型钢，用在榀片上部、长度多 35。" +
           "拆解/装配/验收逻辑完全同 HB2002（见该码）。",
  },
  HB2002_LAST: {
    name: "斜撑·末根（4024C · 长轴沿 X · 柱顶收尾段）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: "HB2002_SYA4_H_anno.png",
        desc: "同 HB2002 主视图（末根长度不同）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: "HB2002_SYA4_H_anno.png",
        desc: "同 HB2002 断面图。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: "HB2002_SYA4_H_anno.png",
        desc: "从上往下窄带。" },
    ],
    regions: [
      { id: "A", name: "撑体（40×24 C 型钢中段）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(x) <= 645,
        note: "同 HB2002 撑体（末根短些）。" },
      { id: "B", name: "端部连接段 ×2（压扁 + 2-Ø11 孔）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(x) > 645,
        note: "末根端区 ±645 起。（粗拆）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic: "【这是什么·干什么】榀片最顶上收尾的那根斜撑（到不了顶的余数段）。逻辑同 HB2002。",
  },
  HB2002_H: {
    name: "横撑（4024C · 长轴沿 Y · 榀片内水平撑）",
    views: [
      { id: "front", label: "正视", dir: [1, 0, 0],
        img: "HB2002_SYA4_H_anno.png",
        desc: "横撑长轴沿 Y：正视沿 X 看，长轴横放、孔面可见。（方向按长轴推定，待确认）" },
      { id: "side", label: "侧视", dir: [0, 1, 0], img: "HB2002_SYA4_H_anno.png",
        desc: "沿撑长轴看：40×24 C 断面。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: "HB2002_SYA4_H_anno.png",
        desc: "从上往下窄带。" },
    ],
    regions: [
      { id: "A", name: "撑体（40×24 C 型钢中段）", color: 0x3d9dbf,
        fn: (x, y, z) => Math.abs(y) <= 620,
        note: "横撑的 C 型钢中段（长轴沿 Y，腹板法向 ±X）。（方向待确认）" },
      { id: "B", name: "端部连接段 ×2（压扁 + 2-Ø11 孔）", color: 0xc9603d,
        fn: (x, y, z) => Math.abs(y) > 620,
        note: "横撑端区。（粗拆）" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic: "【这是什么·干什么】榀片里水平放的短撑（和斜撑同料同孔）。方向转 90°：长轴沿深度 Y。" +
           "其余逻辑同 HB2002。",
  },

  /* ================= 立柱段（参数化 · 贴图开孔） ================= */
  ZB4015: {
    name: "立柱段 ZB4015（Ω 截面 100×63×2t · L11250）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "沿背板法向看：100 宽带两列水滴孔（列距 60、周期 75）正对。★当前柱是贴图开孔参数化件，" +
              "孔在贴图里不在实体上。方向待你确认。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null,
        desc: "沿排向看：63 深 Ω 断面的侧影、斜边与翻边轮廓。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null,
        desc: "从上往下看柱口：Ω 断面真形（开口朝向是我标记的待确认项——请俯视核对后告诉我开口朝哪）。" },
    ],
    regions: [
      { id: "A", name: "背板（水滴孔面 · 两面朝梁）", color: 0x3d9dbf,
        fn: (x, y, z) => y < 8,
        note: "Ω 截面的平底板（实测顶点密集在 y 0..8），两列水滴孔贴图就开在这面上——横梁卷边钩" +
              "咬的就是它。一根柱两个大面都朝梁（前后排共用一根柱）。（朝向标注待你俯视确认）" },
      { id: "B", name: "两斜边腿（斜撑端板插接面）", color: 0x4fb286,
        fn: (x, y, z) => y >= 8 && y < 50,
        note: "从背板折上来的两条斜腿，腿上有插孔（相位 29）——斜撑端板插这里再用螺栓锁。" +
              "腿孔在深度方向 y≈46。" },
      { id: "C", name: "翻边（顶部内卷 5 投影）+ 加强筋", color: 0xc9603d,
        fn: (x, y, z) => y >= 50,
        note: "腿顶再往回卷的小翻边（水平投影 5）+ 截面中央 18 底宽的加强筋。Ω 形的『帽子』。" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic:
      "【这是什么·干什么】货架的腿。Ω（欧米伽）截面：宽 100、深 63、板厚 2——背面是平板（挂梁），" +
      "开口里插斜撑，两根柱开口相对、中间焊斜撑组成一榀。12 层高柱 = 上下两段 ZB4015(11250) 或 " +
      "ZB4016(10125) 用对接外套接长，段长都是 75 的整倍数（保证水滴孔相位 52 mod 75 全楼对齐）。\n" +
      "【长什么样·ABCD 对照】A 背板（水滴孔面，两面朝梁）；B 两斜边腿（斜撑插接面，腿孔 y≈46）；" +
      "C 翻边+加强筋（Ω 的帽子）。\n" +
      "【怎么造】料带轧成 Ω 断面（背板→斜边→腿→翻边），背板按 75 周期冲两列水滴孔+腿孔。\n" +
      "【怎么装】下端插底脚 U 套焊死 → 上端插对接外套 → 斜撑插入腿孔装配成榀 → 挂梁。\n" +
      "【怎么造/验收】水滴槽顶宽 12/槽尖 4/槽长 31，槽尖相位 38（距段底）；孔相位 12（距段底）。\n" +
      "【我怎么建模】参数化件 + 贴图开孔（孔和水滴槽是贴图不是实体孔）——DIY 特写看不到真实孔洞，" +
      "这是已知近似，验收全靠贴图对位。\n" +
      "【我拿不准的】① Ω 开口朝向（我标了 +Y，请俯视核对）；② 背板到底是 X 法向还是 Y 法向——" +
      "挂片 45 宽与截面哪个面配平，请对照实物给我拍板。",
  },
  ZB4016: {
    name: "立柱段 ZB4016（Ω 截面 100×63×2t · L10125）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "同 ZB4015（长度 10125）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "同 ZB4015。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "Ω 断面真形。" },
    ],
    regions: [
      { id: "A", name: "背板（水滴孔面）", color: 0x3d9dbf, fn: (x, y, z) => y < 8,
        note: "同 ZB4015 背板。" },
      { id: "B", name: "两斜边腿", color: 0x4fb286, fn: (x, y, z) => y >= 8 && y < 50,
        note: "同 ZB4015 腿。" },
      { id: "C", name: "翻边+加强筋", color: 0xc9603d, fn: (x, y, z) => y >= 50,
        note: "同 ZB4015 翻边。" },
      { id: "E", name: "其余/过渡面", color: 0x8a9098, fn: () => true, note: "未命中面片。" },
    ],
    logic: "【这是什么·干什么】和 ZB4015 同截面，短一截（10125 = 75×135），用于 12 层柱的" +
           "上段拼接。拆解/装配/验收逻辑同 ZB4015（见该码）。",
  },

  /* ================= 化学锚栓 ================= */
  ANCHOR_M16: {
    name: "化学锚栓 M16×250（地脚）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "杆轴沿 Z 竖放：从侧面看杆身+端部紧固件。（紧固件方向默认，待确认）" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "同上另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "从杆顶看垫圈圆面。" },
    ],
    regions: [
      { id: "A", name: "锚杆杆身（M16 螺纹×埋深 130）", color: 0x3d9dbf,
        fn: (x, y, z) => z < 117,
        note: "下半段插进灌浆孔里，靠化学药剂（植筋胶）粘死在混凝土地坪——『化学』锚栓：" +
              "不靠机械胀力靠胶。埋深 130。" },
      { id: "B", name: "紧固端（垫圈+螺母区）", color: 0xc9603d,
        fn: (x, y, z) => z >= 117,
        note: "露在地面的上段：套垫圈+螺母，坐在底板顶面（z=40 标高）把柱脚压死。" },
    ],
    logic:
      "【这是什么·干什么】把整个货架钉在地上的地脚螺栓。全库 1440 颗（2 孔×720 柱，只装腹板侧）。\n" +
      "【怎么装】底板孔里放药卷 → 旋入杆件搅胶 → 固化后套垫圈拧螺母压紧柱脚底板。\n" +
      "【我怎么建模】参数化件（杆身+紧固端两段），轴沿局部 Z。",
  },

  /* ================= 紧固件（参数化件） ================= */
  BOLT: {
    name: "六角螺栓 M10×25（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "杆轴沿 Z 竖放：六角头朝上、螺杆朝下。螺纹是贴图不是实体牙。（默认方向，待确认）" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧，六角对边可见。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "从头顶看六角形+垫圈面。" },
    ],
    regions: [
      { id: "A", name: "六角头（对边 s=16 · 头高 k=6.4）", color: 0x3d9dbf,
        fn: (x, y, z) => z > 0,
        note: "扳手咬的六角头，端面带 GB 标识贴图。" },
      { id: "B", name: "螺杆（Ø10×25 · 螺纹贴图）", color: 0xc9603d,
        fn: (x, y, z) => z <= 0,
        note: "光杆+螺纹贴图段，穿过挂片孔/腿孔后另一端配法兰螺母。" },
    ],
    logic:
      "【这是什么·干什么】全库用量最大的标准件：梁端挂片紧固 33600 颗 + 斜撑孔紧固。\n" +
      "【怎么装】穿挂片最顶孔（Φ11）→ 背靠背夹紧左右两根梁的挂片 → 法兰螺母锁紧。\n" +
      "【我怎么建模】参数化件，杆轴局部 Z、头朝上；牙是贴图近似（整库性能取舍，非实体螺纹）。",
  },
  BOLT_L: { name: "六角螺栓 M10×60（斜撑长杆）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "同 BOLT（杆长 60）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "头顶六角。" },
    ],
    regions: [
      { id: "A", name: "六角头", color: 0x3d9dbf, fn: (x, y, z) => z > 0, note: "同 BOLT 头。" },
      { id: "B", name: "螺杆（Ø10×60）", color: 0xc9603d, fn: (x, y, z) => z <= 0,
        note: "斜撑贯穿杆：穿柱腿两端孔 + HP1002 大垫圈。" },
    ],
    logic: "【这是什么·干什么】斜撑长螺栓：贯穿柱腿 + 斜撑端板 + HP1002 大垫圈，配法兰螺母。" +
           "每根斜撑一颗，全库 12960 颗。" },
  BOLT_M12: { name: "六角螺栓 M12×40",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "同 BOLT（M12）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "头顶六角。" },
    ],
    regions: [
      { id: "A", name: "六角头（M12）", color: 0x3d9dbf, fn: (x, y, z) => z > 0, note: "s=18、k=7.5。" },
      { id: "B", name: "螺杆（Ø12×40）", color: 0xc9603d, fn: (x, y, z) => z <= 0, note: "螺纹贴图段。" },
    ],
    logic: "【这是什么】M12 规格螺栓（物料库有此件但装配链暂未用到）。\n" +
           "【我拿不准的】实际用途——请解读框补充。" },
  WASHER: { name: "平垫圈 Ø10（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "垫圈立放侧面（轴沿 Z）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "同上。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "圆环面正对（孔在中心，贴图）。" },
    ],
    regions: [
      { id: "A", name: "圈体（Ø外×Ø10×t）", color: 0x3d9dbf, fn: () => true,
        note: "一片环形垫圈，中孔是贴图近似。配 M10 螺栓分散压强。" },
    ],
    logic: "【这是什么·干什么】梁端挂片螺栓的标准配对垫圈：垫在螺母/螺栓头与挂片板之间，" +
           "把夹紧力摊开保护板面。" },
  WASHER_M12: { name: "平垫圈 Ø12（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "垫圈立放侧面。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "同上。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "圆环面正对。" },
    ],
    regions: [
      { id: "A", name: "圈体（Ø外×Ø12×t）", color: 0x3d9dbf, fn: () => true,
        note: "M12 配对垫圈。" },
    ],
    logic: "M12 螺栓配对垫圈（用途随 BOLT_M12 待补）。" },
  SPRING_W10: { name: "弹簧垫圈 Ø10（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "弹簧垫圈立放侧面（螺旋开口可见）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "同上。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "开口圆环俯视。" },
    ],
    regions: [
      { id: "A", name: "弹簧圈体（螺旋开口）", color: 0x3d9dbf, fn: () => true,
        note: "开口弹开的弹簧垫圈，拧紧后靠弹力防松。" },
    ],
    logic: "【这是什么·干什么】防松垫圈：垫在螺母与平垫圈之间，振动工况防退扣（斜撑螺栓用）。" },
  NUT: { name: "法兰螺母 M10（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "法兰螺母侧面（法兰盘+六角）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "法兰圆盘+六角俯视。" },
    ],
    regions: [
      { id: "A", name: "法兰盘+六角体", color: 0x3d9dbf, fn: () => true,
        note: "自带法兰盘的螺母：接触面大一圈，压紧薄板孔位不用另加平垫。" },
    ],
    logic: "【这是什么·干什么】梁端挂片螺栓的锁紧螺母：法兰面直接压挂片板。牙贴图近似。" },
  NUT_M12: { name: "六角螺母 M12（GB）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null, desc: "螺母侧面（六角）。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "六角+内孔俯视。" },
    ],
    regions: [
      { id: "A", name: "六角螺母体", color: 0x3d9dbf, fn: () => true, note: "M12 螺母（厚度 m≈11.2）。" },
    ],
    logic: "M12 螺母（用途随 BOLT_M12 待补）。" },
  HP1002: {
    name: "斜撑大垫圈 HP1002（Φ42×Φ11×25 企业件）",
    views: [
      { id: "front", label: "正视", dir: [0, 1, 0], img: null,
        desc: "大垫圈立放侧面：Φ42 外径一眼可见。" },
      { id: "side", label: "侧视", dir: [1, 0, 0], img: null, desc: "另一侧。" },
      { id: "top", label: "俯视", dir: [0, 0, 1], img: null, desc: "大圆环面正对。" },
    ],
    regions: [
      { id: "A", name: "大垫圈体（Φ42×Φ11×25）", color: 0x3d9dbf, fn: () => true,
        note: "外径 42 的大垫圈：垫在斜撑端板孔（Ø11）与柱腿孔之间——孔位有错位时靠它过渡" +
              "（外径 Φ42 覆盖两孔 5.44 的相位差）。" },
    ],
    logic:
      "【这是什么·干什么】斜撑装配的关键过渡件：斜撑端板孔和柱腿孔不可能完全对齐（相位差 5.44），" +
      "HP1002 的大外径把两个孔都罩住，螺栓从中间穿。\n" +
      "【我拿不准的】它是偏心环还是正圆环——从网格看像正圆，请你实物核对。",
  },
};

/** 默认数据（无专用拆解的码） */
function defaultStudy(code, R) {
  return {
    name: code + "（物料库构件）",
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
    /* ★ 2026-12-04 缓存 bug 修复：几何/材质按码缓存复用，这里只摘不删——
       之前 dispose 掉缓存几何，第二次进同一码拆解层就整体失效（设计缺陷①） */
    const part = api.getPart();
    for (const { mesh } of regionMeshes) part && part.remove(mesh);
    regionMeshes = [];
    activeRegion = null;
    const body = api.getBody();
    if (body) body.visible = true;
  }

  /* ---- 视图吸附 ---- */
  /* ---- 视角平滑飞行（★ 2026-12-04 参考 core.flyTo 全景同款：600ms smoothstep 插值，
     controls 飞行期间禁用——替代瞬移，用户反馈"视角控制参考全景模式"） ---- */
  let flyAnim = null;
  function flyTo(pos, tgt, dur = 600) {
    flyAnim = {
      startPos: api.getCam().camera.position.clone(), endPos: pos.clone(),
      startTgt: api.getCam().controls.target.clone(), endTgt: tgt.clone(),
      t0: performance.now(), dur,
    };
    api.getCam().controls.enabled = false;
  }
  function tickFly() {
    if (!flyAnim) return;
    const { camera, controls } = api.getCam();
    const t = Math.min(1, (performance.now() - flyAnim.t0) / flyAnim.dur);
    const e = t * t * (3 - 2 * t);
    camera.position.lerpVectors(flyAnim.startPos, flyAnim.endPos, e);
    controls.target.lerpVectors(flyAnim.startTgt, flyAnim.endTgt, e);
    if (t >= 1) { flyAnim = null; controls.enabled = true; }
  }

  function snapView(v) {
    const part = api.getPart();
    const { camera, controls } = api.getCam();
    const c = part.position.clone();
    const bb = new THREE.Box3().setFromObject(api.getBody() || part);
    /* 视距按包围盒对角线 ×0.8（1.5× 会把 2m 梁推得太远，画面只剩细条） */
    const d = Math.max(bb.getSize(new THREE.Vector3()).length() * 0.8, 500);
    const dir = new THREE.Vector3(...v.dir).normalize().multiplyScalar(d);
    flyTo(c.clone().add(dir), c, 600);          // ★ 平滑飞行（全景同款）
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

  /* ---- 拆解块文字调节（★ 用户需求：XYZ 轴 + 顺/逆时针旋转 + 理解描述与轴贴合） ----
   *  弹窗数值输入 → bake 进该块几何（首改时克隆脱离缓存），并记录进修改意见导出。 */
  const D2R = Math.PI / 180;
  function applyXform(rid, t) {
    const code = api.getCode();
    if (!regionMeshes.length) regionMeshes = mountMeshes();
    const rec = regionMeshes.find(m => m.id === rid);
    if (!rec) return;
    const mesh = rec.mesh;
    if (!mesh.userData.cloned) {                // 首改克隆，保护共享缓存几何
      mesh.geometry = mesh.geometry.clone();
      mesh.userData.cloned = true;
    }
    const g = mesh.geometry;
    g.computeBoundingBox();
    const c = g.boundingBox.getCenter(new THREE.Vector3());
    g.translate(-c.x, -c.y, -c.z);
    if (t.rx) g.rotateX(t.rx * D2R);
    if (t.ry) g.rotateY(t.ry * D2R);
    if (t.rz) g.rotateZ(t.rz * D2R);
    g.translate(c.x + (t.dx || 0), c.y + (t.dy || 0), c.z + (t.dz || 0));
    g.computeVertexNormals();
    g.computeBoundingBox();
    /* 记录累计变换 → 修改意见导出（kind: 变换记录） */
    const k = `gen3_study_region_xform_${code}_${rid}`;
    const prev = (() => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch { return {}; } })();
    const cur = {
      dx: (prev.dx || 0) + (t.dx || 0), dy: (prev.dy || 0) + (t.dy || 0),
      dz: (prev.dz || 0) + (t.dz || 0), rx: (prev.rx || 0) + (t.rx || 0),
      ry: (prev.ry || 0) + (t.ry || 0), rz: (prev.rz || 0) + (t.rz || 0),
      ts: new Date().toLocaleString(),
    };
    localStorage.setItem(k, JSON.stringify(cur));
    /* 弹窗文字与轴贴合：给出可读的调节摘要 */
    const parts = [];
    if (t.dx) parts.push(`沿 X ${t.dx > 0 ? "+" : ""}${t.dx}mm`);
    if (t.dy) parts.push(`沿 Y ${t.dy > 0 ? "+" : ""}${t.dy}mm`);
    if (t.dz) parts.push(`沿 Z ${t.dz > 0 ? "+" : ""}${t.dz}mm`);
    if (t.rx) parts.push(`绕 X 轴 ${t.rx > 0 ? "逆" : "顺"}时针 ${Math.abs(t.rx)}°`);
    if (t.ry) parts.push(`绕 Y 轴 ${t.ry > 0 ? "逆" : "顺"}时针 ${Math.abs(t.ry)}°`);
    if (t.rz) parts.push(`绕 Z 轴 ${t.rz > 0 ? "逆" : "顺"}时针 ${Math.abs(t.rz)}°`);
    $("#popXf").textContent = "本次调节：" + (parts.join(" · ") || "无") +
      `（累计 dx${cur.dx} dy${cur.dy} dz${cur.dz} / rx${cur.rx}° ry${cur.ry}° rz${cur.rz}°）`;
  }

  /* ---- 选中块的 XYZ 轴指示（三色箭头，随选随显） ---- */
  let axisGroup = null;
  function showAxes(rid) {
    hideAxes();
    const part = api.getPart();
    if (!part || !rid) return;
    const rec = (regionMeshes.length ? regionMeshes : mountMeshes()).find(m => m.id === rid);
    if (!rec) return;
    rec.mesh.geometry.computeBoundingBox();
    const c = rec.mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
    const bb = new THREE.Box3().setFromObject(part);
    const len = Math.max(bb.getSize(new THREE.Vector3()).length() * 0.18, 120);
    axisGroup = new THREE.Group();
    const mk = (dir, color) => {
      const a = new THREE.ArrowHelper(new THREE.Vector3(...dir).normalize(),
        new THREE.Vector3(0, 0, 0), len, color, len * 0.18, len * 0.1);
      return a;
    };
    axisGroup.add(mk([1, 0, 0], 0xe85a4f));   // X 红
    axisGroup.add(mk([0, 1, 0], 0x5fd08a));   // Y 绿
    axisGroup.add(mk([0, 0, 1], 0x5aa0e8));   // Z 蓝
    axisGroup.position.copy(c).add(part.position);
    part.add(axisGroup);
  }
  function hideAxes() {
    if (axisGroup) { api.getPart() && api.getPart().remove(axisGroup); axisGroup = null; }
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
      `${localStorage.getItem("gen3_study_region_" + code + "_" + d.id) ? "✎ " : ""}` +
      `${d.id} · ${d.name}</button>`).join("");
    $("#stuRegions").querySelectorAll("button").forEach((b) => {
      b.onclick = () => {
        const d = defs.regions.find((x) => x.id === b.dataset.rid);
        const id = activeRegion === d.id ? null : d.id;
        highlight(id);
        showAxes(id);                       // 选中即显示 XYZ 轴指示（取消选中隐藏）
        $("#stuRegionNote").textContent =
          (id ? "已高亮：" : "") + d.id + " · " + d.name + " —— " + d.note;
        api.onRegionSelect && api.onRegionSelect(id);   // 面板点选也弹 AI 理解
      };
    });
    $("#stuRegionNote").textContent = "点击字母按钮高亮对应结构（含 XYZ 轴指示与 AI 弹窗）；也可以直接在 3D 里单击任意小块。";
    /* ★ 拆解层常驻挂载（默认彩色分区显示，替代单色实体）——
     *   3D 左键单击小块 = 拾取 + AI 理解弹窗（diy.js 拾取拆解层） */
    if (api.getGeo()) {
      if (!regionMeshes.length) regionMeshes = mountMeshes();
      const bd = api.getBody();
      if (bd) bd.visible = false;
      for (const { mesh } of regionMeshes) {
        mesh.visible = true;
        mesh.material.opacity = 1;
        mesh.material.emissive && mesh.material.emissive.setHex(0x000000);
      }
      activeRegion = null;
    }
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
    /* ② 反馈机制优化：「AI 吸收包」一次打包全部反馈（解读/拆解纠正/理解/反馈/修正），
       下载 + 尝试复制到剪贴板——发给 AI 一份即全量吸收，不用挨个键找（设计缺陷②） */
    $("#stuExport").onclick = () => {
      const all = {};
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith("gen3_")) {
          try { all[k] = JSON.parse(localStorage.getItem(k)); }
          catch { all[k] = localStorage.getItem(k); }      // 纯文本键（如解读模板）原样带出
        }
      }
      const txt = JSON.stringify(all, null, 2);
      const blob = new Blob([txt], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "gen3_ai_pack.json";
      a.click();
      try { navigator.clipboard.writeText(txt); } catch (_) {}
      $("#stuStat").textContent = "✓ 已导出 gen3_ai_pack.json 并复制到剪贴板 —— 整份发给 AI 即全量吸收";
    };
    /* ③ 模板固化修复：保存过解读的用户也能拿到最新 AI 版（设计缺陷③） */
    $("#stuReset").onclick = () => {
      ta.value = makeTemplate(defs);
      localStorage.removeItem(key);
      $("#stuStat").textContent = "✓ 已还原为最新 AI 模板（你的旧解读已清出——如需保留请先复制）";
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

  return { refresh, highlight, dispose: unmount, tickFly,
    select: (rid) => { highlight(rid); showAxes(rid || null); },
    applyXform,
    getDefs: () => getDefs(api.getCode()),
    drawingOf,
    get activeRegion() { return activeRegion; }, get curView() { return curView; } };
}
