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

beforeEach(() => {
  document.body.innerHTML = "";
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
