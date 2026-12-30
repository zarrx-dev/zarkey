import {
  type EntryView,
  entryKeyIds,
  entryLastChanged,
  FfiError,
  type OtpCode,
  totpNow,
} from "@zarkey/native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { EmptyState } from "../../components/empty-state";
import { FieldRow } from "../../components/field-row";
import { Group } from "../../components/group";
import { Icon, type IconName } from "../../components/icon";
import { IconButton } from "../../components/icon-button";
import { OtpRing } from "../../components/otp-ring";
import { Screen } from "../../components/screen";
import { Sheet } from "../../components/sheet";
import { SiteTile } from "../../components/site-tile";
import { Snackbar } from "../../components/snackbar";
import { TextField } from "../../components/text-field";
import { TopBar } from "../../components/top-bar";
import { useAppTitle } from "../../lib/app-title";
import { copySecret } from "../../lib/clipboard";
import { extraFields, formatCode } from "../../lib/entry-fields";
import { describeEntry, siteSegment } from "../../lib/entry-path";
import {
  cardDigits,
  entryKind,
  fieldValue,
  identityOf,
  lastFourChars,
  maskTail,
  securityOf,
  untypedFields,
  wifiQrText,
} from "../../lib/entry-type";
import { fieldLabel, isMultiline, valueLines } from "../../lib/field-label";
import { appPaths } from "../../lib/paths";
import { noteRecent } from "../../lib/recent";
import { timeAgo } from "../../lib/time-ago";
import { useVault } from "../../lib/vault";
import {
  lightColors,
  mono,
  sans,
  type Theme,
  useStyles,
  useTheme,
} from "../../theme";
import { PayCard } from "./pay-card";
import { UnlockGate } from "./unlock-gate";

const MASK = "••••••••••••";

function useOtp(uri: string | undefined): OtpCode | null {
  const [code, setCode] = useState<OtpCode | null>(null);
  useEffect(() => {
    if (!uri) {
      setCode(null);
      return;
    }
    const tick = () => {
      try {
        setCode(totpNow(uri));
      } catch {
        setCode(null);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [uri]);
  return code;
}

type Copied = "password" | "username" | "code" | string;

type Failure =
  | { kind: "not-for-this-key"; keyIds: string[] }
  | { kind: "password" }
  | { kind: "not-openpgp" }
  | { kind: "other" };

function classifyFailure(error: unknown, path: string): Failure {
  if (!FfiError.instanceOf(error)) return { kind: "other" };
  switch (error.inner.kind) {
    case "not-for-this-key": {
      let keyIds: string[] = [];
      try {
        keyIds = entryKeyIds(appPaths.store, path);
      } catch {
        // The key IDs are a detail; the state still applies without them.
      }
      return { kind: "not-for-this-key", keyIds };
    }
    case "password-protected":
      return { kind: "password" };
    case "not-openpgp":
      return { kind: "not-openpgp" };
    default:
      return { kind: "other" };
  }
}

const NO_RECIPIENT = /^0+$/;

/** A key ID as 4 groups of 4 hex digits; an anonymous recipient (all zeros) is hidden. */
function formatKeyId(id: string): string {
  if (NO_RECIPIENT.test(id)) return "Hidden recipient";
  return (id.match(/.{1,4}/g) ?? [id]).join(" ");
}

function EntryContent({ path }: { path: string }) {
  const router = useRouter();
  const vault = useVault();
  const styles = useStyles(makeStyles);
  const { colors } = useTheme();
  const display = describeEntry(path);
  const app = useAppTitle(path);
  const [entry, setEntry] = useState<EntryView | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [viaPassword, setViaPassword] = useState(false);
  const [shown, setShown] = useState(false);
  const [shownNumber, setShownNumber] = useState(false);
  const [shownPin, setShownPin] = useState(false);
  const [shownKey, setShownKey] = useState(false);
  const [shownMulti, setShownMulti] = useState<number[]>([]);
  const [qrOpen, setQrOpen] = useState(false);
  const [copied, setCopied] = useState<Copied | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [changed, setChanged] = useState<number | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { read, readWithPassword, isPasswordOpened } = vault;

  useEffect(() => noteRecent(path), [path]);

  // Read on every focus, so an edit shows when the editor closes.
  useFocusEffect(
    useCallback(() => {
      let active = true;
      read(path)
        .then((view) => {
          if (!active) return;
          setEntry(view);
          setFailure(null);
          setViaPassword(isPasswordOpened(path));
          const time = entryLastChanged(appPaths.store, path);
          setChanged(time === undefined ? null : Number(time));
        })
        .catch((error) => {
          if (active) setFailure(classifyFailure(error, path));
        });
      return () => {
        active = false;
      };
    }, [read, isPasswordOpened, path]),
  );

  const onOpen = async () => {
    if (opening || password.length === 0) return;
    setOpening(true);
    try {
      const view = await readWithPassword(path, password);
      setPassword("");
      setPasswordError(null);
      setShowPassword(false);
      setEntry(view);
      setFailure(null);
      setViaPassword(true);
      setChanged(null);
    } catch (error) {
      if (
        FfiError.instanceOf(error) &&
        error.inner.kind === "wrong-passphrase"
      ) {
        setPasswordError("Wrong password");
      } else {
        setFailure({ kind: "other" });
      }
    } finally {
      setOpening(false);
    }
  };

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  const otp = useOtp(entry?.otpUri);

  const copy = async (what: Copied, label: string, value: string) => {
    try {
      const seconds = await copySecret(value);
      const done = label ? `${label} copied` : "Copied";
      setMessage(
        seconds === null ? done : `${done}. Clears in ${seconds} seconds.`,
      );
      setCopied(what);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 4000);
    } catch {
      setMessage(`${label} could not be copied`);
    }
  };

  const onDelete = async () => {
    setConfirmDelete(false);
    if (await vault.remove(path)) router.back();
    else setMessage("The entry could not be deleted");
  };

  if (failure?.kind === "not-for-this-key") {
    return (
      <Screen>
        <TopBar title={display.title} onBack={() => router.back()} />
        <EmptyState title="Not encrypted for this phone" kind="key">
          {failure.keyIds.length > 0 ? (
            <View style={styles.keys}>
              {failure.keyIds.map((id) => (
                <Text key={id} style={styles.keyId}>
                  {formatKeyId(id)}
                </Text>
              ))}
            </View>
          ) : null}
        </EmptyState>
      </Screen>
    );
  }

  if (failure?.kind === "password") {
    return (
      <Screen bottom>
        <TopBar title={display.title} onBack={() => router.back()} />
        <EmptyState title="Protected with a password" kind="key">
          <TextField
            label="Password"
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              setPasswordError(null);
            }}
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            onSubmitEditing={() => void onOpen()}
            error={passwordError ?? undefined}
            trailing={{
              icon: showPassword ? "eye-off" : "eye",
              label: showPassword ? "Hide password" : "Show password",
              onPress: () => setShowPassword((current) => !current),
            }}
          />
        </EmptyState>
        <View style={styles.pinned}>
          <Button
            variant="filled"
            label="Open"
            large
            full
            disabled={password.length === 0 || opening}
            onPress={() => void onOpen()}
          />
        </View>
      </Screen>
    );
  }

  if (failure?.kind === "not-openpgp") {
    return (
      <Screen>
        <TopBar title={display.title} onBack={() => router.back()} />
        <EmptyState title="Not an encrypted entry" kind="key" />
      </Screen>
    );
  }

  if (failure) {
    return (
      <Screen>
        <TopBar onBack={() => router.back()} />
        <EmptyState title="This entry could not be opened" kind="key" />
      </Screen>
    );
  }

  if (!entry) {
    return (
      <Screen>
        <TopBar onBack={() => router.back()} />
      </Screen>
    );
  }

  const kind = entryKind(entry.fields, path, entry.otpUri);
  const extras =
    kind === "login" ? extraFields(entry) : untypedFields(entry.fields, kind);
  const notes = entry.notes.join("\n").trim();
  const account = fieldValue(entry.fields, "account") ?? "";
  const ifsc = fieldValue(entry.fields, "ifsc") ?? "";
  // These may be the file name instead of a line inside.
  const customerId = kind === "bank" ? identityOf(entry, path, "bank") : "";
  const host = kind === "server" ? identityOf(entry, path, "server-host") : "";
  const port = fieldValue(entry.fields, "port") ?? "";
  const serverUser =
    kind === "server" ? identityOf(entry, path, "server-user") : "";
  const username = kind === "login" ? identityOf(entry, path, "login") : "";
  const keyName = fieldValue(entry.fields, "key") ?? "";
  const apiUrl = fieldValue(entry.fields, "url") ?? "";
  const idDoc = fieldValue(entry.fields, "document") ?? "";
  const issued = fieldValue(entry.fields, "issued") ?? "";
  // A secure note is the whole text: the first line, then everything else as it was.
  const noteText = entry.raw.replace(/\s+$/, "");
  const ssid = kind === "wifi" ? identityOf(entry, path, "wifi") : "";
  const security = securityOf(fieldValue(entry.fields, "security"));
  const cardNumber = fieldValue(entry.fields, "number") ?? "";
  const expiry = fieldValue(entry.fields, "expiry") ?? "";
  const holder = fieldValue(entry.fields, "name") ?? "";
  const cvv = fieldValue(entry.fields, "cvv") ?? "";
  const entryName = display.name || display.title;
  const title =
    kind === "wifi"
      ? ssid || entryName
      : kind === "login"
        ? (app?.title ?? display.title)
        : kind === "bank" || kind === "server"
          ? display.title
          : entryName;
  const subtitle =
    kind === "wifi"
      ? "Wi-Fi"
      : kind === "bank"
        ? `Account ending ${lastFourChars(account)}`.trim()
        : kind === "note"
          ? "Secure note"
          : kind === "server"
            ? `${serverUser ? `${serverUser}@` : ""}${host}:${port || "22"}`
            : kind === "api"
              ? "API key"
              : kind === "id"
                ? idDoc
                : viaPassword
                  ? "Password protected"
                  : [
                      username || display.name,
                      app
                        ? [display.group, siteSegment(path)]
                            .filter(Boolean)
                            .join("/")
                        : display.group,
                    ]
                      .filter(Boolean)
                      .join(", ");

  const history =
    changed !== null ? (
      <FieldRow
        key="history"
        icon="history"
        label="History"
        value={`Changed ${timeAgo(changed)}`}
      />
    ) : null;

  /** Whole-row tap: copies the value; the label names the action for screen readers. */
  const tap = (id: string, label: string, value: string) => ({
    onPress: () => void copy(id, label, value),
    accessibilityLabel: `Copy ${label.toLowerCase()}`,
  });

  const extraRows = extras.map((field, index) => {
    const label = fieldLabel(field.key);
    if (!isMultiline(field.value)) {
      return (
        <FieldRow
          // Field names can repeat, so the position is part of the key.
          // biome-ignore lint/suspicious/noArrayIndexKey: stable list for one render
          key={`${field.key}-${index}`}
          icon="note"
          label={label}
          value={field.value}
          {...tap(`field-${index}`, label, field.value)}
        />
      );
    }
    const lines = valueLines(field.value);
    const open = shownMulti.includes(index);
    const flip = () =>
      setShownMulti((current) =>
        open ? current.filter((item) => item !== index) : [...current, index],
      );
    const eye = (
      <IconButton
        icon={open ? "eye-off" : "eye"}
        label={`${open ? "Hide" : "Show"} ${label.toLowerCase()}`}
        onPress={flip}
      />
    );
    if (!open) {
      return (
        <FieldRow
          // biome-ignore lint/suspicious/noArrayIndexKey: stable list for one render
          key={`${field.key}-${index}`}
          icon="note"
          label={label}
          value={MASK}
          kind="masked"
          count={`${lines.length} lines`}
          {...tap(`field-${index}`, label, field.value)}
        >
          {eye}
        </FieldRow>
      );
    }
    const prefix = `field-${index}-line-`;
    const copiedLine =
      typeof copied === "string" && copied.startsWith(prefix)
        ? Number(copied.slice(prefix.length))
        : null;
    return (
      <FieldRow
        // biome-ignore lint/suspicious/noArrayIndexKey: stable list for one render
        key={`${field.key}-${index}`}
        icon="note"
        label={label}
        lines={lines}
        copiedLine={copiedLine}
        onLinePress={(line) =>
          void copy(`${prefix}${line}`, "", lines[line] ?? "")
        }
      >
        <IconButton
          icon="copy"
          label={`Copy all ${label.toLowerCase()}`}
          onPress={() => void copy(`field-${index}`, label, field.value)}
        />
        {eye}
      </FieldRow>
    );
  });

  /** Eye icon on its own: shows or hides without copying. */
  const toggle = (on: boolean, flip: () => void, what: string) => (
    <IconButton
      icon={on ? "eye-off" : "eye"}
      label={`${on ? "Hide" : "Show"} ${what}`}
      onPress={flip}
    />
  );

  const passwordRow = (
    <FieldRow
      key="password"
      icon="key"
      label="Password"
      value={shown ? entry.password : MASK}
      kind={shown ? "mono" : "masked"}
      {...tap("password", "Password", entry.password)}
    >
      {toggle(shown, () => setShown((current) => !current), "password")}
    </FieldRow>
  );

  const wifiRows = [
    <FieldRow
      key="network"
      icon="wifi"
      label="Network"
      value={ssid}
      {...tap("network", "Network", ssid)}
    />,
    passwordRow,
    <FieldRow
      key="security"
      icon="shield"
      label="Security"
      value={security}
      {...tap("security", "Security", security)}
    />,
  ];

  // The number, expiry, holder and CVV are on the card above; the PIN is a row.
  const cardRows = [
    entry.password ? (
      <FieldRow
        key="pin"
        icon="key"
        label="PIN"
        value={shownPin ? entry.password : "•".repeat(entry.password.length)}
        kind={shownPin ? "mono" : "masked"}
        {...tap("pin", "PIN", entry.password)}
      >
        {toggle(shownPin, () => setShownPin((current) => !current), "PIN")}
      </FieldRow>
    ) : null,
  ];

  /** A row of text that copies on tap, left out when empty. */
  const copyRow = (
    id: string,
    icon: IconName,
    label: string,
    value: string,
    mono?: boolean,
  ) =>
    value ? (
      <FieldRow
        key={id}
        icon={icon}
        label={label}
        value={value}
        kind={mono ? "mono" : undefined}
        {...tap(id, label, value)}
      />
    ) : null;

  /** A hidden value that copies on tap, with an eye icon beside it. */
  const hiddenRow = (
    id: string,
    icon: IconName,
    label: string,
    value: string,
    revealed: boolean,
    flip: () => void,
    mono?: boolean,
  ) =>
    value ? (
      <FieldRow
        key={id}
        icon={icon}
        label={label}
        value={revealed ? value : mono ? maskTail(value) : MASK}
        kind={revealed || mono ? "mono" : "masked"}
        {...tap(id, label, value)}
      >
        {toggle(revealed, flip, label.toLowerCase())}
      </FieldRow>
    ) : null;

  const bankRows = [
    hiddenRow(
      "account",
      "vault",
      "Account number",
      account,
      shownNumber,
      () => setShownNumber((current) => !current),
      true,
    ),
    copyRow("ifsc", "globe", "IFSC", ifsc),
    copyRow("customer", "user", "Customer ID", customerId),
    hiddenRow(
      "password",
      "key",
      "Netbanking password",
      entry.password,
      shown,
      () => setShown((current) => !current),
    ),
  ];

  const noteRows = [
    hiddenRow("note", "note", "Note", noteText, shown, () =>
      setShown((current) => !current),
    ),
  ];

  const privateKey = entry.notes.join("\n").trim();
  const serverRows = [
    copyRow("host", "laptop", "Host", host, true),
    <FieldRow
      key="port"
      icon="link"
      label="Port"
      value={port || "22"}
      {...tap("port", "Port", port || "22")}
    />,
    copyRow("user", "user", "Username", serverUser),
    hiddenRow("password", "key", "Password", entry.password, shown, () =>
      setShown((current) => !current),
    ),
    hiddenRow("private-key", "lock", "Private key", privateKey, shownKey, () =>
      setShownKey((current) => !current),
    ),
  ];

  const apiRows = [
    copyRow("key", "key", "Key", keyName, true),
    hiddenRow("secret", "lock", "Secret", entry.password, shown, () =>
      setShown((current) => !current),
    ),
    apiUrl ? (
      <FieldRow
        key="url"
        icon="link"
        label="URL"
        value={apiUrl}
        {...tap("url", "URL", apiUrl)}
      />
    ) : null,
  ];

  return (
    <Screen bottom>
      <TopBar
        title={kind === "id" || kind === "card" ? path : undefined}
        onBack={() => router.back()}
      />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        {kind === "card" ? (
          <>
            <PayCard
              name={entryName}
              number={cardNumber}
              holder={holder}
              expiry={expiry}
              cvv={cvv}
              showNumber={shownNumber}
            />
            <View style={styles.idActions}>
              <Button
                variant="tonal"
                icon={shownNumber ? "eye-off" : "eye"}
                label={shownNumber ? "Hide number" : "Show number"}
                grow
                onPress={() => setShownNumber((current) => !current)}
              />
              <Button
                variant="tonal"
                icon={copied === "number" ? "check" : "copy"}
                label={copied === "number" ? "Copied" : "Copy number"}
                grow
                onPress={() =>
                  void copy("number", "Card number", cardDigits(cardNumber))
                }
              />
            </View>
          </>
        ) : kind === "id" ? (
          <>
            <View style={styles.idCard}>
              <View style={styles.idTop}>
                <Icon
                  name="shield"
                  size={26}
                  color={colors.onPrimaryContainer}
                />
                <Text style={styles.idType}>{idDoc || "ID document"}</Text>
              </View>
              <Text style={styles.idLabel}>Number</Text>
              <Text style={styles.idNumber}>
                {shownNumber ? entry.password : maskTail(entry.password)}
              </Text>
              {holder ? (
                <>
                  <Text style={styles.idLabel}>Name</Text>
                  <Text style={styles.idName}>{holder}</Text>
                </>
              ) : null}
              {issued || expiry ? (
                <View style={styles.idDates}>
                  {issued ? (
                    <View style={styles.idDate}>
                      <Text style={styles.idLabel}>Issued</Text>
                      <Text style={styles.idValue}>{issued}</Text>
                    </View>
                  ) : null}
                  {expiry ? (
                    <View style={styles.idDate}>
                      <Text style={styles.idLabel}>Expires</Text>
                      <Text style={styles.idValue}>{expiry}</Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
            <View style={styles.idActions}>
              <Button
                variant="tonal"
                icon={shownNumber ? "eye-off" : "eye"}
                label={shownNumber ? "Hide number" : "Show number"}
                grow
                onPress={() => setShownNumber((current) => !current)}
              />
              <Button
                variant="tonal"
                icon={copied === "number" ? "check" : "copy"}
                label={copied === "number" ? "Copied" : "Copy number"}
                grow
                onPress={() => void copy("number", "Number", entry.password)}
              />
            </View>
          </>
        ) : (
          <View style={styles.head}>
            <SiteTile
              size="lg"
              kind={kind === "login" ? display.kind : kind}
              letters={display.letters}
              icon={{
                path: display.path,
                url: entry.url,
                app: entry.fields.find(
                  (field) =>
                    field.key.trim().toLowerCase() === "app" ||
                    field.key.trim().toLowerCase() === "package",
                )?.value,
              }}
            />
            <View style={styles.headText}>
              <Text
                style={styles.headTitle}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.6}
              >
                {title}
              </Text>
              <Text style={styles.headSub} numberOfLines={1}>
                {subtitle}
              </Text>
            </View>
          </View>
        )}
        <Group>
          {kind === "wifi" ? wifiRows : null}
          {kind === "card" ? cardRows : null}
          {kind === "bank" ? bankRows : null}
          {kind === "note" ? noteRows : null}
          {kind === "server" ? serverRows : null}
          {kind === "api" ? apiRows : null}
          {kind === "login" ? passwordRow : null}
          {kind === "login" && username ? (
            <FieldRow
              icon="user"
              label="Username"
              value={username}
              {...tap("username", "Username", username)}
            />
          ) : null}
          {kind === "login" && entry.url ? (
            <FieldRow
              icon="link"
              label="URL"
              value={entry.url}
              {...tap("url", "URL", entry.url)}
            />
          ) : null}
          {kind === "login" && entry.otpUri && otp ? (
            <FieldRow
              icon="clock"
              label="One-time code"
              value={formatCode(otp.code)}
              kind="code"
              onPress={() => void copy("code", "Code", otp.code)}
            >
              <OtpRing seconds={otp.secondsLeft} total={otp.period} />
            </FieldRow>
          ) : null}
          {extraRows}
          {notes && kind !== "note" && kind !== "server" ? (
            <FieldRow
              key="notes"
              icon="note"
              label="Notes"
              value={notes}
              {...tap("notes", "Notes", notes)}
            />
          ) : null}
          {history}
        </Group>
      </ScrollView>
      <View style={styles.actions}>
        {kind === "wifi" ? (
          <Button
            variant="tonal"
            icon="share"
            label="Show QR code"
            large
            grow
            onPress={() => setQrOpen(true)}
          />
        ) : null}
        <Button
          variant="filled"
          icon="edit"
          label="Edit"
          large
          grow
          onPress={() =>
            router.push({ pathname: "/entry/edit", params: { path } })
          }
        />
        {kind === "wifi" ? null : (
          <Button
            variant="danger-outlined"
            icon="trash"
            label="Delete"
            large
            grow
            onPress={() => setConfirmDelete(true)}
          />
        )}
      </View>
      <Sheet
        visible={qrOpen}
        onClose={() => setQrOpen(false)}
        title={`Join ${ssid}`}
      >
        <View style={styles.qrWrap}>
          <View style={styles.qr}>
            <QRCode
              value={wifiQrText(ssid, security, entry.password)}
              size={220}
              ecl="M"
              color={lightColors.onSurface}
              backgroundColor={lightColors.surface}
            />
          </View>
        </View>
      </Sheet>
      <Snackbar
        visible={message !== null}
        text={message ?? ""}
        onDismiss={() => setMessage(null)}
      />
      <Dialog
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        icon="trash"
        title={`Delete ${display.title}?`}
        actions={
          <>
            <Button
              variant="text"
              label="Cancel"
              onPress={() => setConfirmDelete(false)}
            />
            <Button
              variant="danger"
              label="Delete entry"
              onPress={() => void onDelete()}
            />
          </>
        }
      />
    </Screen>
  );
}

/** Entry detail (design 01). Needs the passphrase, so it sits behind the unlock gate. */
export function EntryScreen() {
  const router = useRouter();
  const { path } = useLocalSearchParams<{ path: string }>();
  if (!path) return null;
  return (
    <UnlockGate onBack={() => router.back()}>
      <EntryContent path={path} />
    </UnlockGate>
  );
}

const makeStyles = ({ colors, radii }: Theme) =>
  StyleSheet.create({
    scroll: { flex: 1 },
    content: { paddingHorizontal: 16, paddingBottom: 12 },
    head: {
      flexDirection: "column",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 8,
      paddingVertical: 8,
    },
    headText: { alignSelf: "stretch", minWidth: 0, alignItems: "center" },
    headTitle: {
      ...sans(26, { weight: 600, axis: "headline", tracking: -0.01 }),
      color: colors.onSurface,
      textAlign: "center",
    },
    headSub: {
      ...sans(15),
      color: colors.onSurfaceVariant,
      marginTop: 2,
      textAlign: "center",
    },
    idCard: {
      marginTop: 8,
      padding: 20,
      paddingBottom: 22,
      borderRadius: radii.xl,
      backgroundColor: colors.primaryContainer,
    },
    idTop: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginBottom: 14,
    },
    idType: {
      ...sans(18, { weight: 600, axis: "title" }),
      color: colors.onPrimaryContainer,
    },
    idLabel: {
      ...sans(12.5, { weight: 500 }),
      color: colors.onPrimaryContainer,
      opacity: 0.75,
      marginTop: 10,
    },
    idNumber: {
      ...mono(26, { tracking: 0.06 }),
      color: colors.onPrimaryContainer,
    },
    idName: {
      ...sans(18, { weight: 500, tracking: 0.04 }),
      color: colors.onPrimaryContainer,
    },
    idDates: { flexDirection: "row", gap: 12 },
    idDate: { flex: 1 },
    idValue: {
      ...sans(17, { weight: 500 }),
      color: colors.onPrimaryContainer,
    },
    idActions: { flexDirection: "row", gap: 12, marginVertical: 12 },
    actions: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 24,
    },
    qrWrap: { alignItems: "center", paddingTop: 8, paddingBottom: 4 },
    qr: { padding: 12, borderRadius: 16, backgroundColor: lightColors.surface },
    pinned: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24 },
    keys: { alignItems: "center" },
    keyId: {
      ...mono(15, { leading: 1.6 }),
      color: colors.onSurfaceVariant,
      textAlign: "center",
    },
  });
