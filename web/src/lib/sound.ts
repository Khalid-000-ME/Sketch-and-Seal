"use client";
import type { SoundName } from "@sns/shared";

/** Tiny WebAudio synth for game sounds (no copied assets). Mute persists in localStorage. */
let ctx: AudioContext | null = null;
export function isMuted() {
  return typeof window !== "undefined" && localStorage.getItem("sns:muted") === "1";
}
export function setMuted(m: boolean) {
  localStorage.setItem("sns:muted", m ? "1" : "0");
}
const SEQ: Record<SoundName, [number, number, OscillatorType?][]> = {
  join: [[523, 0.08], [784, 0.1]],
  leave: [[392, 0.08], [262, 0.12]],
  tick: [[1200, 0.03, "square"]],
  correct: [[659, 0.08], [880, 0.08], [1175, 0.16]],
  close: [[440, 0.06], [494, 0.08]],
  turnEnd: [[523, 0.1], [392, 0.1], [523, 0.18]],
  roundEnd: [[392, 0.1], [523, 0.1], [659, 0.1], [784, 0.2]],
  gameOver: [[523, 0.12], [659, 0.12], [784, 0.12], [1047, 0.35]],
};
export function play(name: SoundName) {
  if (typeof window === "undefined" || isMuted()) return;
  try {
    ctx ??= new AudioContext();
    let t = ctx.currentTime;
    for (const [f, d, type] of SEQ[name]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type ?? "triangle";
      o.frequency.value = f;
      g.gain.setValueAtTime(name === "tick" ? 0.05 : 0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + d);
      t += d * 0.9;
    }
  } catch {
    /* autoplay blocked */
  }
}
