import {createHydrogenContext} from '@shopify/hydrogen';
import {AppSession} from '~/lib/session';

export async function createHydrogenRouterContext(
  request: Request,
  env: Env,
  executionContext: ExecutionContext,
) {
  const [cache, session] = await Promise.all([
    caches.open('hydrogen'),
    AppSession.init(request, [env.SESSION_SECRET || env.PH_API_SECRET]),
  ]);

  return createHydrogenContext({
    env,
    request,
    cache,
    waitUntil: executionContext.waitUntil.bind(executionContext),
    session,
    i18n: {language: 'EN', country: 'US'},
  });
}
