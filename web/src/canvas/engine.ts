import { type StrokeOp, BRUSH_SIZES, CANVAS_H, CANVAS_W, colorOf } from "@sns/shared";

/**
 * Deterministic op-log renderer (PRD §11). Every client replays the same op log and gets the same pixels:
 * strokes are quadratic-smoothed polylines, eraser = white brush, fill = scanline flood fill (tolerance ~10).
 * Undo pops the last op group and redraws from the nearest cached snapshot (every 20 ops).
 */
export class DrawEngine {
  readonly ctx: CanvasRenderingContext2D;
  private log: StrokeOp[] = [];
  private snapshots = new Map<number, ImageData>(); // log length → pixels
  private live = new Map<number, { color: string; width: number; last: [number, number]; mid: [number, number] }>();

  constructor(private canvas: HTMLCanvasElement) {
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    this.ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    this.wipe();
  }

  get ops() {
    return this.log;
  }

  private wipe() {
    this.ctx.fillStyle = "#ffffff";
    this.ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
    this.live.clear();
  }

  reset(ops: StrokeOp[]) {
    this.log = [];
    this.snapshots.clear();
    this.wipe();
    for (const op of ops) this.apply(op);
  }

  apply(op: StrokeOp) {
    switch (op.t) {
      case "clear":
        this.log = [];
        this.snapshots.clear();
        this.wipe();
        return;
      case "undo":
        this.undo();
        return;
      default:
        this.log.push(op);
        this.render(op);
        if (this.log.length % 20 === 0 && (op.t === "end" || op.t === "fill")) {
          this.snapshots.set(this.log.length, this.ctx.getImageData(0, 0, CANVAS_W, CANVAS_H));
        }
    }
  }

  private render(op: StrokeOp) {
    const c = this.ctx;
    if (op.t === "begin") {
      const color = op.tool === "eraser" ? "#ffffff" : colorOf(op.color);
      const width = BRUSH_SIZES[op.size];
      this.live.set(op.id, { color, width, last: [op.x, op.y], mid: [op.x, op.y] });
      c.fillStyle = color;
      c.beginPath();
      c.arc(op.x, op.y, width / 2, 0, Math.PI * 2);
      c.fill();
    } else if (op.t === "pts") {
      const s = this.live.get(op.id);
      if (!s) return;
      c.strokeStyle = s.color;
      c.lineWidth = s.width;
      c.lineCap = "round";
      c.lineJoin = "round";
      for (let i = 0; i + 1 < op.pts.length; i += 2) {
        const p: [number, number] = [op.pts[i], op.pts[i + 1]];
        const mid: [number, number] = [(s.last[0] + p[0]) / 2, (s.last[1] + p[1]) / 2];
        c.beginPath();
        c.moveTo(s.mid[0], s.mid[1]);
        c.quadraticCurveTo(s.last[0], s.last[1], mid[0], mid[1]);
        c.stroke();
        s.last = p;
        s.mid = mid;
      }
    } else if (op.t === "end") {
      const s = this.live.get(op.id);
      if (s) {
        c.strokeStyle = s.color;
        c.lineWidth = s.width;
        c.lineCap = "round";
        c.beginPath();
        c.moveTo(s.mid[0], s.mid[1]);
        c.lineTo(s.last[0], s.last[1]);
        c.stroke();
      }
      this.live.delete(op.id);
    } else if (op.t === "fill") {
      floodFill(this.ctx, Math.round(op.x), Math.round(op.y), colorOf(op.color));
    }
  }

  undo() {
    if (!this.log.length) return;
    const last = this.log[this.log.length - 1];
    if (last.t === "fill") this.log.pop();
    else if ("id" in last) {
      const id = last.id;
      while (this.log.length) {
        const o = this.log[this.log.length - 1];
        if (!("id" in o) || o.id !== id) break;
        this.log.pop();
        if (o.t === "begin") break;
      }
    } else this.log.pop();
    // redraw from the nearest snapshot ≤ log length
    let base = 0;
    for (const k of this.snapshots.keys()) if (k <= this.log.length && k > base) base = k;
    for (const k of [...this.snapshots.keys()]) if (k > this.log.length) this.snapshots.delete(k);
    this.live.clear();
    if (base) this.ctx.putImageData(this.snapshots.get(base)!, 0, 0);
    else this.wipe();
    for (let i = base; i < this.log.length; i++) this.render(this.log[i]);
  }

  toDataURL() {
    return this.canvas.toDataURL("image/png");
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** Scanline flood fill with colour tolerance (so anti-aliased edges get filled too). */
export function floodFill(ctx: CanvasRenderingContext2D, x0: number, y0: number, hex: string, tol = 10) {
  const W = CANVAS_W, H = CANVAS_H;
  if (x0 < 0 || y0 < 0 || x0 >= W || y0 >= H) return;
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  const [fr, fg, fb] = hexToRgb(hex);
  const i0 = (y0 * W + x0) * 4;
  const [tr, tg, tb] = [d[i0], d[i0 + 1], d[i0 + 2]];
  if (Math.abs(tr - fr) <= tol && Math.abs(tg - fg) <= tol && Math.abs(tb - fb) <= tol) return;
  const match = (i: number) => Math.abs(d[i] - tr) <= tol * 3 && Math.abs(d[i + 1] - tg) <= tol * 3 && Math.abs(d[i + 2] - tb) <= tol * 3;
  const seen = new Uint8Array(W * H);
  const stack: number[] = [x0, y0];
  while (stack.length) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    while (x >= 0 && !seen[y * W + x] && match((y * W + x) * 4)) x--;
    x++;
    let up = false, down = false;
    while (x < W && !seen[y * W + x] && match((y * W + x) * 4)) {
      const p = y * W + x;
      seen[p] = 1;
      const i = p * 4;
      d[i] = fr; d[i + 1] = fg; d[i + 2] = fb; d[i + 3] = 255;
      if (y > 0) {
        const q = p - W;
        if (!seen[q] && match(q * 4)) { if (!up) { stack.push(x, y - 1); up = true; } } else up = false;
      }
      if (y < H - 1) {
        const q = p + W;
        if (!seen[q] && match(q * 4)) { if (!down) { stack.push(x, y + 1); down = true; } } else down = false;
      }
      x++;
    }
  }
  ctx.putImageData(img, 0, 0);
}
