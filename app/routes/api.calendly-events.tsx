// GET /api/calendly-events -> every active Calendly event type in the organization.
// Temporary setup helper: used once to build CALENDLY_EVENT_TYPES. Remove after setup.
import type {Route} from './+types/api.calendly-events';
import {handle, json} from '~/lib/http.server';
import {calendly} from '~/lib/calendly';

type Me = {resource: {uri: string; current_organization: string}};
type Types = {
  collection: Array<{uri: string; name: string; active: boolean; scheduling_url: string; profile?: {name?: string}}>;
  pagination?: {next_page_token?: string | null};
};

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: async () => {
      const me = await calendly<Me>(env, '/users/me');
      const out: Array<{name: string; owner: string; uri: string; url: string}> = [];
      let token = '';
      do {
        const q = new URLSearchParams({organization: me.resource.current_organization, count: '100', active: 'true'});
        if (token) q.set('page_token', token);
        const r = await calendly<Types>(env, `/event_types?${q}`);
        for (const t of r.collection) out.push({name: t.name, owner: t.profile?.name ?? '', uri: t.uri, url: t.scheduling_url});
        token = r.pagination?.next_page_token ?? '';
      } while (token);
      return json(request, env, {count: out.length, events: out});
    },
  });
}
