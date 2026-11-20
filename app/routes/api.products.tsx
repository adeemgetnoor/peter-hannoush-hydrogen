import type {Route} from './+types/api.products';
import {handle, json} from '~/lib/http.server';

const MAX = 60;
const HANDLE = /^[a-z0-9][a-z0-9-]*$/i;

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {GET: () => products(request, context)});
}

async function products(request: Request, context: Route.LoaderArgs['context']) {
  const handles = (new URL(request.url).searchParams.get('handles') ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter((h) => HANDLE.test(h))
    .slice(0, MAX);

  const products = await Promise.all(
    handles.map((handle) =>
      context.storefront
        .query(PRODUCT_QUERY, {variables: {handle}, cache: context.storefront.CacheShort()})
        .then((r) => r.product)
        .catch(() => null),
    ),
  );

  return json(request, context.env, {products: products.filter(Boolean)}, 200, 'public, max-age=60');
}

export function action({request, context}: Route.ActionArgs) {
  return handle(request, context.env, {});
}

const PRODUCT_QUERY = `#graphql
  query ApiProduct($handle: String!, $country: CountryCode, $language: LanguageCode)
  @inContext(country: $country, language: $language) {
    product(handle: $handle) {
      id
      handle
      title
      onlineStoreUrl
      featuredImage { url altText width height }
      variants(first: 100) {
        nodes {
          id
          title
          availableForSale
          image { url altText width height }
          price { amount currencyCode }
          selectedOptions { name value }
        }
      }
    }
  }
` as const;
