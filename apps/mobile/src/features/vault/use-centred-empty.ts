import {
  type ComponentRef,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  Dimensions,
  Keyboard,
  type LayoutChangeEvent,
  type View,
} from "react-native";
import { centredEmptyPadding } from "../../lib/centred-empty";

/**
 * Keeps the empty message of a list in the middle of the window. Does nothing
 * while the list has rows.
 */
export function useCentredEmpty(isEmpty: boolean) {
  const listRef = useRef<ComponentRef<typeof View>>(null);
  const messageHeight = useRef(0);
  const [padding, setPadding] = useState(0);

  const measure = useCallback(() => {
    // Answers at once, so the padding is in place before the first frame.
    listRef.current?.measureInWindow((_x, top, _width, height) => {
      if (height === 0) return;
      setPadding(
        centredEmptyPadding({
          windowHeight: Dimensions.get("window").height,
          top,
          height,
          keyboardTop: Keyboard.metrics()?.screenY,
          messageHeight: messageHeight.current,
        }),
      );
    });
  }, []);

  useLayoutEffect(() => {
    if (!isEmpty) return;
    measure();
    // The keyboard covers the list without resizing it.
    const show = Keyboard.addListener("keyboardDidShow", measure);
    const hide = Keyboard.addListener("keyboardDidHide", measure);
    return () => {
      show.remove();
      hide.remove();
    };
  }, [isEmpty, measure]);

  const onMessageLayout = useCallback(
    (event: LayoutChangeEvent) => {
      messageHeight.current = event.nativeEvent.layout.height;
      measure();
    },
    [measure],
  );

  return {
    listRef,
    onListLayout: isEmpty ? measure : undefined,
    onMessageLayout,
    padding,
  };
}
