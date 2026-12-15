import type { PushMessage, PushSender } from "./types.ts";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const TIMEOUT_MS = 5_000;
const RETRY_DELAY_MS = 500;

export interface ExpoPushOptions {
  accessToken?: string;
  fetch?: typeof fetch;
  url?: string;
}

/**
 * Sends pushes through the Expo push service with plain fetch: a timeout and one retry.
 * Errors carry no payload data, so they are safe to log.
 */
export class ExpoPushSender implements PushSender {
  private readonly accessToken?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly url: string;

  constructor(options: ExpoPushOptions = {}) {
    this.accessToken = options.accessToken;
    this.fetchImpl = options.fetch ?? fetch;
    this.url = options.url ?? EXPO_PUSH_URL;
  }

  async send(message: PushMessage): Promise<void> {
    try {
      await this.attempt(message);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      await this.attempt(message);
    }
  }

  private async attempt(message: PushMessage): Promise<void> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    if (this.accessToken) {
      headers.authorization = `Bearer ${this.accessToken}`;
    }
    const response = await this.fetchImpl(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`expo push http ${response.status}`);
    }
    const json: unknown = await response.json().catch(() => null);
    const data =
      json && typeof json === "object" && "data" in json
        ? (json as { data: unknown }).data
        : null;
    const ticket = Array.isArray(data) ? data[0] : data;
    if (
      ticket &&
      typeof ticket === "object" &&
      (ticket as { status?: unknown }).status === "error"
    ) {
      const details = (ticket as { details?: { error?: unknown } }).details;
      const code =
        typeof details?.error === "string" ? details.error.slice(0, 40) : "";
      throw new Error(`expo push rejected ${code}`.trim());
    }
  }
}
