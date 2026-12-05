import type {Route} from './+types/api.account';
import {handle, json, readJson} from '~/lib/http.server';
import {verifyCustomer} from '~/lib/auth.server';
import {getCustomerFields, getCustomerProfile, setCustomerFields, type FieldInput} from '~/lib/admin.server';

const MAX_LENGTH = 2000;
const TEXT_KEYS = ['sizes', 'dates'] as const;

async function withCustomer(request: Request, env: Env, run: (id: string) => Promise<Response>) {
  const id = await verifyCustomer(request, env);
  return id ? run(id) : json(request, env, {error: 'Unauthorized'}, 401);
}

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: () =>
      withCustomer(request, env, async (id) => {
        // ?full=1 returns profile, orders and addresses for the Google-login account page.
        if (new URL(request.url).searchParams.get('full')) {
          const {customer, error: err} = await getCustomerProfile(env, id);
          return err ? json(request, env, {error: err}, 502) : json(request, env, {customer});
        }
        const {fields, error} = await getCustomerFields(env, id);
        return error
          ? json(request, env, {error}, 502)
          : json(request, env, {sizes: fields?.sizes?.value ?? '', dates: fields?.dates?.value ?? ''});
      }),
  });
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    PUT: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<Record<(typeof TEXT_KEYS)[number], unknown>>(request);
        const updates: FieldInput[] = TEXT_KEYS.filter((k) => typeof body[k] === 'string').map((k) => ({
          key: k,
          type: 'multi_line_text_field',
          value: String(body[k]).slice(0, MAX_LENGTH),
        }));
        const error = updates.length
          ? await setCustomerFields(env, id, updates)
          : 'Nothing to update. Send "sizes" and/or "dates".';
        return error
          ? json(request, env, {error}, updates.length ? 502 : 400)
          : json(request, env, Object.fromEntries(updates.map((u) => [u.key, u.value])));
      }),
  });
}
