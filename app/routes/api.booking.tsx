// POST /api/booking  {type, location, start, name, email, phone, kind, notes, timezone}
// Books the slot in Calendly (Scheduling API: needs a paid Calendly plan).
import type {Route} from './+types/api.booking';
import {handle, json, readJson} from '~/lib/http.server';
import {CalendlyError, calendly, eventTypeFor, timeZone} from '~/lib/calendly';

type Body = {
  type: string;
  location: string;
  start: string;
  name: string;
  email: string;
  phone: string;
  kind: string;
  notes: string;
  timezone: string;
  captcha?: string;
};

const clean = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);

// Google reCAPTCHA v2: checked only when RECAPTCHA_SECRET_KEY is set.
async function humanCheck(secret: string | undefined, token: unknown, request: Request) {
  if (!secret) return true;
  const response = clean(token, 4000);
  if (!response) return false;
  const form = new URLSearchParams({secret, response});
  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (ip) form.set('remoteip', ip);
  try {
    const r = await fetch('https://www.google.com/recaptcha/api/siteverify', {method: 'POST', body: form});
    const j = (await r.json()) as {success?: boolean};
    return j.success === true;
  } catch (e) {
    console.error('recaptcha', e);
    return false;
  }
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function validZone(tz: string) {
  try {
    new Intl.DateTimeFormat('en-US', {timeZone: tz});
    return true;
  } catch {
    return false;
  }
}

// CORS preflight (OPTIONS) is routed to the loader.
export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      const b = await readJson<Body>(request);
      if (!(await humanCheck(env.RECAPTCHA_SECRET_KEY, b.captcha, request)))
        return json(request, env, {error: 'Please tick "I\'m not a robot" and try again.', captcha: true}, 400);
      const type = b.type === 'virtual' ? 'virtual' : 'store';
      const location = clean(b.location, 100);
      const name = clean(b.name, 100);
      const email = clean(b.email);
      const start = clean(b.start, 40);
      const phone = clean(b.phone, 40);

      if (!name || !EMAIL.test(email)) return json(request, env, {error: 'Please add your name and a valid email.'}, 400);
      if (Number.isNaN(Date.parse(start))) return json(request, env, {error: 'Please pick a time.'}, 400);

      const eventType = eventTypeFor(env, type, location);
      if (!eventType) return json(request, env, {error: 'Unknown location'}, 400);

      const tz = clean(b.timezone, 60);
      const description = clean(b.notes, 2000);
      const notes = [
        `What are we making: ${clean(b.kind, 100)}`,
        type === 'store' ? `Location: ${location}` : 'On video',
        phone && `Phone: ${phone}`,
        b.notes && `Description: ${clean(b.notes, 2000)}`,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        // Calendly needs the meeting location; use the event type's own first one (store address, Google Meet...).
        const et = await calendly<{
          resource?: {
            locations?: Array<{kind: string; location?: string}>;
            custom_questions?: Array<{name: string; type: string; position: number; enabled: boolean; required: boolean; answer_choices?: string[]}>;
          };
        }>(
          env,
          `/event_types/${eventType.split('/').pop()}`,
        );
        const loc = et.resource?.locations?.[0];
        // Answer every question the event type asks (Calendly rejects blank required ones).
        const qs = (et.resource?.custom_questions ?? []).filter((q) => q.enabled);
        const answerFor = (q: {name: string; type: string; answer_choices?: string[]}) => {
          const n = q.name.toLowerCase();
          if (q.type === 'phone_number' || /phone|mobile|cell/.test(n)) return phone || 'Not given';
          if (q.answer_choices?.length) {
            // Pick the choice that matches what the customer chose on the site (e.g. "Engagement ring" -> "Engagement").
            const kind = clean(b.kind, 100).toLowerCase();
            const words = kind.split(/\W+/).filter((w) => w.length > 2);
            const hit =
              q.answer_choices.find((c) => c.toLowerCase() === kind) ??
              q.answer_choices.find((c) => words.some((w) => c.toLowerCase().includes(w))) ??
              q.answer_choices.find((c) => /other|else/i.test(c));
            return hit ?? q.answer_choices[0];
          }
          // Free-text question ("Description"): only the description the customer typed. Kind, location and phone
          // already show elsewhere on the booking. Never blank, in case the question is set as required.
          return description || 'Not given';
        };
        const qa = qs.length
          ? qs.map((q) => ({question: q.name, answer: answerFor(q), position: q.position}))
          : [{question: 'Notes', answer: notes, position: 0}];
        await calendly(env, '/invitees', {
          method: 'POST',
          body: JSON.stringify({
            event_type: eventType,
            start_time: new Date(start).toISOString(),
            invitee: {name, email, timezone: validZone(tz) ? tz : timeZone(env)},
            ...(loc && {location: {kind: loc.kind, ...(loc.location && {location: loc.location})}}),
            questions_and_answers: qa,
          }),
        });
        return json(request, env, {ok: true});
      } catch (e) {
        console.error('booking', e);
        const taken =
          e instanceof CalendlyError && (e.status === 409 || /no longer available|not available/i.test(e.message));
        return json(
          request,
          env,
          {
            error: taken ? 'That time was just taken. Please pick another.' : 'Booking failed. Please try again or email us.',
            ...(e instanceof CalendlyError && {detail: e.message}),
          },
          taken ? 409 : 502,
        );
      }
    },
  });
}
