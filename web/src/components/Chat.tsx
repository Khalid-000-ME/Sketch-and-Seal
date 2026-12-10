"use client";
import { useEffect, useRef, useState } from "react";
import { CHAT_MAX_LEN } from "@sns/shared";
import { sendChat, useGame } from "@/lib/store";

const COLORS: Record<string, string> = {
  green: "text-success", blue: "text-info", red: "text-error", orange: "text-warning", grey: "opacity-50",
};

export function Chat() {
  const room = useGame((s) => s.room)!;
  const chat = useGame((s) => s.chat);
  const [text, setText] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const me = room.players.find((p) => p.seat === room.you);
  const drawing = room.turn.state === "DRAWING" && room.turn.drawerSeat === room.you;
  const guessed = !!me?.guessed;

  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [chat]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || drawing) return;
    void sendChat(text);
    setText("");
  };

  return (
    <aside className="sticker flex flex-col min-h-[260px] max-h-[80vh] lg:max-h-none lg:h-0 lg:min-h-full overflow-hidden">
      <div ref={box} className="flex-1 overflow-y-auto text-sm">
        {chat.map((m, i) => (
          <div
            key={m.id}
            className={`px-2 py-1 break-words ${i % 2 ? "bg-base-200/60" : ""} ${m.channel === "system" ? "font-bold" : ""}
              ${m.channel === "guessed" ? "bg-success/15 text-success-content" : ""} ${COLORS[m.color ?? ""] ?? ""}`}
          >
            {m.name && <b className={m.channel === "guessed" ? "text-success" : ""}>{m.name}: </b>}
            <span className={m.channel === "guessed" ? "text-success" : ""}>{m.text}</span>
            {"pending" in m && m.pending && <span className="loading loading-dots loading-xs ml-1 align-middle" title="Checking your encrypted guess on-chain…" />}
          </div>
        ))}
      </div>
      <form onSubmit={submit} className="p-2 border-t-2 border-base-300">
        <input
          className={`input input-bordered w-full ${guessed ? "input-success" : ""}`}
          placeholder={drawing ? "You're drawing — no chatting!" : guessed ? "Chat with players who guessed…" : "Type your guess here…"}
          maxLength={CHAT_MAX_LEN}
          disabled={drawing}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {text.length > 80 && <div className="text-xs text-right opacity-60">{text.length}/{CHAT_MAX_LEN}</div>}
      </form>
    </aside>
  );
}
