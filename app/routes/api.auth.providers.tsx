import type {Route} from './+types/api.auth.providers';
import {handle, json} from '~/lib/http.server';

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  return handle(request, env, {
    GET: () =>
      json(request, env, {
        google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.PH_API_SECRET),
        apple: false,
        recoverEmail: Boolean(env.KLAVIYO_PRIVATE_KEY),
      }),
  });
}

export function action({request, context}: Route.ActionArgs) {
  return handle(request, context.env, {});
}
