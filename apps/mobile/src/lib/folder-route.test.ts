import { describe, expect, it } from "vitest";
import { folderStepsBack, nearestFolder } from "./folder-route";

const folder = (path: string) => ({ name: "vault/folder", params: { path } });

const routes = [
  { name: "index" },
  folder("work"),
  folder("work/My%20Clients"),
  { name: "entry/index", params: { path: "work" } },
];

describe("folderStepsBack", () => {
  it("counts the screens back to the folder", () => {
    expect(folderStepsBack(routes, 3, "work")).toBe(2);
    expect(folderStepsBack(routes, 3, "work/My Clients")).toBe(1);
    expect(folderStepsBack(routes, 2, "work/My Clients")).toBe(0);
  });

  it("gives null when the stack has no screen of the folder", () => {
    expect(folderStepsBack(routes, 3, "home")).toBeNull();
    expect(folderStepsBack(routes, 1, "work/My Clients")).toBeNull();
  });
});

describe("nearestFolder", () => {
  it("climbs to the first folder that is still there", () => {
    const known = new Map([["work", 1]]);
    expect(nearestFolder("work", known)).toBe("work");
    expect(nearestFolder("work/aws/prod", known)).toBe("work");
    expect(nearestFolder("home/old", known)).toBe("");
  });
});
