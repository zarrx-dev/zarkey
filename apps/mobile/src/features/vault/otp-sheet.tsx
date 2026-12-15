import { useEffect, useState } from "react";
import { Button } from "../../components/button";
import { Segmented } from "../../components/segmented";
import { Sheet } from "../../components/sheet";
import { TextField } from "../../components/text-field";
import { copySecret } from "../../lib/clipboard";
import {
  buildOtpUri,
  EMPTY_OTP,
  isValidOtpUri,
  normalizeSecret,
  type OtpParts,
  parseOtpUri,
} from "../../lib/otp-uri";

const DIGITS = [6, 8];
const PERIODS = [30, 60];
const ALGORITHMS = ["SHA1", "SHA256", "SHA512"];
/** Even space between the three option rows. */
const GAP = 14;

type OtpSheetProps = {
  visible: boolean;
  /** The current link, or an empty string for a new code. */
  link: string;
  onClose: () => void;
  /** Called with the link when Done is pressed. */
  onDone: (link: string) => void;
  /** Called when Remove code is pressed; only shown when a code exists. */
  onRemove: () => void;
};

/**
 * One-time code details: issuer, account, secret, digits, period, algorithm and the link.
 * The fields and the link stay in step in both directions.
 */
export function OtpSheet({
  visible,
  link: initialLink,
  onClose,
  onDone,
  onRemove,
}: OtpSheetProps) {
  const [parts, setParts] = useState<OtpParts>(EMPTY_OTP);
  const [link, setLink] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"secret" | "link" | null>(null);
  const exists = initialLink !== "";

  useEffect(() => {
    if (!visible) return;
    setParts(parseOtpUri(initialLink) ?? EMPTY_OTP);
    setLink(initialLink);
    setShowSecret(false);
    setCopiedKey(null);
  }, [visible, initialLink]);

  const change = (patch: Partial<OtpParts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    setLink(buildOtpUri(next));
  };

  const changeLink = (text: string) => {
    setLink(text);
    const next = parseOtpUri(text);
    if (next) setParts(next);
  };

  const copy = async (key: "secret" | "link", value: string) => {
    try {
      await copySecret(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      setCopiedKey(null);
    }
  };

  const valid = isValidOtpUri(link);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="One-time code"
      actions={
        <>
          {exists ? (
            <Button variant="text" label="Remove code" onPress={onRemove} />
          ) : null}
          <Button
            variant="filled"
            label="Done"
            disabled={!valid}
            onPress={() => onDone(link.trim())}
          />
        </>
      }
    >
      <TextField
        label="Issuer"
        value={parts.issuer}
        autoCorrect={false}
        onChangeText={(issuer) => change({ issuer })}
      />
      <TextField
        label="Account"
        value={parts.account}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(account) => change({ account })}
      />
      <TextField
        label="Secret"
        value={parts.secret}
        mono={showSecret}
        secureTextEntry={!showSecret}
        autoCapitalize="characters"
        autoCorrect={false}
        onChangeText={(secret) => change({ secret })}
        trailing={[
          {
            icon: copiedKey === "secret" ? "check" : "copy",
            label: "Copy secret",
            onPress: () => void copy("secret", normalizeSecret(parts.secret)),
          },
          {
            icon: showSecret ? "eye-off" : "eye",
            label: showSecret ? "Hide secret" : "Show secret",
            onPress: () => setShowSecret((current) => !current),
          },
        ]}
      />
      <Segmented
        marginTop={GAP}
        options={["6 digits", "8 digits"]}
        selected={DIGITS.indexOf(parts.digits)}
        onSelect={(index) => change({ digits: DIGITS[index] ?? 6 })}
      />
      <Segmented
        marginTop={GAP}
        options={["30 s", "60 s"]}
        selected={PERIODS.indexOf(parts.period)}
        onSelect={(index) => change({ period: PERIODS[index] ?? 30 })}
      />
      <Segmented
        marginTop={GAP}
        options={ALGORITHMS}
        selected={ALGORITHMS.indexOf(parts.algorithm)}
        onSelect={(index) => change({ algorithm: ALGORITHMS[index] ?? "SHA1" })}
      />
      <TextField
        label="Link"
        value={link}
        mono
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={changeLink}
        trailing={{
          icon: copiedKey === "link" ? "check" : "copy",
          label: "Copy link",
          onPress: () => void copy("link", link),
        }}
      />
    </Sheet>
  );
}
