/** True only in a development build (`wxt build --mode development`). */
export const IS_DEV = import.meta.env.MODE === "development";

const PRODUCTION_RELAY = "https://zarkey-relay.zarrx.com";
const DEV_RELAY = "http://localhost:8787";

/** The relay used until another one is chosen in the popup. */
export const DEFAULT_RELAY_URL: string =
  import.meta.env.WXT_RELAY_URL || (IS_DEV ? DEV_RELAY : PRODUCTION_RELAY);

/** How long a fill request lives, matching the relay. */
export const REQUEST_LIFETIME_MS = 60_000;

/** How long a password held for the next page of a two-step login is kept. */
export const HELD_PASSWORD_LIFETIME_MS = 120_000;
