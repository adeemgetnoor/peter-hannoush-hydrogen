/// <reference types="vite/client" />
/// <reference types="react-router" />
/// <reference types="@shopify/oxygen-workers-types" />
/// <reference types="@shopify/hydrogen/react-router-types" />

import '@total-typescript/ts-reset';

declare global {
  interface Env {
    SHOPIFY_ADMIN_API_TOKEN?: string;
    /** Dev Dashboard app (Hydrogen Account API) used for client-credentials Admin API tokens. */
    SHOPIFY_CLIENT_ID?: string;
    SHOPIFY_CLIENT_SECRET?: string;
    PH_API_SECRET: string;
    ALLOWED_ORIGINS: string;
    CALENDLY_TOKEN: string;
    CALENDLY_EVENT_TYPES: string;
    CALENDLY_TIMEZONE?: string;
    GOOGLE_CLIENT_ID: string;
    GOOGLE_CLIENT_SECRET: string;
    /** Theme site origin, e.g. https://hannoush.com. Defaults to https://PUBLIC_STORE_DOMAIN. */
    STOREFRONT_ORIGIN?: string;
  }
}
