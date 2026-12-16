// POST /api/cron/date-reminders  (header X-Cron-Secret: <CRON_SECRET>)
// Run once a day by an outside scheduler (Shopify Flow "Send HTTP request" or a GitHub Actions cron).
// Emails each customer whose saved important date (customer metafield custom.dates, lines like
// "Anniversary: October 14") falls DATE_REMINDER_DAYS days from today (default 14), once per date per year.
//
// Env: CRON_SECRET (required), RESEND_API_KEY, RESEND_FROM_EMAIL, DATE_REMINDER_DAYS, DATE_REMINDER_SHOP_URL,
//      CALENDLY_TIMEZONE (day boundaries; default America/New_York).
// Add ?dry=1 to list who would be emailed without sending anything.
import type {Route} from './+types/api.cron.date-reminders';
import {json} from '~/lib/http.server';
import {adminQuery, setCustomerFields} from '~/lib/admin.server';
import {timeZone} from '~/lib/calendly';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const CUSTOMERS = `
  query Reminders($after: String) {
    customers(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        firstName
        defaultEmailAddress { emailAddress }
        dates: metafield(namespace: "custom", key: "dates") { value }
        sent: metafield(namespace: "ph_reminders", key: "sent") { value }
      }
    }
  }
`;

type Customer = {
  id: string;
  firstName: string | null;
  defaultEmailAddress: {emailAddress: string} | null;
  dates: {value: string} | null;
  sent: {value: string} | null;
};

// "Anniversary: October 14" | "October 14" | "Oct 14" -> {label, month (0-11), day}
export function parseDates(value: string) {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const i = line.lastIndexOf(':');
      const label = i > -1 ? line.slice(0, i).trim() : '';
      const when = (i > -1 ? line.slice(i + 1) : line).trim().toLowerCase();
      const m = when.match(/^([a-z]+)\.?\s+(\d{1,2})/);
      const month = m ? MONTHS.findIndex((name) => name.startsWith(m[1].slice(0, 3))) : -1;
      const day = m ? Number(m[2]) : 0;
      return month > -1 && day >= 1 && day <= 31 ? {label, month, day, text: line} : null;
    })
    .filter((x): x is {label: string; month: number; day: number; text: string} => x !== null);
}

// Calendar date (in the zone) `days` from now.
function targetDate(days: number, tz: string) {
  const at = new Date(Date.now() + days * 86400000);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric'})
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return {year: Number(p.year), month: Number(p.month) - 1, day: Number(p.day)};
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);

function emailHtml(name: string, label: string, when: string, days: number, shop: string) {
  const occasion = label ? esc(label) : 'Your date';
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Georgia,serif;color:#1c2a44">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;padding:40px">
  <tr><td style="font:12px/1.6 Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#b08d57">A note from Peter Hannoush</td></tr>
  <tr><td style="padding-top:16px;font-size:28px;line-height:1.25">${occasion} is ${days} days away.</td></tr>
  <tr><td style="padding-top:16px;font:15px/1.7 Arial,sans-serif;color:#444">${name ? `Hi ${esc(name)}, ` : ''}you asked us to remind you about ${label ? esc(label.toLowerCase()) : 'this date'} on ${esc(when)}. There is still time to find something meaningful, or to have a piece made or engraved.</td></tr>
  <tr><td style="padding-top:28px"><a href="${shop}/collections/holiday-edit" style="display:inline-block;background:#1c2a44;color:#fff;text-decoration:none;font:12px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;padding:14px 22px">Find a gift</a>
  &nbsp; <a href="${shop}/pages/appointments" style="display:inline-block;color:#1c2a44;font:12px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;padding:14px 8px">Book an appointment</a></td></tr>
  <tr><td style="padding-top:32px;font:12px/1.6 Arial,sans-serif;color:#888">You are receiving this because you saved this date in your Peter Hannoush account. To stop these reminders, remove the date from Profile &amp; Dates in your account.</td></tr>
  </table></td></tr></table></body></html>`;
}

async function send(env: Env, to: string, subject: string, html: string) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}`},
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL ?? 'Peter Hannoush Jewelers <onboarding@resend.dev>',
      to: [to],
      subject,
      html,
    }),
  });
  return res.ok;
}

async function run(request: Request, env: Env) {
  const secret = env.CRON_SECRET ?? '';
  if (!secret || request.headers.get('X-Cron-Secret') !== secret) return json(request, env, {error: 'Unauthorized'}, 401);
  const dry = new URL(request.url).searchParams.get('dry') === '1';
  if (!dry && !env.RESEND_API_KEY) return json(request, env, {error: 'RESEND_API_KEY is not set.'}, 500);

  const days = Math.max(1, Number(env.DATE_REMINDER_DAYS) || 14);
  const tz = timeZone(env);
  const shop = (env.DATE_REMINDER_SHOP_URL || `https://${env.PUBLIC_STORE_DOMAIN}`).replace(/\/$/, '');
  const target = targetDate(days, tz);
  const whenText = `${MONTHS[target.month][0].toUpperCase()}${MONTHS[target.month].slice(1)} ${target.day}`;

  const out: Array<{customer: string; date: string; sent: boolean}> = [];
  let after: string | null = null;
  let scanned = 0;
  do {
    const r: {data?: {customers: {pageInfo: {hasNextPage: boolean; endCursor: string}; nodes: Customer[]}}; error?: string | null} =
      await adminQuery(env, CUSTOMERS, {after});
    if (!r.data) return json(request, env, {error: r.error ?? 'Admin query failed', scanned, results: out}, 502);
    const page = r.data.customers;
    for (const c of page.nodes) {
      scanned++;
      const email = c.defaultEmailAddress?.emailAddress;
      if (!email || !c.dates?.value) continue;
      let log: string[] = [];
      try {
        log = JSON.parse(c.sent?.value || '[]') as string[];
      } catch {
        log = [];
      }
      const due = parseDates(c.dates.value).filter((d) => d.month === target.month && d.day === target.day);
      let changed = false;
      for (const d of due) {
        const key = `${target.year}|${d.text.toLowerCase()}`;
        if (log.includes(key)) continue;
        const subject = `${d.label || 'Your date'} is ${days} days away`;
        const ok = dry ? true : await send(env, email, subject, emailHtml(c.firstName ?? '', d.label, whenText, days, shop));
        out.push({customer: email, date: d.text, sent: ok && !dry});
        if (ok && !dry) {
          log.push(key);
          changed = true;
        }
      }
      if (changed) {
        await setCustomerFields(env, c.id, [
          {namespace: 'ph_reminders', key: 'sent', type: 'json', value: JSON.stringify(log.slice(-50))},
        ]);
      }
    }
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);

  return json(request, env, {target: whenText, days, dry, scanned, results: out});
}

export function loader({request, context}: Route.LoaderArgs) {
  return run(request, context.env);
}

export function action({request, context}: Route.ActionArgs) {
  return run(request, context.env);
}
