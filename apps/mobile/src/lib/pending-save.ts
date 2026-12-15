import type { SaveLoginRequest } from "../../modules/zarkey-keystore";

/**
 * A login typed into another app, waiting for the New entry form to take it. Kept in memory only,
 * never in a route or a file, because it holds the password.
 */
let pending: SaveLoginRequest | null = null;

export function setPendingSave(request: SaveLoginRequest): void {
  pending = request;
}

/** The waiting login, once. */
export function takePendingSave(): SaveLoginRequest | null {
  const request = pending;
  pending = null;
  return request;
}
