import type {Route} from './+types/api.auth.google';
import {RETURN_COOKIE, STATE_COOKIE, authorizeUrl, cookie, safeReturn, storefrontOrigin} from '~/lib/google.server';

// GET /api/auth/google?return_to=/pages/account  -> redirects to Google.
export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  if (!env.GOOGLE_CLIENT_ID) {
    return Response.redirect(`${storefrontOrigin(env)}/pages/sign-in?google_error=not_configured`, 302);
  }
  const state = crypto.randomUUID();
  const returnTo = safeReturn(new URL(request.url).searchParams.get('return_to'));
  const headers = new Headers({Location: authorizeUrl(env, request, state), 'Cache-Control': 'no-store'});
  headers.append('Set-Cookie', cookie(STATE_COOKIE, state, 600));
  headers.append('Set-Cookie', cookie(RETURN_COOKIE, returnTo, 600));
  return new Response(null, {status: 302, headers});
}
