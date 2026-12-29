import { useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { generatedEntry, generatedPath } from "../../autofill/generated-entry";
import { Button } from "../../components/button";
import { Group } from "../../components/group";
import { ListRow } from "../../components/list-row";
import { TextField } from "../../components/text-field";
import { encryptNamesEnabled } from "../../lib/encrypt-names";
import { describeEntry, normalizeEntryPath } from "../../lib/entry-path";
import {
  type Doubt,
  defaultLoginPath,
  doubtAbout,
  namedLoginEntry,
  type SaveView,
  withNewPassword,
  writtenLogin,
} from "../../lib/save-request";
import { useVault } from "../../lib/vault";
import { sans, type Theme, useStyles } from "../../theme";
import { AccountRows, nameOf } from "./account-rows";

export type SaveDone =
  | {
      kind: "saved";
      how: "new" | "updated" | "current";
      path: string;
      /** Whether the browser got the answer. */
      sent: boolean;
    }
  | { kind: "failed"; text: string };

/** Answers the browser "saved"; false when that did not get through. */
async function answered(send: () => Promise<void>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch {
    return false;
  }
}

/**
 * Replaces the password of the chosen entry and answers. Unless `confirmed`, an entry that may
 * not be the one meant is asked about first, with nothing written. Rendered only while unlocked.
 */
export function Updater({
  host,
  path,
  password,
  username,
  confirmed,
  onAsk,
  send,
  onDone,
  onFailed,
}: {
  host: string;
  path: string;
  password: string;
  /** The username the browser sent. */
  username: string | undefined;
  confirmed: boolean;
  onAsk: (doubt: Doubt) => void;
  send: () => Promise<void>;
  onDone: (result: SaveDone) => void;
  onFailed: (error: unknown) => void;
}) {
  const { read, save } = useVault();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      const entry = await read(path);
      const doubt = confirmed
        ? null
        : doubtAbout(host, path, username, entry.login);
      if (doubt) {
        onAsk(doubt);
        return;
      }
      const next = withNewPassword(entry, password);
      if (next) {
        const result = await save(next, path, path);
        if (!result.ok) {
          const text =
            result.reason === "failed" ? result.message : "Could not save";
          onDone({ kind: "failed", text: text ?? "Could not save" });
          return;
        }
      }
      const sent = await answered(send);
      onDone({ kind: "saved", how: next ? "updated" : "current", path, sent });
    };
    run().catch(onFailed);
  }, [
    read,
    save,
    host,
    path,
    password,
    username,
    confirmed,
    onAsk,
    send,
    onDone,
    onFailed,
  ]);

  return null;
}

/**
 * The password from the browser, hidden until asked for. The shown state lives only as long as
 * this field, so it ends with the step.
 */
function PasswordField({ password }: { password: string }) {
  const [shown, setShown] = useState(false);
  return (
    <TextField
      // A new input for each state: a long password wraps when shown, so all of it can be read.
      key={shown ? "shown" : "hidden"}
      label="Password"
      value={password}
      mono={shown}
      multiline={shown}
      secureTextEntry={!shown}
      editable={false}
      trailing={{
        icon: shown ? "eye-off" : "eye",
        label: shown ? "Hide password" : "Show password",
        onPress: () => setShown((current) => !current),
      }}
    />
  );
}

type NewLoginProps = {
  host: string;
  /** The page's origin, kept as the entry's url. */
  origin: string;
  initialUsername?: string;
  password: string;
  send: () => Promise<void>;
  onBusy: (busy: boolean) => void;
  onDone: (result: SaveDone) => void;
};

/** The new login of a save request: username, password, path. Saving needs no unlock. */
function NewLogin({
  host,
  origin,
  initialUsername,
  password,
  send,
  onBusy,
  onDone,
}: NewLoginProps) {
  const styles = useStyles(makeStyles);
  const { entries, save } = useVault();
  const [username, setUsername] = useState(() => initialUsername?.trim() ?? "");
  const [encryptNames] = useState(encryptNamesEnabled);
  const [typedPath, setPath] = useState(() =>
    generatedPath(host, username, new Date()),
  );
  const [pathEdited, setPathEdited] = useState(false);
  // With Encrypt usernames on the path follows what the vault holds, not the username.
  const path =
    encryptNames && !pathEdited
      ? defaultLoginPath(
          host,
          entries.map((e) => e.path),
        )
      : typedPath;
  const [busy, setBusy] = useState(false);
  const [rejected, setRejected] = useState(false);

  const changeUsername = (value: string) => {
    setUsername(value);
    setRejected(false);
    if (!pathEdited)
      setPath(generatedPath(host, value.trim() || null, new Date()));
  };

  const normalized = normalizeEntryPath(path);
  const exists =
    !busy &&
    (rejected ||
      (normalized !== "" &&
        entries.some(
          (e) => e.path.toLowerCase() === normalized.toLowerCase(),
        )));
  const ready = normalized !== "" && !exists;

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    onBusy(true);
    // Keep the path on screen: the saved entry would otherwise move the suggestion on.
    setPath(path);
    setPathEdited(true);
    const result = await save(
      encryptNames
        ? namedLoginEntry(password, username, origin)
        : generatedEntry(
            password,
            writtenLogin(normalized, username),
            origin,
            null,
          ),
      normalized,
      null,
    );
    if (!result.ok) {
      setBusy(false);
      onBusy(false);
      if (result.reason === "exists") setRejected(true);
      else {
        onDone({
          kind: "failed",
          text:
            result.reason === "invalid"
              ? "Enter a name"
              : (result.message ?? "Could not save"),
        });
      }
      return;
    }
    const sent = await answered(send);
    onDone({ kind: "saved", how: "new", path: result.path, sent });
  };

  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
      <Text style={styles.question}>Save this login</Text>
      <TextField
        label="Username"
        value={username}
        onChangeText={changeUsername}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
      />
      <PasswordField password={password} />
      <TextField
        label="Saved as"
        mono
        value={path}
        onChangeText={(value) => {
          setPath(value);
          setPathEdited(true);
          setRejected(false);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        error={exists ? "Already exists" : undefined}
      />
      <View style={styles.foot}>
        <Button
          variant="filled"
          label="Save"
          large
          full
          disabled={!ready || busy}
          onPress={() => void submit()}
        />
      </View>
    </ScrollView>
  );
}

type SaveStepProps = NewLoginProps & {
  view: SaveView;
  /** Set when the update view asks again about a picked entry. */
  asked?: Pick<Doubt, "username" | "sent" | "differ"> & { onBack: () => void };
  onPick: (path: string) => void;
  onSearch: () => void;
  onSaveNew: () => void;
};

/** A save request: update the login found for it, pick one to update, or save a new one. */
export function SaveStep({
  view,
  asked,
  onPick,
  onSearch,
  onSaveNew,
  ...newLogin
}: SaveStepProps) {
  const styles = useStyles(makeStyles);
  if (view.view === "new") return <NewLogin {...newLogin} />;

  const saveNew = (
    <Button variant="text" label="Save as new" full onPress={onSaveNew} />
  );

  if (view.view === "list") {
    return (
      <>
        <PasswordField password={newLogin.password} />
        <View style={styles.questionRow}>
          <Text style={styles.question}>Update which login?</Text>
          <Button
            variant="text"
            icon="search"
            label="Search"
            small
            onPress={onSearch}
          />
        </View>
        <AccountRows paths={view.paths} tagged={view.tagged} onPick={onPick} />
        {saveNew}
      </>
    );
  }

  const shown = describeEntry(view.path);
  return (
    <>
      <View style={styles.askRow}>
        <Text style={styles.question}>
          {asked?.differ ? "Usernames do not match" : "Update the password?"}
        </Text>
        {asked ? (
          <Button
            variant="text"
            icon="back"
            label="Back"
            small
            onPress={asked.onBack}
          />
        ) : null}
      </View>
      <Group>
        {asked ? (
          <ListRow
            title={asked.sent || "No username"}
            sub="From the browser"
            kind="globe"
          />
        ) : null}
        <ListRow
          title={asked?.username || nameOf(view.path)}
          sub={view.path}
          kind={shown.kind}
          letters={shown.letters}
          icon={{ path: view.path }}
        />
      </Group>
      <PasswordField password={newLogin.password} />
      <View style={styles.foot}>
        <Button
          variant="filled"
          label={asked?.differ ? "Update anyway" : "Update"}
          large
          full
          onPress={() => onPick(view.path)}
        />
      </View>
      {saveNew}
    </>
  );
}

const makeStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    scroll: { flexGrow: 0 },
    question: {
      ...sans(21, { weight: 600, axis: "title", leading: 1.2 }),
      flexShrink: 1,
      color: colors.onSurface,
    },
    questionRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      marginTop: 14,
    },
    askRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    foot: { marginTop: 18 },
  });
