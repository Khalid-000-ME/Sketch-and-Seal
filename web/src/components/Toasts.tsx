"use client";
import { useGame } from "@/lib/store";

const KIND = { info: "alert-info", success: "alert-success", error: "alert-error", warning: "alert-warning" } as const;

export function Toasts() {
  const toasts = useGame((s) => s.toasts);
  return (
    <div className="toast toast-top toast-center z-[1000]">
      {toasts.map((t) => (
        <div key={t.id} className={`alert ${KIND[t.kind]} border-2 border-neutral shadow-lg animate-pop font-bold`}>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
