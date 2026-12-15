import { listEntries } from "@zarkey/native";
import { useRouter } from "expo-router";
import { useMemo } from "react";
import { Group } from "../../components/group";
import type { IconName } from "../../components/icon";
import { SettingRow } from "../../components/setting-row";
import { appPaths } from "../../lib/paths";
import { Body, PageFrame } from "./page-frame";

type ReviewItem = {
  path: string;
  title: string;
  value?: string;
  icon: IconName;
  rank: number;
};

const bankWords = /bank|card|upi|pay|finance|invest|insurance|tax/i;
const rootWords = /root|admin|aws|azure|cloud|domain|registrar/i;
const mailWords = /mail|google|apple|microsoft/i;

function rank(path: string): number {
  if (bankWords.test(path)) return 0;
  if (rootWords.test(path)) return 1;
  if (mailWords.test(path)) return 2;
  return 3;
}

function iconFor(path: string): IconName {
  if (bankWords.test(path)) return "card";
  if (/wifi/i.test(path)) return "wifi";
  return "globe";
}

function toItem(entry: string): ReviewItem {
  const path = entry.replace(/\.gpg$/, "");
  const parts = path.split("/");
  const last = parts[parts.length - 1] ?? path;
  const parent = parts.length > 1 ? parts[parts.length - 2] : undefined;
  return {
    path,
    title: parent ?? last,
    value: parent ? last : undefined,
    icon: iconFor(path),
    rank: rank(path),
  };
}

/** Every entry the removed device could read, banking and root accounts first. */
export function ReviewScreen() {
  const router = useRouter();
  const items = useMemo(() => {
    try {
      return listEntries(appPaths.store)
        .map(toItem)
        .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path));
    } catch {
      return [];
    }
  }, []);

  return (
    <PageFrame title="Review passwords">
      <Body>
        <Group>
          {items.map((item) => (
            <SettingRow
              key={item.path}
              icon={item.icon}
              title={item.title}
              value={item.value}
              action="Change"
              onAction={() =>
                router.push({
                  pathname: "/entry/edit",
                  params: { path: item.path },
                })
              }
            />
          ))}
        </Group>
      </Body>
    </PageFrame>
  );
}
