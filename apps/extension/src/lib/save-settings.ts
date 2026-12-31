// The "Offer to save logins" switch and the "Never save on" list.

import { hostList, siteSwitch } from "./site-settings.ts";

export const OFFER_KEY = "offerSave";
export const NEVER_KEY = "neverSave";

const offer = siteSwitch(OFFER_KEY);
const never = hostList(NEVER_KEY);

export const offerChosen = offer.chosen;
export const setOfferChosen = offer.set;
export const offerOn = offer.on;

export const neverList = never.read;
export const addNever = never.add;
export const removeNever = never.remove;
