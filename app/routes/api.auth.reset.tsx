import type {Route} from './+types/api.auth.reset';
import {handle, json, readJson} from '~/lib/http.server';
import {hashPassword, signCustomer, verifyToken} from '~/lib/auth.server';
import {getFullCustomer, setCustomerFields} from '~/lib/admin.server';

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      const body = await readJson<{token?: unknown; password?: unknown}>(request);
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const verified = token ? await verifyToken<{id: string; email: string}>(env, token) : null;
      const validationError = !verified
        ? 'This reset link is invalid or has expired. Please request a new one.'
        : password.length < 6
          ? 'Password must be at least 6 characters.'
          : null;
      const customerId = verified ? `gid://shopify/Customer/${verified.id}` : '';
      const passwordHash = validationError ? '' : await hashPassword(password);
      const setErr = passwordHash
        ? await setCustomerFields(env, customerId, [
            {namespace: 'ph_auth', key: 'password_hash', type: 'single_line_text_field', value: passwordHash},
          ])
        : null;
      const full = validationError || setErr ? null : await getFullCustomer(env, customerId);
      const c = full?.customer as
        | {firstName?: string; lastName?: string; defaultEmailAddress?: {emailAddress?: string}}
        | undefined;
      const auth =
        !validationError && !setErr && c
          ? await signCustomer(env, {
              id: customerId,
              first: c.firstName ?? '',
              last: c.lastName ?? '',
              email: c.defaultEmailAddress?.emailAddress ?? verified!.email,
            })
          : null;
      const error = validationError ?? setErr ?? full?.error ?? null;
      return error
        ? json(request, env, {error}, validationError ? 400 : 502)
        : json(request, env, {ok: true, auth});
    },
  });
}
