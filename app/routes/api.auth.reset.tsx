import type {Route} from './+types/api.auth.reset';
import {handle, json, readJson} from '~/lib/http.server';
import {
  MIN_PASSWORD_LENGTH,
  hashPassword,
  passwordFingerprint,
  revokeSessionsField,
  signCustomer,
  verifyToken,
} from '~/lib/auth.server';
import {adminQuery, getFullCustomer, setCustomerFields} from '~/lib/admin.server';
import {isRateLimited} from '~/lib/rate-limit.server';

const PASSWORD_HASH_QUERY = `
  query CustomerPasswordHash($id: ID!) {
    customer(id: $id) {
      passwordHash: metafield(namespace: "ph_auth", key: "password_hash") { value }
    }
  }
`;

// A reset token is valid only while the password it was issued against is unchanged, so it works once.
async function tokenStillValid(env: Env, customerId: string, pv: unknown) {
  if (typeof pv !== 'string' || !pv) return false;
  const {data, error} = await adminQuery<{customer: {passwordHash: {value: string} | null} | null}>(
    env,
    PASSWORD_HASH_QUERY,
    {id: customerId},
  );
  if (error || !data?.customer) return false;
  return (await passwordFingerprint(env, data.customer.passwordHash?.value)) === pv;
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'reset', 10, 600)) {
        return json(request, env, {error: 'Too many requests. Please wait a few minutes and try again.'}, 429);
      }
      const body = await readJson<{token?: unknown; password?: unknown}>(request);
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const decoded = token
        ? await verifyToken<{id: string; email: string; purpose?: string; pv?: string}>(env, token)
        : null;
      const shaped = decoded && decoded.purpose === 'reset' && /^\d+$/.test(String(decoded.id)) ? decoded : null;
      const customerId = shaped ? `gid://shopify/Customer/${shaped.id}` : '';
      const verified = shaped && (await tokenStillValid(env, customerId, shaped.pv)) ? shaped : null;
      const validationError = !verified
        ? 'This reset link is invalid or has expired. Please request a new one.'
        : password.length < MIN_PASSWORD_LENGTH
          ? `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
          : null;
      const passwordHash = validationError ? '' : await hashPassword(password);
      const setErr = passwordHash
        ? await setCustomerFields(env, customerId, [
            {namespace: 'ph_auth', key: 'password_hash', type: 'single_line_text_field', value: passwordHash},
            {namespace: 'ph_auth', key: 'failed_logins', type: 'json', value: JSON.stringify({count: 0, since: 0})},
            revokeSessionsField(),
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
