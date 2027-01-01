import { beforeEach, describe, expect, it } from "vitest";
import {
  passwordOnShow,
  readSubmitted,
  rememberPasswords,
  submittedByClick,
  submittedByEnter,
} from "./submitted.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

const el = <T extends Element = HTMLInputElement>(selector: string) =>
  document.querySelector(selector) as unknown as T;

function type(values: Record<string, string>): void {
  for (const [selector, value] of Object.entries(values)) {
    el(selector).value = value;
  }
}

const read = () => {
  const login = readSubmitted(document.querySelector("form"));
  return login && { username: login.username, password: login.password };
};

beforeEach(() => page(""));

describe("reading a submitted login", () => {
  it("takes a plain form", () => {
    page(`<input type="search" id="q"><form>
      <input type="text" name="username" id="u"><input type="password" id="p">
      <button>Sign in</button></form>`);
    type({ "#q": "shoes", "#u": " alex ", "#p": "pw one" });
    expect(read()).toEqual({ username: "alex", password: "pw one" });
  });

  it("takes nothing while the password is empty", () => {
    page(`<form><input name="username" id="u"><input type="password"></form>`);
    type({ "#u": "alex" });
    expect(read()).toBeNull();
  });

  it("takes a page without a form, and only its button", () => {
    page(`<div><input type="email" id="u"><div>
      <input type="password" id="p">
      <button type="button" aria-label="Show password" id="eye"></button></div>
      <button type="button" id="go">Sign in</button>
      <button type="button" id="other">Sign in with a key</button></div>
      <button type="button" id="far">Subscribe</button>`);
    type({ "#u": "a@example.com", "#p": "pw" });
    expect(submittedByClick(el("#go"))).toBeNull();
    expect(submittedByClick(el("#eye"))).toBeUndefined();
    expect(submittedByClick(el("#other"))).toBeUndefined();
    expect(submittedByClick(el("#far"))).toBeUndefined();
    expect(submittedByEnter(el("#p"))).toBe(true);
    expect(readSubmitted(null)).toMatchObject({
      username: "a@example.com",
      password: "pw",
    });
  });

  it("knows the submit button of a form", () => {
    page(`<form><input type="password" id="p">
      <button type="button" id="eye">Show</button>
      <button id="go"><span id="label">Sign in</span></button></form>`);
    const form = el<HTMLFormElement>("form");
    expect(submittedByClick(el("#label"))).toBe(form);
    expect(submittedByClick(el("#eye"))).toBeUndefined();
    expect(submittedByClick(el("#p"))).toBeUndefined();
  });

  it("takes a form whose button only runs script", () => {
    page(`<form><input type="password" id="p">
      <button type="button" id="go">Log in</button></form>`);
    type({ "#p": "pw" });
    expect(submittedByClick(el("#go"))).toBe(el<HTMLFormElement>("form"));
  });

  it("takes the username of the first of two pages", () => {
    page(`<form><input type="email" name="identifier" id="u">
      <button id="go">Next</button></form>`);
    type({ "#u": "a@example.com" });
    expect(read()).toEqual({ username: "a@example.com", password: "" });
    expect(submittedByClick(el("#go"))).toBe(el<HTMLFormElement>("form"));
  });

  it("takes a sign-up's new password", () => {
    page(`<form><input name="name" id="n"><input type="email" name="email" id="u">
      <input type="password" autocomplete="new-password" id="p">
      <input type="password" id="p2"><button>Create account</button></form>`);
    type({ "#n": "Alex", "#u": "a@example.com", "#p": "new", "#p2": "new" });
    expect(read()).toEqual({ username: "a@example.com", password: "new" });
  });

  it.each([
    [
      "a marked current field",
      `<input type="password" id="old" autocomplete="current-password">
       <input type="password" id="new">`,
    ],
    [
      "three unmarked fields",
      `<input type="password" id="old"><input type="password" id="new">
       <input type="password" id="again">`,
    ],
    [
      "two unmarked fields",
      `<input type="password" id="old"><input type="password" id="new">`,
    ],
  ])("takes the new password on a change form with %s", (_name, fields) => {
    page(`<form>${fields}<button>Change password</button></form>`);
    type({ "#old": "old one", "#new": "new one" });
    if (document.querySelector("#again")) {
      type({ "#again": "new one" });
    }
    expect(read()).toEqual({ username: "", password: "new one" });
  });

  it("never takes the current password alone", () => {
    page(`<form>
      <input type="password" id="old" autocomplete="current-password">
      <input type="password" autocomplete="new-password">
      <button>Change password</button></form>`);
    type({ "#old": "old one" });
    expect(read()).toBeNull();
  });
});

/** What "show password" does, after the field was seen as a password field. */
function reveal(...selectors: string[]): void {
  rememberPasswords();
  for (const selector of selectors) {
    el(selector).type = "text";
  }
}

describe("a revealed password", () => {
  it("is read from a login, and is not the username", () => {
    page(`<form><input type="text" name="username" id="u">
      <input type="password" name="login_password" id="p">
      <button id="go">Sign in</button></form>`);
    type({ "#u": "alex", "#p": "pw one" });
    reveal("#p");
    expect(read()).toEqual({ username: "alex", password: "pw one" });
    expect(submittedByEnter(el("#p"))).toBe(true);
    expect(passwordOnShow(null)).toBe(true);
  });

  it.each(["current-password", "new-password"])(
    "is not guessed from autocomplete=%s on a text field",
    (hint) => {
      page(`<form><input name="address" id="a" autocomplete="${hint}"></form>`);
      type({ "#a": "12 Hill Road" });
      rememberPasswords();
      expect(read()).toBeNull();
      expect(passwordOnShow(null)).toBe(false);
      expect(submittedByEnter(el("#a"))).toBe(false);
    },
  );

  it("leaves a marked text field beside a real login alone", () => {
    page(`<form><input name="username" id="u"><input type="password" id="p">
      <input type="text" name="address" id="a" autocomplete="new-password">
      </form>`);
    type({ "#u": "alex", "#p": "pw", "#a": "12 Hill Road" });
    rememberPasswords();
    expect(read()).toEqual({ username: "alex", password: "pw" });
    const field = el("#p");
    field.remove();
    expect(passwordOnShow(field)).toBe(false);
  });

  it("is not guessed for any other text field", () => {
    page(`<form><input type="text" name="password_hint" id="p"></form>`);
    type({ "#p": "pet" });
    rememberPasswords();
    expect(read()).toBeNull();
    expect(passwordOnShow(null)).toBe(false);
  });

  it("is taken from a sign-up with both fields shown", () => {
    page(`<form><input type="email" name="email" id="u">
      <input type="password" id="p"><input type="password" id="p2">
      <button>Create account</button></form>`);
    type({ "#u": "a@example.com", "#p": "new", "#p2": "new" });
    reveal("#p", "#p2");
    expect(read()).toEqual({ username: "a@example.com", password: "new" });
  });

  it.each([
    ["marked", "current-password", "new-password"],
    ["unmarked", "off", "off"],
  ])("is the new one on a %s change form", (_name, current, next) => {
    page(`<form><input type="password" id="old" autocomplete="${current}">
      <input type="password" id="new" autocomplete="${next}">
      <button>Change password</button></form>`);
    type({ "#old": "old one", "#new": "new one" });
    reveal("#old", "#new");
    expect(read()).toEqual({ username: "", password: "new one" });
    type({ "#new": "" });
    expect(read()).toBeNull();
  });

  it.each([
    `autocomplete="one-time-code"`,
    `name="otp"`,
    `id="totpCode"`,
    `maxlength="1"`,
  ])("is never a one-time-code box (%s)", (hint) => {
    page(`<form><input type="password" ${hint}></form>`);
    type({ input: "1" });
    expect(read()).toBeNull();
    expect(passwordOnShow(null)).toBe(false);
    reveal("input");
    expect(read()).toBeNull();
  });
});

describe("card and PIN fields", () => {
  const fill = (value: string) => {
    for (const input of document.querySelectorAll("input")) {
      input.value = value;
    }
  };

  it.each([
    `autocomplete="cc-csc"`,
    `autocomplete="section-pay cc-number"`,
    `name="cvv"`,
    `name="cvv2"`,
    `id="cardCvc"`,
    `name="csc"`,
    `placeholder="CVN"`,
    `aria-label="Security code"`,
    `name="pin"`,
    `id="pinCode"`,
    `name="pin_code"`,
    `name="pin-code"`,
    `placeholder="Card code"`,
    `name="cardNumber"`,
    `name="card_number"`,
    `name="ccnum"`,
    `placeholder="Card no."`,
    `name="cardExpiry"`,
    `autocomplete="off" name="cvc2"`,
  ])("is never a password or a username (%s)", (hint) => {
    page(`<form><input name="username" id="u">
      <input type="password" ${hint} id="x"></form>`);
    fill("123");
    expect(read()?.password ?? "").toBe("");
    expect(passwordOnShow(null)).toBe(false);
    expect(submittedByEnter(el("input[type=password]"))).toBe(false);
    reveal("input[type=password]");
    expect(read()?.password ?? "").toBe("");

    page(`<form><input ${hint}><button>Next</button></form>`);
    fill("123");
    expect(read()).toBeNull();
  });

  it.each([
    `<label for="x">PIN</label><input type="password" id="x">`,
    `<label>PIN <input type="password"></label>`,
  ])("is known by its label: %s", (field) => {
    page(`<form>${field}</form>`);
    fill("1234");
    expect(read()).toBeNull();
    expect(passwordOnShow(null)).toBe(false);
  });

  it.each([
    "shipping",
    "spinner",
    "pinterest",
    "discard",
    "scorecard",
    "username",
    "account",
    "passport",
    "discardNumber",
    "shippingCode",
  ])("does not mistake %s for one", (name) => {
    page(`<form><input name="username" id="u">
      <input type="password" name="${name}" aria-label="${name}" id="p"></form>`);
    type({ "#u": "alex", "#p": "pw" });
    expect(read()).toEqual({ username: "alex", password: "pw" });
  });

  it.each(["current-password", "new-password", "username"])(
    "trusts autocomplete=%s over the name",
    (hint) => {
      page(`<form><input type="password" name="pin" autocomplete="${hint}">
        </form>`);
      fill("pw");
      expect(passwordOnShow(null)).toBe(true);
    },
  );

  it("never trusts it over cc-", () => {
    page(`<form><input type="password" autocomplete="cc-csc current-password">
      </form>`);
    fill("123");
    expect(read()).toBeNull();
  });

  it("is not a login: a checkout with email, card number and CVV", () => {
    page(`<form><input type="email" name="email" id="u">
      <input name="cardnumber" id="n"><input type="password" name="cvv" id="c">
      <button id="go">Pay</button></form>`);
    type({ "#u": "a@example.com", "#n": "4111111111111111", "#c": "123" });
    expect(read()).toBeNull();
    reveal("#c");
    expect(read()).toBeNull();
  });

  it("is not a login: the same outside a form", () => {
    page(`<input type="email" name="email" id="u">
      <input autocomplete="cc-number" id="n">
      <input type="password" id="c"><button>Pay</button>`);
    type({ "#u": "a@example.com", "#n": "4111111111111111", "#c": "123" });
    expect(readSubmitted(null)).toBeNull();
  });

  it("leaves a login in another form alone", () => {
    page(`<form><input name="username" id="u"><input type="password" id="p">
      </form><input autocomplete="cc-number">`);
    type({ "#u": "alex", "#p": "pw" });
    expect(read()).toEqual({ username: "alex", password: "pw" });
  });

  it("takes the password of a login that also has a PIN", () => {
    page(`<form><input name="username" id="u"><input type="password" id="p">
      <input type="password" name="pin" id="pin"></form>`);
    type({ "#u": "alex", "#p": "pw", "#pin": "1234" });
    expect(read()).toEqual({ username: "alex", password: "pw" });
  });
});

describe("a masked security answer", () => {
  const answer = `<input type="password" name="securityAnswer" id="a">`;

  it("is not a password to save", () => {
    page(`<form><input name="username" id="u">${answer}</form>`);
    type({ "#u": "alex", "#a": "rex" });
    expect(read()).toEqual({ username: "alex", password: "" });
    expect(passwordOnShow(null)).toBe(false);
    reveal("#a");
    expect(read()).toEqual({ username: "alex", password: "" });
  });

  it("leaves the real password to be saved", () => {
    page(`<form><input name="username" id="u">${answer}
      <input type="password" id="p"><button id="go">Sign in</button></form>`);
    type({ "#u": "alex", "#a": "rex", "#p": "pw" });
    expect(read()).toEqual({ username: "alex", password: "pw" });
    reveal("#a");
    el("#u").value = "";
    expect(read()).toEqual({ username: "", password: "pw" });
  });

  it("still sends a page without a form", () => {
    page(`<div><input name="username" id="u"><input type="password" id="p">
      ${answer}<button type="button" id="go">Sign in</button></div>`);
    type({ "#u": "alex", "#p": "pw", "#a": "rex" });
    expect(submittedByClick(el("#go"))).toBeNull();
    expect(submittedByEnter(el("#a"))).toBe(true);
    expect(readSubmitted(null)).toMatchObject({ password: "pw" });
  });

  it.each([
    `name="passwordAnswer"`,
    `name="securityAnswer" autocomplete="current-password"`,
  ])("is not what %s is", (attributes) => {
    page(`<form><input name="username" id="u">
      <input type="password" ${attributes} id="p"></form>`);
    type({ "#u": "alex", "#p": "pw" });
    expect(read()).toEqual({ username: "alex", password: "pw" });
  });

  it.each(["userAnswer", "loginAnswer"])(
    "is not the username of a page without a password, as %s",
    (name) => {
      page(`<form><input name="${name}" id="a"></form>`);
      type({ "#a": "rex" });
      expect(read()).toBeNull();
      el("#a").type = "password";
      reveal("#a");
      expect(read()).toBeNull();
    },
  );

  it("does not hide the username box after it", () => {
    page(`<form><input name="userAnswer" id="a">
      <input name="username" id="u"></form>`);
    type({ "#a": "rex", "#u": "alex" });
    expect(read()).toEqual({ username: "alex", password: "" });
  });

  it("is a username where autocomplete says so", () => {
    page(`<form><input name="loginAnswer" autocomplete="username" id="u">
      </form>`);
    type({ "#u": "alex" });
    expect(read()).toEqual({ username: "alex", password: "" });
  });
});

describe("a masked memorable word", () => {
  it.each(["memorable_word", "memorableInfo", "memorable-place"])(
    "is not the password to save, before or after it: %s",
    (name) => {
      const word = `<input type="password" name="${name}" id="m">`;
      const password = `<input type="password" name="password" id="p">`;
      for (const boxes of [password + word, word + password]) {
        page(`<form><input name="username" id="u">${boxes}</form>`);
        type({ "#u": "alex", "#p": "pw", "#m": "rex" });
        expect(read()).toEqual({ username: "alex", password: "pw" });
      }
    },
  );
});

describe("whether a password field is left", () => {
  it("counts a visible one, and the submitted one shown as text", () => {
    page(`<div id="box"><input type="password" id="p"></div>`);
    const field = el("#p");
    expect(passwordOnShow(field)).toBe(true);
    field.type = "text";
    expect(passwordOnShow(field)).toBe(true);
    el<HTMLElement>("#box").style.display = "none";
    expect(passwordOnShow(field)).toBe(false);
    field.remove();
    expect(passwordOnShow(field)).toBe(false);
  });
});

describe("an account kept in a box that is not shown", () => {
  const unseen = (fields: string) =>
    page(`<style>.gone { display: none }</style>
      <form>${fields}<input type="password" id="p"><button>Next</button></form>`);
  const username = () => {
    type({ "#p": "pw" });
    return read()?.username;
  };

  it.each([
    `<input type="email" name="identifier" id="hiddenEmail" aria-hidden="true"
       tabindex="-1" value="alex@mail.test" class="gone">`,
    `<input type="text" autocomplete="username" style="display:none"
       value="alex@mail.test">`,
    `<input type="hidden" autocomplete="username" value="alex@mail.test">`,
  ])("is the username: %s", (field) => {
    unseen(field);
    expect(username()).toBe("alex@mail.test");
  });

  it("is read when it follows the password", () => {
    page(`<form><input type="password" id="p">
      <input type="hidden" autocomplete="username" value="alex"></form>`);
    expect(username()).toBe("alex");
  });

  it("is read outside any form", () => {
    page(`<input type="hidden" autocomplete="username" value="alex">
      <input type="password" id="p">`);
    type({ "#p": "pw" });
    expect(readSubmitted(null)?.username).toBe("alex");
  });

  it("loses to a username that was typed", () => {
    unseen(`<input type="hidden" autocomplete="username" value="old@mail.test">
      <input name="username" id="u">`);
    type({ "#u": "alex" });
    expect(username()).toBe("alex");
  });

  it.each(["uid", "membership"])(
    "loses to what was typed into a box called %s",
    (name) => {
      for (const field of [
        `<input type="email" name="email" value="old@mail.test" class="gone">`,
        `<input autocomplete="username" value="old@mail.test" class="gone">`,
      ]) {
        unseen(`${field}<input name="${name}" id="u">`);
        type({ "#u": "typed-name" });
        expect(username()).toBe("typed-name");
        type({ "#u": "" });
        expect(username()).toBe("old@mail.test");
      }
    },
  );

  it.each([
    `name="otp"`,
    `name="captcha"`,
    `id="loginCaptcha"`,
    `placeholder="Enter captcha"`,
    `aria-label="CAPTCHA"`,
  ])("never takes a code or captcha box: %s", (attributes) => {
    const code = `<input ${attributes} data-code>`;
    const hidden = `<input type="hidden" autocomplete="username" value="old">`;
    for (const [fields, expected] of [
      [`${hidden}${code}`, "old"],
      [`<input name="uid" value="alex">${code}`, "alex"],
      [code, ""],
    ]) {
      unseen(fields);
      type({ "[data-code]": "x7k2" });
      expect(username()).toBe(expected);
    }
  });

  it("never takes a box labelled as a captcha", () => {
    unseen(`<label for="c">Captcha</label><input id="c">`);
    type({ "#c": "x7k2" });
    expect(username()).toBe("");
  });

  it.each([
    ["an empty honeypot", `<input type="email" name="email" class="gone">`],
    [
      "an email that is not one",
      `<input type="email" name="email" class="gone" value="yes">`,
    ],
    [
      "a hidden token",
      `<input type="hidden" name="email" value="alex@mail.test">`,
    ],
    [
      "an unnamed box",
      `<input type="text" name="ref" class="gone" value="alex@mail.test">`,
    ],
    [
      "a disabled box",
      `<input type="hidden" autocomplete="username" value="alex" disabled>`,
    ],
    [
      "a one-time code",
      `<input type="hidden" autocomplete="username" name="otp" value="123456">`,
    ],
    [
      "a card number",
      `<input type="text" autocomplete="cc-number username" class="gone" value="4111">`,
    ],
    [
      "two that differ",
      `<input type="hidden" autocomplete="username" value="alex">
       <input type="hidden" autocomplete="username" value="sam">`,
    ],
    [
      "two emails that differ",
      `<input type="email" name="email" class="gone" value="alex@mail.test">
       <input type="email" id="login" class="gone" value="sam@mail.test">`,
    ],
  ])("is not taken from %s", (_name, fields) => {
    unseen(fields);
    // A card number stops the whole read.
    expect(username() ?? "").toBe("");
  });

  it("prefers the one marked as the username", () => {
    unseen(`<input type="email" name="email" class="gone" value="sam@mail.test">
      <input type="hidden" autocomplete="username" value="alex@mail.test">`);
    expect(username()).toBe("alex@mail.test");
  });

  it("is not taken from another form", () => {
    page(`<form id="f"><input type="password" id="p"></form>
      <form><input type="hidden" autocomplete="username" value="alex"></form>
      <input type="hidden" autocomplete="username" value="sam">`);
    expect(username()).toBe("");
  });

  it("is not a first page on its own", () => {
    page(
      `<form><input type="hidden" autocomplete="username" value="alex"></form>`,
    );
    expect(read()).toBeNull();
  });
});
