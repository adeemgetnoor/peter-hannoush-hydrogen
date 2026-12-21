import type {Route} from './+types/api.auth.login';
import {handle, json, readJson} from '~/lib/http.server';
import {hashPassword, signCustomer, verifyPassword} from '~/lib/auth.server';
import {findCustomerByEmail, setCustomerFields} from '~/lib/admin.server';
import {isRateLimited} from '~/lib/rate-limit.server';

const STOREFRONT_LOGIN = `#graphql
  mutation StorefrontCustomerLogin($input: CustomerAccessTokenCreateInput!) {
    customerAccessTokenCreate(input: $input) {
      customerAccessToken { accessToken expiresAt }
      customerUserErrors { code message }
    }
  }
` as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FAILED = 10;
const LOCK_WINDOW_SECONDS = 15 * 60;
const TOO_MANY = 'Too many sign-in attempts. Please wait 15 minutes or reset your password.';

const nowSeconds = () => Math.floor(Date.now() / 1000);

// Per-account counter in the ph_auth.failed_logins metafield: {count, since}. Expires after the window.
function readLockout(raw: string | null | undefined) {
  let parsed: {count?: unknown; since?: unknown} = {};
  try {
    parsed = JSON.parse(raw || '{}') as typeof parsed;
  } catch {
    parsed = {};
  }
  const since = Number(parsed.since) || 0;
  const expired = !since || nowSeconds() - since > LOCK_WINDOW_SECONDS;
  const count = expired ? 0 : Number(parsed.count) || 0;
  return {count, since: expired ? 0 : since, locked: count >= MAX_FAILED};
}

async function tryStorefrontPassword(
  context: Route.ActionArgs['context'],
  customerId: string,
  email: string,
  password: string,
  hasStoredHash: boolean,
) {
  const result = hasStoredHash
    ? null
    : await context.storefront
        .mutate(STOREFRONT_LOGIN, {variables: {input: {email, password}}})
        .catch(() => null);
  const token = result?.customerAccessTokenCreate?.customerAccessToken?.accessToken ?? '';
  const ok = Boolean(token);
  await (ok
    ? setCustomerFields(context.env, customerId, [
        {namespace: 'ph_auth', key: 'password_hash', type: 'single_line_text_field', value: await hashPassword(password)},
      ])
    : Promise.resolve(null));
  return ok;
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'login', 20, 600)) {
        return json(request, env, {error: TOO_MANY}, 429);
      }
      const body = await readJson<{email?: unknown; password?: unknown}>(request);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const valid = EMAIL_RE.test(email) && password.length > 0;
      const found = valid
        ? await findCustomerByEmail(env, email)
        : {customer: null, error: 'Email and password are required.'};
      const customer = found.customer;
      const lock = readLockout(customer?.failedLogins?.value);
      if (customer && lock.locked) return json(request, env, {error: TOO_MANY}, 429);
      const storedHash = customer?.passwordHash?.value ?? '';
      const hashOk = Boolean(customer && storedHash && (await verifyPassword(password, storedHash)));
      const storefrontOk =
        Boolean(customer && !hashOk && !storedHash) &&
        (await tryStorefrontPassword(context, customer!.id, email, password, Boolean(storedHash)));
      const authed = Boolean(customer && (hashOk || storefrontOk));
      if (customer && !found.error && (!authed || lock.count > 0)) {
        await setCustomerFields(env, customer.id, [
          {
            namespace: 'ph_auth',
            key: 'failed_logins',
            type: 'json',
            value: JSON.stringify(authed ? {count: 0, since: 0} : {count: lock.count + 1, since: lock.since || nowSeconds()}),
          },
        ]);
      }
      const auth = authed
        ? await signCustomer(env, {
            id: customer!.id,
            first: customer!.firstName ?? '',
            last: customer!.lastName ?? '',
            email: customer!.defaultEmailAddress?.emailAddress ?? email,
          })
        : null;
      return found.error
        ? json(request, env, {error: found.error}, valid ? 502 : 400)
        : auth
          ? json(request, env, {ok: true, auth})
          : json(request, env, {error: 'Invalid email or password.'}, 401);
    },
  });
}
