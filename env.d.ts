/// <reference types="vite/client" />
/// <reference types="react-router" />
/// <reference types="@shopify/oxygen-workers-types" />
/// <reference types="@shopify/hydrogen/react-router-types" />

import '@total-typescript/ts-reset';

declare global {
  interface Env {
    RECAPTCHA_ENABLED?: string;
    RECAPTCHA_SECRET_KEY?: string;
    RECAPTCHA_ALLOWED_HOSTNAMES?: string;
    RECAPTCHA_MIN_SCORE?: string;
    SHOPIFY_CLIENT_ID?: string;
    SHOPIFY_CLIENT_SECRET?: string;
    SHOPIFY_ADMIN_API_TOKEN?: string;
    OXYGEN_DEBUG_ERRORS?: string;
    CALENDLY_TOKEN?: string;
    CALENDLY_EVENT_TYPES?: string;
    CALENDLY_TIMEZONE?: string;
    PH_API_SECRET: string;
    ALLOWED_ORIGINS: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    RESEND_API_KEY?: string;
    RESEND_FROM_EMAIL?: string;
    KLAVIYO_PRIVATE_KEY?: string;
    CRON_SECRET?: string;
    CAREERS_TO_EMAIL?: string;
    DATE_REMINDER_DAYS?: string;
    DATE_REMINDER_SHOP_URL?: string;
  }
}
