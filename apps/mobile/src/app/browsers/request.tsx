import { useLocalSearchParams } from "expo-router";
import { RequestScreen } from "../../features/browsers/request-screen";

/** Keyed by the request, so one request never starts with another's state. */
export default function RequestRoute() {
  const { q } = useLocalSearchParams<{ q: string }>();
  return <RequestScreen key={q} />;
}
