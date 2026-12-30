import { Redirect, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackHandler, StyleSheet, View } from "react-native";
import { Breadcrumb } from "../../components/breadcrumb";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { IconButton } from "../../components/icon-button";
import { SlideIn } from "../../components/motion";
import { Screen } from "../../components/screen";
import { TopBar } from "../../components/top-bar";
import { useBlockAutoOpen } from "../../lib/auto-open-guard";
import { moveList } from "../../lib/move-list";
import { moveMessage, planMove } from "../../lib/move-plan";
import { storeRecipientCheck } from "../../lib/recipients-store";
import { useVault } from "../../lib/vault";
import { buildFolder } from "../../lib/vault-list";
import { setArrival } from "./arrival";
import { FolderNameDialog } from "./folder-name-dialog";
import { getMoveDraft, setMoveDraft } from "./move-draft";
import { setMoveNotice } from "./move-notice";
import { ListTop, useOpenEntry, VaultItems } from "./vault-list";

/** Picks the folder to move into, one folder at a time. */
export function MoveScreen() {
  const router = useRouter();
  const vault = useVault();
  const [draft] = useState(getMoveDraft);
  const [{ folder, direction }, setPlace] = useState<{
    folder: string;
    /** How the folder on the screen was reached. */
    direction: "forward" | "back" | "none";
  }>({ folder: draft?.base ?? "", direction: "none" });
  const setFolder = useCallback((next: string) => {
    setPlace((now) => {
      if (next === now.folder) return now;
      const deeper = now.folder === "" || next.startsWith(`${now.folder}/`);
      return { folder: next, direction: deeper ? "forward" : "back" };
    });
  }, []);
  const [naming, setNaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const moving = useRef(false);
  const openEntry = useOpenEntry();
  useBlockAutoOpen();

  useEffect(() => () => setMoveDraft(null), []);

  const close = useCallback(() => {
    if (moving.current) return;
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }, [router]);

  // Restarted on this route: there is nothing to move.
  useEffect(() => {
    if (!draft) close();
  }, [draft, close]);

  const up = useCallback(() => {
    if (moving.current) return;
    if (folder) {
      setFolder(folder.slice(0, Math.max(folder.lastIndexOf("/"), 0)));
    } else {
      close();
    }
  }, [folder, close, setFolder]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          up();
          return true;
        },
      );
      return () => subscription.remove();
    }, [up]),
  );

  const paths = useMemo(
    () => vault.entries.map((entry) => entry.path),
    [vault.entries],
  );

  const items = useMemo(
    () =>
      moveList(
        buildFolder(
          vault.entries,
          folder.split("/").filter(Boolean),
          vault.localFolders,
        ),
        draft?.items ?? [],
      ),
    [vault.entries, vault.localFolders, folder, draft],
  );

  const plan = useMemo(
    () =>
      planMove(draft?.items ?? [], folder, paths, {
        base: draft?.base,
        localFolders: vault.localFolders,
        sameRecipients: storeRecipientCheck(),
      }),
    [draft, folder, paths, vault.localFolders],
  );

  if (vault.loaded && !vault.hasStore) return <Redirect href="/setup" />;
  if (!draft) return <Screen>{null}</Screen>;

  const count = draft.items.length;
  const otherKeys = plan.skipped.filter(
    (item) => item.reason === "recipients",
  ).length;

  const run = async () => {
    if (moving.current) return;
    moving.current = true;
    setBusy(true);
    const { results, record } = await vault.move(plan.items);
    const moved = results.filter(Boolean).length;
    const skipped = plan.skipped.length + (results.length - moved);
    const clash = plan.skipped.find((item) => item.reason === "exists");
    setMoveNotice({
      text: moveMessage(
        moved,
        folder,
        skipped,
        clash?.target ?? null,
        otherKeys,
      ),
      alert: skipped > 0,
      undo: moved > 0 ? { record, from: draft.base, to: folder } : undefined,
    });
    draft.onMoved();
    if (moved > 0) {
      const landed = plan.items.flatMap((item, i) =>
        results[i] ? (item.folder?.to ?? item.moves[0]?.to ?? []) : [],
      );
      setArrival("land", folder, landed);
    }
    if (moved === 0 || folder === draft.base) router.back();
    else if (!folder) router.dismissTo("/");
    else {
      router.replace({ pathname: "/vault/folder", params: { path: folder } });
    }
  };

  return (
    <Screen bottom>
      <TopBar
        title={count === 1 ? "Move 1 item" : `Move ${count} items`}
        onBack={folder ? up : undefined}
        onClose={folder ? undefined : close}
      >
        <IconButton
          icon="folder-plus"
          label="New folder"
          disabled={busy}
          onPress={() => setNaming(true)}
        />
        {folder ? (
          <IconButton icon="close" label="Cancel" onPress={close} />
        ) : null}
      </TopBar>
      {/* New per folder: each list starts at its top and slides in. */}
      <SlideIn key={folder} direction={direction}>
        <Breadcrumb path={folder} onPress={busy ? undefined : setFolder} />
        <ListTop />
        <VaultItems
          items={items}
          onOpen={openEntry}
          onOpenFolder={busy ? undefined : setFolder}
          dimEntries
          empty={<EmptyState title="Empty folder" kind="vault" />}
        />
      </SlideIn>
      <View style={styles.foot}>
        <Button
          variant="filled"
          label="Move here"
          large
          full
          // Pressable when only the keys stand in the way, to say so.
          disabled={busy || (plan.items.length === 0 && otherKeys === 0)}
          onPress={() => void run()}
        />
      </View>
      <FolderNameDialog
        visible={naming}
        parent={folder}
        onClose={() => setNaming(false)}
        onCreated={setFolder}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  foot: { paddingHorizontal: 16, paddingVertical: 12 },
});
