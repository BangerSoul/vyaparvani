export type ChimeKind = "start" | "stop" | "error";

export function playChime(kind: ChimeKind, muted = false): void {
  if (muted || typeof window === "undefined" || typeof Audio === "undefined") return;
  try {
    const src =
      typeof document !== "undefined" && document.baseURI
        ? new URL(`audio/${kind}.wav`, document.baseURI).href
        : `/audio/${kind}.wav`;
    const audio = new Audio(src);
    audio.volume = 0.35;
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        // ignore autoplay rejections in background / headless sessions
      });
    }
  } catch {
    // best-effort chime playback
  }
}
