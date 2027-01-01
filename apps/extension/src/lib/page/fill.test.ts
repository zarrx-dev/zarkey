import { beforeEach, describe, expect, it } from "vitest";
import { scanLoginForm } from "./fill.ts";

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

const creds = { username: "alex-dev", password: "s3cret pass" };

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("scanLoginForm", () => {
  it("fills a plain username and password form", () => {
    page(`<form>
      <input type="text" name="username">
      <input type="password" name="password">
    </form>`);
    const result = scanLoginForm(creds);
    expect(result).toEqual({
      hasPassword: true,
      usernameFilled: true,
      passwordFilled: true,
    });
    expect(input("[name=username]").value).toBe("alex-dev");
    expect(input("[name=password]").value).toBe("s3cret pass");
  });

  it("fills an email and password form and skips a search box", () => {
    page(`
      <input type="search" name="q">
      <form>
        <input type="email" id="email" autocomplete="username">
        <input type="password" autocomplete="current-password">
      </form>`);
    scanLoginForm(creds);
    expect(input("#email").value).toBe("alex-dev");
    expect(input("[type=search]").value).toBe("");
    expect(input("[type=password]").value).toBe("s3cret pass");
  });

  it("finds the username after hidden fields and ignores a field after the password", () => {
    page(`<form>
      <input type="hidden" name="csrf" value="abc">
      <input type="text" name="honeypot" style="display:none">
      <div hidden><input type="text" name="login-hidden"></div>
      <input type="text" name="login">
      <input type="password" name="pw">
      <input type="text" name="after">
    </form>`);
    scanLoginForm(creds);
    expect(input("[name=login]").value).toBe("alex-dev");
    expect(input("[name=csrf]").value).toBe("abc");
    expect(input("[name=honeypot]").value).toBe("");
    expect(input("[name=login-hidden]").value).toBe("");
    expect(input("[name=after]").value).toBe("");
    expect(input("[name=pw]").value).toBe("s3cret pass");
  });

  it("uses the nearest text input before the password when no name looks like a username", () => {
    page(`<form>
      <input type="text" name="first">
      <input type="text" name="second">
      <input type="password">
    </form>`);
    scanLoginForm(creds);
    expect(input("[name=first]").value).toBe("");
    expect(input("[name=second]").value).toBe("alex-dev");
  });

  it("changes a React-like input only through the native setter", () => {
    page(`<input type="text" name="user"><input type="password" name="pw">`);
    const seen: string[] = [];
    for (const name of ["user", "pw"]) {
      const el = input(`[name=${name}]`);
      // React keeps a tracked value on the element itself and fires onChange
      // on an input event only when the real value differs from it.
      let tracked = "";
      const protoSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      );
      Object.defineProperty(el, "value", {
        configurable: true,
        get: () => protoSetter?.get?.call(el) as string,
        set: (v: string) => {
          tracked = v;
          protoSetter?.set?.call(el, v);
        },
      });
      el.addEventListener("input", () => {
        const real = protoSetter?.get?.call(el) as string;
        if (real !== tracked) {
          tracked = real;
          seen.push(`${name}=${real}`);
        }
      });
    }
    scanLoginForm(creds);
    expect(seen).toEqual(["user=alex-dev", "pw=s3cret pass"]);
  });

  it("fires input and change events", () => {
    page(`<input type="text" name="user"><input type="password" name="pw">`);
    const events: string[] = [];
    for (const type of ["input", "change"]) {
      document.addEventListener(type, (e) => {
        events.push(`${type}:${(e.target as HTMLInputElement).name}`);
      });
    }
    scanLoginForm(creds);
    expect(events).toEqual([
      "input:user",
      "change:user",
      "input:pw",
      "change:pw",
    ]);
  });

  it("keeps what is typed when the username is empty", () => {
    page(`<input type="text" name="user" value="typed">
      <input type="password" name="pw">`);
    const result = scanLoginForm({ username: "", password: "s3cret pass" });
    expect(result.usernameFilled).toBe(false);
    expect(result.passwordFilled).toBe(true);
    expect(input("[name=user]").value).toBe("typed");
  });

  it("only looks when fill is null", () => {
    page(`<input type="text" name="user"><input type="password" name="pw">`);
    expect(scanLoginForm(null)).toEqual({
      hasPassword: true,
      usernameFilled: false,
      passwordFilled: false,
    });
    expect(input("[name=pw]").value).toBe("");
  });

  const twoForms = `
    <form><input name="username" id="u1"><input type="password" id="p1"></form>
    <form><input name="username" id="u2"><input type="password" id="p2">
      <input type="password" id="p3"></form>
    <form><input id="news" type="email"></form>`;
  const values = () =>
    ["u1", "p1", "u2", "p2", "p3"].map((id) => input(`#${id}`).value);

  it.each(["#u2", "#p2", "#p3"])(
    "fills the form that has the cursor (%s)",
    (focused) => {
      page(twoForms);
      input(focused).focus();
      scanLoginForm(creds);
      expect(values()).toEqual(["", "", "alex-dev", "s3cret pass", ""]);
    },
  );

  it.each(["", "#news"])(
    "fills the first form without the cursor in another (%s)",
    (focused) => {
      page(twoForms);
      if (focused) {
        input(focused).focus();
      }
      scanLoginForm(creds);
      expect(values()).toEqual(["alex-dev", "s3cret pass", "", "", ""]);
    },
  );

  it("takes a search box as the username only when marked as one", () => {
    page(`<input type="search" id="s" autocomplete="username webauthn">
      <input type="password">`);
    scanLoginForm(creds);
    expect(input("#s").value).toBe("alex-dev");
    page(`<input type="search" id="s"><input type="password">`);
    scanLoginForm(creds);
    expect(input("#s").value).toBe("");
  });

  it.each([
    'autocomplete="cc-csc"',
    'name="cvv"',
    'name="cardSecurityCode"',
    'name="card_number"',
    'name="userSSN"',
    'name="tin"',
    'maxlength="1"',
    'name="securityAnswer"',
  ])("does not take a masked box for a password: %s", (attributes) => {
    page(`<input type="password" id="x" ${attributes}>`);
    expect(scanLoginForm(creds).hasPassword).toBe(false);
    expect(input("#x").value).toBe("");
  });

  it.each(['name="cardcvv"', 'name="cardCvc"', 'name="ccCvv"', 'name="cccvc"'])(
    "does not take a card code named as one word for a password: %s",
    (attributes) => {
      page(`<input type="password" id="x" ${attributes}>`);
      expect(scanLoginForm(creds).hasPassword).toBe(false);
    },
  );

  it.each([
    'name="securityCode"',
    'name="security_code"',
    'name="txtcvvno"',
    'name="xcvcvalue"',
  ])(
    "beside a card number, does not take a masked box for a password: %s",
    (attributes) => {
      page(`<form><input name="cardNumber">
        <input type="password" id="x" ${attributes}></form>`);
      expect(scanLoginForm(creds).hasPassword).toBe(false);
      expect(input("#x").value).toBe("");
    },
  );

  it.each([
    'name="securityCode"',
    'name="txtcvvno"',
    'name="securityCode" autocomplete="current-password"',
  ])("without a card number, still takes a password box: %s", (attributes) => {
    page(`<input type="password" id="x" ${attributes}>`);
    expect(scanLoginForm(creds).passwordFilled).toBe(true);
  });

  it("takes a declared password box beside a card number", () => {
    page(`<form><input name="cardNumber">
      <input type="password" name="securityCode"
        autocomplete="current-password"></form>`);
    expect(scanLoginForm(creds).passwordFilled).toBe(true);
  });

  it.each([
    'name="pin"',
    'name="setting"',
    'name="answerPassword"',
    'name="cardPin"',
  ])("still takes a password box: %s", (attributes) => {
    page(`<input type="password" id="x" ${attributes}>`);
    expect(scanLoginForm(creds).passwordFilled).toBe(true);
  });

  it.each(["memorable_word", "memorableInfo", "memorable-place"])(
    "leaves a memorable box empty beside the password: %s",
    (name) => {
      page(`<form><input name="username" id="u">
        <input type="password" name="password" id="p">
        <input type="password" name="${name}" id="m"></form>`);
      scanLoginForm(creds);
      expect(input("#u").value).toBe("alex-dev");
      expect(input("#p").value).toBe("s3cret pass");
      expect(input("#m").value).toBe("");
    },
  );

  it.each(["memorable_word", "memorableInfo", "memorable-place"])(
    "fills the password past a memorable box before it: %s",
    (name) => {
      page(`<form><input name="username" id="u">
        <input type="password" name="${name}" id="m">
        <input type="password" name="password" id="p"></form>`);
      scanLoginForm(creds);
      expect(input("#u").value).toBe("alex-dev");
      expect(input("#p").value).toBe("s3cret pass");
      expect(input("#m").value).toBe("");
    },
  );

  it("still takes a memorable password box", () => {
    page(`<input type="password" name="memorable_password">`);
    expect(scanLoginForm(creds).passwordFilled).toBe(true);
  });

  it("reports no login form without a visible password field", () => {
    page(`<input type="text"><input type="password" style="display:none">`);
    expect(scanLoginForm(null).hasPassword).toBe(false);
    expect(scanLoginForm(creds).passwordFilled).toBe(false);
  });
});
