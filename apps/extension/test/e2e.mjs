// End-to-end test: headed Brave with the dev build loaded, a local relay with a
// fake push sender, a local login page, and this script acting as the phone.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  matchNumber,
  pairingCode,
  parsePairingQr,
  phoneAcceptPairing,
  phoneOpenOffer,
  phoneOpenRequest,
  sealAnswer,
  sealProgress,
} from "@zarkey/protocol";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const repoRoot = join(here, "..", "..", "..");
const SHOTS = join(repoRoot, "scratchpad", "extension");
const BRAVE = "/usr/bin/brave-browser";
const CDP_PORT = 9333;
const CDP = `http://127.0.0.1:${CDP_PORT}`;
const PROFILE = join(repoRoot, "scratchpad", "brave-e2e-profile");
const USERNAME = "alex-dev";
const PASSWORD = "correct horse battery staple";

mkdirSync(SHOTS, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "zarkey-ext-e2e-"));

async function until(fn, what, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) {
      return value;
    }
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function json(base, method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  assert.ok(response.ok, `${method} ${path} -> ${response.status}`);
  return data;
}

// Fixed, because the dev build bakes the relay address in and the browser is reused.
const relayPort = 18787;
const relayBase = `http://localhost:${relayPort}`;

console.log("building the dev extension");
execFileSync("pnpm", ["exec", "wxt", "build", "--mode", "development"], {
  cwd: root,
  env: { ...process.env, WXT_RELAY_URL: relayBase },
  stdio: "inherit",
});
const extensionDir = join(root, ".output", "chrome-mv3-dev");

const { startRelay } = await import("../../relay/src/node/server.ts");
const pushed = [];
const relay = await startRelay({
  config: {
    port: relayPort,
    dbPath: join(work, "relay.db"),
    expoAccessToken: undefined,
    logLevel: "silent",
  },
  push: { send: async (message) => void pushed.push(message) },
});

const loginPage = `<!doctype html><title>Sign in</title>
<form onsubmit="return false">
  <input type="hidden" name="csrf" value="x">
  <input type="text" id="user" name="username" autocomplete="username">
  <input type="password" id="pw" name="password">
  <button>Sign in</button>
</form>`;
const codePage = `<!doctype html><title>Verify</title>
<form onsubmit="return false">
  <input type="text" id="otp" name="otp" autocomplete="one-time-code" inputmode="numeric" maxlength="6">
  <button>Verify</button>
</form>`;
const splitPage = `<!doctype html><title>Verify</title>
<div>${Array.from({ length: 6 }, (_, i) => `<input class="box" id="b${i}" maxlength="1" inputmode="numeric">`).join("")}</div>`;
const wideSplitPage = `<!doctype html><title>Verify with your authenticator app</title>
<style>.box{width:48px;height:48px;margin:0 4px;text-align:center}</style>
<form onsubmit="return false">
  <div>${Array.from({ length: 6 }, (_, i) => `<input class="box" id="c${i}" type="text" inputmode="numeric" aria-label="Digit ${i + 1}">`).join("")}</div>
  <button>Verify</button>
</form>`;
const hiddenSeventhPage = `<!doctype html><title>Verify with your authenticator app</title>
<style>.box{width:48px;height:48px;margin:0 4px;text-align:center}.hid{position:absolute;opacity:0;width:1px;height:1px}</style>
<form onsubmit="return false">
  <div role="group">${Array.from({ length: 6 }, (_, i) => `<input class="box" type="text" inputmode="numeric" autocomplete="one-time-code"${i === 0 ? ' maxlength="6"' : ""}>`).join("")}<input class="hid" type="text" autocomplete="one-time-code" aria-hidden="true" tabindex="-1"></div>
  <button>Verify</button>
</form>`;
const identifierPage = `<!doctype html><title>Sign in</title>
<form onsubmit="return false">
  <input type="email" id="ident" name="identifier" autocomplete="username">
  <button>Next</button>
</form>`;
const passwordPage = `<!doctype html><title>Password</title>
<form onsubmit="return false">
  <input type="password" id="pw2" name="password">
  <button>Next</button>
</form>`;
const signupPage = `<!doctype html><title>Sign up</title>
<form onsubmit="return false">
  <input type="email" id="email" name="email" autocomplete="email">
  <input type="password" id="spw" name="password" autocomplete="new-password">
  <input type="password" id="spw2" name="confirm">
  <button>Create account</button>
</form>`;
// Sign-ins that are really submitted, for the save card.
const signInForm = (
  action,
  submit = "",
) => `<!doctype html><title>Sign in</title>
<form method="post" action="${action}"${submit}>
  <input type="text" id="user" name="username" autocomplete="username">
  <input type="password" id="pw" name="password">
  <button>Sign in</button>
</form>`;
const savePages = {
  "/signin": signInForm("/welcome"),
  // A wrong password: the same form comes back.
  "/signin-wrong": signInForm("/signin-wrong"),
  "/signin-app": signInForm(
    "/welcome",
    ` onsubmit="event.preventDefault(); document.body.innerHTML = '<p>Welcome</p>'"`,
  ),
  "/signin-reveal": `<!doctype html><title>Sign in</title>
<form method="post" action="/welcome">
  <input type="text" id="user" name="username" autocomplete="username">
  <input type="password" id="pw" name="password">
  <button type="button" onclick="document.getElementById('pw').type = 'text'">Show password</button>
  <button>Sign in</button>
</form>`,
  "/unlock": `<!doctype html><title>Unlock</title>
<form method="post" action="/welcome">
  <input type="password" id="pw" name="password">
  <button>Unlock</button>
</form>`,
  "/join": `<!doctype html><title>Sign up</title>
<form method="post" action="/welcome">
  <input type="email" id="email" name="email" autocomplete="email">
  <input type="password" id="spw" name="password" autocomplete="new-password">
  <input type="password" id="spw2" name="confirm">
  <button>Create account</button>
</form>`,
  "/welcome": "<!doctype html><title>Welcome</title><p>Welcome</p>",
};
const site = createServer((req, res) => {
  req.resume();
  res.setHeader("content-type", "text/html");
  if (Object.hasOwn(savePages, req.url)) {
    res.end(savePages[req.url]);
    return;
  }
  res.end(
    req.url === "/plain"
      ? "<!doctype html><p>Hello</p>"
      : req.url === "/signup"
        ? signupPage
        : req.url === "/identifier"
          ? identifierPage
          : req.url === "/password"
            ? passwordPage
            : req.url === "/code"
              ? codePage
              : req.url === "/split"
                ? splitPage
                : req.url === "/cloudflare"
                  ? wideSplitPage
                  : req.url === "/cloudflare-hidden"
                    ? hiddenSeventhPage
                    : loginPage,
  );
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const siteOrigin = `http://127.0.0.1:${site.address().port}`;

// One browser for all runs: started only when nothing answers on the debug
// port, on a virtual display so no window appears on the owner's screen, and
// never closed by this script.
async function cdpUp() {
  try {
    return (await fetch(`${CDP}/json/version`)).ok;
  } catch {
    return false;
  }
}
if (!(await cdpUp())) {
  let executablePath = BRAVE;
  if (!existsSync(BRAVE)) {
    console.log("Brave not found, falling back to Playwright's Chromium");
    executablePath = chromium.executablePath();
  }
  mkdirSync(PROFILE, { recursive: true });
  const display = existsSync("/usr/bin/xvfb-run")
    ? ["/usr/bin/xvfb-run", ["-a", "-s", "-screen 0 1280x800x24"]]
    : [null, []];
  const browserArgs = [
    `--user-data-dir=${PROFILE}`,
    "--remote-debugging-address=127.0.0.1",
    `--remote-debugging-port=${CDP_PORT}`,
    `--disable-extensions-except=${extensionDir}`,
    `--load-extension=${extensionDir}`,
    "--window-position=-2400,-2400",
    "--window-size=1280,800",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ];
  const [cmd, cmdArgs] = display[0]
    ? [display[0], [...display[1], executablePath, ...browserArgs]]
    : [executablePath, browserArgs];
  spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" }).unref();
  await until(cdpUp, "the browser to start", 30_000);
  console.log("started the shared Brave instance");
}
const browser = await chromium.connectOverCDP(CDP, { slowMo: 150 });
const context = browser.contexts()[0];
const opened = [];
const newTab = async () => {
  const page = await context.newPage();
  opened.push(page);
  return page;
};

// An unpacked extension's id comes from its folder path.
const extId = [
  ...createHash("sha256").update(extensionDir).digest("hex").slice(0, 32),
]
  .map((c) => String.fromCharCode(97 + Number.parseInt(c, 16)))
  .join("");

let failed = false;
try {
  console.log(`extension id ${extId}`);

  // A reload keeps an unpacked extension only while developer mode is on, so
  // turn it on (and the extension back on) in the running browser first.
  const manage = await newTab();
  await manage.goto("chrome://extensions");
  const devMode = manage.locator("#devMode");
  await devMode.waitFor();
  if (!(await devMode.evaluate((el) => el.checked))) {
    await devMode.click();
    await manage.waitForTimeout(1000);
  }
  const enable = manage.locator("extensions-item #enableToggle").first();
  await enable.waitFor();
  if (!(await enable.evaluate((el) => el.checked))) {
    await enable.click();
  }
  await manage.waitForTimeout(1000);
  await manage.close();

  // Pick up the fresh build inside the running browser and start clean.
  const boot = await newTab();
  await boot.goto(`chrome-extension://${extId}/popup.html`);
  await boot.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    setTimeout(() => chrome.runtime.reload(), 50);
  });
  // Reloading the extension closes its own pages.
  await new Promise((r) => setTimeout(r, 2000));
  await boot.close().catch(() => {});

  const login = await newTab();
  await login.goto(`${siteOrigin}/`);

  const popup = await newTab();
  await popup.goto(`chrome-extension://${extId}/popup.html`);
  const shot = (name) =>
    popup.locator("#app").screenshot({ path: join(SHOTS, `${name}.png`) });
  const target = (origin) =>
    popup.evaluate(
      (o) => chrome.runtime.sendMessage({ type: "dev:target", origin: o }),
      origin,
    );

  // 1. Not paired
  await popup.getByText("Pair with your phone").waitFor();
  await shot("1-not-paired");

  // The phone side of a pairing, for whichever pairing the popup is showing.
  const phonePairs = async (deviceName, shotName) => {
    const qrEl = popup.locator("#qr[data-qr] svg");
    await qrEl.waitFor();
    await popup.waitForTimeout(300);
    const qr = await popup.locator("#qr").getAttribute("data-qr");
    const shownCode = (
      await popup.locator(".zk-short-code").textContent()
    ).trim();
    await shot(shotName);
    const offer = parsePairingQr(qr);
    assert.equal(offer.relayUrl, relayBase);
    assert.equal(shownCode, pairingCode(offer.s));
    const hello = await json(relayBase, "GET", `/v1/pair/${offer.c}/hello`);
    const opened = phoneOpenOffer(qr, hello.env);
    assert.match(opened.browserName, /^(Brave|Chromium)( on \w+)?$/);
    const accepted = phoneAcceptPairing(
      opened,
      deviceName,
      "ExponentPushToken[e2e]",
      null,
    );
    await json(relayBase, "POST", "/v1/pair/phone", {
      c: offer.c,
      env: accepted.phoneMessage,
    });
    await json(relayBase, "POST", "/v1/pairings", accepted.registration);
    return accepted.record;
  };

  // 2. Pairing: the phone side
  await popup.getByText("Pair with your phone").click();
  const phone = await phonePairs("Pixel of Alex", "2-pairing");

  // 3. Paired, on a login page
  await target(siteOrigin);
  await popup.getByText("Fill from phone").waitFor();
  assert.equal(
    (await popup.locator(".zk-popup__phone span").textContent()).trim(),
    "Pixel of Alex",
  );
  assert.equal(
    await popup.locator(".zk-popup__title").textContent(),
    `127.0.0.1:${new URL(siteOrigin).port}`,
  );
  await shot("3-login-page");

  // 4. Waiting, then filled
  await popup.getByText("Fill from phone").click();
  const numberText = await popup.locator(".zk-popup__number").textContent();
  await popup.waitForTimeout(1200);
  await shot("4-waiting");
  const request = await until(() => pushed.at(-1), "the push for the request");
  const { q } = request.data;
  assert.equal(Number(numberText), matchNumber(phone.pairKey, q));
  assert.match(
    await popup.locator(".zk-popup__title").textContent(),
    new RegExp(`Tap ${numberText} on your phone`),
  );
  const fetched = await json(
    relayBase,
    "GET",
    `/v1/requests/${q}?rid=${phone.rid}&token=${phone.t}`,
  );
  const opened1 = phoneOpenRequest(phone, q, fetched.env);
  assert.equal(opened1.origin, siteOrigin);
  // The right number was tapped: the number makes way for the guide.
  await json(
    relayBase,
    "POST",
    "/v1/progress",
    sealProgress(phone, q, { status: "matched" }),
  );
  await popup.getByText("Choose the login on your phone").waitFor();
  assert.equal(await popup.locator(".zk-popup__number").count(), 0);
  await popup.locator(".zk-guide-art").waitFor();
  await shot("4b-matched");
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, q, {
      status: "approved",
      username: USERNAME,
      password: PASSWORD,
    }),
  );
  await popup.getByText("Filled", { exact: true }).waitFor();
  await shot("5-filled");
  assert.equal(await login.inputValue("#user"), USERNAME);
  assert.equal(await login.inputValue("#pw"), PASSWORD);
  assert.equal(await login.inputValue("[name=csrf]"), "x");
  console.log("login page filled");

  // The state in storage never holds the password.
  const sessionDump = JSON.stringify(
    await popup.evaluate(() => chrome.storage.session.get(null)),
  );
  assert.ok(!sessionDump.includes(PASSWORD));

  // 5. Denied
  await login.reload();
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await popup.reload(); // a real popup is opened fresh on each click
  await popup.getByText("Fill from phone").click();
  const second = await until(
    () => (pushed.length > 1 ? pushed.at(-1) : null),
    "second push",
  );
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, second.data.q, { status: "denied" }),
  );
  await popup.getByText("Denied on the phone").waitFor();
  await shot("6-denied");
  assert.equal(await login.inputValue("#pw"), "");

  // 5b. One-time codes: a single field, then a row of boxes
  const CODE = "482913";
  for (const [path, check] of [
    ["/code", async () => assert.equal(await login.inputValue("#otp"), CODE)],
    [
      "/split",
      async () =>
        assert.deepEqual(
          await login
            .locator(".box")
            .evaluateAll((els) => els.map((e) => e.value)),
          [...CODE],
        ),
    ],
    [
      "/cloudflare",
      async () =>
        assert.deepEqual(
          await login
            .locator(".box")
            .evaluateAll((els) => els.map((e) => e.value)),
          [...CODE],
        ),
    ],
    [
      "/cloudflare-hidden",
      async () => {
        assert.deepEqual(
          await login
            .locator(".box")
            .evaluateAll((els) => els.map((e) => e.value)),
          [...CODE],
        );
        assert.equal(await login.inputValue(".hid"), "");
      },
    ],
  ]) {
    await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
    await login.goto(`${siteOrigin}${path}`);
    await popup.reload();
    await popup.getByText("Fill code from phone").waitFor();
    if (path === "/code") {
      await shot("5b-code-page");
    }
    const sent = pushed.length;
    await popup.getByText("Fill code from phone").click();
    await popup
      .getByText(`Code for 127.0.0.1:${new URL(siteOrigin).port}`)
      .waitFor();
    if (path === "/code") {
      await shot("5c-waiting-code");
    }
    const codePush = await until(
      () => (pushed.length > sent ? pushed.at(-1) : null),
      "the push for the code request",
    );
    const codeReq = phoneOpenRequest(
      phone,
      codePush.data.q,
      (
        await json(
          relayBase,
          "GET",
          `/v1/requests/${codePush.data.q}?rid=${phone.rid}&token=${phone.t}`,
        )
      ).env,
    );
    assert.equal(codeReq.kind, "code");
    await json(
      relayBase,
      "POST",
      "/v1/answers",
      sealAnswer(phone, codePush.data.q, { status: "code", code: CODE }),
    );
    await popup.getByText("Code filled").waitFor();
    if (path === "/code") {
      await shot("5d-code-filled");
    }
    await check();
    const dump = JSON.stringify(
      await popup.evaluate(() => chrome.storage.session.get(null)),
    );
    assert.ok(!dump.includes(CODE));
    console.log(`code page ${path} filled`);
  }
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/`);
  await popup.reload();

  // 5e. Two-step login: the email first, the password on the next page
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/identifier`);
  await popup.reload();
  await popup.getByText("Fill from phone").waitFor();
  const sentId = pushed.length;
  await popup.getByText("Fill from phone").click();
  const idPush = await until(
    () => (pushed.length > sentId ? pushed.at(-1) : null),
    "the push for the identifier page",
  );
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, idPush.data.q, {
      status: "approved",
      username: "alex@example.com",
      password: PASSWORD,
    }),
  );
  await popup.getByText("Email filled").waitFor();
  await shot("5e-email-filled");
  assert.equal(await login.inputValue("#ident"), "alex@example.com");
  const idDump = JSON.stringify([
    await popup.evaluate(() => chrome.storage.session.get(null)),
    await popup.evaluate(() => chrome.storage.local.get(null)),
  ]);
  assert.ok(!idDump.includes(PASSWORD));
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  const beforeHeld = pushed.length;
  await login.goto(`${siteOrigin}/password`);
  await popup.reload();
  await popup.getByText("Filled", { exact: true }).waitFor();
  await shot("5f-password-held");
  assert.equal(await login.inputValue("#pw2"), PASSWORD);
  assert.equal(pushed.length, beforeHeld);
  // Used once: a second visit asks the phone again.
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/password`);
  await popup.reload();
  await popup.getByText("Fill from phone").waitFor();
  console.log("two-step login filled");
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/`);
  await popup.reload();

  // 5g. Sign-up: generate a password, fill both fields, then save it to the phone
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/signup`);
  await login.fill("#email", "typed@example.com");
  await popup.reload();
  await popup.getByText("Generate password").waitFor();
  await shot("5g-signup-page");
  await popup.getByText("Generate password").click();
  const sample = popup.locator(".zk-sample__text");
  await sample.waitFor();
  // The browser cuts a popup off at 600px; the generator keeps to 590.
  const fits = async () => {
    const { height } = await popup.locator("#app").boundingBox();
    assert.ok(height <= 590, `the generator is ${height}px high`);
  };
  // The whole password is on show, without scrolling.
  const whole = async () => {
    const shown = await sample.evaluate(
      (el) => el.scrollHeight <= el.clientHeight,
    );
    assert.ok(shown, "the password overflows its box");
  };
  // Long passwords differ in width, so several are measured.
  const fitsLongest = async () => {
    for (let i = 0; i < 5; i += 1) {
      await popup.getByRole("button", { name: "Regenerate" }).click();
      await fits();
      await whole();
    }
  };
  assert.equal((await sample.textContent()).length, 20);
  await fits();
  await shot("5h-generator-characters");
  await popup.getByRole("button", { name: "Words" }).click();
  await popup.getByRole("switch", { name: "Add a number" }).waitFor();
  await fits();
  await shot("5i-generator-words");
  await popup.getByLabel("Number of words").press("End");
  await fitsLongest();
  await shot("5i-generator-8-words");
  await popup.getByLabel("Number of words").fill("4");
  await popup.getByRole("button", { name: "Characters" }).click();
  await popup.getByLabel("Length").press("End");
  assert.equal((await sample.textContent()).length, 64);
  await fitsLongest();
  await popup.getByLabel("Length").fill("20");
  await popup.getByLabel("Length").press("ArrowRight");
  assert.equal((await sample.textContent()).length, 21);
  const generated = await sample.textContent();
  await popup.getByRole("button", { name: "Use password" }).click();
  await popup.getByText("Password filled").waitFor();
  await shot("5j-password-filled");
  assert.equal(await login.inputValue("#spw"), generated);
  assert.equal(await login.inputValue("#spw2"), generated);
  const stored = async (area) =>
    JSON.stringify(
      await popup.evaluate((name) => chrome.storage[name].get(null), area),
    );
  // In memory until saved, never on disk.
  assert.ok((await stored("session")).includes(JSON.stringify(generated)));
  assert.ok(!(await stored("local")).includes(JSON.stringify(generated)));
  console.log("sign-up page filled");

  await popup.reload();
  const pendingRow = popup.locator('[data-action="pending"]');
  await pendingRow.waitFor();
  await shot("5k-not-saved-row");
  await pendingRow.click();
  await popup.getByRole("button", { name: "Discard" }).click();
  await popup.getByText("Discard this password?").waitFor();
  await shot("5l-discard");
  await popup.getByRole("button", { name: "Keep" }).click();
  await shot("5m-not-saved-list");
  const sentSave = pushed.length;
  await popup.getByRole("button", { name: "Save", exact: true }).click();
  await popup.getByText("Confirm on Pixel of Alex").waitFor();
  await shot("5n-waiting-save");
  const savePush = await until(
    () => (pushed.length > sentSave ? pushed.at(-1) : null),
    "the push for the save request",
  );
  const saveReq = phoneOpenRequest(
    phone,
    savePush.data.q,
    (
      await json(
        relayBase,
        "GET",
        `/v1/requests/${savePush.data.q}?rid=${phone.rid}&token=${phone.t}`,
      )
    ).env,
  );
  assert.equal(saveReq.kind, "save");
  assert.equal(saveReq.origin, siteOrigin);
  assert.equal(saveReq.username, "typed@example.com");
  assert.equal(saveReq.password, generated);
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, savePush.data.q, { status: "saved" }),
  );
  await popup.getByText("Saved to Zarkey").waitFor();
  await shot("5o-saved");
  assert.ok(!(await stored("session")).includes(JSON.stringify(generated)));
  console.log("password saved to the phone");
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/`);
  await popup.reload();

  // 5p. The save card. It is in a closed shadow root, which only the debugger
  // can look into; its buttons get real mouse clicks.
  const readWholeCard = async (page) => {
    const cdp = await context.newCDPSession(page);
    try {
      const { root } = await cdp.send("DOM.getDocument", {
        depth: -1,
        pierce: true,
      });
      const find = (node, test) => {
        if (test(node)) {
          return node;
        }
        for (const child of [
          ...(node.children ?? []),
          ...(node.shadowRoots ?? []),
        ]) {
          const found = find(child, test);
          if (found) {
            return found;
          }
        }
        return null;
      };
      const attribute = (node, name) => {
        const at = node.attributes?.indexOf(name) ?? -1;
        return at < 0 ? undefined : node.attributes[at + 1];
      };
      const host = find(root, (n) => n.nodeName === "ZARKEY-SAVE-CARD");
      const box =
        host && find(host, (n) => attribute(n, "class") === "zk-save");
      if (!box) {
        return null;
      }
      const textOf = (node) =>
        node.nodeName === "#text"
          ? node.nodeValue
          : (node.children ?? []).map(textOf).join(" ");
      const buttons = [];
      find(box, (node) => {
        if (node.nodeName === "BUTTON") {
          buttons.push({
            label: (attribute(node, "aria-label") ?? textOf(node)).trim(),
            id: node.backendNodeId,
          });
        }
        return false;
      });
      const quad = async (backendNodeId) =>
        (await cdp.send("DOM.getBoxModel", { backendNodeId })).model.border;
      const corners = await quad(box.backendNodeId);
      for (const button of buttons) {
        const q = await quad(button.id);
        button.x = (q[0] + q[4]) / 2;
        button.y = (q[1] + q[5]) / 2;
      }
      return {
        text: textOf(box),
        buttons,
        box: {
          x: corners[0],
          y: corners[1],
          width: corners[4] - corners[0],
          height: corners[5] - corners[1],
        },
        html: (
          await cdp.send("DOM.getOuterHTML", {
            backendNodeId: host.backendNodeId,
            includeShadowDOM: true,
          })
        ).outerHTML,
      };
    } finally {
      await cdp.detach();
    }
  };
  // While a page loads or the card is redrawn, a node can be gone or not laid
  // out yet. That read says nothing: undefined, never "no card" (null).
  const NOT_READY =
    /Could not compute box model|(Could not find|No) node|navigated/i;
  const readCard = async (page) => {
    try {
      return await readWholeCard(page);
    } catch (error) {
      if (NOT_READY.test(error.message)) {
        return undefined;
      }
      throw error;
    }
  };
  /** The card on the page, read whole. */
  const theCard = (page) => until(() => readCard(page), "the card");
  const waitCard = (page, words) =>
    until(async () => {
      const card = await readCard(page);
      return card?.text.includes(words) ? card : null;
    }, `the card "${words}"`);
  const noCard = async (page) => {
    // Longer than the card waits for the password field to go.
    await page.waitForTimeout(3000);
    const { card } = await until(async () => {
      const read = await readCard(page);
      return read === undefined ? null : { card: read };
    }, "a page that can be read");
    assert.equal(card, null);
  };
  const cardGone = (page) =>
    until(async () => (await readCard(page)) === null, "the card to close");
  const press = async (page, label) => {
    await page.bringToFront();
    await page.waitForTimeout(300); // the card slides in
    const card = await theCard(page);
    const button = card.buttons.find((b) => b.label === label);
    assert.ok(button, `no "${label}" button on the card`);
    await page.mouse.click(button.x, button.y);
  };
  const cardShot = async (name) => {
    await login.bringToFront();
    await login.waitForTimeout(300);
    const { box } = await theCard(login);
    await login.screenshot({
      path: join(SHOTS, `${name}.png`),
      clip: {
        x: box.x - 16,
        y: box.y - 16,
        width: box.width + 32,
        height: box.height + 32,
      },
    });
  };
  // The password is in no DOM the card adds to, and never on disk.
  const secret = async (password) => {
    const card = await theCard(login);
    assert.ok(!card.html.includes(password));
    assert.ok(!(await login.content()).includes(password));
    assert.ok(!(await stored("local")).includes(password));
  };
  const signIn = async (path, password, user = "card-user") => {
    await login.bringToFront();
    await login.goto(`${siteOrigin}${path}`);
    if (user) {
      await login.fill("#user", user);
    }
    await login.fill("#pw", password);
    await login.locator("button").click();
  };
  const nextPush = async (after) => {
    const push = await until(
      () => (pushed.length > after ? pushed.at(-1) : null),
      "the push for the card's save request",
    );
    const { q } = push.data;
    const { env } = await json(
      relayBase,
      "GET",
      `/v1/requests/${q}?rid=${phone.rid}&token=${phone.t}`,
    );
    return { q, request: phoneOpenRequest(phone, q, env) };
  };
  const answerSave = (q, status) =>
    json(relayBase, "POST", "/v1/answers", sealAnswer(phone, q, { status }));
  const siteHost = new URL(siteOrigin).host;

  // Saved, with the card following over a page change.
  const typed = "card secret one";
  await signIn("/signin", typed);
  const offer = await waitCard(login, "Save to Zarkey?");
  assert.ok(offer.text.includes("card-user"));
  assert.ok(offer.text.includes(siteHost));
  await cardShot("c1-offer");
  await secret(typed);
  let sentCard = pushed.length;
  await press(login, "Save");
  await waitCard(login, "Confirm on Pixel of Alex");
  await cardShot("c2-waiting");
  const saved = await nextPush(sentCard);
  assert.equal(saved.request.kind, "save");
  assert.equal(saved.request.origin, siteOrigin);
  assert.equal(saved.request.username, "card-user");
  assert.equal(saved.request.password, typed);
  await login.goto(`${siteOrigin}/plain`);
  await waitCard(login, "Confirm on Pixel of Alex");
  await secret(typed);
  await answerSave(saved.q, "saved");
  await waitCard(login, "Saved to Zarkey");
  await cardShot("c3-saved");
  await cardGone(login);
  assert.ok(!(await stored("session")).includes(typed));
  console.log("login saved from the card");

  // Denied, on a single-page app.
  sentCard = pushed.length;
  await signIn("/signin-app", "card secret two");
  await waitCard(login, "Save to Zarkey?");
  await press(login, "Save");
  await answerSave((await nextPush(sentCard)).q, "denied");
  await waitCard(login, "Not saved");
  await cardShot("c4-denied");
  await press(login, "Close");
  await cardGone(login);
  assert.ok(!(await stored("session")).includes("card secret two"));

  // No username, no answer (the real 60 seconds), Try again, Cancel.
  sentCard = pushed.length;
  await signIn("/unlock", "card secret three", "");
  await waitCard(login, "New password");
  await cardShot("c5-no-username");
  await press(login, "Save");
  await waitCard(login, "Confirm on");
  console.log("waiting 61 s for the card's request to time out");
  await until(
    async () => (await readCard(login))?.text.includes("No answer"),
    "No answer on the card",
    70_000,
  );
  await cardShot("c6-no-answer");
  await press(login, "Try again");
  await waitCard(login, "Confirm on");
  await press(login, "Cancel");
  await cardGone(login);

  // A wrong password leaves the field there: no card.
  await signIn("/signin-wrong", "not the password");
  await noCard(login);
  console.log("no card after a wrong password");

  // Signed in with the password shown as text.
  const shown = "card secret shown";
  await login.bringToFront();
  await login.goto(`${siteOrigin}/signin-reveal`);
  await login.fill("#user", "card-user");
  await login.fill("#pw", shown);
  await login.getByRole("button", { name: "Show password" }).click();
  assert.equal(await login.getAttribute("#pw", "type"), "text");
  await login.getByRole("button", { name: "Sign in" }).click();
  const revealed = await waitCard(login, "Save to Zarkey?");
  assert.ok(revealed.text.includes("card-user"));
  await secret(shown);
  await press(login, "Close");
  await cardGone(login);
  console.log("card after a sign-in with the password shown");

  // The switch off, from Settings.
  const openSettings = async () => {
    await popup.bringToFront();
    await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
    await popup.reload();
    await popup.getByLabel("Settings", { exact: true }).click();
  };
  const registrations = () =>
    popup.evaluate(
      async () =>
        (await chrome.scripting.getRegisteredContentScripts({ ids: ["save"] }))
          .length,
    );
  const offerSwitch = popup.getByRole("switch", {
    name: "Offer to save logins",
  });
  await openSettings();
  assert.equal(await offerSwitch.getAttribute("aria-checked"), "true");
  await offerSwitch.click();
  await until(async () => (await registrations()) === 0, "the script to go");
  assert.equal(await offerSwitch.getAttribute("aria-checked"), "false");
  await shot("c7-settings-switch-off");
  await signIn("/signin", "card secret four");
  await noCard(login);
  assert.ok(!(await stored("session")).includes("card secret four"));
  await popup.bringToFront();
  await offerSwitch.click();
  await until(async () => (await registrations()) === 1, "the script again");
  console.log("no card with the switch off");

  // Filled from the phone: nothing to offer.
  await login.bringToFront();
  await login.goto(`${siteOrigin}/signin`);
  await popup.bringToFront();
  await popup.reload();
  const sentFill = pushed.length;
  await popup.getByText("Fill from phone").click();
  const fillPush = await until(
    () => (pushed.length > sentFill ? pushed.at(-1) : null),
    "the push for the fill before signing in",
  );
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, fillPush.data.q, {
      status: "approved",
      username: USERNAME,
      password: PASSWORD,
    }),
  );
  await popup.getByText("Filled", { exact: true }).waitFor();
  await login.bringToFront();
  await login.locator("button").click();
  await login.getByText("Welcome").waitFor();
  await noCard(login);
  console.log("no card after the phone filled the login");

  // A generated password: only Save and Close.
  await popup.bringToFront();
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/join`);
  await login.fill("#email", "made@example.com");
  await popup.reload();
  await popup.getByText("Generate password").click();
  await sample.waitFor();
  const made = await sample.textContent();
  await popup.getByRole("button", { name: "Use password" }).click();
  await popup.getByText("Password filled").waitFor();
  await login.bringToFront();
  await login.getByRole("button", { name: "Create account" }).click();
  const generatedCard = await waitCard(login, "Save to Zarkey?");
  assert.deepEqual(
    generatedCard.buttons.map((b) => b.label),
    ["Close", "Save"],
  );
  await cardShot("c8-generated");
  await secret(made);
  sentCard = pushed.length;
  await press(login, "Save");
  const madeSave = await nextPush(sentCard);
  assert.equal(madeSave.request.password, made);
  assert.equal(madeSave.request.username, "made@example.com");
  await answerSave(madeSave.q, "saved");
  await waitCard(login, "Saved to Zarkey");
  await cardGone(login);
  assert.ok(!(await stored("session")).includes(JSON.stringify(made)));
  console.log("generated password saved from the card");

  // Never for this site, then the list in Settings.
  await signIn("/signin", "card secret five");
  await waitCard(login, "Save to Zarkey?");
  await press(login, "Never for this site");
  await cardGone(login);
  await signIn("/signin", "card secret six");
  await noCard(login);
  await openSettings();
  const neverRow = popup.locator('[data-action="never"]');
  await neverRow.waitFor();
  assert.equal(await neverRow.locator(".zk-srow__trail").textContent(), "1");
  await shot("c9-settings");
  await neverRow.click();
  await popup.getByText(siteHost, { exact: true }).waitFor();
  await shot("c10-never-list");
  await popup.getByLabel(`Remove ${siteHost}`).click();
  await offerSwitch.waitFor();
  assert.equal(await neverRow.count(), 0);
  console.log("never for this site kept");

  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/`);
  await popup.reload();

  // 6. Timed out (the real 60 seconds)
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await popup.getByText("Fill from phone").click();
  await popup.locator(".zk-popup__number").waitFor();
  console.log("waiting 61 s for the request to time out");
  await popup.getByText("Timed out").waitFor({ timeout: 70_000 });
  await shot("7-timed-out");

  // 7. Not a login page
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/plain`);
  await popup.reload(); // a real popup is opened fresh on each click
  await popup.getByText("No login form on this page").waitFor();
  await shot("8-no-login-form");

  // 8. Settings, rename
  const localData = () => popup.evaluate(() => chrome.storage.local.get(null));
  await popup.getByLabel("Settings", { exact: true }).click();
  await popup.getByText("Pair another phone").waitFor();
  await shot("9-settings");
  await popup.getByLabel("Rename Pixel of Alex").click();
  const field = popup.locator("#rename");
  await field.waitFor();
  assert.equal(
    await field.evaluate((el) => el === document.activeElement),
    true,
  );
  assert.equal(await field.inputValue(), "Pixel of Alex");
  await field.fill("   ");
  assert.equal(await popup.getByLabel("Save").isDisabled(), true);
  await field.fill("Work phone");
  await shot("10-renaming");
  await field.press("Escape");
  await popup.getByText("Pixel of Alex").waitFor();
  await popup.getByLabel("Rename Pixel of Alex").click();
  await popup.locator("#rename").fill("  Work phone ");
  await popup.locator("#rename").press("Enter");
  await popup.getByText("Work phone", { exact: true }).waitFor();
  assert.equal((await localData()).pairings[0].customName, "Work phone");

  // 9. Pair another phone, cancel first
  await popup.getByText("Pair another phone").click();
  await popup.locator("#qr[data-qr] svg").waitFor();
  await popup.getByText("Cancel", { exact: true }).click();
  await popup.getByText("Pair another phone").waitFor();
  await popup.getByText("Pair another phone").click();
  const phone2 = await phonePairs("iQOO of Alex", "11-pairing-another");
  await popup.getByLabel("Choose phone").waitFor();
  assert.equal(
    (await popup.locator(".zk-popup__phone span").textContent()).trim(),
    "iQOO of Alex",
  );

  // 10. Phone menu: Escape closes it, picking switches the current phone
  await popup.getByLabel("Choose phone").click();
  await popup.getByRole("menuitemradio", { name: "Work phone" }).waitFor();
  await shot("12-phone-menu");
  await popup.keyboard.press("Escape");
  assert.equal(await popup.locator(".zk-menu").count(), 0);
  await popup.getByLabel("Choose phone").click();
  await popup.getByRole("menuitemradio", { name: "Work phone" }).click();
  await popup.getByLabel("Choose phone").getByText("Work phone").waitFor();
  assert.equal((await localData()).currentPhoneId, phone.rid);

  // 11. Fill asks the chosen phone only
  const before = pushed.length;
  await login.goto(`${siteOrigin}/`);
  await popup.reload();
  await popup.getByText("Fill from phone").click();
  await popup.locator(".zk-popup__number").waitFor();
  await popup.getByText("Work phone", { exact: true }).waitFor();
  await shot("13-waiting-named");
  const asked = await until(
    () => (pushed.length > before ? pushed.at(-1) : null),
    "the push for the chosen phone",
  );
  assert.equal(pushed.length, before + 1);
  // The number can only match the chosen phone's key.
  assert.equal(
    Number(await popup.locator(".zk-popup__number").textContent()),
    matchNumber(phone.pairKey, asked.data.q),
  );
  await popup.getByText("Cancel", { exact: true }).click();

  // 11b. The card asks the phone chosen on it; the current phone stays
  sentCard = pushed.length;
  await signIn("/signin", "card secret seven");
  await waitCard(login, "Save to Zarkey?");
  await press(login, "Choose phone");
  await cardShot("c11-phone-menu");
  await press(login, "iQOO of Alex");
  await waitCard(login, "iQOO of Alex");
  await press(login, "Save");
  await waitCard(login, "Confirm on iQOO of Alex");
  const other = await until(
    () => (pushed.length > sentCard ? pushed.at(-1) : null),
    "the push for the phone chosen on the card",
  );
  const { env: otherEnv } = await json(
    relayBase,
    "GET",
    `/v1/requests/${other.data.q}?rid=${phone2.rid}&token=${phone2.t}`,
  );
  assert.equal(
    phoneOpenRequest(phone2, other.data.q, otherEnv).password,
    "card secret seven",
  );
  assert.equal((await localData()).currentPhoneId, phone.rid);
  await press(login, "Cancel");
  await cardGone(login);
  await popup.bringToFront();
  await popup.reload();

  // 12. Unpair both: the current one first, then the last
  await popup.getByLabel("Settings", { exact: true }).click();
  await popup.getByLabel("Unpair Work phone").click();
  await popup.getByText("iQOO of Alex").waitFor();
  assert.equal((await localData()).currentPhoneId, phone2.rid);
  await popup.getByLabel("Unpair iQOO of Alex").click();
  await popup.getByText("Pair with your phone").waitFor();
  // Only the generator's options and the save switch stay, with no password.
  const {
    generatorOptions: _options,
    offerSave: _offer,
    ...left
  } = await localData();
  assert.deepEqual(left, {});
  console.log("e2e passed");
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  // Close only the tabs this run opened, then disconnect. The browser stays.
  for (const page of opened) {
    await page.close().catch(() => {});
  }
  await browser.close().catch(() => {});
  await relay.close();
  site.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
