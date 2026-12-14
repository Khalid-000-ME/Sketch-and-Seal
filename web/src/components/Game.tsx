"use client";
import { Icon } from "./Icon";
import { ZamaPanel } from "./ZamaPanel";
import { useEffect, useState } from "react";
import { blanksFromPattern } from "@sns/shared";
import { chooseWord, getSocket, leaveRoom, useGame } from "@/lib/store";
import { isMuted, setMuted } from "@/lib/sound";
import { Canvas } from "./Canvas";
import { Chat } from "./Chat";
import { PlayerList } from "./PlayerList";
import { Avatar } from "./Avatar";
import { Logo } from "./Logo";

function useNow(ms = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function Game() {
  const room = useGame((s) => s.room)!;
  const canDraw = room.turn.state === "DRAWING" && room.turn.drawerSeat === room.you;
  return (
    <main className="min-h-screen p-2 sm:p-3 flex flex-col gap-2 max-w-[1500px] mx-auto">
      <header className="flex items-center justify-between">
        <Logo small />
        <button className="btn btn-sm btn-ghost text-white" onClick={leaveRoom}>← Leave</button>
      </header>
      <TopBar />
      <div className="grid gap-2 grid-cols-1 lg:grid-cols-[240px_1fr_300px] items-start lg:items-stretch">
        <div className="order-2 lg:order-1 flex flex-col gap-2"><PlayerList /><ZamaPanel compact /></div>
        <div className="order-1 lg:order-2"><Canvas canDraw={canDraw} overlay={<Overlays />} /></div>
        <div className="order-3"><Chat /></div>
      </div>
      <Podium />
    </main>
  );
}

function TopBar() {
  const room = useGame((s) => s.room)!;
  const myWord = useGame((s) => s.myWord);
  const now = useNow();
  const [muted, setM] = useState(false);
  useEffect(() => setM(isMuted()), []);
  const turnEndShown = useGame((s) => !!s.turnEnd);
  const t = room.turn;
  const left = t.state === "CHOOSING" || t.state === "DRAWING" ? Math.max(0, Math.ceil((t.deadline - now) / 1000)) : 0;
  const drawer = room.players.find((p) => p.seat === t.drawerSeat);
  const isDrawer = t.drawerSeat === room.you;

  let center: React.ReactNode = <span className="opacity-60">WAITING</span>;
  if (t.state === "CHOOSING") center = <span className="opacity-70">{isDrawer ? "CHOOSE A WORD" : `${drawer?.name ?? "?"} IS CHOOSING…`}</span>;
  else if (t.state === "DRAWING" || t.state === "TURN_END") {
    if (myWord) center = (
      <div className="flex flex-col items-center">
        <span className="text-xs opacity-60 tracking-widest">{isDrawer ? "DRAW THIS" : "YOU GUESSED IT!"}</span>
        <span className="font-display text-2xl sm:text-3xl tracking-wider">{myWord}</span>
      </div>
    );
    else if (t.pattern) {
      const blanks = blanksFromPattern(t.pattern, t.revealed);
      const letters = blanks.filter((c) => c !== " " && c !== "-").length;
      center = (
        <div className="flex flex-col items-center">
          <span className="text-xs opacity-60 tracking-widest">GUESS THIS</span>
          <span className="font-mono text-2xl sm:text-3xl font-bold tracking-[0.25em] flex items-end">
            {blanks.map((c, i) => <span key={i} className={`blank ${c === " " ? "w-4" : ""}`}>{c === " " ? " " : c}</span>)}
            <sup className="text-xs ml-1 tracking-normal">{t.pattern.replace(/ /g, " ").split(/[ -]/).join(" ")}</sup>
          </span>
          <span className="sr-only">{letters} letters</span>
        </div>
      );
    } else center = (
      <div className="flex flex-col items-center"><span className="text-xs opacity-60 tracking-widest">GUESS THIS</span><span className="font-display text-2xl">? ? ?</span><span className="text-[10px] opacity-60">hidden word mode</span></div>
    );
  }

  return (
    <div className="sticker px-3 py-1.5 flex items-center gap-3">
      <div className={`relative shrink-0 w-14 h-14 rounded-full border-4 border-neutral flex items-center justify-center font-display text-xl bg-base-100 ${left <= 10 && left > 0 ? "text-error animate-wiggle" : ""}`} title="Time left">
        {left || "–"}
        <span className="absolute -top-2 left-1 w-3 h-3 rounded-full bg-neutral" /><span className="absolute -top-2 right-1 w-3 h-3 rounded-full bg-neutral" />
      </div>
      <div className="font-display text-lg sm:text-2xl whitespace-nowrap">Round {Math.max(1, room.round)} of {room.settings.rounds}</div>
      <div className="flex-1 flex flex-col items-center">
        {center}
        {room.adapter === "fhevm" && t.state === "TURN_END" && !turnEndShown && (
          <span className="text-xs text-secondary font-semibold mt-0.5 animate-pulse">Turn over: revealing the word on-chain…</span>
        )}
        {room.adapter === "fhevm" && t.state === "DRAWING" && t.deadline > 0 && left === 0 && (
          <span className="text-xs text-secondary font-semibold mt-0.5 animate-pulse">Time's up: sealing the result on-chain…</span>
        )}
      </div>
      {room.adapter === "fhevm" ? <span className="badge badge-secondary hidden sm:inline-flex" title={room.chainAddress ?? ""}><Icon name="lock" size={14} /> fhEVM</span> : <span className="badge badge-ghost hidden sm:inline-flex" title="Local dev adapter: the server checks guesses">local</span>}
      <button className="btn btn-ghost btn-circle text-2xl" title={muted ? "Unmute sounds" : "Mute sounds"} onClick={() => { setMuted(!muted); setM(!muted); }}><Icon name={muted ? "mute" : "sound"} size={28} /></button>
    </div>
  );
}

function Overlays() {
  const room = useGame((s) => s.room)!;
  const offers = useGame((s) => s.offers);
  const turnEnd = useGame((s) => s.turnEnd);
  const banner = useGame((s) => s.roundBanner);
  const bursts = useGame((s) => s.bursts);
  const now = useNow();
  const t = room.turn;
  const isDrawer = t.drawerSeat === room.you;
  const drawer = room.players.find((p) => p.seat === t.drawerSeat);
  const me = room.players.find((p) => p.seat === room.you);
  const [rated, setRated] = useState<number | null>(null);
  const canRate = t.state === "DRAWING" && !isDrawer && rated !== t.deadline;

  const veil = "absolute inset-0 bg-neutral/75 flex flex-col items-center justify-center gap-4 text-white p-4 animate-pop";
  return (
    <>
      {canRate && (
        <div className="absolute top-2 right-2 flex gap-1">
          <button className="btn btn-circle btn-sm sm:btn-md bg-base-100 border-2 border-neutral" title="Like" onClick={() => { getSocket().emit("rate", { like: true }); setRated(t.deadline); }}><Icon name="thumbUp" size={24} /></button>
          <button className="btn btn-circle btn-sm sm:btn-md bg-base-100 border-2 border-neutral" title="Dislike" onClick={() => { getSocket().emit("rate", { like: false }); setRated(t.deadline); }}><Icon name="thumbDown" size={24} /></button>
        </div>
      )}
      {bursts.map((b, i) => (
        <span key={b.id} className="absolute bottom-6 text-5xl animate-floatup pointer-events-none" style={{ left: `${20 + ((b.id * 37 + i * 13) % 60)}%` }}><Icon name={b.like ? "thumbUp" : "thumbDown"} size={56} /></span>
      ))}

      {banner && t.state !== "TURN_END" && (
        <div className={veil}><div className="font-display text-5xl sm:text-6xl">Round {banner}</div></div>
      )}

      {t.state === "CHOOSING" && !banner && (
        <div className={veil}>
          {isDrawer && offers && room.adapter === "fhevm" && now > offers.deadline ? (
            <>
              <div className="font-display text-3xl">Time's up!</div>
              <div className="text-lg animate-pulse">The contract is picking a word for you…</div>
            </>
          ) : isDrawer && offers ? (
            <>
              <div className="font-display text-3xl">Choose a word</div>
              <div className="flex flex-wrap gap-3 justify-center">
                {offers.words.map((w, i) => (
                  <button key={w + i} className="btn btn-lg bg-base-100 text-base-content btn-sticker font-display text-2xl" onClick={() => void chooseWord(i)}>{w}</button>
                ))}
              </div>
              <progress className="progress progress-warning w-56" value={Math.max(0, offers.deadline - now)} max={15000} />
            </>
          ) : (
            <>
              {drawer && <Avatar avatar={drawer.avatar} size={96} />}
              <div className="font-display text-3xl text-center">{drawer?.name ?? "Someone"} is choosing a word!</div>
              {isDrawer && <span className="text-sm opacity-80 flex items-center gap-2"><span className="loading loading-dots" /> decrypting your secret words…</span>}
            </>
          )}
        </div>
      )}

      {t.state === "DRAWING" && me?.spectating && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 badge badge-lg badge-warning">Spectating: you'll join from the next turn</div>
      )}

      {turnEnd && (
        <div className={veil}>
          <div className="text-lg opacity-80">{turnEnd.reason}</div>
          <div className="font-display text-3xl text-center">The word was <span className="text-warning">'{turnEnd.word || "?"}'</span></div>
          <div className="bg-base-100 text-base-content rounded-2xl p-3 min-w-64 max-h-60 overflow-auto">
            {[...turnEnd.gains].sort((a, b) => b.points - a.points).map((g) => {
              const p = room.players.find((x) => x.seat === g.seat);
              return (
                <div key={g.seat} className="flex justify-between gap-6 font-bold">
                  <span>{p?.name ?? "?"}</span>
                  <span className={g.points > 0 ? "text-success" : "text-error"}>{g.points > 0 ? `+${g.points}` : "0"}</span>
                </div>
              );
            })}
          </div>
          <div className="flex gap-6 text-xl items-center"><span className="flex items-center gap-2"><Icon name="thumbUp" size={28} />{turnEnd.likes}</span><span className="flex items-center gap-2"><Icon name="thumbDown" size={28} />{turnEnd.dislikes}</span></div>
        </div>
      )}

      {room.state === "IN_GAME" && t.state === "NONE" && !banner && (
        <div className={veil}><span className="loading loading-dots loading-lg" /></div>
      )}
    </>
  );
}

function Podium() {
  const ranking = useGame((s) => s.ranking);
  const room = useGame((s) => s.room)!;
  if (!ranking || room.state !== "GAME_OVER") return null;
  const top = ranking.slice(0, 3);
  const order = [top[1], top[0], top[2]].filter(Boolean);
  const heights: Record<number, string> = { 0: "h-40", 1: "h-28", 2: "h-20" };
  const me = room.players.find((p) => p.seat === room.you);
  return (
    <dialog className="modal modal-open">
      <div className="modal-box sticker max-w-2xl">
        <h2 className="font-display text-4xl text-center mb-4 flex items-center justify-center gap-3"><Icon name="trophy" size={44} /> Game over!</h2>
        <div className="flex items-end justify-center gap-3">
          {order.map((p) => {
            const place = ranking.indexOf(p);
            return (
              <div key={p.seat} className="flex flex-col items-center w-28 animate-pop" style={{ animationDelay: `${(2 - place) * 200}ms` }}>
                <Avatar avatar={p.avatar} size={place === 0 ? 88 : 68} crown={place === 0} />
                <div className="font-bold truncate max-w-full">{p.name}</div>
                <div className="text-sm">{p.score} pts</div>
                <div className={`w-full ${heights[place]} rounded-t-xl border-4 border-neutral flex items-start justify-center pt-2 font-display text-3xl ${["bg-warning", "bg-base-300", "bg-primary/60"][place]}`}>#{place + 1}</div>
              </div>
            );
          })}
        </div>
        {ranking.length > 3 && (
          <ol className="mt-4 divide-y divide-base-300">
            {ranking.slice(3).map((p, i) => (
              <li key={p.seat} className="flex justify-between py-1"><span>#{i + 4} {p.name}</span><span>{p.score} pts</span></li>
            ))}
          </ol>
        )}
        <div className="modal-action justify-center">
          <button className="btn btn-ghost" onClick={leaveRoom}>Leave</button>
          {(!room.isPrivate || me?.isHost) ? (
            <button className="btn btn-success btn-sticker font-display text-xl" onClick={() => getSocket().emit("playAgain")}>Play again!</button>
          ) : <span className="self-center text-sm opacity-60">Waiting for the host…</span>}
        </div>
      </div>
    </dialog>
  );
}
