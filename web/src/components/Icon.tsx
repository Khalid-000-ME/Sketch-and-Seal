"use client";
/**
 * Playful "sticker" icon set drawn for Sketch & Seal: thick ink outline + flat theme colours,
 * matching the avatars and the wax-seal logo. 24×24 grid.
 */
const INK = "#2b1d2f";
const C = {
  coral: "#ff6b4a", purple: "#7c4dff", teal: "#13c4a3", yellow: "#ffd23f", red: "#ef4459",
  blue: "#3aa0ff", pink: "#ff8fab", green: "#2fbf5b", cream: "#fffaf2", grey: "#c9bfc9", brown: "#c58b5c",
};
const s = { stroke: INK, strokeWidth: 1.8, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

const ICONS = {
  users: <><circle cx="9" cy="8" r="3.5" fill={C.coral} {...s} /><path d="M2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6z" fill={C.coral} {...s} /><circle cx="16.5" cy="9" r="3" fill={C.teal} {...s} /><path d="M15 14.3c3.6-.6 6.5 1.4 6.5 5.7h-5" fill={C.teal} {...s} /></>,
  globe: <><circle cx="12" cy="12" r="9" fill={C.blue} {...s} /><path d="M7 7c2 1 2 3 4 3s1 3 3 3 2 3 1 5M15 4c-1 2 1 3 3 3" fill="none" {...s} /><path d="M6 15c1-1 3 0 3 2" fill="none" {...s} /></>,
  clock: <><circle cx="12" cy="13" r="8" fill={C.cream} {...s} /><path d="M12 9v4l3 2" fill="none" {...s} /><circle cx="6" cy="4.5" r="2" fill={C.coral} {...s} /><circle cx="18" cy="4.5" r="2" fill={C.coral} {...s} /></>,
  repeat: <><path d="M4 11V9a3 3 0 0 1 3-3h11M15 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H6M9 21l-3-3 3-3" fill="none" {...s} strokeWidth={2.4} stroke={C.purple} /><path d="M4 11V9a3 3 0 0 1 3-3h11M15 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H6M9 21l-3-3 3-3" fill="none" {...s} strokeWidth={0.8} /></>,
  mask: <><path d="M2.5 9c3-2 6-2 9.5 0 3.5-2 6.5-2 9.5 0-.5 5-3 8-6 8-2 0-2.5-2-3.5-2s-1.5 2-3.5 2c-3 0-5.5-3-6-8z" fill={C.purple} {...s} /><ellipse cx="8" cy="11.5" rx="2" ry="1.3" fill={INK} /><ellipse cx="16" cy="11.5" rx="2" ry="1.3" fill={INK} /></>,
  cards: <><rect x="3" y="6" width="10" height="14" rx="2" fill={C.yellow} {...s} transform="rotate(-10 8 13)" /><rect x="10" y="4" width="10" height="14" rx="2" fill={C.coral} {...s} transform="rotate(8 15 11)" /><path d="M13.5 9.5h4M13 12.5h3" {...s} transform="rotate(8 15 11)" /></>,
  bulb: <><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" fill={C.yellow} {...s} /><rect x="9.5" y="16" width="5" height="4" rx="1" fill={C.grey} {...s} /><path d="M10.5 9.5l1.5 2 1.5-2" fill="none" {...s} /></>,
  shield: <><path d="M12 2.5l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10v-6z" fill={C.teal} {...s} /><path d="M8 12l3 3 5-6" fill="none" {...s} strokeWidth={2.2} /></>,
  pencil: <><path d="M4 20l1-5L16 4l4 4L9 19z" fill={C.yellow} {...s} /><path d="M16 4l4 4 1-1a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0z" fill={C.pink} {...s} /><path d="M4 20l1-5 4 4z" fill={C.cream} {...s} /><path d="M4 20l.5-2 1.5 1.5z" fill={INK} /></>,
  copy: <><rect x="8" y="8" width="12" height="13" rx="2" fill={C.cream} {...s} /><rect x="4" y="3" width="12" height="13" rx="2" fill={C.teal} {...s} /><path d="M7.5 7.5h5M7.5 10.5h5" {...s} /></>,
  lock: <><path d="M7.5 11V8a4.5 4.5 0 0 1 9 0v3" fill="none" {...s} strokeWidth={2.4} /><rect x="4.5" y="11" width="15" height="10" rx="2.5" fill={C.red} {...s} /><circle cx="12" cy="15.5" r="1.6" fill={INK} /><path d="M12 16v2" {...s} /></>,
  sound: <><path d="M3 9.5h4l5-4.5v14l-5-4.5H3z" fill={C.purple} {...s} /><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" {...s} /></>,
  mute: <><path d="M3 9.5h4l5-4.5v14l-5-4.5H3z" fill={C.grey} {...s} /><path d="M15.5 9.5l5 5M20.5 9.5l-5 5" {...s} strokeWidth={2.2} /></>,
  thumbUp: <><path d="M7 10l4-7c1.5 0 2.5 1 2.2 2.6L12.8 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7z" fill={C.green} {...s} /><rect x="2.5" y="10" width="4.5" height="10" rx="1" fill={C.teal} {...s} /></>,
  thumbDown: <><path d="M7 14l4 7c1.5 0 2.5-1 2.2-2.6L12.8 15H19a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.8 4H7z" fill={C.red} {...s} /><rect x="2.5" y="4" width="4.5" height="10" rx="1" fill={C.coral} {...s} /></>,
  trophy: <><path d="M7 3h10v6a5 5 0 0 1-10 0z" fill={C.yellow} {...s} /><path d="M7 5H4a3 3 0 0 0 3 5M17 5h3a3 3 0 0 1-3 5" fill="none" {...s} /><path d="M10.5 14h3l.5 3h-4z" fill={C.yellow} {...s} /><rect x="7.5" y="17" width="9" height="4" rx="1" fill={C.brown} {...s} /></>,
  dice: <><rect x="3.5" y="3.5" width="17" height="17" rx="4" fill={C.cream} {...s} transform="rotate(-8 12 12)" /><g fill={INK} transform="rotate(-8 12 12)"><circle cx="8" cy="8" r="1.5" /><circle cx="16" cy="8" r="1.5" /><circle cx="12" cy="12" r="1.5" /><circle cx="8" cy="16" r="1.5" /><circle cx="16" cy="16" r="1.5" /></g></>,
  seal: <><path d="M12 4c5 0 8 3.5 8 8.5 0 4.5-3.5 7.5-8 7.5s-8-3-8-7.5C4 7.5 7 4 12 4z" fill={C.purple} {...s} /><path d="M3 19c1-1.5 2.5-2 4-1.5M21 19c-1-1.5-2.5-2-4-1.5" fill="none" {...s} /><circle cx="9.5" cy="10.5" r="1.2" fill={INK} /><circle cx="14.5" cy="10.5" r="1.2" fill={INK} /><path d="M10 14q2 1.6 4 0" fill="none" {...s} /></>,
  news: <><rect x="3" y="4" width="15" height="16" rx="2" fill={C.cream} {...s} /><path d="M18 8h2.5v10a2 2 0 0 1-2 2H16" fill={C.grey} {...s} /><rect x="6" y="7" width="9" height="4" rx="1" fill={C.coral} {...s} /><path d="M6 14h9M6 17h6" {...s} /></>,
  key: <><circle cx="8" cy="12" r="4.5" fill={C.yellow} {...s} /><circle cx="7" cy="12" r="1.3" fill={INK} /><path d="M12.5 12H21v3M17.5 12v2.5" fill="none" {...s} strokeWidth={2.2} /></>,
  boot: <><path d="M6 3h7v9l6 3a2.5 2.5 0 0 1 1.5 2.3V20H4V3z" fill={C.brown} {...s} /><path d="M4 17.5h16.5M8 6h5M8 9h5" {...s} /></>,
  ban: <><circle cx="12" cy="12" r="9" fill={C.red} {...s} /><path d="M6.5 6.5l11 11" stroke={C.cream} strokeWidth={3} strokeLinecap="round" /></>,
  flag: <><path d="M5 21V4" {...s} strokeWidth={2.2} /><path d="M5 4h11l-2.5 4L16 12H5" fill={C.coral} {...s} /></>,
  brush: <><path d="M13 13l7-9a1.5 1.5 0 0 1 2 2l-8 8z" fill={C.brown} {...s} /><path d="M12 12.5c-3 0-4 2-4 4 0 1.5-1 2.5-3 3 4 1.5 9 .5 9-3.5 0-1.5-1-2.5-2-3.5z" fill={C.purple} {...s} /></>,
  eraser: <><path d="M3 16l9-9 7 7-6 6H8z" fill={C.pink} {...s} /><path d="M7.5 11.5l7 7" {...s} /><path d="M12 20h9" {...s} /></>,
  bucket: <><path d="M5 9l7-6 8 8-7 7z" fill={C.cream} {...s} /><path d="M5 9l8 8" {...s} /><path d="M19.5 14c1.5 2 2 3 2 4a2 2 0 0 1-4 0c0-1 .5-2 2-4z" fill={C.blue} {...s} /></>,
  undo: <><path d="M9 5L4 10l5 5" fill="none" {...s} strokeWidth={2.4} /><path d="M4 10h10a6 6 0 0 1 0 12h-3" fill="none" {...s} strokeWidth={2.4} /></>,
  trash: <><path d="M5.5 7h13l-1 13a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z" fill={C.red} {...s} /><path d="M3.5 7h17M9 7V4h6v3M10 11v7M14 11v7" fill="none" {...s} /></>,
  crown: <><path d="M3 18l-.5-11 5 4.5L12 4l4.5 7.5 5-4.5L21 18z" fill={C.yellow} {...s} /><circle cx="12" cy="14.5" r="1.4" fill={C.red} {...s} strokeWidth={1} /></>,
  sparkle: <><path d="M12 2l2 7 7 2-7 2-2 7-2-7-7-2 7-2z" fill={C.yellow} {...s} /><path d="M19 3l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" fill={C.pink} {...s} strokeWidth={1} /></>,
  chain: <><rect x="2.5" y="8.5" width="10" height="7" rx="3.5" fill="none" {...s} strokeWidth={2.4} stroke={C.purple} /><rect x="11.5" y="8.5" width="10" height="7" rx="3.5" fill="none" {...s} strokeWidth={2.4} stroke={C.teal} /></>,
  warning: <><path d="M12 3l10 18H2z" fill={C.yellow} {...s} /><path d="M12 9.5v5" {...s} strokeWidth={2.4} /><circle cx="12" cy="17.6" r="1.2" fill={INK} /></>,
} satisfies Record<string, React.ReactNode>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, className = "", title }: { name: IconName; size?: number; className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className={`inline-block shrink-0 align-middle ${className}`} aria-hidden={!title} role={title ? "img" : undefined}>
      {title && <title>{title}</title>}
      {ICONS[name]}
    </svg>
  );
}
