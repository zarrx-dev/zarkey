// The app takes no external links. Every system-delivered URL (a web page,
// another app) lands on the home screen instead of opening an inner route.
// Notification taps and launch requests do not come through here.
export function redirectSystemPath(_event: {
  path: string;
  initial: boolean;
}): string {
  return "/";
}
