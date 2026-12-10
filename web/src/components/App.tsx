"use client";
import { useEffect } from "react";
import { getSocket, useGame } from "@/lib/store";
import { Landing } from "./Landing";
import { Lobby } from "./Lobby";
import { Game } from "./Game";
import { Toasts } from "./Toasts";

/** Single-page app shell: landing → lobby → game, driven by the server snapshot. */
export function App({ inviteRoom }: { inviteRoom?: string }) {
  const room = useGame((s) => s.room);
  useEffect(() => void getSocket(), []);
  return (
    <>
      {!room ? <Landing inviteRoom={inviteRoom} /> : room.state === "LOBBY" ? <Lobby /> : <Game />}
      <Toasts />
    </>
  );
}
