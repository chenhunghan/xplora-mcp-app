/** Times in the family's own time zone; a Worker's clock is UTC. */

const formatters = new Map<string, Intl.DateTimeFormat>();

function parts(ms: number, timeZone: string): Record<string, string> {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "longOffset",
    });
    formatters.set(timeZone, f);
  }
  return Object.fromEntries(f.formatToParts(ms).map((p) => [p.type, p.value]));
}

export function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** "2026-12-22T17:58+02:00" */
export function localTime(ms: number, timeZone: string): string {
  const p = parts(ms, timeZone);
  return `${p["year"]}-${p["month"]}-${p["day"]}T${p["hour"]}:${p["minute"]}${p["timeZoneName"]!.slice(3) || "+00:00"}`;
}

/** "2026-12-22" */
export function localDay(ms: number, timeZone: string): string {
  return localTime(ms, timeZone).slice(0, 10);
}

/** Epoch ms of a day's "07:30" there. */
export function moment(day: string, clock: string, timeZone: string): number {
  const utc = Date.parse(`${day}T${clock}:00Z`);
  const from = (ms: number) => {
    const [, sign, h, m] = /([+-])(\d{2}):(\d{2})$/.exec(localTime(ms, timeZone))!;
    return utc - (sign === "-" ? -1 : 1) * (Number(h) * 60 + Number(m)) * 60_000;
  };
  // Twice, because the clocks may change between the first guess and the answer
  return from(from(utc));
}

/** Safely inside the day, whatever the clocks do. */
export const noon = (day: string, timeZone: string): number => moment(day, "12:00", timeZone);

/** 0 is Sunday */
export const weekday = (day: string): number => new Date(`${day}T00:00Z`).getUTCDay();

export const dayAfter = (day: string, days = 1): string => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
