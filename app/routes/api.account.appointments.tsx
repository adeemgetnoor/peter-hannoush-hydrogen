// GET /api/account/appointments -> the signed-in customer's Calendly bookings (upcoming and recent past).
// Matched by the customer's Shopify email, which is the email the theme's booking form sends as the invitee.
import type {Route} from './+types/api.account.appointments';
import {handle, json} from '~/lib/http.server';
import {verifyCustomer} from '~/lib/auth.server';
import {adminQuery} from '~/lib/admin.server';
import {calendly, CalendlyError, timeZone} from '~/lib/calendly';

const EMAIL_QUERY = `
  query CustomerEmail($id: ID!) {
    customer(id: $id) { defaultEmailAddress { emailAddress } }
  }
`;

type Me = {resource: {current_organization: string}};
type Event = {
  uri: string;
  name: string;
  status: 'active' | 'canceled';
  start_time: string;
  end_time: string;
  location?: {type?: string; location?: string; join_url?: string};
};
type Events = {collection: Event[]};
type Invitees = {
  collection: Array<{email: string; cancel_url?: string; reschedule_url?: string; status: string}>;
};

const PAST_DAYS = 90;

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: async () => {
      const id = await verifyCustomer(request, env);
      if (!id) return json(request, env, {error: 'Unauthorized'}, 401);

      const r = await adminQuery<{customer: {defaultEmailAddress: {emailAddress: string} | null} | null}>(
        env,
        EMAIL_QUERY,
        {id},
      );
      const email = (r.data?.customer?.defaultEmailAddress?.emailAddress ?? '').trim().toLowerCase();
      if (!email) return json(request, env, {appointments: []});

      try {
        const me = await calendly<Me>(env, '/users/me');
        const q = new URLSearchParams({
          organization: me.resource.current_organization,
          invitee_email: email,
          min_start_time: new Date(Date.now() - PAST_DAYS * 86400000).toISOString(),
          sort: 'start_time:asc',
          count: '50',
        });
        const events = await calendly<Events>(env, `/scheduled_events?${q}`);
        const tz = timeZone(env);

        const appointments = await Promise.all(
          events.collection.map(async (ev) => {
            const uuid = ev.uri.split('/').pop();
            // Per-invitee links let the customer reschedule or cancel on Calendly.
            const inv = await calendly<Invitees>(
              env,
              `/scheduled_events/${uuid}/invitees?${new URLSearchParams({email, count: '5'})}`,
            ).catch(() => ({collection: []}) as Invitees);
            const me1 = inv.collection.find((i) => i.email.toLowerCase() === email);
            const virtual = /google|zoom|teams|webex|meet|video/i.test(ev.location?.type ?? '');
            return {
              id: uuid,
              name: ev.name,
              status: ev.status,
              start: ev.start_time,
              end: ev.end_time,
              timeZone: tz,
              virtual,
              location: virtual ? 'On video' : (ev.location?.location ?? ''),
              joinUrl: ev.status === 'active' ? (ev.location?.join_url ?? '') : '',
              rescheduleUrl: ev.status === 'active' ? (me1?.reschedule_url ?? '') : '',
              cancelUrl: ev.status === 'active' ? (me1?.cancel_url ?? '') : '',
            };
          }),
        );
        return json(request, env, {appointments});
      } catch (e) {
        const status = e instanceof CalendlyError ? e.status : 0;
        return json(request, env, {error: 'Could not load appointments.', status}, 502);
      }
    },
  });
}
