import { Stack } from "expo-router";
import { ImportProvider } from "../../features/import/import-flow";
import { useTheme } from "../../theme";

export default function ImportLayout() {
  const { colors } = useTheme();
  return (
    <ImportProvider>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.surface },
        }}
      >
        <Stack.Screen name="progress" options={{ gestureEnabled: false }} />
        <Stack.Screen name="done" options={{ gestureEnabled: false }} />
      </Stack>
    </ImportProvider>
  );
}
