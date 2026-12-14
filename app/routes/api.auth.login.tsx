import type {Route} from './+types/api.auth.login';
import {handle, json, readJson} from '~/lib/http.server';
import {hashPassword, signCustomer, verifyPassword} from '~/lib/auth.server';
import {findCustomerByEmail, setCustomerFields} from '~/lib/admin.server';

const STOREFRONT_LOGIN = `#graphql
  mutation StorefrontCustomerLogin($input: CustomerAccessTokenCreateInput!) {
    customerAccessTokenCreate(input: $input) {
      customerAccessToken { accessToken expiresAt }
      customerUserErrors { code message }
    }
  }
` as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
      const body = await readJson<{email?: unknown; password?: unknown}>(request);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const valid = EMAIL_RE.test(email) && password.length > 0;
      const found = valid
        ? await findCustomerByEmail(env, email)
        : {customer: null, error: 'Email and password are required.'};
      const customer = found.customer;
      const storedHash = customer?.passwordHash?.value ?? '';
      const hashOk = Boolean(customer && storedHash && (await verifyPassword(password, storedHash)));
      const storefrontOk =
        Boolean(customer && !hashOk && !storedHash) &&
        (await tryStorefrontPassword(context, customer!.id, email, password, Boolean(storedHash)));
      const authed = Boolean(customer && (hashOk || storefrontOk));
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
