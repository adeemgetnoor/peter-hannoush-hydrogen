# Hydrogen template: Skeleton

Hydrogen is Shopify’s stack for headless commerce. Hydrogen is designed to dovetail with [React Router](https://reactrouter.com/), the modern multi-strategy router for React. This template contains a **minimal setup** of components, queries and tooling to get started with Hydrogen.

[Check out Hydrogen docs](https://shopify.dev/custom-storefronts/hydrogen)
[Get familiar with React Router](https://reactrouter.com/start/framework/routing)

## What's included

- React Router
- Hydrogen
- Oxygen
- Vite
- Shopify CLI
- ESLint
- Prettier
- GraphQL generator
- TypeScript and JavaScript flavors
- Minimal setup of components and routes

## Getting started

**Requirements:**

- Node.js version 22.x or 24.x

```bash
npm create @shopify/hydrogen@latest
```

## Building for production

```bash
npm run build
```

## Local development

```bash
npm run dev
```

## Setup for using Customer Account API (`/account` section)

Follow step 1 and 2 of <https://shopify.dev/docs/custom-storefronts/building-with-the-customer-account-api/hydrogen#step-1-set-up-a-public-domain-for-local-development>

## Admin API configuration

The customer authentication and account API routes use `PUBLIC_STORE_DOMAIN` and Shopify Admin API credentials from the server environment. For apps created in the Dev Dashboard, set `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`; the server exchanges them for a short-lived Admin API token and caches it until shortly before expiry. The app and store must belong to the same Shopify organization for the client credentials grant. Legacy admin-created apps can use `SHOPIFY_ADMIN_API_TOKEN` instead.

Set `PUBLIC_STORE_DOMAIN` to the `.myshopify.com` domain for the store where the app is installed. Configure credentials locally in `.env` and separately in the deployed Hydrogen storefront's environment. Keep the client secret and any legacy token server-side; never expose or commit them. The app must have the customer access required by these routes.

## Google sign-in configuration

Google sign-in requires `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `PH_API_SECRET` in the server environment. In the Google OAuth client, add the exact callback URL for each deployment, in the form `https://<hydrogen-host>/api/auth/google/callback`. Add each storefront origin that should receive the sign-in result to `ALLOWED_ORIGINS`.

For temporary Google OAuth diagnostics, set `OXYGEN_DEBUG_ERRORS=true` only in a development environment. The `/api/auth/google` error response then includes the error name and message. Disable the flag after troubleshooting; never enable it in production.
