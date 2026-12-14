import type {Route} from './+types/api.wishlist';
import {handle, json, readJson} from '~/lib/http.server';
import {verifyCustomer} from '~/lib/auth.server';
import {getCustomerFields, setCustomerFields} from '~/lib/admin.server';

type Item = {handle: string; variant: number | null};

const MAX = 60;
const HANDLE = /^[a-z0-9][a-z0-9-]*$/i;

function sanitize(list: unknown): Item[] {
  const rows = (Array.isArray(list) ? list : []) as Array<{handle?: unknown; variant?: unknown}>;
  const valid = rows
    .filter((x) => typeof x?.handle === 'string' && HANDLE.test(x.handle))
    .map((x) => ({handle: x.handle as string, variant: Number(x.variant) > 0 ? Number(x.variant) : null}));
  return valid.filter((x, i) => valid.findIndex((y) => y.handle === x.handle) === i).slice(0, MAX);
}

function parse(value?: string | null): unknown {
  try {
    return JSON.parse(value ?? '[]');
  } catch {
    return [];
  }
}

async function withCustomer(request: Request, env: Env, run: (id: string) => Promise<Response>) {
  const id = await verifyCustomer(request, env);
  return id ? run(id) : json(request, env, {error: 'Unauthorized'}, 401);
}

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: () =>
      withCustomer(request, env, async (id) => {
        const {fields, error} = await getCustomerFields(env, id);
        return error
          ? json(request, env, {error}, 502)
          : json(request, env, {items: sanitize(parse(fields?.savedPieces?.value))});
      }),
  });
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    PUT: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<{mode: 'merge' | 'set'; items: unknown}>(request);
        const incoming = sanitize(body.items);
        const current = body.mode === 'merge' ? await getCustomerFields(env, id) : null;
        const items = sanitize([...incoming, ...sanitize(parse(current?.fields?.savedPieces?.value))]);
        const error =
          current?.error ??
          (await setCustomerFields(env, id, [{key: 'saved_pieces', type: 'json', value: JSON.stringify(items)}]));
        return error ? json(request, env, {error}, 502) : json(request, env, {items});
      }),
  });
}
