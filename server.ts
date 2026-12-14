import * as serverBuild from 'virtual:react-router/server-build';
import {createRequestHandler} from '@shopify/hydrogen';
import {createHydrogenRouterContext} from '~/lib/context';
import {json} from '~/lib/http.server';

export default {
  async fetch(
    request: Request,
    env: Env,
    executionContext: ExecutionContext,
  ): Promise<Response> {
    try {
      const context = await createHydrogenRouterContext(request, env, executionContext);
      const handleRequest = createRequestHandler({
        build: serverBuild,
        mode: process.env.NODE_ENV,
        getLoadContext: () => context,
      });
      return await handleRequest(request);
    } catch (error) {
      console.error(error);
      const debug =
        env.OXYGEN_DEBUG_ERRORS === 'true' && new URL(request.url).pathname === '/api/auth/google'
          ? error instanceof Error
            ? `${error.name}: ${error.message}`
            : 'Unknown server error'
          : undefined;
      return json(request, env, {error: 'Unexpected error', ...(debug ? {debug} : {})}, 500);
    }
  },
};
