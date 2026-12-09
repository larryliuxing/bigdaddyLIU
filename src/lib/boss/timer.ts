/**
 * BOSS countdown rules (Beijing wall-clock via ISO timestamps):
 *
 * 1. Member UI always counts down to `nextSpawnAt` (never to lastKillAt).
 * 2. Set next refresh: nextSpawnAt = chosen time; lastKillAt = next − interval.
 * 3. Record kill: lastKillAt = chosen time (must be ≤ now); nextSpawnAt = kill + interval.
 * 4. A fixed Beijing clock (world bosses) always targets the next occurrence of that clock.
 */

const BEIJING_TZ = "Asia/Shanghai";

function beijingYmd(nowMs: number) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BEIJING_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

function addCalendarDays(ymd: string, days: number) {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + days));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(utc.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function beijingClockIso(ymd: string, hh: number, mm: number) {
  const local = `${ymd}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+08:00`;
  return new Date(local).toISOString();
}

/** Next Beijing HH:MM strictly after `nowMs`. */
export function nextBeijingClockIso(hhmm: string, nowMs: number = Date.now()) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) {
    throw new Error(`无效的刷新钟点 ${hhmm}`);
  }
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 23 || mm > 59) {
    throw new Error(`无效的刷新钟点 ${hhmm}`);
  }
  const today = beijingYmd(nowMs);
  const todayIso = beijingClockIso(today, hh, mm);
  if (new Date(todayIso).getTime() > nowMs) return todayIso;
  return beijingClockIso(addCalendarDays(today, 1), hh, mm);
}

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
