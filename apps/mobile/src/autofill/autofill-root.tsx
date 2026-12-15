import {
  RobotoMono_400Regular,
  RobotoMono_500Medium,
  RobotoMono_600SemiBold,
} from "@expo-google-fonts/roboto-mono";
import { useFonts } from "expo-font";
import { AppProviders } from "../lib/app-providers";
import { fontFamilies } from "../theme";
import { AutofillFlow } from "./autofill-flow";

/** Root component of the autofill activity, registered beside the expo-router root. */
export function AutofillRoot() {
  const [loaded, error] = useFonts({
    [fontFamilies.mono400]: RobotoMono_400Regular,
    [fontFamilies.mono500]: RobotoMono_500Medium,
    [fontFamilies.mono600]: RobotoMono_600SemiBold,
  });
  if (!loaded && error === null) return null;
  return (
    <AppProviders>
      <AutofillFlow />
    </AppProviders>
  );
}
