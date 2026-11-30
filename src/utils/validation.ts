/**
 * Letters (any script) and spaces, plus the punctuation real names use:
 * . ' - & ( ) , — e.g. "Mohammed K.", "D'Souza", "A & B Traders". No digits or symbols like @ # $.
 */
const NAME_PATTERN = /^[\p{L}\p{M}](?:[\p{L}\p{M}.'&(),-]| (?! ))*$/u;

/** `FieldConfig.validate` for a person/business name. */
export function validateName(value: string): string | null {
  return NAME_PATTERN.test(value)
    ? null
    : "Name can only contain letters, single spaces and . ' - & ( ) , — no numbers or other special characters.";
}

/** `FieldConfig.validate` for a place name (e.g. a sender's Location) — same characters as a name. */
export function validateLocation(value: string): string | null {
  return NAME_PATTERN.test(value)
    ? null
    : "Location can only contain letters, single spaces and . ' - & ( ) , — no numbers or other special characters.";
}

/**
 * `FieldConfig.sanitize` for a name or location — drops digits and disallowed symbols as they're typed or
 * pasted (and any leading punctuation or doubled spaces), so the field can't hold them in the first place.
 */
export function sanitizeName(value: string): string {
  return value
    .replace(/[^\p{L}\p{M} .'&(),-]/gu, "")
    .replace(/^[^\p{L}\p{M}]+/u, "")
    .replace(/ {2,}/g, " ");
}

/**
 * Subscriber-number length (digits after the country code) for the countries this business ships
 * between. Any other country code falls back to the general E.164 limit of 8–15 digits in total.
 */
const PHONE_LENGTHS: Record<string, number> = {
  "91": 10, // India
  "971": 9, // UAE
  "966": 9, // Saudi Arabia
  "965": 8, // Kuwait
  "974": 8, // Qatar
  "968": 8, // Oman
  "973": 8, // Bahrain
};

/** `FieldConfig.validate` for a phone/WhatsApp number in international form, e.g. "+971501234567". */
export function validatePhone(value: string): string | null {
  if (!/^\+[1-9]\d*$/.test(value)) {
    return "Enter the number with its country code, digits only — e.g. +971501234567 or +919876543210.";
  }
  const digits = value.slice(1);
  const code = Object.keys(PHONE_LENGTHS).find((c) => digits.startsWith(c));
  if (code) {
    const expected = PHONE_LENGTHS[code];
    return digits.length - code.length === expected
      ? null
      : `A +${code} number needs ${expected} digits after the country code.`;
  }
  return digits.length >= 8 && digits.length <= 15 ? null : "Enter a complete phone number with its country code.";
}

/** `FieldConfig.sanitize` for a phone number — keeps digits and a single leading "+", dropping spaces and letters. */
export function sanitizePhone(value: string): string {
  const trimmed = value.trimStart();
  return (trimmed.startsWith("+") ? "+" : "") + trimmed.replace(/\D/g, "");
}

/** `FieldConfig.validate` for a money amount: 0 to `max`, at most 2 decimal places. */
export function validateAmount(max: number): (value: string) => string | null {
  return (value) => {
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return "Enter a valid amount — numbers only, up to 2 decimal places.";
    return Number(value) <= max ? null : `Amount can't be more than ${max.toLocaleString("en-US")}.`;
  };
}

/**
 * `FieldConfig.sanitize` for a money amount — digits and one decimal point only, at most 2 decimals,
 * and no more whole-number digits than `max` has, so an unrealistic figure can't even be typed.
 */
export function sanitizeAmount(max: number): (value: string) => string {
  const maxDigits = String(Math.floor(max)).length;
  return (value) => {
    const [whole = "", ...rest] = value.replace(/[^\d.]/g, "").split(".");
    const trimmedWhole = whole.slice(0, maxDigits);
    return rest.length ? `${trimmedWhole}.${rest.join("").slice(0, 2)}` : trimmedWhole;
  };
}

/** Longest LR (lorry receipt) number accepted — comfortably above real transporters' formats. */
const LR_MAX_LENGTH = 20;

/**
 * `FieldConfig.validate` for an LR (lorry receipt) number: letters, digits, "-" and "/" only,
 * starting with a letter or digit and containing at least one digit — e.g. "123456" or "LR-2026/0012".
 */
export function validateLrNo(value: string): string | null {
  if (!/^[A-Za-z0-9][A-Za-z0-9/-]*$/.test(value) || !/\d/.test(value)) {
    return "LR number can only contain letters, numbers, - and / (no spaces or other symbols), and must include a number.";
  }
  return value.length >= 3 && value.length <= LR_MAX_LENGTH
    ? null
    : `LR number must be 3–${LR_MAX_LENGTH} characters long.`;
}

/** `FieldConfig.sanitize` for an LR number — drops spaces and symbols other than - and /, uppercases, caps the length. */
export function sanitizeLrNo(value: string): string {
  return value
    .replace(/[^A-Za-z0-9/-]/g, "")
    .replace(/^[/-]+/, "")
    .toUpperCase()
    .slice(0, LR_MAX_LENGTH);
}
