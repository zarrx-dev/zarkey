import { type EntryView, listEntries, totpNow } from "@zarkey/native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import {
  indexRemember,
  moveTaskToBack,
  type SaveLoginRequest,
} from "../../../modules/zarkey-keystore";
import { Button } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { EmptyState } from "../../components/empty-state";
import { Group } from "../../components/group";
import { Screen } from "../../components/screen";
import { Segmented } from "../../components/segmented";
import { Sheet } from "../../components/sheet";
import { Snackbar } from "../../components/snackbar";
import { SwitchRow } from "../../components/switch-row";
import { TextField } from "../../components/text-field";
import { TopBar } from "../../components/top-bar";
import { pasteText } from "../../lib/clipboard";
import { defaultName } from "../../lib/default-name";
import { encryptNamesEnabled } from "../../lib/encrypt-names";
import { extraFields } from "../../lib/entry-fields";
import { isTypeFolder, normalizeEntryPath } from "../../lib/entry-path";
import {
  cardDigits,
  ENTRY_TYPES,
  type EntryKind,
  entryKind,
  fieldValue,
  formatExpiry,
  idDocumentOf,
  joinPath,
  lastSegment,
  parentPath,
  SECURITY_OPTIONS,
  type Security,
  securityOf,
  startPath,
  typeInfo,
  untypedFields,
} from "../../lib/entry-type";
import { fieldLabel, isMultiline } from "../../lib/field-label";
import { describeError } from "../../lib/git-sync";
import { isDefaultLoginName } from "../../lib/name-username";
import { appPaths } from "../../lib/paths";
import { takePendingSave } from "../../lib/pending-save";
import { holdPhoneLock } from "../../lib/unlocked-notice";
import { type SaveResult, useVault } from "../../lib/vault";
import { folderList } from "../../lib/vault-list";
import { GeneratorSheet } from "./generator-sheet";
import { OtpSheet } from "./otp-sheet";
import { PathSheet } from "./path-sheet";
import { QrScanner } from "./qr-scanner";
import { UnlockGate } from "./unlock-gate";

type ExtraField = { id: number; key: string; value: string };

type Form = {
  kind: EntryKind;
  /** The folders the entry is in, without its own name. */
  path: string;
  /** The file name, for types without the switch and while the switch is on. */
  name: string;
  login: string;
  /** The password; for a card it is the PIN. */
  password: string;
  url: string;
  otp: string;
  notes: string;
  extras: ExtraField[];
  ssid: string;
  security: Security;
  number: string;
  expiry: string;
  /** Cardholder of a card, name on the document of an ID. */
  holder: string;
  cvv: string;
  account: string;
  ifsc: string;
  customerId: string;
  host: string;
  port: string;
  /** The `key:` of an API key. */
  keyName: string;
  /** The `document:` of an ID. */
  idDoc: string;
  issued: string;
  /** The whole text of a secure note. */
  noteText: string;
  /** Whether the username, network name, customer ID or host is written inside the entry. */
  encrypt: boolean;
  /** The key the username is stored under when it is inside: login, username or user. */
  loginKey: string;
};

const EMPTY: Form = {
  kind: "login",
  path: "",
  name: "",
  encrypt: false,
  loginKey: "username",
  login: "",
  password: "",
  url: "",
  otp: "",
  notes: "",
  extras: [],
  ssid: "",
  security: "WPA2",
  number: "",
  expiry: "",
  holder: "",
  cvv: "",
  account: "",
  ifsc: "",
  customerId: "",
  host: "",
  port: "22",
  keyName: "",
  idDoc: "",
  issued: "",
  noteText: "",
};

/** The types whose identifying name can be the file name instead of a line inside. */
function hasSwitch(kind: EntryKind): boolean {
  return (
    kind === "login" || kind === "wifi" || kind === "bank" || kind === "server"
  );
}

/** The blank form of a new entry, started in its type's folder. */
function newForm(
  kind: EntryKind,
  doc: string | undefined,
  folder: string | undefined,
  encrypt: boolean,
): Form {
  const idDoc = kind === "id" ? (idDocumentOf(doc) ?? "Other") : "";
  const start = startPath(kind, doc, folder);
  if (hasSwitch(kind)) {
    // A bank or server path keeps its trailing slash: the user types the bank or host after it.
    const keepSlash = kind === "bank" || kind === "server";
    return {
      ...EMPTY,
      kind,
      encrypt,
      path: keepSlash ? start : normalizeEntryPath(start),
    };
  }
  const all = normalizeEntryPath(start);
  const named = !start.endsWith("/") && all !== "";
  return {
    ...EMPTY,
    kind,
    path: named ? parentPath(all) : all,
    name: named ? lastSegment(all) : "",
    idDoc,
  };
}

/** The identifying value that is the file name while the switch is off. */
function identityOfForm(form: Form): string {
  if (form.kind === "wifi") return form.ssid;
  if (form.kind === "bank") return form.customerId;
  return form.login;
}

/** The path the entry is saved to. */
export function pathOf(form: Form): string {
  const last =
    !hasSwitch(form.kind) || form.encrypt ? form.name : identityOfForm(form);
  return joinPath(form.path, last);
}

/** The last path segment as typed: it must not contain a slash. */
function segmentOf(form: Form): string {
  return !hasSwitch(form.kind) || form.encrypt
    ? form.name
    : identityOfForm(form);
}

/** A path with something typed after the folder prefix. */
function hasName(path: string): boolean {
  const trimmed = path.trim();
  return trimmed !== "" && !trimmed.endsWith("/");
}

/** The host a server path names: its last part, unless that is a type folder like servers. */
function hostOfPath(path: string): string {
  if (!hasName(path)) return "";
  const last = lastSegment(path);
  return isTypeFolder(last) ? "" : last;
}

/**
 * Turns the switch on or off, keeping what was typed: on, Name starts as the username, network
 * name or customer ID; off, Name goes and that value is the file name again.
 */
function switchMode(form: Form, on: boolean): Form {
  if (on === form.encrypt) return form;
  const identity = identityOfForm(form).trim();
  if (on) {
    return {
      ...form,
      encrypt: true,
      name: form.name.trim() || identity,
      host:
        form.kind === "server"
          ? form.host.trim() || hostOfPath(form.path)
          : form.host,
    };
  }
  const off = { ...form, encrypt: false, name: "" };
  const fill = form.name.trim();
  if (form.kind === "wifi") return { ...off, ssid: identity || fill };
  if (form.kind === "bank") return { ...off, customerId: identity || fill };
  if (form.kind === "server") {
    const host = form.host.trim();
    const path =
      host && lastSegment(form.path) !== host
        ? joinPath(form.path, host)
        : form.path;
    return { ...off, path, login: identity || fill };
  }
  return { ...off, login: identity || fill };
}

/** The type named in the route; a missing or unknown one means a login. */
function kindOfParam(type: string | undefined): EntryKind {
  return ENTRY_TYPES.find((item) => item.kind === type)?.kind ?? "login";
}

/** Whether the form has what its type needs to be saved. */
function isComplete(form: Form): boolean {
  // The last path part is needed, without a slash.
  const last = segmentOf(form);
  if (last.trim() === "" || last.includes("/")) return false;
  switch (form.kind) {
    case "wifi":
      return (
        (!form.encrypt || form.ssid.trim() !== "") &&
        (form.security === "Open" || form.password !== "")
      );
    case "card":
      return cardDigits(form.number) !== "" && form.expiry.trim() !== "";
    case "bank":
      return form.account.trim() !== "";
    case "note":
      return form.noteText.trim() !== "";
    case "server":
      return !form.encrypt || form.host.trim() !== "";
    case "api":
      return form.keyName.trim() !== "" || form.password !== "";
    case "id":
      return form.password.trim() !== "";
    default:
      // A login may be saved without a password: the first line is then empty.
      return true;
  }
}

function isOtpLink(text: string): boolean {
  if (!text.startsWith("otpauth://")) return false;
  try {
    totpNow(text);
    return true;
  } catch {
    return false;
  }
}

function formFromEntry(path: string, entry: EntryView): Form {
  const kind = entryKind(entry.fields, path, entry.otpUri);
  const extras =
    kind === "login" ? extraFields(entry) : untypedFields(entry.fields, kind);
  // A secure note is the stored text as it was written.
  const noteText = kind === "note" ? entry.raw.replace(/\s+$/, "") : "";
  const loginKey =
    ["login", "username", "user"].find(
      (key) => fieldValue(entry.fields, key) !== undefined,
    ) ?? "username";
  const filled = (key: string) =>
    (fieldValue(entry.fields, key) ?? "").trim() !== "";
  const segments = path.split("/").filter(Boolean).length;
  // The switch starts as the entry is stored. A single-segment name has no
  // room for a username in it, so it stays a name, and so does a suggested
  // name such as "login", which says nothing about the account.
  const encrypt =
    kind === "login"
      ? entry.login !== undefined ||
        segments < 2 ||
        isDefaultLoginName(lastSegment(path))
      : kind === "wifi"
        ? fieldValue(entry.fields, "ssid") !== undefined
        : kind === "bank"
          ? filled("customer id") || segments < 2
          : kind === "server"
            ? filled("host") || segments < 2
            : true;
  const identity = hasSwitch(kind) && !encrypt;
  const parent = parentPath(path);
  const tail = lastSegment(path);
  return {
    ...EMPTY,
    kind,
    encrypt,
    loginKey,
    path: parent,
    name: identity ? "" : tail,
    // Other types keep any login and url fields as ordinary extra fields.
    login:
      kind === "login"
        ? identity
          ? tail
          : (entry.login ?? "")
        : kind === "server"
          ? identity
            ? tail
            : (fieldValue(entry.fields, "user") ?? "")
          : "",
    password: kind === "note" ? "" : entry.password,
    url:
      kind === "login"
        ? (entry.url ?? "")
        : kind === "api"
          ? (fieldValue(entry.fields, "url") ?? "")
          : "",
    otp: kind === "note" ? "" : (entry.otpUri ?? ""),
    notes: kind === "note" ? "" : entry.notes.join("\n"),
    noteText,
    account: fieldValue(entry.fields, "account") ?? "",
    ifsc: fieldValue(entry.fields, "ifsc") ?? "",
    customerId:
      kind === "bank" && identity
        ? tail
        : (fieldValue(entry.fields, "customer id") ?? ""),
    host: fieldValue(entry.fields, "host") ?? "",
    port: fieldValue(entry.fields, "port") ?? "",
    keyName: fieldValue(entry.fields, "key") ?? "",
    idDoc: fieldValue(entry.fields, "document") ?? "",
    issued: fieldValue(entry.fields, "issued") ?? "",
    extras: extras.map((field, id) => ({ id, ...field })),
    ssid:
      kind === "wifi" && identity
        ? tail
        : (fieldValue(entry.fields, "ssid") ?? ""),
    security: securityOf(fieldValue(entry.fields, "security")),
    number: fieldValue(entry.fields, "number") ?? "",
    expiry: fieldValue(entry.fields, "expiry") ?? "",
    holder: fieldValue(entry.fields, "name") ?? "",
    cvv: fieldValue(entry.fields, "cvv") ?? "",
  };
}

/** Only the pairs that have a value, so no empty `key: ` lines are written. */
function pairs(
  items: [key: string, value: string][],
): { key: string; value: string }[] {
  return items
    .map(([key, value]) => ({ key, value: value.trim() }))
    .filter((item) => item.value !== "");
}

export function entryFromForm(form: Form): EntryView {
  const text = (value: string) => {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  };
  const extras = form.extras
    .filter((field) => field.key.trim())
    .map((field) => ({ key: field.key.trim(), value: field.value }));
  let typed: { key: string; value: string }[] = [];
  if (form.kind === "wifi") {
    typed = [
      ...(form.encrypt ? [{ key: "ssid", value: form.ssid.trim() }] : []),
      { key: "security", value: form.security },
    ];
  } else if (form.kind === "card") {
    typed = [
      { key: "number", value: cardDigits(form.number) },
      { key: "expiry", value: form.expiry.trim() },
      ...(form.holder.trim()
        ? [{ key: "name", value: form.holder.trim() }]
        : []),
      ...(form.cvv ? [{ key: "cvv", value: form.cvv }] : []),
    ];
  } else if (form.kind === "bank") {
    typed = pairs([
      ["account", form.account],
      ["ifsc", form.ifsc],
      ["customer id", form.encrypt ? form.customerId : ""],
    ]);
  } else if (form.kind === "server") {
    typed = pairs([
      ["host", form.encrypt ? form.host : ""],
      ["port", form.port],
      ["user", form.encrypt ? form.login : ""],
    ]);
  } else if (form.kind === "api") {
    typed = pairs([
      ["key", form.keyName],
      ["url", form.url],
    ]);
  } else if (form.kind === "id") {
    typed = pairs([
      ["document", form.idDoc],
      ["name", form.holder],
      ["issued", form.issued],
      ["expiry", form.expiry],
    ]);
  } else if (form.kind === "note") {
    // The note is the whole text: its first line is the first line of the entry.
    const lines = form.noteText.replace(/\s+$/, "").split("\n");
    return {
      password: lines[0] ?? "",
      login: undefined,
      url: undefined,
      otpUri: undefined,
      fields: [],
      notes: lines.slice(1),
      raw: "",
    };
  }
  const login = form.kind === "login";
  // The username is written as an ordinary field so its original key is kept.
  const loginFields = login
    ? pairs([
        [form.loginKey, form.encrypt ? form.login : ""],
        ["url", form.url],
      ])
    : [];
  return {
    password: form.password,
    login: undefined,
    url: undefined,
    otpUri: text(form.otp),
    fields: [...loginFields, ...typed, ...extras],
    notes: form.notes.trim() ? form.notes.trim().split("\n") : [],
    raw: "",
  };
}

/** The paths on disk; the background save runs before any list has been loaded. */
export function storedPaths(): string[] {
  try {
    return listEntries(appPaths.store);
  } catch {
    return [];
  }
}

/**
 * The New entry form for a login typed into another app. With a username the path is the site
 * (or app name) and the username is the file name; without one the site is the file name. With
 * Encrypt usernames on the path is the site, the file name is a plain one and the username is
 * inside.
 */
export function formFromSave(request: SaveLoginRequest): Form {
  const site = normalizeEntryPath(request.path);
  const base: Form = {
    ...EMPTY,
    password: request.password,
    url: request.url,
    extras: request.appPackage
      ? [{ id: 0, key: "app", value: request.appPackage }]
      : [],
  };
  if (encryptNamesEnabled()) {
    return {
      ...base,
      path: site,
      login: request.username ?? "",
      encrypt: true,
      name: defaultName("login", site, storedPaths()),
    };
  }
  if (request.username) {
    return { ...base, path: site, login: request.username };
  }
  return { ...base, path: "", name: site, encrypt: true };
}

type EditorProps = {
  /** Path of the entry being edited, or null for a new entry. */
  original: string | null;
  initial: Form;
  /** The app a login saved from autofill is remembered for after saving. */
  rememberFor?: string | null;
  /** The form came from Save to Zarkey: leaving returns to the app that showed the prompt. */
  fromSave?: boolean;
  /** The form took the place of a finished save request: no entry screen is below it. */
  fromRequest?: boolean;
  /** Why the background save of this login failed, shown as the form opens. */
  saveError?: string;
};

function Editor({
  original,
  initial,
  rememberFor,
  fromSave,
  fromRequest,
  saveError,
}: EditorProps) {
  // The phone locking must not take away what is typed here.
  useEffect(() => holdPhoneLock(), []);
  const router = useRouter();
  const vault = useVault();
  const [form, setForm] = useState<Form>(initial);
  const [showPassword, setShowPassword] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>(
    saveError === "exists"
      ? "An entry with this name already exists"
      : undefined,
  );
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(
    saveError === "failed"
      ? "The entry could not be saved"
      : saveError === "hasLogin"
        ? "This site already has a login"
        : null,
  );
  const [generator, setGenerator] = useState(false);
  const [pathSheet, setPathSheet] = useState(false);
  const [fieldSheet, setFieldSheet] = useState(false);
  const [hiddenExtras, setHiddenExtras] = useState<number[]>([]);
  const [otpDetails, setOtpDetails] = useState(false);
  const [scanner, setScanner] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");
  const nextId = useRef(initial.extras.length);
  const baseline = useRef(JSON.stringify(initial));

  // Encrypt usernames: a new entry's Name is suggested, and follows the Path, until one is typed.
  const [suggestNames] = useState(
    () => original === null && encryptNamesEnabled(),
  );
  const [nameTyped, setNameTyped] = useState(false);
  const suggested =
    suggestNames && !nameTyped && hasSwitch(form.kind) && form.encrypt;
  /** The form as shown and saved; `form` holds only what was typed or prefilled. */
  const shown = suggested
    ? {
        ...form,
        name: defaultName(
          form.kind,
          form.path,
          vault.entries.map((entry) => entry.path),
        ),
      }
    : form;
  const { reload } = vault;
  // The form can open before the vault list was read (a link, or Save to Zarkey).
  useEffect(() => {
    if (suggestNames) reload();
  }, [suggestNames, reload]);

  const dirty = useMemo(
    () => JSON.stringify(form) !== baseline.current,
    [form],
  );
  // A suggested name alone is not a login: something has to be typed or prefilled.
  const untouched =
    suggested &&
    form.kind === "login" &&
    form.path === initial.path &&
    form.login.trim() === "" &&
    form.password === "";
  const canSave = isComplete(shown) && !untouched && !saving;
  const [showCvv, setShowCvv] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Leaves the form: back to the app that showed the save prompt (Zarkey shows the vault list
  // when it is opened again), otherwise one screen back, or the vault when there is none.
  const leave = useCallback(() => {
    if (fromSave) {
      if (router.canDismiss()) router.dismissAll();
      router.replace("/");
      moveTaskToBack();
    } else {
      goBack(router);
    }
  }, [fromSave, router]);

  const close = useCallback(() => {
    if (dirty) setDiscard(true);
    else leave();
  }, [dirty, leave]);

  // The system back gesture asks first when something changed.
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (!dirty) {
          if (!fromSave && !fromRequest) return false;
          leave();
          return true;
        }
        setDiscard(true);
        return true;
      },
    );
    return () => subscription.remove();
  }, [dirty, fromSave, fromRequest, leave]);

  const update = (patch: Partial<Form>) =>
    setForm((current) => ({ ...current, ...patch }));

  const onDelete = async () => {
    setConfirmDelete(false);
    if (original === null) return;
    if (await vault.remove(original)) {
      baseline.current = JSON.stringify(form);
      if (fromRequest) leave();
      else router.dismiss(2);
    } else {
      setMessage("The entry could not be deleted");
    }
  };

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    let result: SaveResult;
    try {
      result = await vault.save(entryFromForm(shown), pathOf(shown), original);
    } catch (error) {
      result = { ok: false, reason: "failed", message: describeError(error) };
    } finally {
      setSaving(false);
    }
    if (!result.ok) {
      if (result.reason === "exists") {
        setNameError("An entry with this name already exists");
      } else if (result.reason === "invalid") {
        setNameError("Enter a name");
      } else if (result.reason === "recipients") {
        setMessage("Not saved. That folder uses different keys.");
      } else {
        setMessage(result.message ?? "The entry could not be saved");
      }
      return;
    }
    // The list now holds this entry: keep the saved name on screen instead of the next one.
    setForm(shown);
    setNameTyped(true);
    // Leave the form without the discard prompt.
    baseline.current = JSON.stringify(shown);
    // A login saved from another app: remember the app with its signing certificate, as Search
    // Zarkey does (the `app:` line was saved with the entry).
    if (rememberFor && original === null) {
      try {
        await indexRemember(result.path, rememberFor);
      } catch {
        // The entry is saved; the index catches up the next time it is read.
      }
    }
    if (fromRequest || (original === null && fromSave)) {
      leave();
    } else if (original === null) {
      // No read after a save: back to the list (the save already reloaded it).
      if (router.canGoBack()) router.back();
      else router.replace("/");
    } else if (original !== result.path) {
      router.dismiss(2);
      router.push({ pathname: "/entry", params: { path: result.path } });
    } else {
      router.back();
    }
  };

  const addField = () => {
    const key = newKey.trim();
    if (!key) return;
    nextId.current += 1;
    update({
      extras: [...form.extras, { id: nextId.current, key, value: newValue }],
    });
    setNewKey("");
    setNewValue("");
    setFieldSheet(false);
  };

  const acceptOtp = (text: string): boolean => {
    const link = text.trim();
    if (!isOtpLink(link)) return false;
    update({ otp: link });
    setScanner(false);
    return true;
  };

  const pasteOtp = async () => {
    if (!acceptOtp(await pasteText())) {
      setMessage("No one-time code link on the clipboard");
    }
  };

  const passwordField = (label: string, generate: boolean) => (
    <TextField
      label={label}
      value={form.password}
      mono={showPassword}
      secureTextEntry={!showPassword}
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={(password) => update({ password })}
      trailing={[
        ...(generate
          ? [
              {
                icon: "dice" as const,
                label: "Generate password",
                onPress: () => setGenerator(true),
              },
            ]
          : []),
        {
          icon: showPassword ? ("eye-off" as const) : ("eye" as const),
          label: `${showPassword ? "Hide" : "Show"} ${label.toLowerCase()}`,
          onPress: () => setShowPassword((current) => !current),
        },
      ]}
    />
  );

  const text = (
    label: string,
    key: "account" | "ifsc" | "customerId" | "host" | "port" | "keyName",
    extra: { mono?: boolean; keyboardType?: "number-pad" } = {},
  ) => (
    <TextField
      label={label}
      value={form[key]}
      mono={extra.mono ?? true}
      keyboardType={extra.keyboardType}
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={(value) => update({ [key]: value })}
    />
  );

  const plain = (
    label: string,
    key: "login" | "holder" | "issued" | "expiry",
  ) => (
    <TextField
      label={label}
      value={form[key]}
      autoCapitalize="none"
      autoCorrect={false}
      onChangeText={(value) => update({ [key]: value })}
    />
  );

  const newKinds =
    form.kind !== "login" && form.kind !== "wifi" && form.kind !== "card";

  const switchTitle =
    form.kind === "login" || form.kind === "server"
      ? "Encrypt username"
      : form.kind === "wifi"
        ? "Encrypt network name"
        : form.kind === "bank"
          ? "Encrypt customer ID"
          : null;
  const nameShown = !hasSwitch(form.kind) || form.encrypt;
  const slashError = segmentOf(shown).includes("/")
    ? "Cannot contain a slash"
    : undefined;
  // Path is typed first when it still needs its last folder; otherwise the name field is.
  const pathFirst =
    original === null &&
    (initial.path.trim() === "" || initial.path.endsWith("/"));
  const nameFocus = original === null && !pathFirst;
  const folders = useMemo(() => folderList(vault.entries), [vault.entries]);
  /** A field that can be the last path part; only the one that is gets the save and slash errors. */
  const nameField = (
    label: string,
    key: "name" | "ssid" | "customerId" | "login",
    isLast: boolean,
  ) => (
    <TextField
      label={label}
      value={shown[key]}
      mono={key === "customerId"}
      // A suggested Name is already filled in: typing starts at the field it hides.
      autoFocus={
        nameFocus && (suggestNames && initial.encrypt ? key !== "name" : isLast)
      }
      keyboardType="visible-password"
      autoCapitalize="none"
      autoCorrect={false}
      error={isLast ? (nameError ?? slashError) : undefined}
      onChangeText={(value) => {
        update({ [key]: value });
        if (key === "name") setNameTyped(true);
        if (nameError) setNameError(undefined);
      }}
    />
  );

  return (
    <Screen bottom>
      <TopBar
        title={original === null ? typeInfo(form.kind).title : "Edit"}
        onClose={close}
      >
        <Button
          variant="filled"
          label="Save"
          disabled={!canSave}
          onPress={() => void save()}
        />
      </TopBar>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.form}
        >
          <TextField
            label="Path"
            value={form.path}
            autoFocus={pathFirst}
            keyboardType="visible-password"
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(path) => {
              update({ path });
              if (nameError) setNameError(undefined);
            }}
            trailing={{
              icon: "folder",
              label: "Choose a folder",
              onPress: () => setPathSheet(true),
            }}
          />
          {nameShown ? nameField("Name", "name", true) : null}
          {form.kind === "server" && form.encrypt ? text("Host", "host") : null}
          {form.kind === "wifi"
            ? nameField(
                form.encrypt ? "Network name" : "Name/Network name",
                "ssid",
                !nameShown,
              )
            : null}
          {form.kind === "bank"
            ? nameField(
                form.encrypt ? "Customer ID" : "Name/Customer ID",
                "customerId",
                !nameShown,
              )
            : null}
          {form.kind === "login" || form.kind === "server"
            ? nameField(
                form.encrypt ? "Username" : "Name/Username",
                "login",
                !nameShown,
              )
            : null}
          {switchTitle ? (
            <Group style={styles.switchGroup}>
              <SwitchRow
                icon="lock"
                title={switchTitle}
                value={form.encrypt}
                onValueChange={(on) => {
                  // A name nobody typed is not carried into the username or back.
                  const untyped = suggestNames && !nameTyped;
                  setForm((current) =>
                    switchMode(
                      untyped ? { ...current, name: "" } : current,
                      on,
                    ),
                  );
                  // Off drops a typed name when there is a username: suggest again after.
                  if (!on && identityOfForm(form).trim()) setNameTyped(false);
                  setNameError(undefined);
                }}
              />
            </Group>
          ) : null}
          {form.kind === "card" ? (
            <>
              <TextField
                label="Card number"
                value={form.number}
                mono
                keyboardType="number-pad"
                autoCorrect={false}
                onChangeText={(number) => update({ number })}
              />
              <TextField
                label="Expiry (MM/YY)"
                value={form.expiry}
                mono
                keyboardType="number-pad"
                autoCorrect={false}
                onChangeText={(expiry) =>
                  update({ expiry: formatExpiry(expiry) })
                }
              />
              <TextField
                label="Cardholder"
                value={form.holder}
                autoCapitalize="characters"
                autoCorrect={false}
                onChangeText={(holder) => update({ holder })}
              />
              <TextField
                label="CVV"
                value={form.cvv}
                mono={showCvv}
                secureTextEntry={!showCvv}
                keyboardType="number-pad"
                autoCorrect={false}
                onChangeText={(cvv) => update({ cvv })}
                trailing={{
                  icon: showCvv ? "eye-off" : "eye",
                  label: showCvv ? "Hide CVV" : "Show CVV",
                  onPress: () => setShowCvv((current) => !current),
                }}
              />
              <TextField
                label="PIN"
                value={form.password}
                mono={showPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(password) => update({ password })}
                trailing={{
                  icon: showPassword ? "eye-off" : "eye",
                  label: showPassword ? "Hide PIN" : "Show PIN",
                  onPress: () => setShowPassword((current) => !current),
                }}
              />
            </>
          ) : form.kind === "login" || form.kind === "wifi" ? (
            passwordField("Password", true)
          ) : null}
          {form.kind === "bank" ? (
            <>
              {text("Account number", "account", {
                keyboardType: "number-pad",
              })}
              {text("IFSC", "ifsc")}
              {passwordField("Netbanking password", true)}
            </>
          ) : null}
          {form.kind === "note" ? (
            <TextField
              label="Note"
              value={form.noteText}
              multiline
              onChangeText={(noteText) => update({ noteText })}
            />
          ) : null}
          {form.kind === "server" ? (
            <>
              {text("Port", "port", { keyboardType: "number-pad" })}
              {passwordField("Password", true)}
            </>
          ) : null}
          {form.kind === "api" ? (
            <>
              {text("Key", "keyName")}
              {passwordField("Secret", false)}
              <TextField
                label="URL"
                value={form.url}
                mono
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                onChangeText={(url) => update({ url })}
              />
            </>
          ) : null}
          {form.kind === "id" ? (
            <>
              <TextField
                label="Number"
                value={form.password}
                mono
                autoCapitalize="characters"
                autoCorrect={false}
                onChangeText={(password) => update({ password })}
              />
              {plain("Name on document", "holder")}
              {plain("Issued", "issued")}
              {plain("Expiry", "expiry")}
            </>
          ) : null}
          {form.kind === "wifi" ? (
            <Segmented
              options={[...SECURITY_OPTIONS]}
              selected={SECURITY_OPTIONS.indexOf(form.security)}
              marginTop={14}
              onSelect={(index) =>
                update({ security: securityOf(SECURITY_OPTIONS[index]) })
              }
            />
          ) : null}
          {form.kind === "login" ? (
            <TextField
              label="URL"
              value={form.url}
              mono
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              onChangeText={(url) => update({ url })}
            />
          ) : null}
          {form.kind !== "login" ? null : form.otp ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="One-time code details"
              onPress={() => setOtpDetails(true)}
            >
              <View pointerEvents="none">
                <TextField
                  label="One-time code"
                  value={form.otp}
                  mono
                  editable={false}
                  numberOfLines={1}
                  trailing={{
                    icon: "chevron",
                    label: "One-time code details",
                    onPress: () => setOtpDetails(true),
                  }}
                />
              </View>
            </Pressable>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="One-time code"
              onPress={() => setScanner(true)}
            >
              <View pointerEvents="none">
                <TextField
                  label="One-time code"
                  value=""
                  editable={false}
                  trailing={{
                    icon: "plus",
                    label: "Add one-time code",
                    onPress: () => setScanner(true),
                  }}
                />
              </View>
            </Pressable>
          )}
          {form.kind === "note" || form.kind === "id" ? null : (
            <TextField
              label={form.kind === "server" ? "Private key" : "Notes"}
              value={form.notes}
              multiline
              mono={form.kind === "server"}
              autoCapitalize={form.kind === "server" ? "none" : undefined}
              autoCorrect={form.kind === "server" ? false : undefined}
              onChangeText={(notes) => update({ notes })}
            />
          )}
          {form.extras.map((field) => {
            const label = fieldLabel(field.key);
            const several = isMultiline(field.value);
            const hidden = several && hiddenExtras.includes(field.id);
            const remove = {
              icon: "close" as const,
              label: `Remove ${label}`,
              onPress: () =>
                update({
                  extras: form.extras.filter((item) => item.id !== field.id),
                }),
            };
            const eye = {
              icon: hidden ? ("eye" as const) : ("eye-off" as const),
              label: `${hidden ? "Show" : "Hide"} ${label}`,
              onPress: () =>
                setHiddenExtras((current) =>
                  hidden
                    ? current.filter((id) => id !== field.id)
                    : [...current, field.id],
                ),
            };
            return (
              <TextField
                key={field.id}
                label={label}
                value={hidden ? "••••••••" : field.value}
                editable={!hidden}
                mono
                multiline={!hidden}
                grow
                autoCapitalize="none"
                autoCorrect={false}
                onChangeText={(value) =>
                  update({
                    extras: form.extras.map((item) =>
                      item.id === field.id ? { ...item, value } : item,
                    ),
                  })
                }
                trailing={several ? [eye, remove] : remove}
              />
            );
          })}
          {newKinds ? null : (
            <View style={styles.add}>
              <Button
                variant="tonal"
                icon="plus"
                label="Add field"
                onPress={() => setFieldSheet(true)}
              />
            </View>
          )}
          {original !== null && form.kind === "wifi" ? (
            <View style={styles.add}>
              <Button
                variant="danger-outlined"
                icon="trash"
                label="Delete entry"
                onPress={() => setConfirmDelete(true)}
              />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <PathSheet
        visible={pathSheet}
        onClose={() => setPathSheet(false)}
        value={form.path}
        folders={folders}
        onDone={(path) => {
          update({ path });
          setNameError(undefined);
        }}
      />

      <GeneratorSheet
        visible={generator}
        onClose={() => setGenerator(false)}
        onUse={(password) => {
          update({ password });
          setShowPassword(true);
        }}
      />

      <Sheet
        visible={fieldSheet}
        onClose={() => setFieldSheet(false)}
        title="Add field"
        actions={
          <>
            <Button
              variant="text"
              label="Cancel"
              onPress={() => setFieldSheet(false)}
            />
            <Button
              variant="filled"
              label="Add"
              disabled={!newKey.trim()}
              onPress={addField}
            />
          </>
        }
      >
        <TextField
          label="Field name"
          value={newKey}
          mono
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setNewKey}
        />
        <TextField
          label="Value"
          value={newValue}
          mono
          multiline
          grow
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setNewValue}
        />
      </Sheet>

      <OtpSheet
        visible={otpDetails}
        link={form.otp}
        onClose={() => setOtpDetails(false)}
        onDone={(otp) => {
          update({ otp });
          setOtpDetails(false);
        }}
        onRemove={() => {
          update({ otp: "" });
          setOtpDetails(false);
        }}
      />

      <QrScanner
        visible={scanner}
        onClose={() => setScanner(false)}
        onCode={(text) =>
          isOtpLink(text.trim()) ? () => void acceptOtp(text) : false
        }
        message={scanner ? message : null}
        onMessageDismiss={() => setMessage(null)}
        onPaste={() => void pasteOtp()}
        onManual={() => {
          setScanner(false);
          setOtpDetails(true);
        }}
      />

      <Dialog
        visible={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        icon="trash"
        title={`Delete ${form.ssid.trim() || lastSegment(pathOf(form))}?`}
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

      <Dialog
        visible={discard}
        onClose={() => setDiscard(false)}
        title="Discard changes?"
        actions={
          <>
            <Button
              variant="text"
              label="Keep editing"
              onPress={() => setDiscard(false)}
            />
            <Button
              variant="danger"
              label="Discard"
              onPress={() => {
                setDiscard(false);
                baseline.current = JSON.stringify(form);
                leave();
              }}
            />
          </>
        }
      />

      <Snackbar
        visible={message !== null && !scanner}
        text={message ?? ""}
        icon="alert"
        onDismiss={() => setMessage(null)}
      />
    </Screen>
  );
}

/** One screen back, or the vault when there is nothing to go back to. */
function goBack(router: ReturnType<typeof useRouter>) {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

function EditExisting({
  path,
  fromRequest,
}: {
  path: string;
  fromRequest: boolean;
}) {
  const router = useRouter();
  const vault = useVault();
  const [initial, setInitial] = useState<Form | null>(null);
  const [failed, setFailed] = useState(false);
  const { read } = vault;

  useEffect(() => {
    let active = true;
    read(path)
      .then((entry) => {
        if (active) setInitial(formFromEntry(path, entry));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [read, path]);

  if (failed) {
    return (
      <Screen>
        <TopBar onClose={() => goBack(router)} />
        <EmptyState title="This entry could not be opened" kind="key" />
      </Screen>
    );
  }
  if (!initial) {
    return (
      <Screen>
        <TopBar onClose={() => goBack(router)} />
      </Screen>
    );
  }
  return <Editor original={path} initial={initial} fromRequest={fromRequest} />;
}

/** Add or edit an entry (design 16). `path` in the route means edit. */
export function EditScreen() {
  const router = useRouter();
  const { path, type, doc, folder, autofill, saveError, from } =
    useLocalSearchParams<{
      from?: string;
      path?: string;
      type?: string;
      doc?: string;
      folder?: string;
      autofill?: string;
      saveError?: string;
    }>();
  // A login typed into another app waits in memory (see lib/pending-save); taken once.
  const [saved] = useState<SaveLoginRequest | null>(() =>
    autofill ? takePendingSave() : null,
  );
  const initial = useMemo(
    () =>
      saved
        ? formFromSave(saved)
        : newForm(kindOfParam(type), doc, folder, encryptNamesEnabled()),
    [saved, type, doc, folder],
  );
  if (saved) {
    return (
      <Editor
        original={null}
        initial={initial}
        rememberFor={saved.appPackage}
        fromSave
        saveError={saveError}
      />
    );
  }
  if (!path) return <Editor original={null} initial={initial} />;
  return (
    <UnlockGate onBack={() => goBack(router)}>
      <EditExisting path={path} fromRequest={from === "request"} />
    </UnlockGate>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  form: { paddingHorizontal: 16, paddingBottom: 32 },
  add: { marginTop: 14, alignItems: "flex-start" },
  switchGroup: { marginTop: 8 },
});
