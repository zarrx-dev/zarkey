import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openWait } from "./relay.ts";

let socket: FakeSocket;

class FakeSocket extends EventTarget {
  constructor() {
    super();
    socket = this;
  }
  close() {}
  say(data: unknown) {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(data) }),
    );
  }
}

let getPlatformInfo: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("WebSocket", FakeSocket);
  getPlatformInfo = vi.fn(async () => ({}));
  vi.stubGlobal("chrome", { runtime: { getPlatformInfo } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("keeping the worker alive while waiting", () => {
  const open = () =>
    openWait(
      "http://relay.test",
      "/wait",
      () => {},
      () => {},
    );

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("calls the extension API every 20 s, also after progress", async () => {
    const wait = open();
    await vi.advanceTimersByTimeAsync(19_999);
    expect(getPlatformInfo).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(getPlatformInfo).toHaveBeenCalledTimes(1);
    socket.say({ type: "progress", env: {} });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
    wait.close();
  });

  it("carries on when a call is rejected", async () => {
    getPlatformInfo.mockRejectedValue(new Error("gone"));
    const wait = open();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
    wait.close();
  });

  it.each([
    ["a final message", () => socket.say({ type: "answer", env: {} })],
    ["a closed socket", () => socket.dispatchEvent(new Event("close"))],
    ["a socket error", () => socket.dispatchEvent(new Event("error"))],
  ])("stops after %s", async (_name, end) => {
    open();
    end();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getPlatformInfo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops after close()", async () => {
    open().close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getPlatformInfo).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("openWait", () => {
  it("delivers progress without ending the wait", () => {
    const got: string[] = [];
    let lost = 0;
    openWait(
      "http://relay.test",
      "/wait",
      (message) => got.push(message.type),
      () => {
        lost += 1;
      },
    );
    socket.say({ type: "something-new" });
    socket.say({ type: "progress", env: {} });
    socket.say({ type: "answer", env: {} });
    socket.say({ type: "progress", env: {} });
    socket.dispatchEvent(new Event("close"));
    expect(got).toEqual(["progress", "answer"]);
    expect(lost).toBe(0);
  });

  it("still reports a socket lost after progress", () => {
    let lost = 0;
    openWait(
      "http://relay.test",
      "/wait",
      () => {},
      () => {
        lost += 1;
      },
    );
    socket.say({ type: "progress", env: {} });
    socket.dispatchEvent(new Event("close"));
    expect(lost).toBe(1);
  });
});
