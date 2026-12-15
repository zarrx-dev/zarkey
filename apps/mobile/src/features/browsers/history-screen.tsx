import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Group } from "../../components/group";
import { SettingRow } from "../../components/setting-row";
import { listBrowserHistory } from "../../lib/browser-history";
import type { HistoryEntry } from "../../lib/browser-history-logic";
import { historyTimeText } from "../../lib/last-used-time";
import { Body, PageFrame } from "../settings/page-frame";

/** Ended timed pairings, newest first. */
export function HistoryScreen() {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);

  useFocusEffect(
    useCallback(() => {
      setEntries(listBrowserHistory());
    }, []),
  );

  return (
    <PageFrame title="History">
      <Body>
        <Group>
          {entries.map((e) => (
            <SettingRow
              key={`${e.rid}-${e.endedAt}`}
              icon="laptop"
              title={e.name}
              value={`Paired ${historyTimeText(e.pairedAt)} · Ended ${historyTimeText(e.endedAt)}`}
              detail={e.sites.length > 0 ? e.sites.join(", ") : undefined}
              noChevron
            />
          ))}
        </Group>
      </Body>
    </PageFrame>
  );
}
