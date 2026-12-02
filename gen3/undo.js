/* ============================================================================
 * gen3/undo.js —— 全局撤销栈（2026-12-02 用户需求：所有场景支持 Ctrl+Z 撤回）
 * ----------------------------------------------------------------------------
 * 【设计】单一全局栈，条目 = { label, undo(), redo?() }，闭包捕获上下文。
 *   · DIY 场景：模块位姿/尺寸、孔位添加/移动、螺栓装拆、整件位姿；
 *   · 主场景：移件（右键拖/坐标面板）、复制、删除（删除=从场景移除，undo=放回）；
 *   · 物料导入的撤销也走这里（importItems 不入栈——重建成本低，删除可撤）。
 * 【接入】ui.js / diy.js / core.js 在每次"破坏性变更"前 pushUndo({label, undo})。
 *   Ctrl+Z → pop().undo()；Ctrl+Shift+Z / Ctrl+Y → 重做。
 * ==========================================================================*/

const stack = [];
const redoStack = [];
const MAX = 100;

export function pushUndo(entry) {
  stack.push(entry);
  if (stack.length > MAX) stack.shift();
  redoStack.length = 0;                     // 新操作清空重做分支
}

export function undo() {
  const e = stack.pop();
  if (!e) return null;
  e.undo();
  if (e.redo) redoStack.push(e);
  return e ? e.label : null;
}

export function redo() {
  const e = redoStack.pop();
  if (!e) return null;
  e.redo ? e.redo() : null;
  stack.push(e);
  return e.label;
}

export function clearUndo() {
  stack.length = 0;
  redoStack.length = 0;
}

export function _stackLen() { return stack.length; }

export function wireUndoKeys() {
  addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    if (e.shiftKey) {
      const l = redo();
      if (l) console.log("↻ 重做:", l);
    } else {
      const l = undo();
      if (l) console.log("↩ 撤销:", l);
    }
  });
}
