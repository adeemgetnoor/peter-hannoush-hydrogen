import type {Route} from './+types/$';
import {handle, json} from '~/lib/http.server';

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {GET: () => json(request, context.env, {error: 'Not found'}, 404)});
}

export function action({request, context}: Route.ActionArgs) {
  return handle(request, context.env, {});
}
