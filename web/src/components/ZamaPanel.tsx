"use client";
import { useEffect, useState } from "react";
import { useGame } from "@/lib/store";
import { Icon } from "./Icon";

const KIND: Record<string, string> = { enc: "text-secondary", tx: "text-info", dec: "text-accent", ok: "text-success", err: "text-error" };
const short = (a?: string | null) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");

/** Makes the encryption layer visible: which mode we're in, and in fhEVM mode what's happening on-chain. */
export function ZamaPanel({ compact = false }: { compact?: boolean }) {
  const room = useGame((s) => s.room);
  const log = useGame((s) => s.chainLog);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<{ addr: string; bal: string } | null>(null);
  const fhevm = room?.adapter === "fhevm";

  useEffect(() => {
    if (!fhevm || !open) return;
    let dead = false;
    const tick = async () => {
      const { sessionAddress, rpc } = await import("@/fhe/client");
      const addr = sessionAddress();
      const bal = await rpc().getBalance(addr).catch(() => 0n);
      if (!dead) setSession({ addr, bal: (Number(bal) / 1e18).toFixed(4) });
    };
    void tick(); const t = setInterval(tick, 5000);
    return () => { dead = true; clearInterval(t); };
  }, [fhevm, open]);

  if (!room) return null;
  if (!fhevm && compact)
    return (
      <div className="alert alert-warning border-2 border-neutral py-2 px-3 text-xs gap-2" title="The server knows the word and checks guesses in plaintext. Run with CHAIN=fhevm to play on Zama fhEVM.">
        <Icon name="warning" size={18} /><span><b>Local mode</b> · not encrypted</span>
      </div>
    );
  if (!fhevm)
    return (
      <div className="alert alert-warning border-2 border-neutral py-2 text-sm">
        <Icon name="warning" size={22} />
        <span><b>Local mode — nothing is encrypted.</b> The server knows the word and checks guesses in plaintext. Run with <code className="font-mono">CHAIN=fhevm</code> to play on Zama fhEVM.</span>
      </div>
    );

  return (
    <div className="card bg-base-100 border-2 border-neutral text-sm">
      <button className="flex items-center gap-2 px-3 py-2 font-bold" onClick={() => setOpen(!open)}>
        <Icon name="seal" size={22} /> Sealed by Zama fhEVM
        <span className="badge badge-success badge-sm">live</span>
        <span className="ml-auto opacity-60">{open ? "hide" : `${log.length} events`}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <div className="grid grid-cols-[auto_1fr] gap-x-2 font-mono text-xs">
            <span className="opacity-60">room</span><span title={room.chainAddress ?? ""}>{short(room.chainAddress)}</span>
            <span className="opacity-60">you</span><span title={session?.addr}>{short(session?.addr)} · {session?.bal ?? "…"} ETH</span>
          </div>
          <p className="text-xs opacity-70">No wallet popup: a burner session key in this tab signs for you, funded by the server.</p>
          <ul className="max-h-48 overflow-y-auto space-y-1 text-xs">
            {log.length === 0 && <li className="opacity-60">Waiting for on-chain activity…</li>}
            {[...log].reverse().map((e) => (
              <li key={e.id} className={KIND[e.kind]}>
                <span className="opacity-50 font-mono">{new Date(e.t).toLocaleTimeString()}</span> {e.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
