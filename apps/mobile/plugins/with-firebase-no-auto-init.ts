import {
  AndroidConfig,
  type ConfigPlugin,
  withAndroidManifest,
} from "expo/config-plugins";

const AUTO_INIT_KEY = "firebase_messaging_auto_init_enabled";

// Stops Firebase Cloud Messaging from creating a token at app start. The app asks
// for the token itself, after a browser is paired and notifications are allowed.
const withFirebaseNoAutoInit: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(
      mod.modResults,
    );
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      application,
      AUTO_INIT_KEY,
      "false",
    );
    return mod;
  });

export default withFirebaseNoAutoInit;
