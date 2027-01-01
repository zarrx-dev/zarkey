// Every word list and pattern used to recognise a box, and the helpers that
// turn a text into what they read. Patterns that look alike are not equal: each
// name says where it differs.

// Naming the account.

/** A name or id of the box for the account. */
export const ACCOUNT_NAME =
  /user|login|e-?mail|phone|mobile|account|identifier/i;
/** Narrower: a name or id that by itself says the box is for signing in. */
export const LOGIN_NAME = /user|login|identifier/i;
/** The word for the thing to type, in "enter your ... to get a code". */
export const ACCOUNT_ASKED_WORD =
  /user|login|mail|account|identifier|phone|mobile/;
/** A shown text that asks for the account. Whole words only. */
export const ACCOUNT_SAID =
  /\b(e[-_ ]?mail|(mobile|phone)\s*(number|no\b)|user[-_ ]?(name|id))\b/i;
/** Autocomplete of the account box, a phone number included. */
export const ACCOUNT_HINT = /username|email|tel/i;
/** The same without "tel": a lone phone box is not a sign-in by that alone. */
export const USERNAME_OR_EMAIL_HINT = /username|email/i;
/** Autocomplete that offers passkeys, which only sign-in boxes do. */
export const PASSKEY_HINT = /webauthn/i;
export const EMAIL_HINT = /email/i;
export const EMAIL_NAME = /e-?mail/i;
/** A value that looks like an email address. */
export const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Passwords.

export const NEW_PASSWORD_HINT = /new-password/i;
export const CURRENT_PASSWORD_HINT = /current-password/i;
/** Autocomplete tokens that make a box part of a login, whatever it is called. */
export const LOGIN_FIELD_HINTS = [
  "current-password",
  "new-password",
  "username",
];
/** A name that says password, so that "passwordAnswer" is one. */
export const PASSWORD_NAME = /password|passwd|pwd/;
/** A security answer, a bank's memorable word included. */
export const ANSWER_NAME = /answer|memorable/;
const SECRET = "password|passwd|passcode|pass|pwd|pw";
/** "Current password", "old pwd", "password (current)". Takes plain words. */
const SAYS_CURRENT = new RegExp(
  `(current|existing|\\bold) ?(account |login )?(${SECRET})|(${SECRET}) ?(current|existing|old\\b)`,
);
const SAYS_NEW = new RegExp(
  `\\bnew ?(account |login )?(${SECRET})|(${SECRET}) ?new\\b`,
);
const NEW_WORD = /\bnew\b/;
/** Masked boxes that are not passwords, when filling: card codes and ids. */
export const NOT_PASSWORD_NAME =
  /(?<![a-z])((card|cc)?(cvv2?|cvc2?)|csc|cvn|ccv|ssn|tin|card[ _-]?(security[ _-]?)?(code|number|num|no))(?![a-z])/;
/** With a card number beside it, a masked box so named holds the card's code. */
export const CARD_CODE_BESIDE_NUMBER = /cvv|cvc|security[^a-z0-9]*code/;

// Payment, seen when saving.

/** A card number, which also means the form is a payment. */
export const CARD_NUMBER =
  /(?<![a-z])(?:(?:(?:credit|debit)[ _-]?)?card[ _-]?(?:number|num|no)|cc[ _-]?num(?:ber)?)(?![a-z])/;
/** The other payment and PIN boxes. */
export const PAYMENT =
  /(?<![a-z])(?:cvv2?|cvc2?|csc|cvn|pin(?:[ _-]?code)?|(?:security|card)[ _-]?code|(?:card|cc)[ _-]?exp(?:iry|iration)?(?:[ _-]?(?:date|month|year))?)(?![a-z])/;
export const CAPTCHA = /captcha/;

// Payment, seen when looking for a one-time code. Takes plain words.

/** A card's security code, or any card box. */
export const CARD_CODE =
  /cvv|cvc|ccv|cvn|(?<![a-z])(csc(?![a-z])|((credit|debit|cc) ?)?card)/;
/** A card code or a one-time code: the boxes around it decide. */
export const SECURITY_CODE = /security ?code/;
/** A card number box next to it. */
export const CARD_NUMBER_NEARBY = /card ?(number|num|no(?![a-z]))|cc ?num/;
/** Things a row of small boxes may hold that are not a code. */
export const CARD_ROW =
  /^cc-|card|expir|cvv|cvc|zip|postal|phone|street|address/i;

// One-time codes.

export const ONE_TIME_CODE_HINT = /one-time-code/i;
/** A name, id or label of a box for a code, when filling. */
export const CODE_HINT =
  /otp|code|2fa|totp|verif|authenticat|one[^a-z0-9/]*time[^a-z0-9/]*(password|passwd|pwd|pin)/i;
/** Codes that are typed by hand and are not one-time codes. */
export const NOT_CODE =
  /zip|postal|post-?code|promo|coupon|voucher|discount|gift/i;
/** Stricter, when saving: a name that means the box holds no password. */
export const SAVED_ONE_TIME_CODE_NAME =
  /(^|[^a-z])(otp|totp|mfa)([^a-z]|$)|2fa|one.?time|verification.?code/;
/** A box taking "a number or a password" by its input mode. */
export const NUMERIC_MODE = /numeric|tel/i;

// The wording of a box. All take what wordingOf() returns.

/** "Password or ...", "... or your password". */
export const PASSWORD_OFFERED =
  /\b(password|passwd|passphrase|pwd) or\b|\bor (your |a |an |the |login |account ){0,3}(password|passwd|passphrase|pwd)\b/;
/** A code offered as the other thing to type. */
export const CODE_OFFERED = /\b(otps?|codes?|2fa|one ?time)\b/;
/** What follows the thing to type when a code is only the reason for typing it. */
export const CODE_TO_COME =
  /\b(to (get|receive|send|log ?in|sign ?in)|for (a |an |the |your )?(otp|one time|verification)|we (will |ll |shall )?(send|text|email|sms)|((a|an) )?(one time |verification )?(otp|code) will be sent)\b/;
/** A code named before that: then the code itself is asked for. */
export const CODE_ASKED = /otp|code|2fa/;
/** Words to skip to reach the thing to type. */
export const FILLER_WORD =
  /^(enter|type|input|your|the|a|an|please|registered|valid|digit|\d*)$/;

// Buttons, forms and paths.

export const SIGN_IN_BUTTON = /\b(sign ?-?in|log ?-?in)\b/i;
/** Wider, for a form's id, name, action, buttons and the path. */
export const SIGN_IN_SAID =
  /(?<![a-z])(sign[ _-]?in|log[ _-]?in|o?auth(?!or)|signin|login)/i;
export const SIGN_UP_BUTTON =
  /\b(sign ?-?up|register|create (my |an |your )?account|get started|join)\b/i;
/** One segment of the page path. */
export const SIGN_UP_PATH =
  /^(sign[-_]?up|register|registration|create[-_]account|join)(\.\w+)?$/i;
/** A button of a form that is not the sign-in. */
export const OTHER_FORM = /\b(subscribe|search|send|sign[ _-]?up)\b/i;
/** For a box that says a code is sent to it, "Send" is how it signs in. */
export const OTHER_FORM_FOR_CODE = /\b(subscribe|search|sign[ _-]?up)\b/i;
/** Buttons beside a password field that do not send it. */
export const NOT_SENDING =
  /\b(show|hide|reveal|toggle|view|forgot|cancel|back|close|clear|generate|help)\b/i;

// Helpers.

/** camelCase split into words, the case kept. */
export function splitCamel(text: string): string {
  return text.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/** The same, a run of capitals split off too: "CVVCode" is "CVV Code". */
export function splitCamelAndCapitals(text: string): string {
  return text.replace(/([a-z])([A-Z])|([A-Z])([A-Z][a-z])/g, "$1$3 $2$4");
}

/** Lower case words and digits only, with camelCase split. */
export function plainWords(text: string): string {
  return splitCamel(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
}

/** A box's shown text as plain words, for the wording patterns. */
export function wordingOf(text: string): string {
  return (
    text
      // A web page controls these texts, and the wording of a box is at its start.
      .trimStart()
      .slice(0, 200)
      .toLowerCase()
      // "One-time password" is a code, not a password.
      .replace(
        /one[^a-z0-9/]*time[^a-z0-9/]*(password|passwd|pwd|passcode)/g,
        " otp ",
      )
      .replace(/\be[-_ ]mail/g, "email")
      .replace(/\//g, " or ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
  );
}

/**
 * Whether a box's texts mean the current password: "Current password",
 * "old_pwd", "password (current)". The first text that says current or new
 * password decides, so give them from the most telling to the least.
 */
export function saysCurrentPassword(texts: string[]): boolean {
  for (const text of texts) {
    const words = splitCamel(text)
      .toLowerCase()
      .replace(/[^a-z]+/g, " ");
    const current = SAYS_CURRENT.exec(words);
    // "New password, not your current password" is the new field.
    if (current) {
      return !NEW_WORD.test(words.slice(0, current.index));
    }
    if (SAYS_NEW.test(words)) {
      return false;
    }
  }
  return false;
}
