import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCAN_FILE, SCANS_KEY, scanPage } from "./page-scan.ts";

interface Injection {
  target: { tabId: number };
  files?: string[];
  func?: (...all: unknown[]) => unknown;
  args?: unknown[];
}

let injections: Injection[];
/** What putting page.js in does. */
let load: () => void;

beforeEach(() => {
  injections = [];
  load = () => {};
  vi.stubGlobal("chrome", {
    scripting: {
      executeScript: async (inject: Injection) => {
        injections.push(inject);
        if (!inject.func) {
          load();
          return [{}];
        }
        return [{ result: inject.func(...(inject.args ?? [])) }];
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, SCANS_KEY);
  vi.unstubAllGlobals();
});

function offer(scans: Record<string, (...all: unknown[]) => unknown>): void {
  Object.assign(globalThis, { [SCANS_KEY]: scans });
}

describe("scanPage", () => {
  it("puts the file in before every call, into the same tab", async () => {
    load = () => offer({ scanFocusedBox: () => ({ isBox: true }) });
    await scanPage(7, "scanFocusedBox", null);
    await scanPage(7, "scanFocusedBox", null);
    expect(injections.map((i) => (i.func ? "call" : i.files))).toEqual([
      [SCAN_FILE],
      "call",
      [SCAN_FILE],
      "call",
    ]);
    // The top frame, in the extension's own world: nothing else is asked for.
    for (const injection of injections) {
      expect(injection.target).toEqual({ tabId: 7 });
      expect(injection).not.toHaveProperty("world");
    }
  });

  it("calls the newest version of the file", async () => {
    offer({ scanFocusedBox: () => "old" });
    load = () => offer({ scanFocusedBox: () => "new" });
    expect(await scanPage(1, "scanFocusedBox", null)).toBe("new");
  });

  it("passes the arguments unchanged and returns the result", async () => {
    const scan = vi.fn(() => ({ isSignup: true, held: 1 }));
    load = () => offer({ scanSignupForm: scan });
    const fill = { username: "alex", password: 's3cret "\\ pass' };
    expect(await scanPage(1, "scanSignupForm", fill, ["a", "b"])).toEqual({
      isSignup: true,
      held: 1,
    });
    expect(scan).toHaveBeenCalledWith(fill, ["a", "b"]);
  });

  it("gives undefined when the page was replaced after the file went in", async () => {
    await expect(scanPage(1, "scanLoginForm", null)).resolves.toBeUndefined();
  });

  it.each(["file", "call"])("lets an error of the %s through", async (step) => {
    const failure = new Error("Cannot access contents of the page");
    vi.stubGlobal("chrome", {
      scripting: {
        executeScript: async (inject: Injection) => {
          if ((inject.func ? "call" : "file") === step) {
            throw failure;
          }
          return [{}];
        },
      },
    });
    await expect(scanPage(1, "scanLoginForm", null)).rejects.toBe(failure);
  });
});
