import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancel,
  startFill,
  tabClosed,
  tabNavigated,
  view,
} from "./controller.ts";
import { addPairing, getState, type PopupState, setState } from "./state.ts";
import { makePairing, memoryArea } from "./test-utils.ts";

let activeTab: { id: number; url: string };

beforeEach(() => {
  activeTab = { id: 1, url: "https://example.com/login" };
  vi.stubGlobal("chrome", {
    storage: { session: memoryArea(), local: memoryArea() },
    tabs: { query: async () => [activeTab] },
  });
});

const waiting: PopupState = {
  kind: "waiting",
  q: "q1",
  tabId: 2,
  origin: "https://other.com",
  number: 42,
  phoneId: "p1",
  phoneName: "Pixel",
  deadline: Date.now() + 60_000,
};

describe("filled is a one-shot result", () => {
  it("shows once in its own tab, then home", async () => {
    await setState({
      kind: "filled",
      origin: "https://example.com",
      username: "alex",
      tabId: 1,
    });
    expect((await view()).state.kind).toBe("filled");
    expect(await getState()).toEqual({ kind: "idle" });
    expect((await view()).state.kind).toBe("idle");
  });
});

describe("state per tab", () => {
  it("does not show another tab's result and keeps it for that tab", async () => {
    const denied: PopupState = {
      kind: "denied",
      origin: "https://other.com",
      tabId: 2,
    };
    await setState(denied);
    expect((await view()).state.kind).toBe("idle");
    expect(await getState()).toEqual(denied);
    activeTab = { id: 2, url: "https://other.com/" };
    expect((await view()).state).toEqual(denied);
  });

  it("does not consume another tab's filled result", async () => {
    const filled: PopupState = {
      kind: "filled",
      origin: "https://other.com",
      username: "a",
      tabId: 2,
    };
    await setState(filled);
    expect((await view()).state.kind).toBe("idle");
    expect(await getState()).toEqual(filled);
  });

  it("marks other tabs busy while a request waits, and the waiting tab sees it", async () => {
    await setState(waiting);
    const other = await view();
    expect(other.state.kind).toBe("idle");
    expect(other.busy).toBe(true);
    activeTab = { id: 2, url: "https://other.com/" };
    const own = await view();
    expect(own.state.kind).toBe("waiting");
    expect(own.busy).toBe(false);
  });

  it("refuses a second request while one waits in another tab", async () => {
    await setState(waiting);
    await startFill();
    expect(await getState()).toEqual(waiting);
  });

  it("shows pairing state in every tab", async () => {
    await setState({ kind: "pairing", code: "ABC" });
    expect((await view()).state.kind).toBe("pairing");
  });

  it("shows an error without a tab in every tab", async () => {
    await setState({ kind: "error", message: "x" });
    expect((await view()).state.kind).toBe("error");
  });
});

describe("cancelling a waiting request tells the relay", () => {
  async function waitFor(pairing: ReturnType<typeof makePairing>) {
    await addPairing(pairing);
    await setState({
      ...waiting,
      q: "qcancel",
      phoneId: pairing.id,
    } as PopupState);
  }

  it("sends a DELETE with the request id on cancel and on tab close", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const pairing = makePairing("Pixel");
    await waitFor(pairing);
    await cancel();
    expect(await getState()).toEqual({ kind: "idle" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("http://localhost:8787/v1/requests");
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({
      rid: pairing.record.rid,
      token: pairing.record.t,
      q: "qcancel",
    });

    await setState({
      ...waiting,
      q: "qclosed",
      tabId: 5,
      phoneId: pairing.id,
    } as PopupState);
    await tabClosed(5);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when nothing is waiting, and ignores a failing relay", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", fetchMock);
    await cancel();
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(makePairing("Pixel"));
    await expect(cancel()).resolves.toBeUndefined();
  });
});

describe("tab closed or navigated", () => {
  it("drops a result when its tab closes, and frees a waiting request", async () => {
    await setState({ kind: "denied", origin: "https://a.com", tabId: 5 });
    await tabClosed(5);
    expect(await getState()).toEqual({ kind: "idle" });

    await setState({ ...waiting, tabId: 5 } as PopupState);
    await tabClosed(5);
    expect(await getState()).toEqual({ kind: "idle" });
    expect((await view()).busy).toBe(false);
  });

  it("ignores other tabs closing", async () => {
    await setState(waiting);
    await tabClosed(9);
    expect((await getState()).kind).toBe("waiting");
  });

  it("drops a result when its tab goes to another origin, not on the same origin", async () => {
    const denied: PopupState = {
      kind: "denied",
      origin: "https://a.com",
      tabId: 5,
    };
    await setState(denied);
    await tabNavigated(5, "https://a.com/next");
    expect(await getState()).toEqual(denied);
    await tabNavigated(5, "https://b.com/");
    expect(await getState()).toEqual({ kind: "idle" });
  });

  it("keeps a waiting request when its tab navigates", async () => {
    await setState(waiting);
    await tabNavigated(2, "https://b.com/");
    expect((await getState()).kind).toBe("waiting");
  });
});
