// POST /api/careers  {fields: [[label, value], ...], email, name, website (honeypot), startedAt}
// Emails the full application to HR (CAREERS_TO_EMAIL, comma separated) and a confirmation to the applicant.
// Env: RESEND_API_KEY, RESEND_FROM_EMAIL, CAREERS_TO_EMAIL.
import type {Route} from './+types/api.careers';
import {handle, json, readJson} from '~/lib/http.server';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FIELDS = 200;

type Body = {fields?: unknown; email?: unknown; name?: unknown; position?: unknown; location?: unknown; website?: unknown; startedAt?: unknown};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);
const clean = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

async function send(env: Env, payload: Record<string, unknown>) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}`},
    body: JSON.stringify({from: env.RESEND_FROM_EMAIL ?? 'Peter Hannoush Jewelers <onboarding@resend.dev>', ...payload}),
  });
  return res.ok;
}

function hrHtml(rows: Array<[string, string]>, name: string) {
  const body = rows
    .map(([k, v]) => {
      const heading = /^—/.test(k);
      return heading
        ? `<tr><td colspan="2" style="padding:18px 0 6px;font:bold 11px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#b08d57">${esc(k.replace(/^—\s*/, ''))}</td></tr>`
        : `<tr><td style="padding:6px 16px 6px 0;vertical-align:top;font:13px Arial,sans-serif;color:#666;width:42%">${esc(k)}</td><td style="padding:6px 0;vertical-align:top;font:13px Arial,sans-serif;color:#1c2a44;white-space:pre-wrap">${esc(v)}</td></tr>`;
    })
    .join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
  <table role="presentation" width="680" cellpadding="0" cellspacing="0" style="max-width:680px;background:#fff;padding:32px">
  <tr><td style="font:22px Georgia,serif;color:#1c2a44;padding-bottom:8px">New application: ${esc(name)}</td></tr>
  <tr><td><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">${body}</table></td></tr>
  </table></td></tr></table></body></html>`;
}

function applicantHtml(first: string, position: string, location: string) {
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Georgia,serif;color:#1c2a44">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:40px 16px">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;padding:40px">
  <tr><td style="font:12px Arial,sans-serif;letter-spacing:2px;text-transform:uppercase;color:#b08d57">Application received</td></tr>
  <tr><td style="padding-top:16px;font-size:28px;line-height:1.25">Thank you for applying${first ? `, ${esc(first)}` : ''}.</td></tr>
  <tr><td style="padding-top:16px;font:15px/1.7 Arial,sans-serif;color:#444">We have received your application${position ? ` for <strong>${esc(position)}</strong>` : ''}${location ? ` at <strong>${esc(location)}</strong>` : ''}. Our team reads every application. If your experience is a fit for the role, we will contact you to arrange an interview.</td></tr>
  <tr><td style="padding-top:16px;font:15px/1.7 Arial,sans-serif;color:#444">Hannoush Jewelers is a family business, and we are glad you would like to be part of it.</td></tr>
  <tr><td style="padding-top:32px;font:12px/1.6 Arial,sans-serif;color:#888">Hannoush Jewelers, Inc. · 1769 Riverdale Street, West Springfield, MA 01089<br>Hannoush Jewelers, Inc. is an equal opportunity employer.</td></tr>
  </table></td></tr></table></body></html>`;
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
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

      const to = (env.CAREERS_TO_EMAIL || '').split(',').map((x) => x.trim()).filter(Boolean);
      if (!env.RESEND_API_KEY || !to.length) return json(request, env, {error: 'Applications are not set up yet.'}, 503);

      const position = clean(b.position, 120);
      const location = clean(b.location, 120);
      const hrOk = await send(env, {
        to,
        reply_to: email,
        subject: `Careers application: ${name}${position ? ` · ${position}` : ''}${location ? ` · ${location}` : ''}`,
        html: hrHtml(rows, name),
      });
      if (!hrOk) return json(request, env, {error: 'We could not send your application. Please try again.'}, 502);

      const first = name.split(' ')[0] ?? '';
      const candidateOk = await send(env, {
        to: [email],
        reply_to: to[0],
        subject: 'We received your application · Hannoush Jewelers',
        html: applicantHtml(first, position, location),
      });
      return json(request, env, {ok: true, confirmation: candidateOk});
    },
  });
}
