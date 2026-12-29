import { type ConfigPlugin, withAppBuildGradle } from "expo/config-plugins";

const MARKER = "// with-no-install-referrer";

// Only the runtime classpaths, so expo-application still compiles against it.
const BLOCK = `${MARKER}
configurations.configureEach {
    if (name.endsWith("RuntimeClasspath")) {
        exclude group: "com.android.installreferrer", module: "installreferrer"
    }
}
`;

// Keeps Google's closed Install Referrer library, and the permission it declares,
// out of the app. expo-application brings it in for a function the app never calls.
const withNoInstallReferrer: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") {
      throw new Error("with-no-install-referrer needs a Groovy build.gradle");
    }
    if (!mod.modResults.contents.includes(MARKER)) {
      mod.modResults.contents = `${mod.modResults.contents}\n${BLOCK}`;
    }
    return mod;
  });

export default withNoInstallReferrer;
