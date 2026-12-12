import type {Route} from './+types/api.auth.google';
import {redirect} from 'react-router';
import {isAllowedOrigin, signToken} from '~/lib/auth.server';

function parseOrigin(urlString: string | null) {
  try {
    return urlString ? new URL(urlString).origin : '';
  } catch {
    return '';
  }
}

export async function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  const url = new URL(request.url);
  const originParam = url.searchParams.get('origin') ?? '';
  const refererOrigin = parseOrigin(request.headers.get('Referer'));
  const fallbackOrigin = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter((o) => o && o !== '*')[0] ?? '';
  const origin = isAllowedOrigin(originParam, env)
    ? originParam
    : isAllowedOrigin(refererOrigin, env)
      ? refererOrigin
      : fallbackOrigin;
  const rawReturn = url.searchParams.get('return_to') ?? '/pages/account';
  const returnTo = rawReturn.startsWith('/') && !rawReturn.startsWith('//') ? rawReturn : '/pages/account';
  const configured = Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.PH_API_SECRET && origin);
  const state = configured ? await signToken(env, {origin, returnTo}, 600) : '';
  const googleUrl = configured
    ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID ?? '',
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        prompt: 'select_account',
      }).toString()}`
    : `${origin || url.origin}/pages/sign-in?google_error=1`;
  return redirect(googleUrl, 302);
}
