"use client";
import { Icon, type IconName } from "./Icon";
import { ZamaPanel } from "./ZamaPanel";
import { useEffect, useState } from "react";
import { type Settings, LANGUAGES } from "@sns/shared";
import { getSocket, leaveRoom, toast, useGame } from "@/lib/store";
import { PlayerList } from "./PlayerList";
import { Chat } from "./Chat";
import { Logo } from "./Logo";

export function Lobby() {
  const room = useGame((s) => s.room)!;
  const me = room.players.find((p) => p.seat === room.you);
  const isHost = !!me?.isHost;
  const editable = isHost && room.isPrivate;
  const s = room.settings;
  const [custom, setCustom] = useState(s.customWords.join(", "));
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(t); }, []);
  useEffect(() => setCustom(s.customWords.join(", ")), [s.customWords]);

  const update = (patch: Partial<Settings>) => getSocket().emit("updateSettings", { settings: patch });
  const invite = typeof window !== "undefined" ? `${location.origin}/r/${room.id}` : "";
  const customList = custom.split(",").map((w) => w.trim()).filter(Boolean);

  const Row = ({ label, icon, children }: { label: string; icon: IconName; children: React.ReactNode }) => (
    <label className="flex items-center justify-between gap-3 py-1"><span className="font-bold text-sm flex items-center gap-2"><Icon name={icon} size={22} />{label}</span><span className="w-40">{children}</span></label>
  );
  const Sel = ({ k, opts, fmt = String }: { k: keyof Settings; opts: (number | string)[]; fmt?: (v: never) => string }) => (
    <select className="select select-sm select-bordered w-full" disabled={!editable} value={String(s[k])} onChange={(e) => update({ [k]: isNaN(Number(e.target.value)) ? e.target.value : Number(e.target.value) } as Partial<Settings>)}>
      {opts.map((o) => <option key={o} value={o}>{fmt(o as never)}</option>)}
    </select>
  );
  const range = (a: number, b: number, st = 1) => Array.from({ length: Math.floor((b - a) / st) + 1 }, (_, i) => a + i * st);

  return (
    <main className="min-h-screen p-2 sm:p-4 flex flex-col gap-3 max-w-7xl mx-auto">
      <header className="flex items-center justify-between">
        <Logo small />
        <button className="btn btn-sm btn-ghost text-white" onClick={leaveRoom}>← Leave</button>
      </header>
      <ZamaPanel />
      <div className="grid lg:grid-cols-[260px_1fr_300px] gap-3 flex-1">
        <PlayerList />
        <section className="sticker p-4 flex flex-col gap-3">
          <h2 className="font-display text-3xl">{room.isPrivate ? "Private room" : "Public room"}</h2>
          {room.isPrivate ? (
            <>
              <div className="grid md:grid-cols-2 gap-x-8">
                <div>
                  <Row icon="users" label="Players"><Sel k="maxPlayers" opts={range(2, 20)} /></Row>
                  <Row icon="globe" label="Language"><Sel k="language" opts={LANGUAGES.map((l) => l.code)} fmt={(c: string) => LANGUAGES.find((l) => l.code === c)?.label ?? c} /></Row>
                  <Row icon="clock" label="Draw time"><Sel k="drawTime" opts={[15, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120, 150, 180, 210, 240]} fmt={(v: number) => `${v}s`} /></Row>
                  <Row icon="repeat" label="Rounds"><Sel k="rounds" opts={range(2, 10)} /></Row>
                </div>
                <div>
                  <Row icon="mask" label="Word mode"><Sel k="wordMode" opts={["normal", "hidden", "combination"]} fmt={(v: string) => v[0].toUpperCase() + v.slice(1)} /></Row>
                  <Row icon="cards" label="Word count"><Sel k="wordChoices" opts={range(1, 5)} /></Row>
                  <Row icon="bulb" label="Hints"><Sel k="hints" opts={range(0, 5)} /></Row>
                  <Row icon="shield" label="Profanity filter">
                    <input type="checkbox" className="toggle toggle-success" disabled={!editable} checked={s.profanityFilter} onChange={(e) => update({ profanityFilter: e.target.checked })} />
                  </Row>
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm inline-flex items-center gap-2"><Icon name="pencil" size={22} />Custom words <span className="opacity-60 font-normal">(comma-separated, min 10, 1–32 chars each)</span></span>
                  <label className="label cursor-pointer gap-2 text-sm">
                    Use custom words only
                    <input type="checkbox" className="checkbox checkbox-sm checkbox-secondary" disabled={!editable} checked={s.customOnly} onChange={(e) => update({ customOnly: e.target.checked })} />
                  </label>
                </div>
                <textarea
                  className="textarea textarea-bordered w-full h-24 mt-1"
                  disabled={!editable}
                  placeholder="seal, lighthouse, rubber duck, …"
                  value={custom}
                  onChange={(e) => setCustom(e.target.value)}
                  onBlur={() => update({ customWords: customList })}
                />
                <div className="text-xs opacity-60">{customList.length} words{customList.length > 0 && customList.length < 10 && " — add at least 10"}. Custom words are checked by the server in local mode; on-chain mode uses the sealed WordBank list.</div>
              </div>
              <div className="flex flex-col sm:flex-row gap-2 mt-auto">
                <div className="join flex-1">
                  <input className="input input-bordered join-item flex-1 text-sm blur-[3px] hover:blur-none focus:blur-none transition" readOnly value={invite} />
                  <button className="btn btn-accent join-item" onClick={() => { navigator.clipboard.writeText(invite); toast("Invite link copied!", "success"); }}><Icon name="copy" /> Copy</button>
                </div>
                {isHost ? (
                  <button className="btn btn-success btn-sticker font-display text-xl px-8" onClick={() => getSocket().emit("startGame")} disabled={room.players.length < 2}>Start!</button>
                ) : (
                  <div className="btn btn-disabled">Waiting for the host to start…</div>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 flex-1 text-center">
              {room.autostartAt ? (
                <>
                  <div className="text-xl">Game starts in</div>
                  <div className="font-display text-7xl">{Math.max(0, Math.ceil((room.autostartAt - now) / 1000))}</div>
                </>
              ) : (
                <>
                  <span className="loading loading-dots loading-lg" />
                  <div className="text-xl">Waiting for more players…</div>
                  <div className="text-sm opacity-60">Public games start automatically with 2+ players.</div>
                </>
              )}
            </div>
          )}
        </section>
        <Chat />
      </div>
    </main>
  );
}
