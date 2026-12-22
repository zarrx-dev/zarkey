import { useRouter } from "expo-router";
import { OptionCard } from "../../components/option-card";
import { SetupFrame } from "./setup-frame";

/** Choose a store (design 03). */
export function StoreChoiceScreen() {
  const router = useRouter();
  return (
    <SetupFrame
      title="Choose a store"
      onBack={router.canGoBack() ? undefined : false}
    >
      <OptionCard
        icon="download"
        title="Clone a remote store"
        sub="From a git remote"
        position="first"
        onPress={() => router.push("/setup/remote?mode=clone")}
      />
      <OptionCard
        icon="plus"
        title="Create a new store"
        sub="Empty, ready for a remote"
        position="middle"
        onPress={() => router.push("/setup/phone-key?mode=new")}
      />
      <OptionCard
        icon="phone"
        title="Use a local store only"
        sub="On this phone, no git"
        position="last"
        onPress={() => router.push("/setup/phone-key?mode=local")}
      />
    </SetupFrame>
  );
}
