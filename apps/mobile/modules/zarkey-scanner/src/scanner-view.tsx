import { requireNativeView } from "expo";
import { type ComponentType, createElement } from "react";
import { Platform, type StyleProp, type ViewStyle } from "react-native";

type NativeProps = {
  style?: StyleProp<ViewStyle>;
  onCode: (event: { nativeEvent: { text: string } }) => void;
};

const NativeScanner: ComponentType<NativeProps> | null =
  Platform.OS === "android"
    ? requireNativeView<NativeProps>("ZarkeyScanner")
    : null;

export type ScannerViewProps = {
  style?: StyleProp<ViewStyle>;
  /** The text of a QR code in view; the same text again about once a second. */
  onCode: (text: string) => void;
};

/** Back camera preview that reads QR codes. Renders nothing outside Android. */
export function ScannerView({ style, onCode }: ScannerViewProps) {
  if (!NativeScanner) return null;
  return createElement(NativeScanner, {
    style,
    onCode: (event) => onCode(event.nativeEvent.text),
  });
}
