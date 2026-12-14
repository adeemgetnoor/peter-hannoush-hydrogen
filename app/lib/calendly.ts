// Calendly helpers for the theme's appointment form.
// Env (set in Shopify admin > Hydrogen > Environments, never in code):
//   CALENDLY_TOKEN        Calendly personal access token
//   CALENDLY_EVENT_TYPES  JSON map: store name (as in the theme's Locations list) or "virtual"
//                         -> Calendly event type URI, e.g.
//                         {"Holyoke Mall, MA":"https://api.calendly.com/event_types/XXX","virtual":"https://api.calendly.com/event_types/YYY"}
//   CALENDLY_TIMEZONE     time zone for slot labels and day boundaries (default America/New_York)

const API = 'https://api.calendly.com';

export class CalendlyError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function timeZone(env: Env) {
  return env.CALENDLY_TIMEZONE || 'America/New_York';
}

export function eventTypeFor(env: Env, type: string, location: string): string | undefined {
  let map: Record<string, string> = {};
  try {
    map = JSON.parse(env.CALENDLY_EVENT_TYPES || '{}') as Record<string, string>;
  } catch {
    return undefined;
  }
  return type === 'virtual' ? map.virtual : map[location];
}

export async function calendly<T>(env: Env, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.CALENDLY_TOKEN}`,
      'Content-Type': 'application/json',
    },
  });
  const body = (await res.json().catch(() => ({}))) as {message?: string};
  if (!res.ok) throw new CalendlyError(body.message || `Calendly ${res.status}`, res.status);
  return body as T;
}

// Offset (minutes) of the zone from UTC at a given instant.
function offsetMinutes(at: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60000;
}

// A calendar day (YYYY-MM-DD) in the zone, as a UTC range.
export function dayRange(date: string, tz: string) {
  const [y, m, d] = date.split('-').map(Number);
  const noon = new Date(Date.UTC(y, m - 1, d, 12));
  const start = new Date(Date.UTC(y, m - 1, d) - offsetMinutes(noon, tz) * 60000);
  return {start, end: new Date(start.getTime() + 24 * 3600000)};
}

export function timeLabel(iso: string, tz: string) {
  return new Intl.DateTimeFormat('en-US', {timeZone: tz, hour: 'numeric', minute: '2-digit'}).format(new Date(iso));
}
