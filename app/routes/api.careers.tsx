// POST /api/careers  {fields: [[label, value], ...], email, name, website (honeypot), startedAt}
// Sends a Klaviyo 'Career Application Submitted' event on the applicant's profile. In Klaviyo, a flow
// triggered by that metric emails the applicant a confirmation, and an Internal Alert in the flow emails HR
// the full application ({{ event.fields_html|safe }}). Recipients and copy are edited in Klaviyo.
// Env: KLAVIYO_PRIVATE_KEY.
import type {Route} from './+types/api.careers';
import {handle, json, readJson} from '~/lib/http.server';
import {trackEvent} from '~/lib/klaviyo.server';
import {isRateLimited} from '~/lib/rate-limit.server';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELDS = 200;

type Body = {fields?: unknown; email?: unknown; name?: unknown; position?: unknown; location?: unknown; website?: unknown; startedAt?: unknown};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);
const clean = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// The application as an HTML table, for the HR alert email in Klaviyo.
function fieldsHtml(rows: Array<[string, string]>) {
  const body = rows
    .map(([k, v]) => {
      const heading = /^—/.test(k);
      return heading
        ? `<tr><td colspan="2" style="padding:18px 0 6px;font:bold 11px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#b08d57">${esc(k.replace(/^—\s*/, ''))}</td></tr>`
        : `<tr><td style="padding:6px 16px 6px 0;vertical-align:top;font:13px Arial,sans-serif;color:#666;width:42%">${esc(k)}</td><td style="padding:6px 0;vertical-align:top;font:13px Arial,sans-serif;color:#1c2a44;white-space:pre-wrap">${esc(v)}</td></tr>`;
    })
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${body}</table>`;
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'careers', 3, 3600)) {
        return json(request, env, {error: 'Too many requests. Please wait a few minutes and try again.'}, 429);
      }
      const b = await readJson<Body>(request);
      // Bots: a filled honeypot, or a form "completed" in under 20 seconds. Pretend success.
      const started = Number(b.startedAt) || 0;
      if (clean(b.website) || (started && Date.now() - started < 20000)) return json(request, env, {ok: true});

      const email = clean(b.email, 200).toLowerCase();
      const name = clean(b.name, 200);
      if (!EMAIL.test(email) || !name) return json(request, env, {error: 'Please add your name and a valid email.'}, 400);

      const rows: Array<[string, string]> = Array.isArray(b.fields)
        ? (b.fields as unknown[])
            .slice(0, MAX_FIELDS)
            .filter((r): r is [string, string] => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string')
            .map(([k, v]) => [k.slice(0, 200), v.slice(0, 4000)] as [string, string])
        : [];
      if (rows.length < 5) return json(request, env, {error: 'The application looks incomplete. Please try again.'}, 400);

      if (!env.KLAVIYO_PRIVATE_KEY) return json(request, env, {error: 'Applications are not set up yet.'}, 503);

      const position = clean(b.position, 120);
      const location = clean(b.location, 120);
      const first = name.split(' ')[0] ?? '';
      const ok = await trackEvent(
        env,
        'Career Application Submitted',
        {email, firstName: first},
        {
          applicant_name: name,
          applicant_email: email,
          position,
          location,
          fields: rows.map(([label, value]) => ({label: label.replace(/^—\s*/, ''), value, heading: /^—/.test(label)})),
          fields_html: fieldsHtml(rows),
        },
      ).catch(() => false);
      if (!ok) return json(request, env, {error: 'We could not send your application. Please try again.'}, 502);
      // The Klaviyo flow sends the applicant's confirmation, so the thank-you screen can say one is on its way.
      return json(request, env, {ok: true, confirmation: true});
    },
  });
}
