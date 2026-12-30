/** Scanning is Android only for now (see permission.android.ts): the camera is never granted. */
export function useCameraPermission(): readonly [
  granted: boolean | null,
  request: () => Promise<void>,
] {
  return [false, async () => {}];
}
