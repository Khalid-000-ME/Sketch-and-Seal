"use client";
import type { Avatar as AvatarT } from "@sns/shared";

/**
 * Original procedural avatar art: a round "seal-pup" blob with a body colour (18), eyes (31) and mouth (24).
 * Eyes/mouths are generated from small parameter tables, so every combination is distinct.
 */
export const BODY_COLORS = [
  "#ff6b4a", "#ff9f1c", "#ffd23f", "#9bdb4d", "#2fbf5b", "#13c4a3", "#3ad4e0", "#3aa0ff", "#5b6cff",
  "#7c4dff", "#b04dff", "#ff5fb0", "#ff8fab", "#c58b5c", "#8d6e63", "#9e9e9e", "#f5f5f5", "#3d3d4e",
];

const INK = "#2b1d2f";

function Eyes({ v }: { v: number }) {
  const kind = v % 8; // shape family
  const mod = Math.floor(v / 8); // 0..3 variant (size / spacing / pupil)
  const dx = 13 + (mod % 2) * 3;
  const r = 5 + (mod >> 1);
  const L = 50 - dx, R = 50 + dx, y = 44;
  switch (kind) {
    case 0: return <g fill={INK}><circle cx={L} cy={y} r={r} /><circle cx={R} cy={y} r={r} /></g>;
    case 1: return <g><circle cx={L} cy={y} r={r + 3} fill="#fff" stroke={INK} strokeWidth={2.5} /><circle cx={R} cy={y} r={r + 3} fill="#fff" stroke={INK} strokeWidth={2.5} /><circle cx={L + (mod - 1.5)} cy={y + 1} r={r - 2} fill={INK} /><circle cx={R + (mod - 1.5)} cy={y + 1} r={r - 2} fill={INK} /></g>;
    case 2: return <g stroke={INK} strokeWidth={3.5} strokeLinecap="round" fill="none"><path d={`M${L - 6} ${y} q6 ${mod % 2 ? -7 : 7} 12 0`} /><path d={`M${R - 6} ${y} q6 ${mod % 2 ? -7 : 7} 12 0`} /></g>;
    case 3: return <g stroke={INK} strokeWidth={3.5} strokeLinecap="round"><path d={`M${L - 5} ${y - 5} l10 10 M${L + 5} ${y - 5} l-10 10`} /><path d={`M${R - 5} ${y - 5} l10 10 M${R + 5} ${y - 5} l-10 10`} /></g>;
    case 4: return <g stroke={INK} strokeWidth={4} strokeLinecap="round"><path d={`M${L - 7} ${y} h14`} /><path d={`M${R - 7} ${y} h14`} />{mod > 1 && <path d={`M${L - 7} ${y - 8} l12 4 M${R + 7} ${y - 8} l-12 4`} strokeWidth={3} />}</g>;
    case 5: return <g><rect x={L - 10} y={y - 8} width={20} height={16} rx={4} fill="#fff" stroke={INK} strokeWidth={3} /><rect x={R - 10} y={y - 8} width={20} height={16} rx={4} fill="#fff" stroke={INK} strokeWidth={3} /><path d={`M${L + 10} ${y} H${R - 10}`} stroke={INK} strokeWidth={3} /><circle cx={L + (mod % 2 ? 3 : -3)} cy={y} r={3.5} fill={INK} /><circle cx={R + (mod % 2 ? 3 : -3)} cy={y} r={3.5} fill={INK} /></g>;
    case 6: return <g fill={INK}><path d={`M${L} ${y + 6} l-7 -7 a4 4 0 0 1 7 -4 a4 4 0 0 1 7 4 z`} fill={mod % 2 ? "#ef4459" : INK} /><path d={`M${R} ${y + 6} l-7 -7 a4 4 0 0 1 7 -4 a4 4 0 0 1 7 4 z`} fill={mod % 2 ? "#ef4459" : INK} /></g>;
    default: return <g><circle cx={L} cy={y} r={r + 1} fill={INK} /><circle cx={R} cy={y} r={mod % 2 ? r + 4 : r - 1} fill={INK} /><circle cx={L + 2} cy={y - 2} r={1.8} fill="#fff" /><circle cx={R + 2} cy={y - 2} r={1.8} fill="#fff" /></g>;
  }
}

function Mouth({ v }: { v: number }) {
  const kind = v % 8;
  const mod = Math.floor(v / 8); // 0..2
  const w = 10 + mod * 3, y = 64;
  const s = { stroke: INK, strokeWidth: 3.5, strokeLinecap: "round" as const, fill: "none" };
  switch (kind) {
    case 0: return <path d={`M${50 - w} ${y} q${w} ${10 + mod * 2} ${w * 2} 0`} {...s} />;
    case 1: return <path d={`M${50 - w} ${y + 6} q${w} -10 ${w * 2} 0`} {...s} />;
    case 2: return <path d={`M${50 - w} ${y} h${w * 2}`} {...s} />;
    case 3: return <ellipse cx={50} cy={y + 2} rx={4 + mod * 2} ry={6 + mod} fill={INK} />;
    case 4: return <g><path d={`M${50 - w} ${y - 2} q${w} 16 ${w * 2} 0 z`} fill={INK} /><path d={`M${50 - w / 2} ${y + 5} q${w / 2} 5 ${w} 0`} fill="#ff8fab" /></g>;
    case 5: return <path d={`M${50 - w} ${y} l${w / 2} 4 l${w / 2} -4 l${w / 2} 4 l${w / 2} -4`} {...s} />;
    case 6: return <g><path d={`M${50 - w} ${y} q${w} 8 ${w * 2} 0`} {...s} /><path d={`M${50 + 2} ${y + 3} q4 9 8 0`} fill="#ef4459" stroke={INK} strokeWidth={2} /></g>;
    default: return <g><path d={`M${50 - 9} ${y} q4.5 6 9 0 q4.5 6 9 0`} {...s} />{mod > 0 && <path d={`M${50 - 3} ${y - 4} h6`} stroke={INK} strokeWidth={3} />}</g>;
  }
}

export function Avatar({ avatar, size = 64, crown = false, className = "" }: { avatar: AvatarT; size?: number; crown?: boolean; className?: string }) {
  const [c, e, m] = avatar;
  const body = BODY_COLORS[c % BODY_COLORS.length];
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} className={className} style={{ overflow: "visible" }} aria-hidden>
      {/* flippers */}
      <ellipse cx={14} cy={78} rx={12} ry={7} fill={body} stroke={INK} strokeWidth={3} transform="rotate(-25 14 78)" />
      <ellipse cx={86} cy={78} rx={12} ry={7} fill={body} stroke={INK} strokeWidth={3} transform="rotate(25 86 78)" />
      {/* body */}
      <path d="M50 10 C78 10 90 34 90 58 C90 84 72 96 50 96 C28 96 10 84 10 58 C10 34 22 10 50 10 Z" fill={body} stroke={INK} strokeWidth={3.5} />
      <ellipse cx={50} cy={76} rx={24} ry={15} fill="#fff" opacity={0.35} />
      {/* whisker dots */}
      <g fill={INK} opacity={0.5}><circle cx={33} cy={60} r={1.6} /><circle cx={29} cy={56} r={1.6} /><circle cx={67} cy={60} r={1.6} /><circle cx={71} cy={56} r={1.6} /></g>
      <Eyes v={e} />
      <Mouth v={m} />
      {crown && (
        <path d="M30 14 L36 -2 L45 10 L50 -6 L55 10 L64 -2 L70 14 Z" fill="#ffd23f" stroke={INK} strokeWidth={3} strokeLinejoin="round" transform="translate(0 4)" />
      )}
    </svg>
  );
}
