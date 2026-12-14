"use client";
import { Icon, type IconName } from "./Icon";
import { useEffect, useState } from "react";
import { type Avatar as AvatarT, AVATAR_COLORS, AVATAR_EYES, AVATAR_MOUTHS, LANGUAGES, randomName } from "@sns/shared";
import { Avatar } from "./Avatar";
import { getSocket, loadSession, saveSession, serverUrl, useGame } from "@/lib/store";
import { Logo, SealRow } from "./Logo";
import { sessionAddress } from "@/fhe/client";

const rnd = (n: number) => Math.floor(Math.random() * n);

export function Landing({ inviteRoom }: { inviteRoom?: string }) {
  const [name, setName] = useState("");
  const [lang, setLang] = useState("en");
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 10000); return () => clearTimeout(t); }, []);
  const [avatar, setAvatar] = useState<AvatarT>([0, 0, 0]);
  const connected = useGame((s) => s.connected);

  useEffect(() => {
    const s = loadSession();
    setName(s?.name || "");
    setAvatar(s?.avatar ?? [rnd(AVATAR_COLORS), rnd(AVATAR_EYES), rnd(AVATAR_MOUTHS)]);
    getSocket();
  }, []);

  const step = (i: 0 | 1 | 2, d: number) => {
    const max = [AVATAR_COLORS, AVATAR_EYES, AVATAR_MOUTHS][i];
    const next = [...avatar] as AvatarT;
    next[i] = (next[i] + d + max) % max;
    setAvatar(next);
  };

  const go = (kind: "quick" | "private" | "invite", roomId = inviteRoom) => {
    const finalName = name.trim() || randomName();
    const prev = loadSession();
    saveSession({ ...prev, name: finalName, avatar });
    const token = prev?.token;
    const s = getSocket();
    const sessionKey = sessionAddress(); // burner key; only used if the server runs on-chain
    if (kind === "quick") s.emit("quickPlay", { lang, name: finalName, avatar, token, sessionKey });
    else if (kind === "private") s.emit("createPrivate", { name: finalName, avatar, token, sessionKey });
    else s.emit("joinRoom", { roomId: roomId!, name: finalName, avatar, token, sessionKey });
  };

  const Arrow = ({ i, d }: { i: 0 | 1 | 2; d: number }) => (
    <button className="btn btn-ghost btn-sm btn-square text-xl font-black" onClick={() => step(i, d)} aria-label={`${d < 0 ? "previous" : "next"} ${["colour", "eyes", "mouth"][i]}`}>
      {d < 0 ? "◀" : "▶"}
    </button>
  );

  return (
    <main className="min-h-screen flex flex-col items-center px-3 py-6 gap-6">
      <Logo />
      <p className="-mt-2 font-display text-xl text-white drop-shadow-[0_2px_0_rgba(0,0,0,0.35)]">Draw, guess, encrypted.</p>
      <SealRow />
      <section className="sticker w-full max-w-md p-4 flex flex-col gap-3">
        {inviteRoom && <div className="alert alert-info py-2 text-sm">You were invited to a private room — pick a name and avatar!</div>}
        <div className="flex gap-2">
          <input
            className="input input-bordered flex-1 font-bold"
            placeholder="Enter your name"
            maxLength={20}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && go(inviteRoom ? "invite" : "quick")}
          />
          <select className="select select-bordered w-32" value={lang} onChange={(e) => setLang(e.target.value)}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>
        <div className="relative bg-base-200 rounded-2xl p-3 flex items-center justify-center gap-2">
          <div className="grid grid-cols-[auto_auto] items-center gap-x-1">
            {(["colour", "eyes", "mouth"] as const).map((l, i) => (
              <div key={l} className="contents">
                <span className="text-[10px] uppercase tracking-wide opacity-50 text-right">{l}</span>
                <Arrow i={i as 0 | 1 | 2} d={-1} />
              </div>
            ))}
          </div>
          <Avatar avatar={avatar} size={120} />
          <div className="flex flex-col">
            <Arrow i={0} d={1} /><Arrow i={1} d={1} /><Arrow i={2} d={1} />
          </div>
          <button className="btn btn-ghost btn-sm absolute right-2 top-2 " title="Randomize" onClick={() => setAvatar([rnd(AVATAR_COLORS), rnd(AVATAR_EYES), rnd(AVATAR_MOUTHS)])}><Icon name="dice" size={28} /></button>
        </div>
        {inviteRoom ? (
          <button className="btn btn-success btn-lg btn-sticker text-2xl font-display" disabled={!connected} onClick={() => go("invite")}>Join room!</button>
        ) : (
          <>
            <button className="btn btn-success btn-lg btn-sticker text-2xl font-display" disabled={!connected} onClick={() => go("quick")}>Play!</button>
            <button className="btn btn-secondary btn-sticker font-display text-lg" disabled={!connected} onClick={() => go("private")}>Create Private Room</button>
          </>
        )}
        {!connected && !slow && <p className="text-xs text-center opacity-60">Connecting to the game server…</p>}
        {!connected && slow && (
          <p className="text-xs text-center">
            Can&apos;t reach the game server right now. You can run the full game locally in a few commands: see the{" "}
            <a className="underline font-semibold" href="https://github.com/Khalid-000-ME/Sketch-and-Seal#readme" target="_blank" rel="noreferrer">README</a>.
          </p>
        )}
      </section>

      {!inviteRoom && <RoomList onJoin={(id) => go("invite", id)} />}

      <section className="grid md:grid-cols-3 gap-4 w-full max-w-5xl">
        <InfoCard icon="seal" title="About">
          <p><b>Sketch &amp; Seal</b> is a free multiplayer draw-and-guess game where the secret word is <b>sealed</b>: it lives encrypted on-chain (Zama fhEVM) and every guess is checked under fully homomorphic encryption.</p>
          <p className="mt-2">Nobody, not even the game server, can peek at the word or copy a correct guess from the chat.</p>
        </InfoCard>
        <InfoCard icon="news" title="News">
          <p className="font-bold">v1.0, first seal <Icon name="sparkle" size={18} /></p>
          <ul className="list-disc ml-5 text-sm mt-1">
            <li>Encrypted words, guesses and hints</li>
            <li>Private rooms with custom words</li>
            <li>Votekick, likes, AFK detection</li>
            <li>Works on phones and tablets</li>
          </ul>
        </InfoCard>
        <InfoCard icon="pencil" title="How to play">
          <ol className="list-decimal ml-5 text-sm space-y-1">
            <li>When it's your turn, pick one of the words and draw it.</li>
            <li>Everyone else types guesses in the chat. Faster guesses score more points.</li>
            <li>The drawer earns points for every player who guesses.</li>
            <li>The most points after the last round wins the crown <Icon name="crown" size={18} /></li>
          </ol>
        </InfoCard>
      </section>
    </main>
  );
}

function InfoCard({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <div className="sticker p-4">
      <h2 className="font-display text-2xl flex items-center gap-2 mb-2"><Icon name={icon} size={36} />{title}</h2>
      <div className="text-base-content/80">{children}</div>
    </div>
  );
}

interface RoomInfo { id: string; lang: string; players: number; max: number; state: string; round: number; rounds: number }

/** Public room browser (lobby/room list). Quick "Play!" still picks the fullest room automatically. */
function RoomList({ onJoin }: { onJoin: (id: string) => void }) {
  const [rooms, setRooms] = useState<RoomInfo[] | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`${serverUrl()}/rooms`).then((r) => r.json()).then((x) => alive && setRooms(x)).catch(() => alive && setRooms([]));
    load();
    const t = setInterval(load, 3000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return (
    <section className="sticker w-full max-w-md p-4">
      <h2 className="font-display text-2xl mb-2 flex items-center gap-2"><Icon name="globe" size={30} /> Public rooms <span className="badge badge-ghost">{rooms?.length ?? "…"}</span></h2>
      {!rooms ? <span className="loading loading-dots" /> : rooms.length === 0 ? (
        <p className="text-sm opacity-60">No public rooms right now. Hit <b>Play!</b> to open one.</p>
      ) : (
        <ul className="divide-y-2 divide-base-300">
          {rooms.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2">
              <span className="badge badge-secondary uppercase">{r.lang}</span>
              <span className="flex-1 text-sm">
                <b>{r.players}/{r.max}</b> players · {r.state === "LOBBY" ? "waiting" : r.state === "IN_GAME" ? `round ${r.round}/${r.rounds}` : "finished"}
              </span>
              <button className="btn btn-sm btn-accent" disabled={r.players >= r.max} onClick={() => onJoin(r.id)}>Join</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
