import type { Logger, LogLevel } from "../core/types.ts";

const ORDER: Record<LogLevel | "silent", number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

/** One JSON line per entry. Callers only pass plain metadata, never bodies or tokens. */
export function createLogger(
  level: LogLevel | "silent",
  write: (line: string) => void = (line) => {
    process.stdout.write(`${line}\n`);
  },
): Logger {
  return {
    log(entryLevel, message, fields) {
      if (ORDER[entryLevel] < ORDER[level]) {
        return;
      }
      write(
        JSON.stringify({
          t: new Date().toISOString(),
          level: entryLevel,
          msg: message,
          ...fields,
        }),
      );
    },
  };
}
