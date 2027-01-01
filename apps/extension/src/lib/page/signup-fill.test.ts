import { beforeEach, describe, expect, it } from "vitest";
import { scanSignupForm } from "./fill.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

function input(selector: string): HTMLInputElement {
  const el = document.querySelector<HTMLInputElement>(selector);
  if (!el) {
    throw new Error(`missing ${selector}`);
  }
  return el;
}

function path(pathname: string): void {
  window.history.replaceState(null, "", pathname);
}

/** Fills the page and returns every password field's value, by id. */
function fillAll(): Record<string, string> {
  scanSignupForm({ username: "", password: "new" });
  return Object.fromEntries(
    Array.from(
      document.querySelectorAll<HTMLInputElement>("[type=password]"),
      (el) => [el.id, el.value],
    ),
  );
}

beforeEach(() => {
  document.body.innerHTML = "";
  path("/");
});

describe("scanSignupForm", () => {
  it("detects autocomplete new-password", () => {
    page(`<form>
      <input type="email" name="email" id="email">
      <input type="password" name="pw" autocomplete="new-password">
    </form>`);
    expect(scanSignupForm(null)).toEqual({
      isSignup: true,
      username: "",
      passwordFilled: false,
      usernameFilled: false,
    });
  });

  it("detects two password fields in the same form", () => {
    page(`<form>
      <input type="text" name="username" id="u">
      <input type="password" name="password" id="p1">
      <input type="password" name="confirm" id="p2">
    </form>`);
    expect(scanSignupForm(null).isSignup).toBe(true);
  });

  it("does not treat a plain login as a sign-up", () => {
    page(`<form>
      <input type="text" name="username">
      <input type="password" name="password" autocomplete="current-password">
    </form>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("does not count two password fields in different forms", () => {
    page(
      `<form><input type="password"></form><form><input type="password"></form>`,
    );
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("writes no password into masked boxes that are not passwords", () => {
    page(`<form>
      <input type="password" id="p1" autocomplete="new-password">
      <input type="password" id="p2">
      <input type="password" id="a" name="securityAnswer">
      <input type="password" id="c" name="cvv" autocomplete="new-password">
    </form>`);
    expect(fillAll()).toEqual({ p1: "new", p2: "new", a: "", c: "" });
  });

  it.each(["memorable_word", "memorableInfo", "memorable-place"])(
    "finds no new-password box beside a memorable box: %s",
    (name) => {
      page(`<form><input name="username">
        <input type="password" name="password" id="p">
        <input type="password" name="${name}" id="m"></form>`);
      expect(fillAll()).toEqual({ p: "", m: "" });
      expect(scanSignupForm(null).isSignup).toBe(false);
    },
  );

  it("ignores hidden new-password fields", () => {
    page(`<form>
      <input type="text" name="username">
      <input type="password" autocomplete="new-password" hidden>
    </form>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("reports the username already typed", () => {
    page(`<form>
      <input type="email" name="email" id="email" value="me@example.com">
      <input type="password" autocomplete="new-password">
    </form>`);
    expect(scanSignupForm(null).username).toBe("me@example.com");
  });

  it("fills the password and the confirm field and an empty username", () => {
    const events: string[] = [];
    page(`<form>
      <input type="text" name="username" id="u">
      <input type="password" id="p1" autocomplete="new-password">
      <input type="password" id="p2">
    </form>`);
    for (const id of ["#u", "#p1", "#p2"]) {
      for (const type of ["input", "change"]) {
        input(id).addEventListener(type, () => events.push(`${id}:${type}`));
      }
    }
    const result = scanSignupForm({ username: "new-user", password: "s3cret" });
    expect(result).toEqual({
      isSignup: true,
      username: "",
      passwordFilled: true,
      usernameFilled: true,
    });
    expect(input("#u").value).toBe("new-user");
    expect(input("#p1").value).toBe("s3cret");
    expect(input("#p2").value).toBe("s3cret");
    expect(events).toEqual([
      "#u:input",
      "#u:change",
      "#p1:input",
      "#p1:change",
      "#p2:input",
      "#p2:change",
    ]);
  });

  it("leaves a typed username alone", () => {
    page(`<form>
      <input type="email" name="email" id="u" value="typed@example.com">
      <input type="password" autocomplete="new-password" id="p">
    </form>`);
    const result = scanSignupForm({ username: "other", password: "pw" });
    expect(result.usernameFilled).toBe(false);
    expect(input("#u").value).toBe("typed@example.com");
    expect(input("#p").value).toBe("pw");
  });

  it("does not return the password", () => {
    page(`<form><input type="password" autocomplete="new-password"></form>`);
    const result = scanSignupForm({ username: "u", password: "hunter2" });
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });
});

describe("scanSignupForm asked which password the field holds", () => {
  beforeEach(() => {
    page(`<form>
      <input type="password" id="p" autocomplete="new-password">
    </form>`);
  });

  it("gives its place in the list, without returning a password", () => {
    input("#p").value = "hunter22";
    const result = scanSignupForm(null, ["other", "hunter22"]);
    expect(result.held).toBe(1);
    expect(JSON.stringify(result)).not.toContain("hunter22");
  });

  it("gives -1 when the field holds something else", () => {
    input("#p").value = "hunter22!";
    expect(scanSignupForm(null, ["hunter22"]).held).toBe(-1);
  });
});

describe("scanSignupForm with one unmarked password field", () => {
  function single(button: string): void {
    page(`<form>
      <input type="email" name="email">
      <input type="password" id="p">
      ${button}
    </form>`);
  }

  it.each([
    "<button>Sign up</button>",
    `<button type="submit">  Signup  </button>`,
    "<button>Register</button>",
    "<button>Create account</button>",
    "<button>Create my account</button>",
    "<button>Create an account</button>",
    "<button disabled>Get started</button>",
    "<button><span>Join</span> now</button>",
    `<input type="submit" value="Sign Up">`,
    `<button aria-label="Create account"><svg></svg></button>`,
  ])("is a sign-up by its submit button: %s", (button) => {
    single(button);
    expect(scanSignupForm(null).isSignup).toBe(true);
    expect(fillAll()).toEqual({ p: "new" });
  });

  it.each([
    "/signup",
    "/sign-up",
    "/users/sign_up",
    "/register",
    "/register.php",
    "/account/registration",
    "/create-account/",
    "/Join",
  ])("is a sign-up by the path %s", (pathname) => {
    path(pathname);
    single("<button>Continue</button>");
    expect(scanSignupForm(null).isSignup).toBe(true);
  });

  it.each([
    "/",
    "/login",
    "/cash-registers",
    "/registered-users",
    "/joint",
    "/signup-help",
  ])("is a login page on the path %s", (pathname) => {
    path(pathname);
    single("<button>Continue</button>");
    expect(scanSignupForm(null).isSignup).toBe(false);
    expect(fillAll()).toEqual({ p: "" });
  });

  it.each([
    "Sign in",
    "Log in",
    "Login",
    "Continue to sign in",
    "Sign up or log in",
  ])("is a login page when the button says %s", (text) => {
    path("/register");
    single(`<button>${text}</button>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("never counts a link or a plain button", () => {
    page(`<form>
      <input type="text" name="username">
      <input type="password">
      <button>Log in</button>
      <button type="button">Sign up</button>
      <a href="/signup">Don't have an account? Sign up</a>
    </form>
    <a href="/register">Register</a>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
    page(`<form>
      <input type="password">
      <button type="button">Register</button>
      <a href="/signup">Sign up</a>
    </form>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("ignores another form's button and a hidden button", () => {
    page(`<form><input type="password"><button hidden>Sign up</button></form>
      <form><input type="email"><button>Join</button></form>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("is a login page when the field says current-password", () => {
    path("/register");
    page(`<form>
      <input type="password" autocomplete="current-password">
      <button>Sign up</button>
    </form>`);
    expect(scanSignupForm(null).isSignup).toBe(false);
  });

  it("goes by the path when there is no form", () => {
    page(`<input type="password" id="p">`);
    expect(scanSignupForm(null).isSignup).toBe(false);
    path("/signup");
    expect(scanSignupForm(null).isSignup).toBe(true);
  });

  it("does not fill a header login on a sign-up page", () => {
    path("/signup");
    page(`<form><input type="password" id="login"><button>Log in</button></form>
      <form><input type="password" id="p"><button>Sign up</button></form>`);
    expect(fillAll()).toEqual({ login: "", p: "new" });
  });
});

describe("scanSignupForm on a change-password form", () => {
  it("fills only the new fields when autocomplete is set", () => {
    page(`<form>
      <input type="password" id="old" autocomplete="current-password">
      <input type="password" id="p1" autocomplete="new-password">
      <input type="password" id="p2" autocomplete="new-password">
    </form>`);
    expect(fillAll()).toEqual({ old: "", p1: "new", p2: "new" });
  });

  it("fills only the new field of a current and new pair", () => {
    page(`<form>
      <input type="password" id="old" autocomplete="current-password">
      <input type="password" id="p" autocomplete="new-password">
    </form>`);
    expect(fillAll()).toEqual({ old: "", p: "new" });
  });

  it.each([
    `name="current_password"`,
    `name="user[currentPassword]"`,
    `name="oldpwd"`,
    `name="password_current"`,
    `placeholder="Old password"`,
    `aria-label="Existing password"`,
    `placeholder="Current password (needed to set a new one)"`,
  ])("leaves the field marked by %s alone", (mark) => {
    page(`<form>
      <input type="password" id="p">
      <input type="password" id="old" ${mark}>
    </form>`);
    expect(fillAll()).toEqual({ p: "new", old: "" });
  });

  it("reads the current password from the id and the labels", () => {
    page(`<form>
      <input type="password" id="current-password">
      <label for="a">Your current password</label><input type="password" id="a">
      <label>Old password <input type="password" id="b"></label>
      <span id="l">Existing password</span>
      <input type="password" id="c" aria-labelledby="l">
      <input type="password" id="p">
    </form>`);
    expect(fillAll()).toEqual({
      "current-password": "",
      a: "",
      b: "",
      c: "",
      p: "new",
    });
  });

  it("still fills a new field whose hint mentions the current one", () => {
    page(`<form>
      <input type="password" id="old" name="current_password">
      <input type="password" id="p"
        placeholder="New password, not your current password">
    </form>`);
    expect(fillAll()).toEqual({ old: "", p: "new" });
  });

  it.each([
    `name="new_password"`,
    `name="newPassword"`,
    `aria-label="New password"`,
  ])(
    "fills a new field by %s whose hint says to differ from the current one",
    (mark) => {
      page(`<form>
        <input type="password" id="old" name="current_password">
        <input type="password" id="p" ${mark}
          placeholder="Must differ from your current password">
        <input type="password" id="c" name="confirm_password">
      </form>`);
      expect(fillAll()).toEqual({ old: "", p: "new", c: "new" });
    },
  );

  it("keeps the current field whose hint mentions the new password", () => {
    page(`<form>
      <input type="password" id="old" name="old_password"
        placeholder="Must be different from your new password">
      <input type="password" id="p">
    </form>`);
    expect(fillAll()).toEqual({ old: "", p: "new" });
  });

  it("treats the first of three unmarked fields as the current one", () => {
    page(`<form>
      <input type="password" id="a">
      <input type="password" id="b">
      <input type="password" id="c">
    </form>`);
    expect(fillAll()).toEqual({ a: "", b: "new", c: "new" });
  });

  it("does the same when only the new fields are marked", () => {
    page(`<form>
      <input type="password" id="a">
      <input type="password" id="b" autocomplete="new-password">
      <input type="password" id="c" autocomplete="new-password">
    </form>`);
    expect(fillAll()).toEqual({ a: "", b: "new", c: "new" });
  });

  it("counts a field marked new-password as new", () => {
    page(`<form>
      <input type="password" id="a" autocomplete="new-password">
      <input type="password" id="b" autocomplete="new-password">
      <input type="password" id="c">
    </form>`);
    expect(fillAll()).toEqual({ a: "new", b: "new", c: "new" });
  });

  it("fills both of two unmarked fields", () => {
    page(`<form>
      <input type="password" id="a">
      <input type="password" id="b">
    </form>`);
    expect(fillAll()).toEqual({ a: "new", b: "new" });
  });

  it("does not count a hidden field among the three", () => {
    page(`<form>
      <input type="password" id="h" hidden>
      <input type="password" id="a">
      <input type="password" id="b">
    </form>`);
    expect(fillAll()).toEqual({ h: "", a: "new", b: "new" });
  });
});
