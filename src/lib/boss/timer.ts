/**
 * BOSS countdown rules (Beijing wall-clock via ISO timestamps):
 *
 * 1. Member UI always counts down to `nextSpawnAt` (never to lastKillAt).
 * 2. Set next refresh: nextSpawnAt = chosen time; lastKillAt = next − interval.
 * 3. Record kill: lastKillAt = chosen time (must be ≤ now); nextSpawnAt = kill + interval.
 */

const SKEW_MS = 60_000; // 1 minute clock skew tolerance

export function computeTimerFromNextSpawn(
  nextSpawnAtIso: string,
  intervalHours: number,
): { lastKillAt: string; nextSpawnAt: string } {
  const nextMs = new Date(nextSpawnAtIso).getTime();
  const intervalMs = Math.max(0, intervalHours) * 60 * 60 * 1000;
  return {
    nextSpawnAt: new Date(nextMs).toISOString(),
    lastKillAt: new Date(nextMs - intervalMs).toISOString(),
  };
}

export function computeTimerFromKill(
  lastKillAtIso: string,
  intervalHours: number,
  nowMs: number = Date.now(),
):
  | { ok: true; lastKillAt: string; nextSpawnAt: string }
  | { ok: false; error: string } {
  const killMs = new Date(lastKillAtIso).getTime();
  if (Number.isNaN(killMs)) {
    return { ok: false, error: "击杀时间无效" };
  }
  if (killMs > nowMs + SKEW_MS) {
    return {
      ok: false,
      error:
        "击杀时间不能是未来。若要倒计时到某个时刻，请用下方「设下次刷新」。",
    };
  }
  const intervalMs = Math.max(0, intervalHours) * 60 * 60 * 1000;
  return {
    ok: true,
    lastKillAt: new Date(killMs).toISOString(),
    nextSpawnAt: new Date(killMs + intervalMs).toISOString(),
  };
}

/**
 * Screenshot OCR: lastKillAt from 击退时间; nextSpawnAt from 出没时间 if
 * present, otherwise kill + intervalHours.
 * If that next time is already past, keep it so the member board shows 已刷新.
 */
export function planTimerFromOcrKill(
  lastKillAtIso: string,
  intervalHours: number,
  appearanceAtIso: string | null = null,
  nowMs: number = Date.now(),
):
  | {
      ok: true;
      lastKillAt: string;
      nextSpawnAt: string;
      source: "appearance" | "interval";
      overdue: boolean;
    }
  | { ok: false; error: string } {
  const fromKill = computeTimerFromKill(lastKillAtIso, intervalHours, nowMs);
  if (!fromKill.ok) return fromKill;

  let nextSpawnAt = fromKill.nextSpawnAt;
  let source: "appearance" | "interval" = "interval";
  if (appearanceAtIso) {
    const appearMs = new Date(appearanceAtIso).getTime();
    const killMs = new Date(fromKill.lastKillAt).getTime();
    if (!Number.isNaN(appearMs) && appearMs >= killMs) {
      nextSpawnAt = new Date(appearMs).toISOString();
      source = "appearance";
    }
  }

  const overdue = new Date(nextSpawnAt).getTime() <= nowMs;
  return {
    ok: true,
    lastKillAt: fromKill.lastKillAt,
    nextSpawnAt,
    source,
    overdue,
  };
}

/**
 * Member clicks.
 * 已击杀: next spawn is the click time plus the interval.
 * 未刷新: next spawn is the time this boss was already due, plus the interval.
 * A missing due time falls back to the click time.
 */
export function computeTimerFromNow(
  intervalHours: number,
  kind: "killed" | "not_spawned",
  nowMs: number = Date.now(),
  scheduledSpawnAtIso: string | null = null,
) {
  const intervalMs = Math.max(0, intervalHours) * 60 * 60 * 1000;
  if (kind === "killed") {
    return {
      lastKillAt: new Date(nowMs).toISOString(),
      nextSpawnAt: new Date(nowMs + intervalMs).toISOString(),
    };
  }
  const scheduled = scheduledSpawnAtIso
    ? new Date(scheduledSpawnAtIso).getTime()
    : Number.NaN;
  const base = Number.isNaN(scheduled) ? nowMs : scheduled;
  return { nextSpawnAt: new Date(base + intervalMs).toISOString() };
}

/**
 * Countdown ended and nobody clicked within the grace window.
 * Returns the next due time, catching up whole intervals if several
 * windows were missed. Null when it is still inside the grace window.
 */
export function advanceMissedSpawn(
  scheduledSpawnAtIso: string,
  intervalHours: number,
  graceMinutes: number,
  nowMs: number,
) {
  const start = new Date(scheduledSpawnAtIso).getTime();
  const intervalMs = intervalHours * 60 * 60 * 1000;
  if (Number.isNaN(start) || !(intervalMs > 0)) return null;
  const graceMs = Math.max(0, graceMinutes) * 60 * 1000;
  if (nowMs < start + graceMs) return null;
  let next = start + intervalMs;
  let steps = 1;
  while (nowMs >= next + graceMs && steps < 64) {
    next += intervalMs;
    steps += 1;
  }
  return new Date(next).toISOString();
}
