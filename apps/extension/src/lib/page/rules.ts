// What one box is. Filling, saving and code finding do not judge a box the same
// way; their rules are side by side here so that the differences are seen.

import {
  ariaAndLabelTexts,
  autocompleteOf,
  autocompleteTokens,
  hasCardHint,
  labelsOf,
} from "./dom.ts";
import {
  ACCOUNT_HINT,
  ACCOUNT_NAME,
  ANSWER_NAME,
  CAPTCHA,
  CARD_CODE,
  CARD_CODE_BESIDE_NUMBER,
  CARD_NUMBER,
  CARD_NUMBER_NEARBY,
  LOGIN_FIELD_HINTS,
  NOT_PASSWORD_NAME,
  ONE_TIME_CODE_HINT,
  PASSKEY_HINT,
  PASSWORD_NAME,
  PAYMENT,
  plainWords,
  SAVED_ONE_TIME_CODE_NAME,
  SECURITY_CODE,
  splitCamel,
  splitCamelAndCapitals,
  USERNAME_OR_EMAIL_HINT,
} from "./words.ts";

// Naming the account.

/** Login and sign-up: the property, which holds only what the engine knows. */
export function namesAccountByProperty(el: HTMLInputElement): boolean {
  return (
    ACCOUNT_HINT.test(el.autocomplete) ||
    ACCOUNT_NAME.test(el.name) ||
    ACCOUNT_NAME.test(el.id)
  );
}

/** Saving: the attribute as written. */
export function namesAccountByAttribute(el: HTMLInputElement): boolean {
  return (
    ACCOUNT_HINT.test(autocompleteOf(el)) ||
    ACCOUNT_NAME.test(el.name) ||
    ACCOUNT_NAME.test(el.id)
  );
}

/** The first page of a two-page sign-in: an email box counts, "tel" does not. */
export function namesIdentifier(el: HTMLInputElement): boolean {
  return (
    el.type === "email" ||
    USERNAME_OR_EMAIL_HINT.test(el.autocomplete) ||
    // Read as written: the property can drop "webauthn".
    PASSKEY_HINT.test(autocompleteOf(el)) ||
    ACCOUNT_NAME.test(el.name) ||
    ACCOUNT_NAME.test(el.id)
  );
}

/** Some sign-in pages make the username box a search box. */
export function marksUsername(el: HTMLInputElement): boolean {
  return autocompleteTokens(el).includes("username");
}

// Payment boxes around a box.

/** Whether a card number box is in the same form, or, outside one, the page. */
function besideCardNumber(el: HTMLInputElement): boolean {
  return Array.from((el.form ?? document).querySelectorAll("input")).some(
    (other) =>
      other !== el &&
      other.type !== "hidden" &&
      (hasCardHint(other) ||
        CARD_NUMBER_NEARBY.test(plainWords(`${other.name} ${other.id}`))),
  );
}

// Masked boxes that are no password, when filling.

/** Card codes, one digit of a PIN and the like are masked but not passwords. */
export function notPasswordWhenFilling(el: HTMLInputElement): boolean {
  const names = splitCamelAndCapitals(`${el.name} ${el.id}`).toLowerCase();
  return (
    hasCardHint(el) ||
    el.maxLength === 1 ||
    NOT_PASSWORD_NAME.test(names) ||
    (ANSWER_NAME.test(names) && !PASSWORD_NAME.test(names)) ||
    // "securityCode" alone can be a password; a declared login box always is.
    (CARD_CODE_BESIDE_NUMBER.test(names) &&
      !autocompleteTokens(el).some((t) => LOGIN_FIELD_HINTS.includes(t)) &&
      besideCardNumber(el))
  );
}

// The same question when saving, which reads more: labels and placeholders too.

/** Whether the field's name or label has the words. Its value is not read. */
function isCalled(
  el: HTMLInputElement,
  pattern: RegExp,
  texts = [
    el.name,
    el.id,
    el.getAttribute("placeholder"),
    el.getAttribute("aria-label"),
    ...labelsOf(el),
  ],
): boolean {
  // These say it is a login field, whatever it is called.
  if (autocompleteTokens(el).some((t) => LOGIN_FIELD_HINTS.includes(t))) {
    return false;
  }
  return texts.some((text) =>
    pattern.test(splitCamel(text ?? "").toLowerCase()),
  );
}

export function isCardNumberWhenSaving(el: HTMLInputElement): boolean {
  return hasCardHint(el) || isCalled(el, CARD_NUMBER);
}

/** A card or PIN field, which is never part of a login. */
export function isPaymentWhenSaving(el: HTMLInputElement): boolean {
  return isCardNumberWhenSaving(el) || isCalled(el, PAYMENT);
}

/** A box for the letters of a picture, typed but never the account. */
export function isCaptcha(el: HTMLInputElement): boolean {
  return isCalled(el, CAPTCHA);
}

/** A security answer. Names and ids decide, as when filling. */
export function isAnswerWhenSaving(el: HTMLInputElement): boolean {
  const names = [el.name, el.id];
  // "passwordAnswer" and the like are passwords.
  return (
    isCalled(el, ANSWER_NAME, names) && !isCalled(el, PASSWORD_NAME, names)
  );
}

export function isOneTimeCodeWhenSaving(el: HTMLInputElement): boolean {
  const words = splitCamel(`${el.name} ${el.id}`).toLowerCase();
  return (
    ONE_TIME_CODE_HINT.test(autocompleteOf(el)) ||
    el.maxLength === 1 ||
    SAVED_ONE_TIME_CODE_NAME.test(words)
  );
}

// And when looking for a one-time code.

/** A card's security code is typed like a one-time code but is not one. */
export function isCardCodeNotOneTime(el: HTMLInputElement): boolean {
  if (autocompleteTokens(el).includes("one-time-code")) {
    return false;
  }
  const said = plainWords(
    `${el.name} ${el.id} ${el.placeholder} ${ariaAndLabelTexts(el).join(" ")}`,
  );
  if (hasCardHint(el) || CARD_CODE.test(said)) {
    return true;
  }
  // Many sites call a one-time code a security code too.
  return SECURITY_CODE.test(said) && besideCardNumber(el);
}
