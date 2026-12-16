import type {Route} from './+types/api.recaptcha-check';
import {handle, json, readJson} from '~/lib/http.server';
import {checkRecaptcha} from '~/lib/recaptcha';

// Restrict this diagnostic to the exact Development environment URL, even if code is promoted later.
export function isDevelopmentCheck(request: Request) {
  return new URL(request.url).origin === 'https://development-719e5b51648f1e20b094.o2.myshopify.dev';
}

export function loader({request, context}: Route.LoaderArgs) {
  if (!isDevelopmentCheck(request)) return new Response(null, {status: 404});
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  if (!isDevelopmentCheck(request)) return new Response(null, {status: 404});
  return handle(request, context.env, {
    POST: async () => {
      const body = await readJson<{recaptchaToken: string}>(request);
      const result = await checkRecaptcha(request, context.env, body.recaptchaToken, 'booking');
      return json(request, context.env, {
        ok: result.status === 0,
        enforcementEnabled: context.env.RECAPTCHA_ENABLED === 'true',
        checks: result.checks,
      }, result.status || 200);
    },
  });
}
