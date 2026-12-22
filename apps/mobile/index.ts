// Must stay first: gives the shared protocol package crypto.getRandomValues.
import "react-native-get-random-values";
// Repairs an interrupted store replacement or key save, before anything looks for them.
import "./src/lib/recover-store";
// Defines the notification-action task; headless runs need it loaded at start.
import "./src/lib/push";
// The expo-router app ("main"), then the separate root the autofill activity renders.
import "expo-router/entry";
import "./src/autofill/register";
