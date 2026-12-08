import { sampleAt, type Pattern } from "./patterns";

interface Playing { pattern: Pattern; speed: number; loop: boolean; start: number }
export const createPlayer = (setLevel: (key: string, level: number) => void, onChange: () => void) => {
  const active = new Map<string, Playing>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => {
    const now = performance.now();
    for (const [key, item] of active) {
      const elapsed = (now - item.start) * item.speed;
      if (!item.loop && elapsed >= item.pattern.duration) {
        setLevel(key, 0);
        active.delete(key);
        onChange();
      } else setLevel(key, sampleAt(item.pattern, item.loop ? elapsed % item.pattern.duration : elapsed));
    }
    if (!active.size && timer) { clearInterval(timer); timer = undefined; }
  };
  return {
    play: (key: string, pattern: Pattern, speed = 1, loop = pattern.loop) => {
      active.set(key, { pattern, speed: Math.max(0.25, Math.min(4, speed)), loop, start: performance.now() });
      if (!timer) timer = setInterval(tick, 50);
      tick(); onChange();
    },
    stop: (key: string) => { if (active.delete(key)) { setLevel(key, 0); onChange(); } },
    // Ends a pattern without sending anything (the toy is not ours to set, e.g. its slave is being punished).
    cancel: (key: string) => { if (active.delete(key)) onChange(); },
    cancelAll: () => { active.clear(); if (timer) clearInterval(timer); timer = undefined; onChange(); },
    active,
  };
};
