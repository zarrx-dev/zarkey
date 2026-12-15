import {
  cloneStoreBranch,
  commitAndPushWithAuth,
  currentBranch,
  GitAuth,
  generateSshKey,
  listEntries,
  remoteUrl,
  setRemote,
} from "@zarkey/native";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Share } from "react-native";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Result } from "../../components/result";
import { Segmented } from "../../components/segmented";
import { Snackbar } from "../../components/snackbar";
import { TextField } from "../../components/text-field";
import { DEFAULT_HTTPS_USERNAME, type Remote } from "../../lib/git-sync";
import { appPaths } from "../../lib/paths";
import { useSettings } from "../../lib/settings";
import { ensureTrustedSeeded } from "../../lib/trusted-keys";
import { removeIfPresent, writeRemote, writeTextFile } from "./setup-files";
import { FormStack, SetupFrame } from "./setup-frame";
import { failureChip, parseMode } from "./setup-logic";

type Phase = "form" | "connecting" | "done" | "failed";

/** `owner/name` of a remote URL, for the result line. */
function repoLabel(url: string): string {
  const tail = url
    .replace(/^[a-z+]+:\/\//i, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^[^/:]+[/:]/, "")
    .replace(/\.git$/, "");
  return tail || url;
}

/** Remote setup (design 04): clone a store, or add a remote to a new one. */
export function RemoteScreen() {
  const router = useRouter();
  const { refreshRemote } = useSettings();
  const params = useLocalSearchParams<{ mode?: string }>();
  const mode = parseMode(params.mode);
  const adding = mode === "new";
  const title = adding ? "Add a remote" : "Clone a remote store";

  const [ssh] = useState(() => generateSshKey());
  const [url, setUrl] = useState("");
  const [method, setMethod] = useState(0);
  const [username, setUsername] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [branch, setBranch] = useState("");
  const [clonedBranch, setClonedBranch] = useState("");
  const [phase, setPhase] = useState<Phase>("form");
  const [chip, setChip] = useState("");
  const [entries, setEntries] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const cancelled = useRef(false);
  const abort = useRef<AbortController | null>(null);

  const useSsh = method === 0;
  const address = url.trim();
  const typedBranch = branch.trim() || undefined;
  const ready = address.length > 0 && (useSsh || token.trim().length > 0);

  const copyKey = async () => {
    await Clipboard.setStringAsync(ssh.publicKey);
    setMessage("Copied");
  };

  const connect = async () => {
    if (!ready) return;
    cancelled.current = false;
    const controller = new AbortController();
    abort.current = controller;
    setPhase("connecting");
    try {
      const name = username.trim();
      let auth: GitAuth;
      if (useSsh) {
        writeTextFile(appPaths.gitSshKey, ssh.privateKey);
        auth = new GitAuth.Ssh({
          privateKey: ssh.privateKey,
          passphrase: undefined,
        });
      } else {
        writeTextFile(appPaths.gitHttpsToken, token.trim());
        auth = new GitAuth.Https({
          username: name || DEFAULT_HTTPS_USERNAME,
          token: token.trim(),
        });
      }
      if (adding) {
        if (remoteUrl(appPaths.store) !== address) {
          setRemote(appPaths.store, address);
        }
        await commitAndPushWithAuth(appPaths.store, "Create store", auth);
      } else {
        removeIfPresent(appPaths.store);
        await cloneStoreBranch(address, appPaths.store, auth, typedBranch, {
          signal: controller.signal,
        });
      }
      if (cancelled.current) {
        if (!adding) removeIfPresent(appPaths.store);
        return;
      }
      const remote: Remote = {
        url: address,
        auth: useSsh ? "ssh" : "https",
        username: !useSsh && name ? name : undefined,
        branch: adding ? undefined : typedBranch,
      };
      writeRemote(remote);
      // What the store lists now is what this owner set up; later keys need a review.
      ensureTrustedSeeded();
      refreshRemote();
      setEntries(adding ? 0 : listEntries(appPaths.store).length);
      setClonedBranch(currentBranch(appPaths.store) ?? typedBranch ?? "");
      setPhase("done");
    } catch (error) {
      if (cancelled.current) {
        if (!adding) removeIfPresent(appPaths.store);
        return;
      }
      if (!adding) removeIfPresent(appPaths.store);
      setChip(failureChip(error));
      setPhase("failed");
    }
  };

  const cancel = () => {
    cancelled.current = true;
    abort.current?.abort();
    if (!adding) removeIfPresent(appPaths.store);
    setPhase("form");
  };

  const next = () => {
    if (adding) router.replace("/setup/done?kind=created");
    else router.replace("/setup/phone-key?mode=clone");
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
            onPress={cancel}
          />
        }
      >
        <Result
          state="working"
          title={adding ? "Connecting" : "Cloning"}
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
        {adding ? (
          <Result state="ok" title="Connected" text={repoLabel(address)} />
        ) : (
          <Result
            state="ok"
            title={
              entries === 1 ? "Cloned 1 entry" : `Cloned ${entries} entries`
            }
            text={
              clonedBranch
                ? `${repoLabel(address)}, branch ${clonedBranch}`
                : repoLabel(address)
            }
          />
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
              onPress={() => void connect()}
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
            onPress={() => void connect()}
          />
          {adding ? (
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
        <Snackbar
          visible={message !== null}
          text={message ?? ""}
          onDismiss={() => setMessage(null)}
        />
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
        {adding ? null : (
          <TextField
            label="Branch"
            value={branch}
            onChangeText={setBranch}
            placeholder="main"
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
      </FormStack>
    </SetupFrame>
  );
}
