"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { type StrokeOp, PALETTE, BRUSH_SIZES, CANVAS_W, CANVAS_H, customColorId } from "@sns/shared";
import { DrawEngine } from "@/canvas/engine";
import { Icon } from "./Icon";
import { getSocket, useGame } from "@/lib/store";

type Tool = "brush" | "eraser" | "fill";
type Size = 1 | 2 | 3 | 4 | 5;

export function Canvas({ canDraw, overlay }: { canDraw: boolean; overlay?: ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const engine = useRef<DrawEngine | null>(null);
  const [tool, setTool] = useState<Tool>("brush");
  const [color, setColor] = useState(13); // black
  const [custom, setCustom] = useState("#ff6b4a");
  const [size, setSize] = useState<Size>(2);
  const outbox = useRef<StrokeOp[]>([]);
  const strokeId = useRef(Date.now() % 100000);
  const drawing = useRef<{ id: number; pts: number[] } | null>(null);

  // engine + remote ops
  useEffect(() => {
    engine.current = new DrawEngine(ref.current!);
    const st = useGame.getState();
    if (st.room?.strokes?.length) engine.current.reset(st.room.strokes);
    const listener = (ops: StrokeOp[], reset?: StrokeOp[]) => {
      if (reset) engine.current?.reset(reset);
      for (const op of ops) engine.current?.apply(op);
    };
    st.opListeners.add(listener);
    return () => void st.opListeners.delete(listener);
  }, []);

  // 30 Hz batched sender (PRD §11)
  useEffect(() => {
    if (!canDraw) return;
    const t = setInterval(() => {
      const d = drawing.current;
      if (d && d.pts.length) {
        outbox.current.push({ t: "pts", id: d.id, pts: d.pts });
        d.pts = [];
      }
      if (outbox.current.length) {
        getSocket().emit("draw", { ops: outbox.current });
        outbox.current = [];
      }
    }, 33);
    return () => clearInterval(t);
  }, [canDraw]);

  const emit = (op: StrokeOp) => {
    engine.current?.apply(op);
    outbox.current.push(op);
  };

  const toLogical = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * CANVAS_W), Math.round(((e.clientY - r.top) / r.height) * CANVAS_H)] as const;
  };

  const down = (e: React.PointerEvent) => {
    if (!canDraw) return;
    e.preventDefault();
    const [x, y] = toLogical(e);
    const id = ++strokeId.current;
    if (tool === "fill") return emit({ t: "fill", id, color, x, y });
    ref.current!.setPointerCapture(e.pointerId);
    // stylus pressure (optional): bump size for firm pressure
    const sz = (e.pointerType === "pen" && e.pressure > 0.7 ? Math.min(5, size + 1) : size) as Size;
    emit({ t: "begin", id, tool: tool === "eraser" ? "eraser" : "brush", color, size: sz, x, y });
    drawing.current = { id, pts: [] };
  };
  const move = (e: React.PointerEvent) => {
    const d = drawing.current;
    if (!d) return;
    const [x, y] = toLogical(e);
    engine.current?.apply({ t: "pts", id: d.id, pts: [x, y] });
    // keep local log in sync: engine already logged the point; queue for the network only
    d.pts.push(x, y);
    // engine logs pts per call; the sent batch is the same points, so remote replay matches
  };
  const up = () => {
    const d = drawing.current;
    if (!d) return;
    if (d.pts.length) outbox.current.push({ t: "pts", id: d.id, pts: d.pts });
    emit({ t: "end", id: d.id });
    drawing.current = null;
  };

  // keyboard shortcuts: B brush, E eraser, F fill, Ctrl+Z undo, 1–5 size
  useEffect(() => {
    if (!canDraw) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); emit({ t: "undo" }); return; }
      const k = e.key.toLowerCase();
      if (k === "b") setTool("brush");
      else if (k === "e") setTool("eraser");
      else if (k === "f") setTool("fill");
      else if (["1", "2", "3", "4", "5"].includes(k)) setSize(Number(k) as Size);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canDraw]);

  return (
    <div className="flex flex-col gap-2 h-full mx-auto w-full" style={{ maxWidth: "calc((100vh - 290px) * 4 / 3)", minWidth: "min(100%, 320px)" }}>
      <div className="relative sticker overflow-hidden aspect-[4/3] w-full bg-white">
        <canvas
          ref={ref}
          className={`draw-surface w-full h-full ${canDraw ? (tool === "fill" ? "cursor-cell" : "cursor-crosshair") : "cursor-default"}`}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={(e) => { if (e.buttons === 0) up(); }}
        />
        {overlay}
      </div>
      {canDraw && (
        <div className="sticker p-2 flex flex-wrap items-center justify-center gap-2">
          <div className="grid grid-rows-2 grid-flow-col gap-0.5 rounded-lg overflow-hidden border-2 border-neutral">
            {PALETTE.map((c, i) => (
              <button
                key={c}
                title={c}
                onClick={() => { setColor(i); if (tool === "eraser") setTool("brush"); }}
                className={`w-6 h-6 ${color === i ? "ring-4 ring-inset ring-secondary" : ""}`}
                style={{ background: c }}
              />
            ))}
          </div>
          <label className="tooltip" data-tip="Custom colour">
            <input
              type="color"
              value={custom}
              onChange={(e) => { setCustom(e.target.value); setColor(customColorId(e.target.value)); }}
              className="w-9 h-9 rounded-lg border-2 border-neutral cursor-pointer"
            />
          </label>
          <div className="join">
            {([1, 2, 3, 4, 5] as Size[]).map((s) => (
              <button key={s} className={`join-item btn btn-sm btn-square ${size === s ? "btn-secondary" : ""}`} onClick={() => setSize(s)} title={`Size ${s} (${s})`}>
                <span className="rounded-full bg-current" style={{ width: Math.max(3, BRUSH_SIZES[s] / 2.2), height: Math.max(3, BRUSH_SIZES[s] / 2.2) }} />
              </button>
            ))}
          </div>
          <div className="join">
            <button className={`join-item btn btn-sm ${tool === "brush" ? "btn-primary" : ""}`} onClick={() => setTool("brush")} title="Brush (B)"><Icon name="brush" /></button>
            <button className={`join-item btn btn-sm ${tool === "eraser" ? "btn-primary" : ""}`} onClick={() => setTool("eraser")} title="Eraser (E)"><Icon name="eraser" /></button>
            <button className={`join-item btn btn-sm ${tool === "fill" ? "btn-primary" : ""}`} onClick={() => setTool("fill")} title="Fill (F)"><Icon name="bucket" /></button>
          </div>
          <div className="join">
            <button className="join-item btn btn-sm" onClick={() => emit({ t: "undo" })} title="Undo (Ctrl+Z)" aria-label="Undo"><Icon name="undo" /></button>
            <button className="join-item btn btn-sm btn-error" onClick={() => emit({ t: "clear" })} title="Clear" aria-label="Clear"><Icon name="trash" /></button>
          </div>
        </div>
      )}
    </div>
  );
}
