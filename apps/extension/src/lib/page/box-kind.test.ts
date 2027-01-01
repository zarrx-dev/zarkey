import { beforeEach, describe, expect, it } from "vitest";
import { boxKind } from "./box-kind.ts";

function page(html: string): void {
  document.body.innerHTML = html;
}

const kindOf = (selector = "#x") =>
  boxKind(document.querySelector(selector) as HTMLInputElement);

beforeEach(() => {
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

describe("boxKind", () => {
  it("knows both boxes of a login", () => {
    page(`<form><input name="username" id="x">
      <input type="password" id="p"></form>`);
    expect(kindOf()).toBe("login");
    expect(kindOf("#p")).toBe("login");
  });

  it("leaves a box that is not the login's username", () => {
    page(`<input type="search" id="s"><input id="q">
      <form><input name="username"><input type="password"></form>`);
    expect(kindOf("#s")).toBeNull();
    expect(kindOf("#q")).toBeNull();
  });

  it("gives new-password fields their own kind, and no username box", () => {
    page(`<form><input type="email" name="email" id="x">
      <input type="password" id="p" autocomplete="new-password">
      <input type="password" id="c"></form>`);
    expect(kindOf("#p")).toBe("new-password");
    expect(kindOf("#c")).toBe("new-password");
    expect(kindOf()).toBeNull();
  });

  it.each(["memorable_word", "memorableInfo", "memorable-place"])(
    "keeps a sign-in with a second masked box a login: %s",
    (name) => {
      page(`<form><input name="username" id="x">
        <input type="password" name="password" id="p">
        <input type="password" name="${name}" id="m"></form>`);
      expect(kindOf()).toBe("login");
      expect(kindOf("#p")).toBe("login");
      expect(kindOf("#m")).toBeNull();
    },
  );

  it("keeps the current password of a change form a login box", () => {
    page(`<form><input type="password" id="x" autocomplete="current-password">
      <input type="password" autocomplete="new-password"></form>`);
    expect(kindOf()).toBe("login");
  });

  it("knows a one-time-code box and a row of them", () => {
    page(`<input id="x" autocomplete="one-time-code">`);
    expect(kindOf()).toBe("code");
    page(
      `<div>${"<input maxlength='1'>".repeat(5)}<input maxlength="1" id="x"></div>`,
    );
    expect(kindOf()).toBe("code");
  });

  it("takes the see-through input over drawn code boxes, and no other", () => {
    page(`<div><div aria-hidden="true"></div>
      <input id="x" autocomplete="one-time-code" style="opacity: 0"></div>`);
    expect(kindOf()).toBe("code");
    page(`<input id="x" name="otp" maxlength="6" style="opacity: 0">`);
    expect(kindOf()).toBeNull();
    page(`<input id="x" autocomplete="username" style="opacity: 0">`);
    expect(kindOf()).toBeNull();
    page(`<div style="opacity: 0">
      <input id="x" autocomplete="one-time-code" style="opacity: 0"></div>`);
    expect(kindOf()).toBeNull();
  });

  it("goes by the form of the box it is given, focused or not", () => {
    page(`<form><input name="username"><input type="password"></form>
      <form><input name="username" id="x"><input type="password" id="p"></form>`);
    expect(kindOf()).toBe("login");
    expect(kindOf("#p")).toBe("login");
    (document.querySelector("input") as HTMLInputElement).focus();
    expect(kindOf()).toBe("login");
  });

  it("takes a search box only when it is marked as the username", () => {
    page(`<input type="search" id="x" autocomplete="username">`);
    expect(kindOf()).toBe("login");
    page(`<input type="search" id="x" autocomplete="username">
      <input type="password">`);
    expect(kindOf()).toBe("login");
    page(`<input type="search" id="x" name="login"><input type="password">`);
    expect(kindOf()).toBeNull();
  });

  it.each(['name="cvv"', 'maxlength="1"', 'autocomplete="cc-csc"'])(
    "gives a masked box that is no password nothing: %s",
    (attributes) => {
      page(`<input type="password" id="x" ${attributes}>`);
      expect(kindOf()).toBeNull();
    },
  );

  it.each([
    `<input id="x" autocomplete="username">`,
    `<input id="x" autocomplete="webauthn">`,
    `<input id="x" name="identifier">`,
    `<form id="loginForm"><input type="email" id="x"></form>`,
    `<form action="/auth/start"><input type="email" id="x"></form>`,
    `<form><input type="email" id="x"><button>Log in</button></form>`,
  ])("takes the first page of two: %s", (html) => {
    page(html);
    expect(kindOf()).toBe("login");
  });

  it("takes an email box on a sign-in path", () => {
    window.history.replaceState(null, "", "/signin");
    page(`<input type="email" id="x">`);
    expect(kindOf()).toBe("login");
  });

  it.each([
    `<input type="email" id="x">`,
    `<form action="/newsletter"><input type="email" id="x"><button>Subscribe</button></form>`,
    `<form><input id="x" name="username"><button>Sign up</button></form>`,
    `<form id="login"><input type="email" id="x"><button>Send</button></form>`,
    `<form><input id="x" autocomplete="username"><button>Search</button></form>`,
    `<form id="authorBio"><input type="email" id="x"></form>`,
    `<input type="search" id="x" name="userSearch">`,
  ])("leaves other boxes: %s", (html) => {
    page(html);
    expect(kindOf()).toBeNull();
  });

  it.each(["disabled", "readonly", "hidden", 'style="opacity: 0"'])(
    "leaves a box that is %s",
    (attribute) => {
      page(`<input type="password" id="x" ${attribute}>`);
      expect(kindOf()).toBeNull();
    },
  );

  it("leaves a box inside a shadow root, which a fill cannot reach", () => {
    page(`<div id="h"></div>`);
    const root = (document.querySelector("#h") as Element).attachShadow({
      mode: "open",
    });
    root.innerHTML = `<input type="password" id="p">`;
    expect(boxKind(root.querySelector("#p") as HTMLInputElement)).toBeNull();
  });
});

describe("boxKind and a box for an email or mobile number", () => {
  const otp = `<label for="x">Enter mobile number to get OTP</label><input id="x">`;

  it.each(["Send OTP", "Send code", "Get OTP", "Send", "Continue"])(
    "takes the box a code is sent to, with a %s button",
    (label) => {
      page(`<form>${otp}<button>${label}</button></form>`);
      expect(kindOf()).toBe("login");
    },
  );

  it.each(["Subscribe", "Search", "Sign up"])(
    "leaves it with a %s button",
    (label) => {
      page(`<form>${otp}<button>${label}</button></form>`);
      expect(kindOf()).toBeNull();
    },
  );

  it("leaves a number box", () => {
    page(`<input id="x" type="number" aria-label="Mobile number to get OTP">`);
    expect(kindOf()).toBeNull();
  });

  it.each([
    `<input id="x" placeholder="Email or mobile">`,
    `<input id="x" aria-label="Mobile number" type="tel">`,
    `<label for="x">Phone number</label><input id="x">`,
    `<label>User ID <input id="x"></label>`,
    `<input id="x" placeholder="Username">`,
  ])("takes it on a sign-in form by what it shows: %s", (field) => {
    page(`<form>${field}<button>Log in</button></form>`);
    expect(kindOf()).toBe("login");
  });

  it.each([
    `<form><input id="x" placeholder="Email or mobile"><button>Subscribe</button></form>`,
    `<form action="/contact"><input id="x" placeholder="Phone number"><button>Send</button></form>`,
    `<form action="/checkout"><input id="x" placeholder="Mobile number"><button>Pay</button></form>`,
    `<form><input id="x" placeholder="Email or mobile"><button>Continue</button></form>`,
    `<form><input id="x" placeholder="City"><button>Log in</button></form>`,
    `<input id="x" placeholder="Email or mobile">`,
  ])("leaves other boxes: %s", (html) => {
    page(html);
    expect(kindOf()).toBeNull();
  });
});
