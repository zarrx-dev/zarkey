import {
  decoyNumbers,
  matchNumber,
  type PairingKeys,
  phoneOpenRequest,
  type RequestKind,
  sealAnswer,
  sealProgress,
} from "@zarkey/protocol";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { moveTaskToBack } from "../../../modules/zarkey-keystore";
import { currentCode } from "../../autofill/fill-values";
import { Button } from "../../components/button";
import { NumberChips } from "../../components/number-chips";
import { RequestBlock } from "../../components/request-block";
import { Result } from "../../components/result";
import { Screen } from "../../components/screen";
import { SearchBar } from "../../components/search-bar";
import { TopBar } from "../../components/top-bar";
import {
  endBrowser,
  listBrowsers,
  markBrowserUsed,
  readBrowserSecrets,
  setBrowserClient,
} from "../../lib/browsers";
import { encryptNamesEnabled } from "../../lib/encrypt-names";
import { hostOfOrigin, matchDomain } from "../../lib/entry-match";
import { markRequestFinished } from "../../lib/finished-request";
import {
  lastUsedFor,
  noteLoginSent,
  recentLoginFor,
  setLastUsed,
} from "../../lib/last-used";
import { usernameFromName } from "../../lib/name-username";
import { isEnded, timeLeftLabel } from "../../lib/pairing-time";
import { dismissSignIn } from "../../lib/push";
import {
  fetchRequest,
  postAnswer,
  postProgress,
  RelayRequestError,
} from "../../lib/relay-client";
import {
  chooseSaveView,
  type Doubt,
  type SaveView,
} from "../../lib/save-request";
import { useSession } from "../../lib/session";
import { useVault } from "../../lib/vault";
import { sans, type Theme, useStyles } from "../../theme";
import { UnlockGate } from "../vault/unlock-gate";
import { VaultSearch } from "../vault/vault-list";
import { AccountRows } from "./account-rows";
import { type SaveDone, SaveStep, Updater } from "./save-step";
import { type SignupDone, SignupStep } from "./signup-step";

const REQUEST_SECONDS = 60;
const CLOSE_AFTER_SENT_MS = 1500;
/** Longer after a save, so there is time to tap Edit. */
const CLOSE_AFTER_SAVED_MS = 4000;
const EXPIRED_REQUEST = "request expired";
const SEARCH_RESULTS = 20;

type Loaded = {
  host: string;
  browserName: string;
  /** When the pairing ends (ms since the epoch); null or unset means never. */
  expiresAt?: number | null;
  relayUrl: string;
  kind: RequestKind;
  origin: string;
  /** The username or email typed on the page; sign-up and save only. */
  username?: string;
  /** Request time in milliseconds, from the browser's clock. */
  time: number;
  pairing: PairingKeys;
  numbers: number[];
  correct: number;
};

type Outcome =
  | { kind: "approved" }
  | { kind: "created"; path: string; sent: boolean }
  | Extract<SaveDone, { kind: "saved" }>
  | { kind: "denied"; wrong: number | null }
  | { kind: "expired" }
  | { kind: "failed"; text: string };

class NoCodeError extends Error {}

const SAVED_TITLES = {
  new: "Saved",
  updated: "Password updated",
  current: "Already up to date",
} as const;

const NOT_PAIRED = "This browser is not paired";

function isPairingEnded(error: unknown): boolean {
  return error instanceof RelayRequestError && error.code === "pairing_ended";
}

function isGone(error: unknown): boolean {
  return (
    error instanceof RelayRequestError &&
    (error.status === 404 ||
      error.status === 409 ||
      error.status === 410 ||
      error.code === "expired")
  );
}

/** Decrypts the chosen entry and sends the login or the code sealed. Rendered only while unlocked. */
function Sender({
  path,
  loaded,
  q,
  onSent,
  onFailed,
}: {
  path: string;
  loaded: Loaded;
  q: string;
  onSent: () => void;
  onFailed: (error: unknown) => void;
}) {
  const { read } = useVault();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      const entry = await read(path);
      let body: ReturnType<typeof sealAnswer>;
      if (loaded.kind === "code") {
        const code = currentCode(entry);
        if (code === null) throw new NoCodeError();
        body = sealAnswer(loaded.pairing, q, { status: "code", code });
      } else {
        body = sealAnswer(loaded.pairing, q, {
          status: "approved",
          // Empty when there is none: the answer has to carry the key.
          username: entry.login?.trim() || usernameFromName(path),
          password: entry.password,
        });
      }
      await postAnswer(loaded.relayUrl, body);
      markBrowserUsed(loaded.pairing.rid, Date.now(), loaded.host);
    };
    run().then(onSent, onFailed);
  }, [read, path, loaded, q, onSent, onFailed]);

  return null;
}

/** The sign-in request from a paired browser: number match, then the account to send. */
export function RequestScreen() {
  const router = useRouter();
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { q, rid, from } = useLocalSearchParams<{
    q: string;
    rid: string;
    from?: string;
  }>();
  const { entries, reload } = useVault();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [matched, setMatched] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [noCode, setNoCode] = useState<Set<string>>(() => new Set());
  const [now, setNow] = useState(() => Date.now());
  /** A sign-up or a new login is being saved: the request must not expire under it. */
  const [writing, setWriting] = useState(false);
  const [saveView, setSaveView] = useState<SaveView | null>(null);
  const { unlocked } = useSession();
  /** The question before a password is replaced; holds the decrypted username. */
  const [doubt, setDoubt] = useState<(Doubt & { searched: boolean }) | null>(
    null,
  );
  /** A question was asked: the owner is answering, so the request no longer expires. */
  const [held, setHeld] = useState(false);
  /** The chosen entry was confirmed: it is written without asking again. */
  const [confirmed, setConfirmed] = useState(false);
  /** Where the last save pick came from, to go back there. */
  const searched = useRef(false);
  const searchedFor = useRef("");
  const [searchStart, setSearchStart] = useState("");
  /** The password of a save request, held only until the request ends. */
  const secret = useRef("");
  const chosenRef = useRef<string | null>(null);
  chosenRef.current = chosen;

  // Back one screen; opened by tapping a notification, also send the app to the background so the phone returns to the app the owner was in.
  const fromNotification = from === "notification";
  const close = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
    if (fromNotification) moveTaskToBack();
  }, [router, fromNotification]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      const browser = listBrowsers().find((b) => b.rid === rid);
      if (!browser || !q) {
        setOutcome({ kind: "failed", text: NOT_PAIRED });
        return;
      }
      if (isEnded(browser, Date.now())) {
        endBrowser(browser.rid, "time");
        setOutcome({ kind: "failed", text: NOT_PAIRED });
        return;
      }
      try {
        const secrets = await readBrowserSecrets(browser);
        const pairing: PairingKeys = {
          pairKey: secrets.pairKey,
          rid: browser.rid,
          t: secrets.t,
        };
        const env = await fetchRequest(browser.relayUrl, q, rid, secrets.t);
        const request = phoneOpenRequest(pairing, q, env);
        if (!active) return;
        setBrowserClient(browser.rid, request.client);
        const correct = matchNumber(pairing.pairKey, q);
        secret.current = request.password ?? "";
        setLoaded({
          host: hostOfOrigin(request.origin) ?? request.origin,
          browserName: browser.browserName,
          expiresAt: browser.expiresAt,
          relayUrl: browser.relayUrl,
          kind: request.kind,
          origin: request.origin,
          username: request.username,
          time: request.time,
          pairing,
          numbers: decoyNumbers(correct),
          correct,
        });
      } catch (error) {
        if (!active) return;
        if (isPairingEnded(error)) {
          endBrowser(browser.rid, "time");
          setOutcome({ kind: "failed", text: NOT_PAIRED });
        } else if (
          isGone(error) ||
          (error as Error).message === EXPIRED_REQUEST
        ) {
          setOutcome({ kind: "expired" });
        } else if (error instanceof RelayRequestError) {
          setOutcome({ kind: "failed", text: error.message });
        } else {
          setOutcome({
            kind: "failed",
            text: "This request could not be opened",
          });
        }
      }
    };
    void run();
    return () => {
      active = false;
    };
  }, [q, rid]);

  const active = loaded !== null && outcome === null;
  /** Nothing is being read or written, so the request can still be denied. */
  const open = active && chosen === null && !writing;
  const waiting = open && !held;

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [active]);

  const seconds = loaded
    ? Math.max(
        0,
        Math.min(
          REQUEST_SECONDS,
          Math.ceil((loaded.time + REQUEST_SECONDS * 1000 - now) / 1000),
        ),
      )
    : null;

  useEffect(() => {
    if (waiting && seconds === 0) setOutcome({ kind: "expired" });
  }, [waiting, seconds]);

  // Once the request has ended (answered, denied, expired or gone), its notification goes too.
  const ended = outcome !== null;
  useEffect(() => {
    if (!ended) return;
    secret.current = "";
    setDoubt(null);
    if (q) void dismissSignIn(q);
  }, [ended, q]);

  // A locked vault takes the decrypted username with it, and the request can expire again.
  useEffect(() => {
    if (unlocked || (!doubt && !held)) return;
    setDoubt(null);
    setHeld(false);
  }, [unlocked, doubt, held]);

  const choose = (path: string) => {
    searched.current = false;
    setConfirmed(false);
    setChosen(path);
  };

  const chooseFound = (path: string, query: string) => {
    choose(path);
    searched.current = true;
    searchedFor.current = query;
  };

  const confirmPick = (path: string) => {
    setDoubt(null);
    setConfirmed(true);
    setChosen(path);
  };

  const onAsk = useCallback((next: Doubt) => {
    setDoubt({ ...next, searched: searched.current });
    setHeld(true);
    setChosen(null);
  }, []);

  const unask = useCallback(() => {
    if (doubt?.searched) {
      setSearchStart(searchedFor.current);
      setSearching(true);
    }
    setDoubt(null);
  }, [doubt]);

  // The system back gesture answers the question like its Back button.
  useFocusEffect(
    useCallback(() => {
      if (!doubt) return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          unask();
          return true;
        },
      );
      return () => subscription.remove();
    }, [doubt, unask]),
  );

  // While this finished request is in front, a new one replaces it.
  useFocusEffect(
    useCallback(() => {
      if (ended && q) return markRequestFinished(q);
    }, [ended, q]),
  );

  // Decided once: saving changes the entries, which must not change the view under the owner.
  useEffect(() => {
    if (loaded?.kind !== "save" || saveView) return;
    setSaveView(
      chooseSaveView(
        loaded.host,
        loaded.username,
        entries.map((e) => e.path),
        lastUsedFor(loaded.host),
        encryptNamesEnabled(),
      ),
    );
  }, [loaded, saveView, entries]);

  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const sentOk =
      outcome?.kind === "approved" ||
      (outcome?.kind === "created" && outcome.sent) ||
      (outcome?.kind === "saved" && outcome.sent);
    if (!sentOk) return;
    closeTimer.current = setTimeout(
      close,
      outcome.kind === "saved" ? CLOSE_AFTER_SAVED_MS : CLOSE_AFTER_SENT_MS,
    );
    return () => clearTimeout(closeTimer.current);
  }, [outcome, close]);

  /** The edit form takes this screen's place, so nothing returns to the finished request. */
  const edit = (path: string) => {
    clearTimeout(closeTimer.current);
    router.replace({
      pathname: "/entry/edit",
      params: { path, from: "request" },
    });
  };

  // The accounts offered after the right number, the last used one first.
  const list = useMemo(() => {
    if (!loaded || !matched) return { paths: [] as string[], tagged: null };
    const known = new Set(entries.map((e) => e.path));
    const matches = matchDomain(
      loaded.host,
      entries.map((e) => e.path),
    );
    const remembered =
      loaded.kind === "code"
        ? (recentLoginFor(loaded.pairing.rid, loaded.host) ??
          lastUsedFor(loaded.host))
        : lastUsedFor(loaded.host);
    const tagged = remembered && known.has(remembered) ? remembered : null;
    const paths = tagged
      ? [tagged, ...matches.filter((p) => p !== tagged)]
      : matches;
    return { paths, tagged };
  }, [loaded, matched, entries]);

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return entries
      .map((e) => e.path)
      .filter((path) => path.toLowerCase().includes(needle))
      .slice(0, SEARCH_RESULTS);
  }, [entries, query]);

  const deny = (wrong: number | null) => {
    if (!loaded || !q) return;
    setOutcome({ kind: "denied", wrong });
    try {
      void postAnswer(
        loaded.relayUrl,
        sealAnswer(loaded.pairing, q, { status: "denied" }),
      ).catch(() => undefined);
    } catch {
      // The request times out on its own.
    }
  };

  const pick = (value: number) => {
    if (!loaded) return;
    if (value !== loaded.correct) {
      deny(value);
      return;
    }
    setMatched(true);
    if (q && (loaded.kind === "login" || loaded.kind === "code")) {
      // Only so the browser can stop showing the number; nothing waits for it.
      try {
        void postProgress(
          loaded.relayUrl,
          sealProgress(loaded.pairing, q, { status: "matched" }),
        ).catch(() => undefined);
      } catch {
        // The browser keeps showing the number.
      }
    }
  };

  const onSent = useCallback(() => {
    const path = chosenRef.current;
    if (path && loaded) {
      setLastUsed(loaded.host, path);
      if (loaded.kind === "login") {
        noteLoginSent(loaded.pairing.rid, loaded.host, path);
      }
    }
    setChosen(null);
    setOutcome({ kind: "approved" });
  }, [loaded]);

  const onFailed = useCallback(
    (error: unknown) => {
      if (error instanceof NoCodeError) {
        const path = chosenRef.current;
        if (path) setNoCode((prev) => new Set(prev).add(path));
        setChosen(null);
        return;
      }
      setChosen(null);
      if (isPairingEnded(error)) {
        if (rid) endBrowser(rid, "time");
        setOutcome({ kind: "failed", text: NOT_PAIRED });
      } else if (isGone(error)) setOutcome({ kind: "expired" });
      else if (error instanceof RelayRequestError) {
        setOutcome({ kind: "failed", text: error.message });
      } else {
        setOutcome({ kind: "failed", text: "Could not open this login" });
      }
    },
    [rid],
  );

  const sendSignup = useCallback(
    async (username: string, password: string) => {
      if (!loaded || !q) throw new Error("no request");
      try {
        await postAnswer(
          loaded.relayUrl,
          sealAnswer(loaded.pairing, q, {
            status: "created",
            username,
            password,
          }),
        );
      } catch (error) {
        if (isPairingEnded(error)) endBrowser(loaded.pairing.rid, "time");
        throw error;
      }
      markBrowserUsed(loaded.pairing.rid, Date.now(), loaded.host);
    },
    [loaded, q],
  );

  const onSignupDone = useCallback(
    (result: SignupDone) => {
      setWriting(false);
      if (result.kind === "failed") {
        setOutcome({ kind: "failed", text: result.text });
        return;
      }
      if (loaded) setLastUsed(loaded.host, result.path);
      setOutcome({ kind: "created", path: result.path, sent: result.sent });
    },
    [loaded],
  );

  const sendSaved = useCallback(async () => {
    if (!loaded || !q) throw new Error("no request");
    try {
      await postAnswer(
        loaded.relayUrl,
        sealAnswer(loaded.pairing, q, { status: "saved" }),
      );
    } catch (error) {
      if (isPairingEnded(error)) endBrowser(loaded.pairing.rid, "time");
      throw error;
    }
    markBrowserUsed(loaded.pairing.rid, Date.now(), loaded.host);
  }, [loaded, q]);

  const onSaveDone = useCallback(
    (result: SaveDone) => {
      setWriting(false);
      setChosen(null);
      if (result.kind === "failed") {
        setOutcome({ kind: "failed", text: result.text });
        return;
      }
      if (loaded) setLastUsed(loaded.host, result.path);
      setOutcome(result);
    },
    [loaded],
  );

  const nothingText = loaded
    ? loaded.kind === "signup" || loaded.kind === "save"
      ? "Nothing was saved."
      : `Nothing was sent to ${loaded.host}.`
    : undefined;

  // The site is named wherever an entry is picked: the block above can be cropped by the keyboard.
  const heading =
    loaded?.kind === "code"
      ? `Send which code to ${loaded.host}?`
      : `Send which account to ${loaded?.host}?`;

  /** The screen; `sending` once unlocked and the answer is on its way, else the account list stays. */
  const renderLayout = (sending: boolean) => {
    let zone: React.ReactNode;
    if (outcome?.kind === "created") {
      const name = loaded?.browserName ?? "the browser";
      zone = (
        <>
          <Result
            state={outcome.sent ? "approved" : "failed"}
            title={
              outcome.sent
                ? `Saved and sent to ${name}`
                : `Saved, but ${name} did not get it`
            }
            text={outcome.path}
            monoText
          />
          {outcome.sent ? null : (
            <Button variant="tonal" label="Close" large full onPress={close} />
          )}
        </>
      );
    } else if (outcome?.kind === "saved") {
      // Nothing was written for "current", so a lost answer leaves nothing to report as saved.
      const lost = !outcome.sent && outcome.how !== "current";
      zone = (
        <>
          <Result
            state={lost ? "failed" : "approved"}
            title={
              lost
                ? `Saved, but ${loaded?.browserName ?? "the browser"} did not get it`
                : SAVED_TITLES[outcome.how]
            }
            text={outcome.path}
            monoText
          />
          <Button
            variant="tonal"
            label="Edit"
            large
            full
            onPress={() => edit(outcome.path)}
          />
          {outcome.sent ? null : (
            <Button variant="tonal" label="Close" large full onPress={close} />
          )}
        </>
      );
    } else if (outcome?.kind === "approved" || (sending && outcome === null)) {
      zone =
        outcome?.kind === "approved" ? (
          <Result
            state="approved"
            title={`Sent to ${loaded?.browserName ?? "the browser"}`}
          />
        ) : (
          <Result
            state="working"
            title={loaded?.kind === "save" ? "Saving" : "Sending"}
          />
        );
    } else if (outcome) {
      const result =
        outcome.kind === "denied" ? (
          <Result state="denied" title="Request denied" text={nothingText} />
        ) : outcome.kind === "expired" ? (
          <Result state="expired" title="Request expired" text={nothingText} />
        ) : (
          <Result state="failed" title="Request failed" text={outcome.text} />
        );
      zone = (
        <>
          {result}
          {loaded && outcome.kind === "denied" && outcome.wrong !== null ? (
            <NumberChips
              slim
              values={loaded.numbers}
              wrong={outcome.wrong}
              disabled
            />
          ) : null}
          <Button variant="tonal" label="Close" large full onPress={close} />
        </>
      );
    } else if (loaded?.kind === "save" && saveView) {
      zone = (
        <SaveStep
          view={doubt ? { view: "update", path: doubt.path } : saveView}
          asked={
            doubt ? { username: doubt.username, onBack: unask } : undefined
          }
          host={loaded.host}
          origin={loaded.origin}
          initialUsername={loaded.username}
          password={secret.current}
          send={sendSaved}
          onBusy={setWriting}
          onDone={onSaveDone}
          onPick={doubt ? confirmPick : choose}
          onSearch={() => {
            setSearchStart("");
            setSearching(true);
          }}
          onSaveNew={() => {
            setDoubt(null);
            setSaveView({ view: "new" });
          }}
        />
      );
    } else if (loaded && loaded.kind !== "save" && !matched) {
      zone = (
        <>
          <Text style={styles.question}>
            Tap the number shown in {loaded.browserName}
          </Text>
          <View style={styles.afterQuestion}>
            <NumberChips slim values={loaded.numbers} onPick={pick} />
          </View>
        </>
      );
    } else if (loaded?.kind === "signup") {
      zone = (
        <SignupStep
          host={loaded.host}
          initialUsername={loaded.username}
          send={sendSignup}
          onBusy={setWriting}
          onDone={onSignupDone}
        />
      );
    } else if (loaded && loaded.kind !== "save") {
      const faded = loaded.kind === "code" ? noCode : undefined;
      zone =
        list.paths.length > 0 ? (
          <>
            <View style={styles.questionRow}>
              <Text style={styles.question}>{heading}</Text>
              <Button
                variant="text"
                icon="search"
                label="Search"
                small
                onPress={() => setSearching(true)}
              />
            </View>
            <AccountRows
              paths={list.paths}
              tagged={list.tagged}
              faded={faded}
              onPick={setChosen}
            />
          </>
        ) : (
          <>
            <Text style={[styles.question, styles.noShrink]}>{heading}</Text>
            <View style={styles.search}>
              <SearchBar
                placeholder="Search the vault"
                value={query}
                onChangeText={setQuery}
                onBack={() => setQuery("")}
              />
            </View>
            <AccountRows
              paths={found}
              tagged={null}
              faded={faded}
              highlight={query.trim() || undefined}
              onPick={setChosen}
            />
          </>
        );
    } else {
      zone = <Result state="working" title="Opening request" />;
    }

    const finished = outcome !== null;
    const centered = outcome !== null || sending;

    return (
      <Screen>
        <TopBar
          title={
            loaded?.kind === "save"
              ? "Save request"
              : loaded?.kind === "signup"
                ? "Sign-up request"
                : "Sign-in request"
          }
          icon={
            loaded?.kind === "save"
              ? "download"
              : loaded?.kind === "signup"
                ? "user"
                : "shield"
          }
        >
          {open ? (
            <Button
              variant="outlined"
              label="Deny"
              small
              onPress={() => deny(null)}
            />
          ) : null}
        </TopBar>
        {/* The offset leaves the zone's bottom inset behind the keyboard, which already covers the gesture bar. */}
        <KeyboardAvoidingView
          behavior="padding"
          keyboardVerticalOffset={-insets.bottom}
          style={styles.flex}
        >
          <View style={styles.blockArea}>
            {loaded ? (
              <View style={styles.block}>
                <RequestBlock
                  site={loaded.host}
                  kind={loaded.kind}
                  device={
                    typeof loaded.expiresAt === "number"
                      ? `${loaded.browserName} · ${timeLeftLabel(loaded.expiresAt, Date.now())} left`
                      : loaded.browserName
                  }
                  seconds={finished || held ? null : seconds}
                  expired={outcome?.kind === "expired"}
                />
              </View>
            ) : null}
          </View>
          <View
            style={[
              styles.zone,
              { paddingBottom: 22 + insets.bottom },
              centered && styles.zoneResult,
            ]}
          >
            {zone}
          </View>
        </KeyboardAvoidingView>
      </Screen>
    );
  };

  if (searching) {
    return (
      <Screen>
        <VaultSearch
          entries={entries}
          heading={
            <Text style={[styles.question, styles.searchHeading]}>
              {loaded?.kind === "save"
                ? `Update which login for ${loaded.host}?`
                : heading}
            </Text>
          }
          initialQuery={searchStart}
          onClose={() => setSearching(false)}
          onOpen={(path, typed) => {
            setSearching(false);
            chooseFound(path, typed);
          }}
        />
      </Screen>
    );
  }

  if (chosen !== null && outcome === null && loaded && q) {
    return (
      <UnlockGate onBack={() => setChosen(null)} waiting={renderLayout(false)}>
        {loaded.kind === "save" ? (
          <Updater
            path={chosen}
            password={secret.current}
            username={loaded.username}
            confirmed={confirmed}
            onAsk={onAsk}
            send={sendSaved}
            onDone={onSaveDone}
            onFailed={onFailed}
          />
        ) : (
          <Sender
            path={chosen}
            loaded={loaded}
            q={q}
            onSent={onSent}
            onFailed={onFailed}
          />
        )}
        {renderLayout(true)}
      </UnlockGate>
    );
  }

  return renderLayout(false);
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    flex: { flex: 1 },
    blockArea: { flex: 1, justifyContent: "center", overflow: "hidden" },
    // Padding on the child, so the area can close up completely above the keyboard.
    block: { paddingVertical: 12 },
    zone: {
      flexShrink: 1,
      paddingHorizontal: 16,
      paddingTop: 18,
      borderTopLeftRadius: radii.xxl,
      borderTopRightRadius: radii.xxl,
      backgroundColor: colors.surfaceLow,
    },
    zoneResult: { alignItems: "stretch", gap: 22, paddingTop: 28 },
    question: {
      ...sans(21, { weight: 600, axis: "title", leading: 1.2 }),
      flexShrink: 1,
      color: colors.onSurface,
    },
    noShrink: { flexShrink: 0 },
    searchHeading: { flexShrink: 0, marginTop: 16, paddingHorizontal: 16 },
    questionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    afterQuestion: { marginTop: 18 },
    search: { marginTop: 14, marginHorizontal: -16, marginBottom: 10 },
  });
