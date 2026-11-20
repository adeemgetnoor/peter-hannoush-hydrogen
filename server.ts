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
      return json(request, env, {error: 'Unexpected error'}, 500);
    }
  },
};
