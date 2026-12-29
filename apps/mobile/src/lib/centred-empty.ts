type CentredEmptyInput = {
  windowHeight: number;
  /** The list area, in window coordinates. */
  top: number;
  height: number;
  /** Top of the open keyboard; left out when it is closed. */
  keyboardTop?: number;
  /** Height of the message, 0 until it is known. */
  messageHeight: number;
};

/**
 * Bottom padding that puts the empty message of a list in the middle of the
 * window, or in the middle of what the keyboard leaves visible when that is higher.
 */
export function centredEmptyPadding({
  windowHeight,
  top,
  height,
  keyboardTop = windowHeight,
  messageHeight,
}: CentredEmptyInput): number {
  const bottom = top + height;
  const visibleBottom = Math.min(bottom, keyboardTop);
  const covered = Math.max(0, bottom - visibleBottom);
  const below = windowHeight - visibleBottom;
  // Never more than the message leaves free, so it is not squeezed into a scroll.
  const room = Math.max(0, visibleBottom - top - messageHeight);
  return covered + Math.min(Math.max(0, top - below), room);
}
