import type { EntryView } from "@zarkey/native";
import { describe, expect, it } from "vitest";
import {
  chooseSaveView,
  defaultLoginPath,
  doubtAbout,
  mayHoldLogin,
  namedLoginEntry,
  siteEntries,
  withNewPassword,
  writtenLogin,
} from "./save-request";

const HOST = "github.com";
const PATHS = [
  "web/github.com/zk-test-alpha",
  "web/github.com/zk-test-bravo",
  "web/example.org/zk-test-alpha",
];

describe("siteEntries", () => {
  it("includes entries named for the site and leaves other sites out", () => {
    expect(
      siteEntries(HOST, [...PATHS, "web/github.com", "github.com"]),
    ).toEqual([
      "github.com",
      "web/github.com",
      "web/github.com/zk-test-alpha",
      "web/github.com/zk-test-bravo",
    ]);
  });
});

describe("chooseSaveView", () => {
  it("offers an update of the entry with that username, ignoring case", () => {
    expect(chooseSaveView(HOST, "ZK-Test-Alpha", PATHS, null)).toEqual({
      view: "update",
      path: "web/github.com/zk-test-alpha",
    });
  });

  it("treats slashes in a username as the entry path does", () => {
    expect(chooseSaveView(HOST, "a/b\\c", ["github.com/a-b-c"], null)).toEqual({
      view: "update",
      path: "github.com/a-b-c",
    });
  });

  it("prefers the last used of two entries with that username", () => {
    const paths = ["a/github.com/zk", "b/github.com/zk"];
    expect(chooseSaveView(HOST, "zk", paths, "b/github.com/zk")).toEqual({
      view: "list",
      paths: ["b/github.com/zk", "a/github.com/zk"],
      tagged: "b/github.com/zk",
    });
  });

  it("does not choose between a login and its one-time code entry", () => {
    const paths = [
      "web/github.com/bob",
      "web/github.com/Alice",
      "otp/github.com/alice",
    ];
    expect(chooseSaveView(HOST, "alice", paths, null)).toEqual({
      view: "list",
      paths: [
        "otp/github.com/alice",
        "web/github.com/Alice",
        "web/github.com/bob",
      ],
      tagged: null,
    });
  });

  it("puts the entries with that username above another last used one", () => {
    const paths = ["a/github.com/zk", "b/github.com/zk", "c/github.com/other"];
    expect(chooseSaveView(HOST, "zk", paths, "c/github.com/other")).toEqual({
      view: "list",
      paths: ["a/github.com/zk", "b/github.com/zk", "c/github.com/other"],
      tagged: "c/github.com/other",
    });
  });

  it("does not choose between paths that differ only in letter case", () => {
    const paths = ["GitHub.com/zk", "github.com/zk"];
    expect(chooseSaveView(HOST, "zk", paths, null)).toEqual({
      view: "list",
      paths,
      tagged: null,
    });
  });

  it("lists the site's logins, last used first, without a username", () => {
    expect(chooseSaveView(HOST, undefined, PATHS, PATHS[1] ?? null)).toEqual({
      view: "list",
      paths: ["web/github.com/zk-test-bravo", "web/github.com/zk-test-alpha"],
      tagged: "web/github.com/zk-test-bravo",
    });
  });

  it("starts a new login for an unknown username", () => {
    expect(chooseSaveView(HOST, "zk-test-charlie", PATHS, null)).toEqual({
      view: "new",
    });
  });

  it("lists when an entry of the site does not tell a username", () => {
    expect(
      chooseSaveView(HOST, "zk-test-charlie", ["web/github.com"], null),
    ).toEqual({ view: "list", paths: ["web/github.com"], tagged: null });
  });

  it("starts a new login when the site has none", () => {
    expect(chooseSaveView(HOST, undefined, [], PATHS[0] ?? null)).toEqual({
      view: "new",
    });
  });
});

describe("chooseSaveView with encrypted usernames", () => {
  const paths = ["github.com/login", "github.com/work"];

  it("asks which login when the username matches no name", () => {
    expect(
      chooseSaveView(HOST, "zk-test-alpha", paths, "github.com/work", true),
    ).toEqual({
      view: "list",
      paths: ["github.com/work", "github.com/login"],
      tagged: "github.com/work",
    });
  });

  it("still offers a matching name directly", () => {
    expect(chooseSaveView(HOST, "Work", paths, null, true)).toEqual({
      view: "update",
      path: "github.com/work",
    });
  });

  it("starts a new login when the site has none", () => {
    expect(chooseSaveView(HOST, "zk-test-alpha", [], null, true)).toEqual({
      view: "new",
    });
  });
});

describe("chooseSaveView with a plain name, Encrypt usernames off", () => {
  it.each(["github.com/login", "web/github.com/Login-2"])(
    "lists %s instead of a new login",
    (path) => {
      expect(chooseSaveView(HOST, "zk-test-alpha", [path], null)).toEqual({
        view: "list",
        paths: [path],
        tagged: null,
      });
    },
  );

  it("still updates the entry named for the username", () => {
    const paths = ["github.com/login", "github.com/zk"];
    expect(chooseSaveView(HOST, "zk", paths, "github.com/login")).toEqual({
      view: "update",
      path: "github.com/zk",
    });
  });
});

describe("mayHoldLogin", () => {
  const holds = (
    paths: string[],
    username: string | null,
    encrypted: boolean,
  ) => mayHoldLogin(HOST, username, paths, encrypted);

  it.each([true, false])(
    "counts a plain name for a known username (setting %s)",
    (encrypted) => {
      expect(holds(["github.com/login-2"], "alex", encrypted)).toBe(true);
    },
  );

  it("counts a plain name without a username only with the setting on", () => {
    expect(holds(["github.com/login"], null, true)).toBe(true);
    expect(holds(["github.com/login"], null, false)).toBe(false);
  });

  it("counts a name that is the username only with the setting on", () => {
    // Off, the path clashes on its own.
    expect(holds(["github.com/Alex"], "alex", true)).toBe(true);
    expect(holds(["github.com/Alex"], "alex", false)).toBe(false);
  });

  it("leaves other accounts and other sites alone", () => {
    const paths = ["github.com/sam", "example.org/login", "example.org/alex"];
    expect(holds(paths, "alex", true)).toBe(false);
    expect(holds(paths, "alex", false)).toBe(false);
    expect(holds([], "alex", true)).toBe(false);
  });

  it("looks at an app's folder by its name", () => {
    expect(mayHoldLogin("My App", "alex", ["My App/login"], true)).toBe(true);
  });
});

describe("doubtAbout", () => {
  const plain = "github.com/login-2";
  const named = "github.com/alex";

  it("goes on when the usernames agree, ignoring case and spaces", () => {
    expect(doubtAbout(plain, " Alex ", "alex")).toBeNull();
    expect(doubtAbout(named, "ALEX", undefined)).toBeNull();
    expect(doubtAbout("github.com/a-b", "a/b", undefined)).toBeNull();
  });

  it("asks when the username differs", () => {
    expect(doubtAbout(plain, "sam", "alex")).toEqual({
      path: plain,
      username: "alex",
    });
    expect(doubtAbout(named, "sam", undefined)).toEqual({
      path: named,
      username: "alex",
    });
    // The username inside counts, not the file name.
    expect(doubtAbout(named, "alex", "alex@mail.test")).toEqual({
      path: named,
      username: "alex@mail.test",
    });
  });

  it("asks when the choice under a plain name was blind", () => {
    expect(doubtAbout(plain, undefined, "alex")).toEqual({
      path: plain,
      username: "alex",
    });
    expect(doubtAbout(plain, " ", "alex")).toEqual({
      path: plain,
      username: "alex",
    });
    expect(doubtAbout(plain, "alex", undefined)).toEqual({
      path: plain,
      username: "",
    });
    expect(doubtAbout(plain, undefined, " ")).toEqual({
      path: plain,
      username: "",
    });
  });

  it("goes on for a telling name when the browser sent no username", () => {
    expect(doubtAbout(named, undefined, undefined)).toBeNull();
    expect(doubtAbout(named, undefined, "alex")).toBeNull();
  });
});

describe("defaultLoginPath", () => {
  it("is site/login, then numbered", () => {
    expect(defaultLoginPath(HOST, [])).toBe("github.com/login");
    expect(defaultLoginPath(HOST, ["GitHub.com/Login"])).toBe(
      "github.com/login-2",
    );
  });
});

describe("namedLoginEntry", () => {
  it("writes the username inside, as the entry form does", () => {
    const view = namedLoginEntry("pw", " zk-test-alpha ", "https://github.com");
    expect(view.login).toBeUndefined();
    expect(view.fields).toEqual([
      { key: "username", value: "zk-test-alpha" },
      { key: "url", value: "https://github.com" },
    ]);
  });

  it("writes no empty username line", () => {
    expect(namedLoginEntry("pw", " ", "https://github.com").fields).toEqual([
      { key: "url", value: "https://github.com" },
    ]);
  });
});

describe("hosts that do not look like a website", () => {
  it.each(["127.0.0.1", "192.168.1.10", "localhost", "nas", "[::1]"])(
    "offers an update or a new login for %s",
    (host) => {
      const paths = [`${host}/edit-test`];
      expect(chooseSaveView(host, "Edit-Test", paths, null)).toEqual({
        view: "update",
        path: `${host}/edit-test`,
      });
      expect(chooseSaveView(host, "other", paths, null)).toEqual({
        view: "new",
      });
      expect(chooseSaveView(host, undefined, paths, null)).toEqual({
        view: "list",
        paths,
        tagged: null,
      });
    },
  );

  it("matches a folder above others, ignoring case", () => {
    expect(siteEntries("nas", ["web/NAS/admin/zk"])).toEqual([
      "web/NAS/admin/zk",
    ]);
  });

  it("does not match part of an address", () => {
    const paths = ["110.0.0.1/zk", "0.0.1/zk", "a.10.0.0.1/zk", "web/0.0.1"];
    expect(siteEntries("10.0.0.1", paths)).toEqual([]);
    expect(chooseSaveView("10.0.0.1", "zk", paths, null)).toEqual({
      view: "new",
    });
  });

  it.each(["web/192.168.1.10", "192.168.1.10"])(
    "lists the entry %s, named for the host",
    (path) => {
      expect(chooseSaveView("192.168.1.10", "zk", [path], null)).toEqual({
        view: "list",
        paths: [path],
        tagged: null,
      });
    },
  );

  it("leaves out an entry of another site named like the host", () => {
    expect(siteEntries("localhost", ["github.com/localhost"])).toEqual([]);
  });
});

describe("writtenLogin", () => {
  const path = "github.com/zk-test-alpha";

  it("leaves out a username that is the file name", () => {
    expect(writtenLogin(path, "zk-test-alpha")).toBeNull();
  });

  it("keeps a username that differs from the file name", () => {
    expect(writtenLogin(path, "zk-test-bravo")).toBe("zk-test-bravo");
  });

  it("keeps a username whose slash was replaced in the file name", () => {
    expect(writtenLogin("github.com/a-b", "a/b")).toBe("a/b");
  });

  it("writes nothing for an empty username", () => {
    expect(writtenLogin(path, "")).toBeNull();
    expect(writtenLogin(path, "   ")).toBeNull();
  });

  it("ignores surrounding spaces", () => {
    expect(writtenLogin(path, "  zk-test-alpha  ")).toBeNull();
    expect(writtenLogin(path, " zk-test-bravo ")).toBe("zk-test-bravo");
  });

  it("keeps a username in a different letter case", () => {
    expect(writtenLogin(path, "ZK-Test-Alpha")).toBe("ZK-Test-Alpha");
  });
});

function entry(raw: string, password = "old"): EntryView {
  return {
    password,
    login: undefined,
    url: undefined,
    otpUri: undefined,
    fields: [],
    notes: [],
    raw,
  };
}

/** The lines the core writes: fields, then the one-time code, then notes. */
function written(view: EntryView): string {
  return [
    view.password,
    ...view.fields.map((field) => `${field.key}: ${field.value}`),
    ...(view.otpUri ? [view.otpUri] : []),
    ...view.notes,
  ].join("\n");
}

describe("withNewPassword", () => {
  it("changes only the password and keeps every line in place", () => {
    const body = [
      "login: zk-test-alpha",
      "url: https://github.com",
      "a free line",
      "otpauth://totp/x?secret=AAAA",
      "",
      "recovery: |",
      "  one",
      "  two",
      "otpauth://totp/y?secret=BBBB",
      "pin: 1234",
    ].join("\n");
    const next = withNewPassword(entry(`old\n${body}\n`), "new");
    expect(next && written(next)).toBe(`new\n${body}`);
  });

  it("keeps the app line in the fields", () => {
    const next = withNewPassword(
      entry("old\nlogin: a\nsome note\napp: com.example.app\n"),
      "new",
    );
    expect(next?.fields).toEqual([
      { key: "login", value: "a" },
      { key: "app", value: "com.example.app" },
    ]);
    expect(next?.notes).toEqual(["some note"]);
  });

  it("copes with an entry that is only a password", () => {
    const next = withNewPassword(entry("old\n"), "new");
    expect(next && written(next)).toBe("new");
  });

  it("writes nothing when the password is the same", () => {
    expect(withNewPassword(entry("old\n"), "old")).toBeNull();
  });
});

describe("withNewPassword on an entry that starts with a one-time code", () => {
  const otp = "otpauth://totp/x?secret=AAAA";

  /** As the core reads it: the first line is the password. */
  const otpEntry = (raw: string) => entry(raw, raw.split("\n")[0]);

  it.each([
    ["only that line", otp],
    ["a trailing newline", `${otp}\n`],
    ["other capitals and leading spaces", "  OTPAuth://totp/x?secret=AAAA\n"],
  ])("keeps it below the new password with %s", (_, raw) => {
    const next = withNewPassword(otpEntry(raw), "new");
    expect(next && written(next)).toBe(`new\n${raw.replace(/\n$/, "")}`);
  });

  it("keeps every later line in place", () => {
    const body = [otp, "login: alice", "url: https://github.com", "", "a note"];
    const next = withNewPassword(otpEntry(`${body.join("\n")}\n`), "new");
    expect(next && written(next)).toBe(["new", ...body].join("\n"));
    expect(next?.fields).toEqual([]);
  });

  it("moves the app line up into the fields", () => {
    const next = withNewPassword(
      otpEntry(`${otp}\nlogin: alice\napp: com.example.app\nsome note\n`),
      "new",
    );
    expect(next?.fields).toEqual([{ key: "app", value: "com.example.app" }]);
    expect(next && written(next)).toBe(
      `new\napp: com.example.app\n${otp}\nlogin: alice\nsome note`,
    );
  });

  it("writes nothing the second time", () => {
    const next = withNewPassword(otpEntry(`${otp}\n`), "new");
    const stored = next ? `${written(next)}\n` : "";
    expect(withNewPassword(entry(stored, "new"), "new")).toBeNull();
  });
});
