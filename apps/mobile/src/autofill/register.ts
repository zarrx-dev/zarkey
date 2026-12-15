import { AppRegistry } from "react-native";
import { AutofillRoot } from "./autofill-root";

/**
 * Must equal AutofillContract.COMPONENT_NAME in the keystore module. The autofill activity renders
 * this root instead of the expo-router app, so its screens have their own session and the router's
 * single navigation state is left alone.
 */
export const AUTOFILL_COMPONENT = "zarkey-autofill";

AppRegistry.registerComponent(AUTOFILL_COMPONENT, () => AutofillRoot);
