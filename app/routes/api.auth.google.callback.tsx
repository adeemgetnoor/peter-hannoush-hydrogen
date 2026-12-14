import type {Route} from './+types/api.auth.google.callback';
import {redirect} from 'react-router';
import {encodeBase64Url, signCustomer, verifyToken} from '~/lib/auth.server';
import {createCustomerRecord, findCustomerByEmail} from '~/lib/admin.server';

type GoogleToken = {access_token?: string};
type GoogleUser = {email?: string; email_verified?: boolean; given_name?: string; family_name?: string; name?: string};

export async function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  const url = new URL(request.url);
  const code = url.searchParams.get('code') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const verifiedState = state ? await verifyToken<{origin: string; returnTo: string}>(env, state) : null;
  const fallbackOrigin = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter((o) => o && o !== '*')[0] ?? url.origin;
  const origin = verifiedState?.origin || fallbackOrigin;
  const returnTo = verifiedState?.returnTo || '/pages/account';
  const failUrl = `${origin}/pages/sign-in?google_error=1`;

  const tokenData =
    code && verifiedState && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: {'Content-Type': 'application/x-www-form-urlencoded'},
          body: new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: `${url.origin}/api/auth/google/callback`,
            grant_type: 'authorization_code',
          }),
        })
          .then((r) => (r.ok ? (r.json() as Promise<GoogleToken>) : null))
          .catch(() => null)
      : null;

  const user = tokenData?.access_token
    ? await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: {Authorization: `Bearer ${tokenData.access_token}`},
      })
        .then((r) => (r.ok ? (r.json() as Promise<GoogleUser>) : null))
        .catch(() => null)
    : null;

  const email = user?.email && user?.email_verified ? user.email.trim().toLowerCase() : '';
  const found = email ? await findCustomerByEmail(env, email) : null;
  const existing = found?.customer ?? null;
  const created =
    email && !existing && !found?.error
      ? await createCustomerRecord(env, {
          firstName: user?.given_name ?? user?.name?.split(' ')[0] ?? 'Customer',
          lastName: user?.family_name ?? user?.name?.split(' ').slice(1).join(' ') ?? '',
          email,
        })
      : null;
  const customer = existing ?? created?.customer ?? null;
  const auth = customer
    ? await signCustomer(env, {
        id: customer.id,
        first: customer.firstName ?? user?.given_name ?? '',
        last: customer.lastName ?? user?.family_name ?? '',
        email: customer.defaultEmailAddress?.emailAddress ?? email,
      })
    : null;

  return redirect(auth ? `${origin}${returnTo}#ph_auth=${encodeBase64Url(auth)}` : failUrl, 302);
}
