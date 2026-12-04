// Shipping container numbers (ISO 6346): 3-letter owner code, a category
// letter (U, J or Z), 6 digits, then a check digit, e.g. MSKU 123456 7.

export function normaliseContainerNumber(value: string | null | undefined): string | null {
  const cleaned = (value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned || null;
}

// Letter values skip multiples of 11 (A=10, B=12, … K=21, L=23, … U=32, V=34 …).
function letterValue(ch: string): number {
  let value = 10;
  for (let code = 65; code < ch.charCodeAt(0); code++) {
    value++;
    if (value % 11 === 0) value++;
  }
  return value;
}

// True if the number has the right shape and its check digit adds up; false
// if it has the shape but the check digit is wrong; null if it doesn't look
// like an ISO 6346 number at all (some sites use their own numbering).
export function containerCheckDigitOk(value: string | null | undefined): boolean | null {
  const n = normaliseContainerNumber(value);
  if (!n || !/^[A-Z]{3}[UJZ]\d{7}$/.test(n)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const ch = n[i];
    const v = /\d/.test(ch) ? Number(ch) : letterValue(ch);
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10 === Number(n[10]);
}
