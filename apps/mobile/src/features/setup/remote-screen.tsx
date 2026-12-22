import {
  CancelFlag,
  type ConnectOutcome,
  ConnectOutcome_Tags,
  connectRemote,
  currentBranch,
  GitAuth,
  generateSshKey,
} from "@zarkey/native";
import * as Clipboard from "expo-clipboard";
import {
  Redirect,
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Share } from "react-native";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Dialog } from "../../components/dialog";
import { Result } from "../../components/result";
import { Segmented } from "../../components/segmented";
import { Snackbar } from "../../components/snackbar";
import { TextField } from "../../components/text-field";
import { directoryExists, fileExists } from "../../lib/files";
import { DEFAULT_HTTPS_USERNAME } from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSettings } from "../../lib/settings";
import { ensureTrustedSeeded } from "../../lib/trusted-keys";
import { useVault } from "../../lib/vault";
import { readPhoneKey } from "../settings/keys-data";
import { cloneInto, freshIncomingStore, takeClonedStore } from "./clone-store";
import { removeIfPresent, writeRemote, writeTextFile } from "./setup-files";
import {
  type Connection,
  cloneStep,
  connectStep,
  continueTarget,
  parseMode,
  type SetupMode,
  showsFailure,
} from "./setup-flow";
import { FormStack, SetupFrame } from "./setup-frame";
import { entryCount, failureChip, storeIncludes } from "./setup-logic";

type Phase = "form" | "connecting" | "done" | "failed";

/** What the done view reports. */
type Done =
  | { cloned: false }
  | { cloned: true; entries: number; branch: string; tookStore: boolean };

type RemoteMode = Exclude<SetupMode, "local">;

function connectionOf(outcome: ConnectOutcome): Connection {
  switch (outcome.tag) {
    case ConnectOutcome_Tags.Connected:
      return { result: "connected" };
    case ConnectOutcome_Tags.OtherStore:
      return { result: "other-store", branch: outcome.inner.branch };
    case ConnectOutcome_Tags.NotEmpty:
      return { result: "not-empty" };
    case ConnectOutcome_Tags.Diverged:
      return { result: "diverged" };
    case ConnectOutcome_Tags.ChooseBranch:
      return { result: "choose-branch" };
    case ConnectOutcome_Tags.Cancelled:
      return { result: "cancelled" };
  }
}

/** `owner/name` of a remote URL, for the result line. */
function repoLabel(url: string): string {
  const tail = url
    .replace(/^[a-z+]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^[^/:]+[/:]/, "")
    .replace(/\.git$/, "");
  return tail || url;
}

/** A phone key and a store with entries: cloning would replace a working vault. */
function hasWorkingVault(): boolean {
  return (
    fileExists(appPaths.phoneSecretKey) &&
    directoryExists(appPaths.store) &&
    entryCount(appPaths.store) !== 0
  );
}

/** Remote setup (design 04): clone a store, or add a remote to the phone's. */
export function RemoteScreen() {
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode = parseMode(params.mode);
  // Decided once: the store this screen clones must not send it away afterwards.
  const [blocked] = useState(() => mode === "clone" && hasWorkingVault());
  if (mode === null || mode === "local" || blocked) {
    return <Redirect href="/" />;
  }
  return <RemoteFlow mode={mode} />;
}

function RemoteFlow({ mode }: { mode: RemoteMode }) {
  const router = useRouter();
  const { refreshRemote } = useSettings();
  const { reload } = useVault();
  const adding = mode !== "clone";
  const title = adding ? "Add a remote" : "Clone a remote store";

  const [ssh] = useState(() => generateSshKey());
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState(0);
  const [username, setUsername] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [branch, setBranch] = useState("");
  const [phase, setPhase] = useState<Phase>("form");
  const [cloning, setCloning] = useState(false);
  const [done, setDone] = useState<Done>({ cloned: false });
  /** The branch of the store "Use store" would take; null while it is not offered. */
  const [offered, setOffered] = useState<string | null>(null);
  /** The remote did not tell which branch holds the store. */
  const [askBranch, setAskBranch] = useState(false);
  const [branchError, setBranchError] = useState<string | undefined>();
  const [cancelling, setCancelling] = useState(false);
  const [chip, setChip] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  /** The running clone; aborted when it is cancelled. */
  const abort = useRef<AbortController | null>(null);
  const cloneRunning = useRef(false);
  /** The running connect. It may already be uploading, so its result is still awaited. */
  const connecting = useRef<{ flag: CancelFlag; cancelled: boolean } | null>(
    null,
  );

  const stopConnect = useCallback(() => {
    const attempt = connecting.current;
    if (!attempt || attempt.cancelled) return;
    attempt.cancelled = true;
    attempt.flag.cancel();
  }, []);

  // A clone must not take the store's place after the screen was left.
  useEffect(
    () => () => {
      if (cloneRunning.current) abort.current?.abort();
      stopConnect();
    },
    [stopConnect],
  );

  const useSsh = method === 0;
  const address = url.trim();
  const typedBranch = branch.trim() || undefined;
  const ready = address.length > 0 && (useSsh || token.trim().length > 0);

  const copyKey = async () => {
    await Clipboard.setStringAsync(ssh.publicKey);
    setMessage("Copied");
  };

  const gitAuth = (): GitAuth =>
    useSsh
      ? new GitAuth.Ssh({
          privateKey: ssh.privateKey,
          passphrase: undefined,
        })
      : new GitAuth.Https({
          username: username.trim() || DEFAULT_HTTPS_USERNAME,
          token: token.trim(),
        });

  /** Keeps the credentials and the remote, once the store is connected to it. */
  const saveRemote = () => {
    if (useSsh) writeTextFile(appPaths.gitSshKey, ssh.privateKey);
    else writeTextFile(appPaths.gitHttpsToken, token.trim());
    const name = username.trim();
    writeRemote({
      url: address,
      auth: useSsh ? "ssh" : "https",
      username: !useSsh && name ? name : undefined,
      // None: sync uses the checked-out branch, which is the one holding the store.
      branch: undefined,
    });
  };

  const fail = (reason: string) => {
    setChip(reason);
    setPhase("failed");
  };

  const start = (clone: boolean) => {
    setCloning(clone);
    setCancelling(false);
    setBranchError(undefined);
    setPhase("connecting");
  };

  /** Back to the form, with the Branch field to fill in. */
  const needBranch = () => {
    setAskBranch(true);
    setBranchError("Enter the branch name");
    setPhase("form");
  };

  /**
   * Clones next to the store and swaps the clone in only when it succeeded. `tookStore` is
   * the remote's store replacing the phone's empty one.
   */
  const clone = async (tookStore: boolean, cloneBranch: string | undefined) => {
    const controller = new AbortController();
    abort.current = controller;
    const { signal } = controller;
    start(true);
    let incoming: string | null = null;
    cloneRunning.current = true;
    try {
      incoming = freshIncomingStore();
      const result = await cloneInto(
        incoming,
        address,
        gitAuth(),
        cloneBranch,
        signal,
      );
      if (signal.aborted) {
        removeIfPresent(incoming);
        return;
      }
      const step = cloneStep(result);
      if (step.kind === "ask-branch") {
        needBranch();
        return;
      }
      if (step.kind === "failed") {
        fail(step.chip);
        return;
      }
      takeClonedStore(incoming);
      saveRemote();
      refreshRemote();
      reload();
      setDone({
        cloned: true,
        entries: entryCount(appPaths.store) ?? 0,
        branch: currentBranch(appPaths.store) ?? cloneBranch ?? "",
        tookStore,
      });
      setPhase("done");
    } catch (error) {
      if (incoming) removeIfPresent(incoming);
      if (!signal.aborted) fail(failureChip(error));
    } finally {
      cloneRunning.current = false;
    }
  };

  /**
   * Connects the phone's own store to the remote. A cancel does not drop the result: the
   * upload may already have happened, and then the remote is saved even if the screen is gone.
   */
  const addRemote = async () => {
    const attempt = { flag: new CancelFlag(), cancelled: false };
    connecting.current = attempt;
    start(false);
    let connected = false;
    try {
      // What the store lists now is what this owner set up; keys a pull brings need a review.
      ensureTrustedSeeded();
      const outcome = await connectRemote(
        appPaths.store,
        address,
        gitAuth(),
        typedBranch,
        attempt.flag,
      );
      const step = connectStep(
        connectionOf(outcome),
        entryCount(appPaths.store),
        attempt.cancelled,
      );
      switch (step.kind) {
        case "form":
          setPhase("form");
          break;
        case "offer-store":
          setPhase("form");
          setOffered(step.branch);
          break;
        case "ask-branch":
          needBranch();
          break;
        case "failed":
          fail(step.chip);
          break;
        case "connected":
          connected = true;
          saveRemote();
          refreshRemote();
          reload();
          setDone({ cloned: false });
          setPhase("done");
          break;
      }
    } catch (error) {
      if (showsFailure(connected, attempt.cancelled)) fail(failureChip(error));
      else setPhase("form");
    } finally {
      connecting.current = null;
    }
  };

  const connect = () => {
    if (!ready) return;
    if (adding) void addRemote();
    else void clone(false, typedBranch);
  };

  const cancel = () => {
    // A connect stays on this view until it has settled.
    if (connecting.current) {
      stopConnect();
      setCancelling(true);
      return;
    }
    abort.current?.abort();
    setPhase("form");
  };

  // The Android back gesture cancels the attempt and does not leave the screen.
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useFocusEffect(
    useCallback(() => {
      if (phase !== "connecting") return;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          cancelRef.current();
          return true;
        },
      );
      return () => subscription.remove();
    }, [phase]),
  );

  const next = () => {
    const phone = readPhoneKey();
    const target = continueTarget(
      mode,
      done.cloned && done.tookStore,
      phone !== null && storeIncludes(phone.publicKey),
    );
    switch (target) {
      case "phone-key":
        router.replace("/setup/phone-key?mode=clone");
        break;
      case "add-phone":
        router.replace("/setup/add-phone");
        break;
      case "created":
        router.replace("/setup/done?kind=created");
        break;
      case "back":
        router.back();
        break;
    }
  };

  if (phase === "connecting") {
    return (
      <SetupFrame
        title={title}
        onBack={cancel}
        centered
        actions={
          <Button
            variant="outlined"
            label="Cancel"
            large
            full
            disabled={cancelling}
            onPress={cancel}
          />
        }
      >
        <Result
          state="working"
          title={cloning ? "Cloning" : "Connecting"}
          text={address}
          monoText
        />
      </SetupFrame>
    );
  }

  if (phase === "done") {
    return (
      <SetupFrame
        title={title}
        onBack={() => setPhase("form")}
        centered
        actions={
          <Button variant="filled" label="Continue" large full onPress={next} />
        }
      >
        {done.cloned ? (
          <Result
            state="ok"
            title={
              done.entries === 1
                ? "Cloned 1 entry"
                : `Cloned ${done.entries} entries`
            }
            text={
              done.branch
                ? `${repoLabel(address)}, branch ${done.branch}`
                : repoLabel(address)
            }
          />
        ) : (
          <Result state="ok" title="Connected" text={repoLabel(address)} />
        )}
      </SetupFrame>
    );
  }

  if (phase === "failed") {
    return (
      <SetupFrame
        title={title}
        onBack={() => setPhase("form")}
        centered
        actions={
          <>
            <Button
              variant="filled"
              label="Try again"
              large
              full
              onPress={connect}
            />
            <Button
              variant="text"
              label="Edit address and key"
              large
              full
              onPress={() => setPhase("form")}
            />
          </>
        }
      >
        <Result state="failed" title="Could not connect" chip={chip} />
      </SetupFrame>
    );
  }

  return (
    <SetupFrame
      title={title}
      actions={
        <>
          <Button
            variant="filled"
            label={adding ? "Connect" : "Clone store"}
            large
            full
            disabled={!ready}
            onPress={connect}
          />
          {mode === "new" ? (
            <Button
              variant="text"
              label="Skip"
              large
              full
              onPress={() => router.replace("/setup/done?kind=created")}
            />
          ) : null}
        </>
      }
      overlay={
        <>
          <Snackbar
            visible={message !== null}
            text={message ?? ""}
            onDismiss={() => setMessage(null)}
          />
          <Dialog
            visible={offered !== null}
            onClose={() => setOffered(null)}
            title="Use the store from this remote?"
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setOffered(null)}
                />
                <Button
                  variant="text"
                  label="Use store"
                  onPress={() => {
                    if (offered === null) return;
                    setOffered(null);
                    void clone(true, offered);
                  }}
                />
              </>
            }
          />
        </>
      }
    >
      <FormStack>
        <TextField
          label="Remote URL"
          value={url}
          onChangeText={setUrl}
          mono
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Segmented
          options={["SSH key", "HTTPS token"]}
          selected={method}
          onSelect={setMethod}
        />
        {useSsh ? (
          <CodeBlock label="Public key" text={ssh.publicKey}>
            <Button
              variant="text"
              icon="copy"
              label="Copy"
              small
              onPress={() => void copyKey()}
            />
            <Button
              variant="text"
              icon="share"
              label="Share"
              small
              onPress={() => void Share.share({ message: ssh.publicKey })}
            />
          </CodeBlock>
        ) : (
          <>
            <TextField
              label="Username"
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TextField
              label="Access token"
              value={token}
              onChangeText={setToken}
              secureTextEntry={!showToken}
              autoCapitalize="none"
              autoCorrect={false}
              trailing={{
                icon: showToken ? "eye-off" : "eye",
                label: showToken ? "Hide token" : "Show token",
                onPress: () => setShowToken((shown) => !shown),
              }}
            />
          </>
        )}
        {adding && !askBranch ? null : (
          <TextField
            label="Branch"
            value={branch}
            onChangeText={(text) => {
              setBranch(text);
              setBranchError(undefined);
            }}
            placeholder="main"
            autoCapitalize="none"
            autoCorrect={false}
            error={branchError}
          />
        )}
      </FormStack>
    </SetupFrame>
  );
}
