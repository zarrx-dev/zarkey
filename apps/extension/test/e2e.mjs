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
const site = createServer((req, res) => {
  res.setHeader("content-type", "text/html");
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
    (await popup.locator(".zk-popup__foot span").textContent()).trim(),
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

  // 5g. Sign-up: the typed email goes to the phone, the answer fills both password fields
  await popup.evaluate(() => chrome.runtime.sendMessage({ type: "reset" }));
  await login.goto(`${siteOrigin}/signup`);
  await login.fill("#email", "typed@example.com");
  await popup.reload();
  await popup.getByText("Create login with phone").waitFor();
  await shot("5g-signup-page");
  const sentSignup = pushed.length;
  await popup.getByText("Create login with phone").click();
  await popup
    .getByText(`New login for 127.0.0.1:${new URL(siteOrigin).port}`)
    .waitFor();
  await shot("5h-waiting-signup");
  const signupPush = await until(
    () => (pushed.length > sentSignup ? pushed.at(-1) : null),
    "the push for the sign-up request",
  );
  const signupReq = phoneOpenRequest(
    phone,
    signupPush.data.q,
    (
      await json(
        relayBase,
        "GET",
        `/v1/requests/${signupPush.data.q}?rid=${phone.rid}&token=${phone.t}`,
      )
    ).env,
  );
  assert.equal(signupReq.kind, "signup");
  assert.equal(signupReq.username, "typed@example.com");
  await json(
    relayBase,
    "POST",
    "/v1/answers",
    sealAnswer(phone, signupPush.data.q, {
      status: "created",
      username: "typed@example.com",
      password: PASSWORD,
    }),
  );
  await popup.getByText("Login created").waitFor();
  await shot("5i-login-created");
  assert.equal(await login.inputValue("#email"), "typed@example.com");
  assert.equal(await login.inputValue("#spw"), PASSWORD);
  assert.equal(await login.inputValue("#spw2"), PASSWORD);
  const signupDump = JSON.stringify([
    await popup.evaluate(() => chrome.storage.session.get(null)),
    await popup.evaluate(() => chrome.storage.local.get(null)),
  ]);
  assert.ok(!signupDump.includes(PASSWORD));
  console.log("sign-up page filled");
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
    (await popup.locator(".zk-foot-pick span").textContent()).trim(),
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

  // 12. Unpair both: the current one first, then the last
  await popup.getByLabel("Settings", { exact: true }).click();
  await popup.getByLabel("Unpair Work phone").click();
  await popup.getByText("iQOO of Alex").waitFor();
  assert.equal((await localData()).currentPhoneId, phone2.rid);
  await popup.getByLabel("Unpair iQOO of Alex").click();
  await popup.getByText("Pair with your phone").waitFor();
  assert.deepEqual(await localData(), {});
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
