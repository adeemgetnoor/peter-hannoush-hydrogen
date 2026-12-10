import type {Route} from './+types/api.auth.google.callback';
import {
  RETURN_COOKIE,
  SITE_COOKIE,
  STATE_COOKIE,
  cookie,
  exchangeCode,
  findOrCreateCustomer,
  readCookies,
  safeReturn,
  signSession,
  storefrontOrigin,
  toBase64Url,
  trustedSite,
} from '~/lib/google';

function go(location: string) {
  const headers = new Headers({Location: location, 'Cache-Control': 'no-store'});
  headers.append('Set-Cookie', cookie(STATE_COOKIE, '', 0));
  headers.append('Set-Cookie', cookie(RETURN_COOKIE, '', 0));
  headers.append('Set-Cookie', cookie(SITE_COOKIE, '', 0));
  return new Response(null, {status: 302, headers});
}

export async function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  const jar0 = readCookies(request);
  const site = trustedSite(env, jar0[SITE_COOKIE]) || storefrontOrigin(env);
  const fail = (code: string) => go(`${site}/pages/sign-in?google_error=${encodeURIComponent(code)}`);
  const url = new URL(request.url);
  const code = url.searchParams.get('code') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const jar = readCookies(request);

  if (url.searchParams.get('error')) return fail(url.searchParams.get('error') ?? 'cancelled');
  if (!code || !state || state !== jar[STATE_COOKIE]) return fail('invalid_state');

  try {
    const identity = await exchangeCode(env, request, code);
    if (!identity) return fail('google_verification_failed');
    const customer = await findOrCreateCustomer(env, identity);
    if (!customer) return fail('customer_failed');
    const session = await signSession(env, customer.id);
    const payload = toBase64Url({
      ...session,
      email: identity.email,
      first: customer.firstName || identity.given_name || '',
    });
    return go(`${site}${safeReturn(jar[RETURN_COOKIE] ?? null)}#ph_auth=${payload}`);
  } catch {
    return fail('google_login_failed');
  }
}
