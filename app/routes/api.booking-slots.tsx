// GET /api/booking-slots?type=store|virtual&location=Holyoke%20Mall%2C%20MA&date=2026-12-10
// -> {slots: [{start: "2026-12-10T15:00:00.000000Z", label: "10:00 AM"}]}
import type {Route} from './+types/api.booking-slots';
import {handle, json} from '~/lib/http.server';
import {calendly, dayRange, eventTypeFor, timeLabel, timeZone} from '~/lib/calendly.server';

type Available = {collection?: Array<{status: string; start_time: string}>};

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: async () => {
      const q = new URL(request.url).searchParams;
      const type = q.get('type') === 'virtual' ? 'virtual' : 'store';
      const date = q.get('date') ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return json(request, env, {error: 'Bad date'}, 400);

      const eventType = eventTypeFor(env, type, q.get('location') ?? '');
      if (!eventType) return json(request, env, {error: 'Unknown location'}, 400);

      const tz = timeZone(env);
      let {start, end} = dayRange(date, tz);
      const soon = new Date(Date.now() + 60000); // Calendly rejects past start times
      if (end <= soon) return json(request, env, {slots: []});
      if (start < soon) start = soon;

      try {
        const params = new URLSearchParams({
          event_type: eventType,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
        });
        const data = await calendly<Available>(env, `/event_type_available_times?${params}`);
        const slots = (data.collection ?? [])
          .filter((s) => s.status === 'available')
          .map((s) => ({start: s.start_time, label: timeLabel(s.start_time, tz)}));
        return json(request, env, {slots});
      } catch (e) {
        console.error('booking-slots', e);
        return json(request, env, {error: 'Could not load times'}, 502);
      }
    },
  });
}
