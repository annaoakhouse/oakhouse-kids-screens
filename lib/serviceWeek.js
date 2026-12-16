// Service-week time math. Runs on the server and in the browser.
// Service times are wall-clock times in the church's time zone (e.g. America/Los_Angeles),
// so "Sunday 8:30 AM" stays 8:30 AM across daylight saving changes.

export const DEFAULT_SERVICES = [
  { day: 4, time: "18:00" }, // Thursday 6:00 PM (first service of the week)
  { day: 0, time: "08:30" }, // Sunday 8:30 AM
  { day: 0, time: "10:45" }, // Sunday 10:45 AM
];
export const DEFAULT_TIME_ZONE = "America/Los_Angeles";
export const LIVE_MINUTES_BEFORE_FIRST = 30; // default live time: 30 min before the week's first service
export const ARCHIVE_MINUTES_AFTER_LAST = 105; // default archive time: 1h45 after the last service starts
export const RESET_MINUTES_BEFORE = 30; // back to slide 1 (and pick up edits) 30 min before each service

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MIN = 60000;
const DAY = 86400000;

// The time zone's offset from UTC (ms) at a given instant.
function offsetAt(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

// Wall-clock date and time in a time zone -> Date.
export function zonedToDate(year, month, day, hh, mm, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hh, mm);
  let ms = guess - offsetAt(guess, timeZone);
  ms = guess - offsetAt(ms, timeZone); // second pass settles daylight-saving edges
  return new Date(ms);
}

// The calendar date (and weekday) of an instant, as seen in a time zone.
function zonedDay(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value])
  );
  return { year: +parts.year, month: +parts.month, day: +parts.day, weekday: DAYS.indexOf(parts.weekday) };
}

// Every service start between two instants, in order: [{ at: Date, index }].
export function serviceOccurrences(services, timeZone, from, to) {
  const out = [];
  for (let ms = from.getTime() - DAY; ms <= to.getTime() + DAY; ms += DAY) {
    const d = zonedDay(ms, timeZone);
    services.forEach((s, index) => {
      if (s.day !== d.weekday) return;
      const [hh, mm] = s.time.split(":").map(Number);
      const at = zonedToDate(d.year, d.month, d.day, hh, mm, timeZone);
      if (at >= from && at <= to && !out.some((o) => o.at.getTime() === at.getTime())) out.push({ at, index });
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

// The default live and archive times for a service week.
// weekOffset 0 = the current week (or the coming one, if this week's has ended), 1 = the week after, ...
export function serviceWeek(services, timeZone, weekOffset = 0, now = new Date()) {
  if (!services?.length) return null;
  const last = services.length - 1;
  const weekFrom = (firstAt) => {
    const after = serviceOccurrences(services, timeZone, firstAt, new Date(firstAt.getTime() + 7 * DAY - MIN));
    const lastAt = after.filter((o) => o.index === last).map((o) => o.at)[0] || firstAt;
    return {
      firstService: firstAt,
      lastService: lastAt,
      liveFrom: new Date(firstAt.getTime() - LIVE_MINUTES_BEFORE_FIRST * MIN),
      archiveAt: new Date(lastAt.getTime() + ARCHIVE_MINUTES_AFTER_LAST * MIN),
    };
  };
  // Weeks start at the first listed service. Start from the most recent one and step forward
  // until we reach a week that hasn't been archived yet.
  const firsts = serviceOccurrences(services, timeZone, new Date(now.getTime() - 8 * DAY), new Date(now.getTime() + 60 * DAY))
    .filter((o) => o.index === 0)
    .map((o) => o.at);
  let i = firsts.findIndex((f) => weekFrom(f).archiveAt > now);
  if (i < 0) return null;
  i += weekOffset;
  return firsts[i] ? weekFrom(firsts[i]) : null;
}

// "Thu 6:00 PM, Sun 8:30 AM" <-> [{ day: 4, time: "18:00" }, ...]
export function formatServices(services) {
  return services
    .map((s) => {
      const [h, m] = s.time.split(":").map(Number);
      return `${DAYS[s.day]} ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
    })
    .join(", ");
}
export function parseServices(text) {
  const out = [];
  for (const chunk of String(text).split(/[,;\n]+/)) {
    const m = chunk.trim().toLowerCase().match(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/);
    if (!m) {
      if (chunk.trim()) return { error: `Couldn't read “${chunk.trim()}”. Write each as a day and time, like Thu 6:00 PM.` };
      continue;
    }
    let h = +m[2];
    const min = +(m[3] || 0);
    if (m[4]?.startsWith("p") && h < 12) h += 12;
    if (m[4]?.startsWith("a") && h === 12) h = 0;
    if (h > 23 || min > 59) return { error: `“${chunk.trim()}” isn't a real time.` };
    out.push({ day: DAYS.map((d) => d.toLowerCase()).indexOf(m[1]), time: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}` });
  }
  if (!out.length) return { error: "Enter at least one service, like Thu 6:00 PM." };
  return { services: out };
}
