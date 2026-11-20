import type {Route} from './+types/_index';
import {json} from '~/lib/http.server';

export function loader({request, context}: Route.LoaderArgs) {
  return json(request, context.env, {
    ok: true,
    endpoints: ['GET /api/products?handles=a,b', 'GET|PUT /api/wishlist', 'GET|PUT /api/account'],
  });
}
