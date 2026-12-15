import { z } from "zod";

const ConfigSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  DB_PATH: z.string().min(1).default("relay.db"),
  EXPO_ACCESS_TOKEN: z
    .string()
    .optional()
    .transform((v) => (v ? v : undefined)),
  LOG_LEVEL: z
    .enum(["debug", "info", "warn", "error", "silent"])
    .default("info"),
});

export interface Config {
  port: number;
  dbPath: string;
  expoAccessToken: string | undefined;
  logLevel: "debug" | "info" | "warn" | "error" | "silent";
}

/** Reads and validates the environment once. Throws a readable error on bad values. */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`invalid configuration: ${fields}`);
  }
  return {
    port: parsed.data.PORT,
    dbPath: parsed.data.DB_PATH,
    expoAccessToken: parsed.data.EXPO_ACCESS_TOKEN,
    logLevel: parsed.data.LOG_LEVEL,
  };
}
