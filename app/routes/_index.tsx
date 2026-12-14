import type {Route} from './+types/_index';
import {json} from '~/lib/http.server';

export function loader({request, context}: Route.LoaderArgs) {
  return json(request, context.env, {
    ok: true,
    endpoints: [
      'GET /api/products?handles=a,b',
      'GET|PUT /api/wishlist',
      'GET|PUT /api/account',
      'POST|PUT|DELETE /api/account/addresses',
      'GET /api/auth/providers',
      'POST /api/auth/lookup',
      'POST /api/auth/login',
      'POST /api/auth/register',
      'POST /api/auth/recover',
      'POST /api/auth/reset',
      'GET /api/auth/google',
    ],
  });
}
