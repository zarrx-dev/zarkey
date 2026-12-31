import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, Share } from "react-native";
import { Button } from "../../components/button";
import { CodeBlock } from "../../components/code-block";
import { Dialog } from "../../components/dialog";
import { Group } from "../../components/group";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { Snackbar } from "../../components/snackbar";
import { SwitchRow } from "../../components/switch-row";
import { type OtherKey, removeOtherKey } from "../../lib/other-keys";
import { useSession } from "../../lib/session";
import { unlockTexts } from "../../lib/unlock-method-logic";
import { useUnlockMethod } from "../../lib/use-unlock-method";
import { UnlockGate } from "../vault/unlock-gate";
import { groupFingerprint, shortDate, shortKeyId } from "./format";
import { type KeysInfo, loadKeysInfo } from "./keys-data";
import { Body, PageFrame } from "./page-frame";

/** Runs `onRun` once, when it first appears (after the unlock step let it through). */
function RunOnce({ onRun }: { onRun: () => void }) {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    onRun();
  }, [onRun]);
  return null;
}

export function KeysScreen() {
  const router = useRouter();
  const [info, setInfo] = useState<KeysInfo>({
    phone: null,
    others: [],
    recipients: [],
  });
  const session = useSession();
  const remembered = session.remembered === true;
  const method = useUnlockMethod();
  const texts = unlockTexts(method);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<OtherKey | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [unlocking, setUnlocking] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setInfo(loadKeysInfo());
    }, []),
  );

  const { phone, others, recipients } = info;
  const isRecipient = recipients.some((r) => r.isMe);

  const removeKey = () => {
    const key = openKey;
    setRemoveOpen(false);
    setOpenKey(null);
    if (!key) return;
    try {
      removeOtherKey(key.fingerprint);
      setMessage("Key removed");
    } catch {
      setMessage("Could not remove the key");
    }
    setInfo(loadKeysInfo());
  };

  const forget = async () => {
    setForgetOpen(false);
    try {
      await session.forgetPassphrase();
      setMessage("Passphrase forgotten");
    } catch {
      setMessage("Could not forget the passphrase");
    }
  };

  const remember = async () => {
    if (!session.unlocked) {
      // The passphrase is needed to store it behind the fingerprint: ask for it here.
      setUnlocking(true);
      return;
    }
    setMessage(
      (await session.rememberPassphrase())
        ? "Turned on"
        : "Could not turn it on",
    );
  };

  const rememberAfterUnlock = () => {
    setUnlocking(false);
    void session
      .rememberPassphrase()
      .then((ok) => setMessage(ok ? "Turned on" : "Could not turn it on"));
  };

  const sharePublicKey = () => {
    if (phone) void Share.share({ message: phone.publicKey });
  };

  return (
    <PageFrame
      title="Keys"
      actions={
        phone && recipients.length > 0 && !isRecipient ? (
          <Button
            variant="filled"
            icon="plus"
            label="Add this phone to the store"
            large
            full
            onPress={() => router.push("/setup/add-phone")}
          />
        ) : undefined
      }
      overlay={
        <>
          <Modal
            visible={unlocking}
            animationType="none"
            statusBarTranslucent
            navigationBarTranslucent
            onRequestClose={() => setUnlocking(false)}
          >
            {unlocking ? (
              // Turning it on remembers after the unlock: no tick box.
              <UnlockGate
                canRemember={false}
                onBack={() => setUnlocking(false)}
              >
                <RunOnce onRun={rememberAfterUnlock} />
              </UnlockGate>
            ) : null}
          </Modal>
          <Snackbar
            visible={message !== null}
            text={message ?? ""}
            onDismiss={() => setMessage(null)}
          />
          <Dialog
            visible={forgetOpen}
            onClose={() => setForgetOpen(false)}
            icon="lock"
            title="Forget the passphrase?"
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setForgetOpen(false)}
                />
                <Button
                  variant="danger"
                  label="Forget passphrase"
                  onPress={() => void forget()}
                />
              </>
            }
          />
          <Sheet
            visible={openKey !== null && !removeOpen}
            onClose={() => setOpenKey(null)}
            title={
              openKey ? groupFingerprint(shortKeyId(openKey.fingerprint)) : ""
            }
            sub={openKey?.userId || undefined}
            actions={
              <Button
                variant="danger-outlined"
                icon="trash"
                label="Remove from this phone"
                full
                onPress={() => setRemoveOpen(true)}
              />
            }
          >
            {openKey ? (
              <>
                <CodeBlock
                  label="Fingerprint"
                  text={groupFingerprint(openKey.fingerprint)}
                  fingerprint
                >
                  <Button
                    variant="text"
                    icon="share"
                    label="Share public key"
                    small
                    onPress={() =>
                      void Share.share({ message: openKey.publicKey })
                    }
                  />
                </CodeBlock>
                <Group>
                  <SettingRow
                    icon="clock"
                    title="Imported"
                    value={shortDate(openKey.importedAt)}
                    noChevron
                  />
                </Group>
              </>
            ) : null}
          </Sheet>
          <Dialog
            visible={removeOpen}
            onClose={() => setRemoveOpen(false)}
            icon="trash"
            title="Remove this key?"
            text={
              openKey
                ? `Entries encrypted only for ${groupFingerprint(shortKeyId(openKey.fingerprint))} will no longer open on this phone.`
                : undefined
            }
            actions={
              <>
                <Button
                  variant="text"
                  label="Cancel"
                  onPress={() => setRemoveOpen(false)}
                />
                <Button
                  variant="danger"
                  label="Remove key"
                  onPress={removeKey}
                />
              </>
            }
          />
        </>
      }
    >
      {phone ? (
        <>
          <SectionLabel text="This phone's key" />
          <Body>
            <CodeBlock
              label="Fingerprint"
              text={groupFingerprint(phone.fingerprint)}
              fingerprint
            >
              <Button
                variant="text"
                icon="share"
                label="Share public key"
                small
                onPress={sharePublicKey}
              />
            </CodeBlock>
            <Group>
              <SettingRow
                icon="clock"
                title="Created"
                value={phone.createdAt ? shortDate(phone.createdAt) : "-"}
                noChevron
              />
              {/* Stays while remembered, so it can be turned off. */}
              {method !== "none" || remembered ? (
                <SwitchRow
                  icon={texts.icon}
                  title={texts.unlock}
                  value={remembered}
                  onValueChange={(on) => {
                    if (on) void remember();
                    else setForgetOpen(true);
                  }}
                />
              ) : null}
              {session.keyProtected !== false ? (
                <SettingRow
                  icon="shield"
                  title="Change passphrase"
                  onPress={() => router.push("/settings/change-passphrase")}
                />
              ) : null}
              <SettingRow
                icon="download"
                title="Export key"
                onPress={() => router.push("/settings/export-key")}
              />
            </Group>
          </Body>
        </>
      ) : null}
      {phone ? (
        <>
          <SectionLabel text="Other keys" />
          <Body>
            <Group>
              {others.map((key) => (
                <SettingRow
                  key={key.fingerprint}
                  icon="key"
                  title={groupFingerprint(shortKeyId(key.fingerprint))}
                  value={key.userId || undefined}
                  onPress={() => setOpenKey(key)}
                />
              ))}
              <SettingRow
                icon="plus"
                title="Import a key"
                onPress={() =>
                  router.push("/setup/phone-key?start=import&other=1")
                }
              />
            </Group>
          </Body>
        </>
      ) : null}
      {recipients.length > 0 ? (
        <>
          <SectionLabel text="Store recipients" />
          <Body>
            <Group>
              {recipients.map((recipient) => (
                <SettingRow
                  key={recipient.id}
                  icon={recipient.isMe ? "phone" : "key"}
                  title={
                    recipient.isMe
                      ? (recipient.userId ?? "This phone")
                      : recipient.shortId
                  }
                  value={recipient.isMe ? recipient.shortId : recipient.userId}
                  mono={recipient.isMe}
                  badge={
                    recipient.isMe
                      ? "This phone"
                      : recipient.onThisPhone
                        ? "On this phone"
                        : undefined
                  }
                  badgeTone="green"
                  onPress={() =>
                    router.push({
                      pathname: "/settings/device",
                      params: { id: recipient.id },
                    })
                  }
                />
              ))}
            </Group>
            {isRecipient ? (
              <Group>
                <SettingRow
                  icon="camera"
                  title="Scan a new device"
                  onPress={() => router.push("/settings/scan-device")}
                />
              </Group>
            ) : null}
          </Body>
        </>
      ) : null}
    </PageFrame>
  );
}
