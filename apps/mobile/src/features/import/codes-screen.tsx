import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { Button } from "../../components/button";
import { ChoiceRow } from "../../components/choice-row";
import { Group } from "../../components/group";
import { ListRow } from "../../components/list-row";
import { SectionLabel } from "../../components/section-label";
import { SettingRow } from "../../components/setting-row";
import { Sheet } from "../../components/sheet";
import { Snackbar } from "../../components/snackbar";
import { describeEntry } from "../../lib/entry-path";
import { Body, PageFrame } from "../settings/page-frame";
import { type ChooseRow, useImport } from "./import-flow";
import { countText } from "./labels";

/** Review codes: where each code goes, and the picks for the unsure ones (design 2026-12-19-02). */
export function CodesScreen() {
  const router = useRouter();
  const flow = useImport();
  const [open, setOpen] = useState<ChooseRow | null>(null);
  const [failed, setFailed] = useState(false);
  const { matching } = flow;
  if (!matching) return <Redirect href="/import/authenticator" />;

  const start = () => {
    if (flow.buildCodesSession()) router.push("/import/preview");
    else setFailed(true);
  };

  return (
    <PageFrame
      title="Review codes"
      onBack={() => router.back()}
      actions={
        <Button
          variant="filled"
          label={`Import ${countText(matching.total, "code", "codes")}`}
          large
          full
          onPress={start}
        />
      }
      overlay={
        <>
          <Snackbar
            visible={failed}
            text="The codes could not be prepared"
            icon="alert"
            onDismiss={() => setFailed(false)}
          />
          {open ? (
            <PickSheet
              row={open}
              current={matching.picks.get(open.index)}
              onClose={() => setOpen(null)}
              onPick={(entry) => {
                flow.pickTarget(open.index, entry);
                setOpen(null);
              }}
            />
          ) : null}
        </>
      }
    >
      <Body>
        <Group>
          <SettingRow
            icon="link"
            title="Attached to a login"
            trail={String(matching.attached)}
            noChevron
          />
          <SettingRow
            icon="plus"
            title="New codes-only entries"
            trail={String(matching.fresh)}
            noChevron
          />
        </Group>
        {matching.rows.length > 0 ? (
          <>
            <SectionLabel text="Choose" />
            <Group>
              {matching.rows.map((row) => {
                const pick = matching.picks.get(row.index);
                const note =
                  pick === undefined
                    ? countText(row.candidates.length, "login", "logins")
                    : pick === null
                      ? "Separate"
                      : "Attached";
                const name = row.issuer || row.account;
                return (
                  <ListRow
                    key={row.index}
                    title={name}
                    sub={row.issuer ? row.account : undefined}
                    letters={describeEntry(name).letters}
                    note={note}
                    onPress={() => setOpen(row)}
                  />
                );
              })}
            </Group>
          </>
        ) : null}
      </Body>
    </PageFrame>
  );
}

type PickSheetProps = {
  row: ChooseRow;
  /** The earlier pick: a login, `null` for a separate entry, undefined for none. */
  current: string | null | undefined;
  onClose: () => void;
  onPick: (entry: string | null) => void;
};

/** The logins a code could go to, and a separate entry. */
function PickSheet({ row, current, onClose, onPick }: PickSheetProps) {
  const [selected, setSelected] = useState<string | null | undefined>(
    current === undefined ? row.candidates[0] : current,
  );
  return (
    <Sheet
      visible
      onClose={onClose}
      title={row.issuer || row.account}
      sub={row.issuer ? row.account : undefined}
      actions={
        <Button
          variant="filled"
          label={selected === null ? "Keep separate" : "Attach"}
          disabled={selected === undefined}
          onPress={() => onPick(selected ?? null)}
        />
      }
    >
      {row.candidates.map((path) => (
        <ChoiceRow
          key={path}
          plain
          label={path}
          sub={describeEntry(path).name || undefined}
          selected={selected === path}
          onPress={() => setSelected(path)}
        />
      ))}
      <ChoiceRow
        plain
        label="Separate entry"
        sub="Codes only"
        selected={selected === null}
        onPress={() => setSelected(null)}
      />
    </Sheet>
  );
}
