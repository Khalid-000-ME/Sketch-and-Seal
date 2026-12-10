"use client";
import { Icon } from "./Icon";
import { useState } from "react";
import type { PublicPlayer } from "@sns/shared";
import { Avatar } from "./Avatar";
import { getSocket, toggleMute, toast, useGame } from "@/lib/store";

export function PlayerList() {
  const room = useGame((s) => s.room)!;
  const muted = useGame((s) => s.muted);
  const votes = useGame((s) => s.voteKicks);
  const pending = useGame((s) => s.pendingGuessers);
  const [menu, setMenu] = useState<PublicPlayer | null>(null);
  const ranked = [...room.players].sort((a, b) => b.score - a.score);
  const rankOf = (p: PublicPlayer) => ranked.findIndex((x) => x.score === p.score) + 1;
  const leader = room.state !== "LOBBY" && ranked[0]?.score > 0 ? ranked[0].seat : -1;
  const meHost = room.players.find((p) => p.seat === room.you)?.isHost;

  return (
    <aside className="sticker overflow-hidden flex flex-col self-start w-full">
      {[...room.players].sort((a, b) => a.seat - b.seat).map((p, i) => {
        const drawing = room.state === "IN_GAME" && room.turn.drawerSeat === p.seat && room.turn.state !== "NONE";
        const you = p.seat === room.you;
        return (
          <button
            key={p.seat}
            onClick={() => !you && setMenu(p)}
            className={`flex items-center gap-2 px-2 py-1.5 text-left border-b-2 border-base-300 last:border-0 transition
              ${p.guessed ? "bg-success/25" : i % 2 ? "bg-base-200/60" : ""} ${!you ? "hover:bg-secondary/10 cursor-pointer" : "cursor-default"}
              ${!p.connected ? "opacity-50" : ""}`}
          >
            <span className="font-black w-8 text-sm">#{rankOf(p)}</span>
            <span className="flex-1 min-w-0 text-center leading-tight">
              <span className={`block truncate font-bold ${you ? "text-secondary" : ""}`}>
                {p.isHost && <Icon name="key" size={16} title="Room owner" className="mr-1" />}
                {p.name}{you && " (You)"}
                {muted.includes(p.seat) && <Icon name="mute" size={16} className="ml-1" />}
              </span>
              <span className="text-sm">{p.score} points</span>
              {p.spectating && <span className="badge badge-xs badge-ghost ml-1">spectating</span>}
              {p.isGuest && room.adapter === "fhevm" && <span className="badge badge-xs ml-1">guest</span>}
              {votes[p.seat] && <span className="badge badge-xs badge-error ml-1">kick {votes[p.seat].votes}/{votes[p.seat].needed}</span>}
            </span>
            {pending.includes(p.seat) && <span className="loading loading-dots loading-xs" title="Encrypted guess being checked" />}
            <span className="relative shrink-0">
              <Avatar avatar={p.avatar} size={48} crown={p.seat === leader} />
              {drawing && <span className="absolute -left-3 -bottom-1 animate-wiggle" title="Drawing"><Icon name="pencil" size={24} /></span>}
            </span>
          </button>
        );
      })}

      {menu && (
        <dialog className="modal modal-open" onClick={() => setMenu(null)}>
          <div className="modal-box sticker max-w-xs" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-col items-center gap-1">
              <Avatar avatar={menu.avatar} size={96} />
              <h3 className="font-display text-2xl">{menu.name}</h3>
            </div>
            <div className="flex flex-col gap-2 mt-4">
              <button className="btn btn-warning" onClick={() => { getSocket().emit("voteKick", { targetSeat: menu.seat }); toast(`You voted to kick ${menu.name}`, "warning"); setMenu(null); }}><Icon name="boot" /> Votekick</button>
              {meHost && room.isPrivate && (
                <button className="btn btn-error" onClick={() => { getSocket().emit("kick", { targetSeat: menu.seat }); setMenu(null); }}><Icon name="ban" /> Kick (host)</button>
              )}
              <button className="btn" onClick={() => { toggleMute(menu.seat); setMenu(null); }}><Icon name={muted.includes(menu.seat) ? "sound" : "mute"} /> {muted.includes(menu.seat) ? "Unmute" : "Mute"}</button>
              <button className="btn btn-ghost" onClick={() => {
                const reason = prompt(`Why are you reporting ${menu.name}?`, "Drawing the word / spelling it");
                if (reason) getSocket().emit("report", { targetSeat: menu.seat, reason });
                setMenu(null);
              }}><Icon name="flag" /> Report</button>
            </div>
          </div>
        </dialog>
      )}
    </aside>
  );
}
