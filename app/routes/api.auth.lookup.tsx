import type {Route} from './+types/api.auth.lookup';
import {handle, json, readJson} from '~/lib/http.server';
import {findCustomerByEmail} from '~/lib/admin.server';
import {isRateLimited} from '~/lib/rate-limit.server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'lookup', 20, 600)) {
        return json(request, env, {error: 'Too many requests. Please wait a few minutes and try again.'}, 429);
      }
      const body = await readJson<{email?: unknown}>(request);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const valid = EMAIL_RE.test(email);
      const found = valid ? await findCustomerByEmail(env, email) : {customer: null, error: 'Please enter a valid email address.'};
      return found.error
        ? json(request, env, {error: found.error}, valid ? 502 : 400)
        : json(request, env, {
            exists: Boolean(found.customer),
            hasPassword: Boolean(found.customer?.passwordHash?.value),
          });
    },
  });
}
