// Which passwords and codes the phone filled in each tab, so no card offers to
// save them again. Only a salted hash is kept, in session storage.

const KEY = "filledLogins";
const KEPT_PER_TAB = 4;

interface Filled {
  origin: string;
  salt: string;
  hash: string;
}

type Tabs = Record<string, Filled[]>;

let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn);
  chain = run.catch(() => {});
  return run;
}

async function read(): Promise<Tabs> {
  const stored = await chrome.storage.session.get(KEY);
  return (stored[KEY] as Tabs | undefined) ?? {};
}

async function digest(salt: string, password: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${salt}\n${password}`),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export function rememberFilled(
  tabId: number,
  origin: string,
  password: string,
): Promise<void> {
  return serial(async () => {
    const salt = crypto.randomUUID();
    const added = { origin, salt, hash: await digest(salt, password) };
    const tabs = await read();
    tabs[tabId] = [...(tabs[tabId] ?? []), added].slice(-KEPT_PER_TAB);
    await chrome.storage.session.set({ [KEY]: tabs });
  });
}

export function wasFilled(
  tabId: number,
  origin: string,
  password: string,
): Promise<boolean> {
  return serial(async () => {
    for (const filled of (await read())[tabId] ?? []) {
      if (
        filled.origin === origin &&
        filled.hash === (await digest(filled.salt, password))
      ) {
        return true;
      }
    }
    return false;
  });
}

export function forgetFilled(tabId: number): Promise<void> {
  return serial(async () => {
    const tabs = await read();
    if (tabs[tabId]) {
      delete tabs[tabId];
      await chrome.storage.session.set({ [KEY]: tabs });
    }
  });
}
