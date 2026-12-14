"use client";
import { Avatar } from "./Avatar";

/** Original wordmark: "Sketch & Seal" with a wax-seal badge. */
export function Logo({ small = false }: { small?: boolean }) {
  return (
    <div className={`flex items-center gap-3 select-none ${small ? "" : "flex-col sm:flex-row"}`}>
      <svg viewBox="-3 -3 70 70" width={small ? 40 : 72} height={small ? 40 : 72} aria-hidden>
        <path d="M32 0 l7 6 9-2 3 9 9 3-2 9 6 7-6 7 2 9-9 3-3 9-9-2-7 6-7-6-9 2-3-9-9-3 2-9-6-7 6-7-2-9 9-3 3-9 9 2z" fill="#ef4459" stroke="#2b1d2f" strokeWidth="3" strokeLinejoin="round" />
        <circle cx="32" cy="32" r="15" fill="#c92f45" stroke="#2b1d2f" strokeWidth="2" />
        <path d="M24.5 35.5 l14-14 4 4-14 14-6 2z" fill="#ffd23f" stroke="#2b1d2f" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <h1
        className={`font-display font-black tracking-tight text-white ${small ? "text-3xl" : "text-5xl sm:text-7xl"}`}
        style={{ textShadow: "0 4px 0 #2b1d2f, 3px 0 0 #2b1d2f, -3px 0 0 #2b1d2f, 0 -3px 0 #2b1d2f" }}
      >
        Sketch <span className="text-warning">&amp;</span> Seal
      </h1>
    </div>
  );
}

export function SealRow() {
  return (
    <div className="flex gap-1 sm:gap-2">
      {[0, 2, 4, 6, 7, 9, 11, 13].map((c, i) => (
        <Avatar key={c} avatar={[c, (i * 7) % 31, (i * 5) % 24]} size={44} crown={i === 1} className="drop-shadow" />
      ))}
    </div>
  );
}
