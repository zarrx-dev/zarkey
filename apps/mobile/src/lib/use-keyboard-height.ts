import { useEffect, useState } from "react";
import { Keyboard } from "react-native";

/**
 * Height of the open keyboard, 0 when closed. Edge-to-edge Modals are not resized
 * by the system, so what sits in one keeps clear of the keyboard itself.
 */
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", (e) =>
      setHeight(e.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}
