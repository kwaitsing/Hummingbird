export interface PunishmentClock {
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => unknown;
  clearTimeout: (timer: unknown) => void;
}

export const createPunishment = (
  clock: PunishmentClock,
  random: () => number,
  onBurst: (active: boolean) => void,
  onEnd: () => void,
) => {
  let until = 0;
  let timer: unknown;
  let active = false;

  const cancel = () => {
    if (timer !== undefined) clock.clearTimeout(timer);
    timer = undefined;
    until = 0;
    active = false;
  };

  const tick = () => {
    if (clock.now() >= until) {
      cancel();
      onEnd();
      return;
    }
    active = !active;
    onBurst(active);
    const min = active ? 150 : 100;
    const max = active ? 600 : 700;
    const delay = min + Math.floor(random() * (max - min + 1));
    timer = clock.setTimeout(tick, Math.min(delay, until - clock.now()));
  };

  const start = (seconds: number) => {
    const nextUntil = clock.now() + seconds * 1000;
    if (until) {
      until = Math.max(until, nextUntil);
    } else {
      until = nextUntil;
      tick();
    }
    return until;
  };

  return { start, cancel, until: () => until };
};

export type Punishment = ReturnType<typeof createPunishment>;
