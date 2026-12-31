// The "Show in login boxes" switch and the "Hidden on" list.

import { hostList, siteSwitch } from "./site-settings.ts";

export const SHOW_KEY = "showInBoxes";
export const HIDDEN_KEY = "hiddenOn";

const show = siteSwitch(SHOW_KEY);
const hidden = hostList(HIDDEN_KEY);

export const showChosen = show.chosen;
export const setShowChosen = show.set;
export const showOn = show.on;

export const hiddenList = hidden.read;
export const addHidden = hidden.add;
export const removeHidden = hidden.remove;
