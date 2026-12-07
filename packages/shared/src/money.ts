/**
 * Pure integer minor-unit financial math (zero IEEE-754 floating-point arithmetic).
 * All currency amounts are stored and calculated in smallest minor units (e.g., paise for INR).
 */

export type MinorAmount = bigint;

export function toMinorBigInt(value: bigint | number | string | null | undefined): bigint {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new Error(`Expected integer minor unit, received non-integer number: ${value}`);
    }
    return BigInt(value);
  }
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Invalid minor amount string: "${value}"`);
  }
  return BigInt(trimmed);
}

/**
 * Parses a decimal string in major currency units (e.g. "1250.50") to integer minor units (125050n)
 * without using floating-point multiplication.
 */
export function parseMajorToMinor(majorInput: string | number, exponent = 2): bigint {
  const str = typeof majorInput === 'number' ? majorInput.toString() : majorInput.trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) {
    throw new Error(`Invalid major currency value: "${str}"`);
  }
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, fracPartRaw = ''] = unsigned.split('.');
  if (fracPartRaw.length > exponent) {
    throw new Error(`Precision exceeds ${exponent} decimal places: "${str}"`);
  }
  const fracPart = fracPartRaw.padEnd(exponent, '0');
  const combined = BigInt(intPart + fracPart);
  return negative ? -combined : combined;
}

/**
 * Exact half-up integer division: round(numerator / denominator).
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive');
  }
  if (numerator >= 0n) {
    return (numerator + denominator / 2n) / denominator;
  }
  return -((-numerator + denominator / 2n) / denominator);
}

/**
 * Calculates basis points (1 bps = 0.01% = 1/10000) of a minor amount using half-up rounding.
 */
export function bpsOf(amountMinor: bigint, bps: number): bigint {
  if (!Number.isInteger(bps) || bps < 0) {
    throw new Error(`Invalid basis points: ${bps}`);
  }
  return roundHalfUp(amountMinor * BigInt(bps), 10000n);
}

export function sumMinor(values: Array<bigint | string | number>): bigint {
  return values.reduce<bigint>((acc, val) => acc + toMinorBigInt(val), 0n);
}

export function formatMinorToMajor(
  amountMinor: bigint | string | number,
  currency = 'INR',
  exponent = 2,
  locale = 'en-IN'
): string {
  const val = toMinorBigInt(amountMinor);
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const factor = 10n ** BigInt(exponent);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(exponent, '0');

  const wholeFormatted = Number(whole <= BigInt(Number.MAX_SAFE_INTEGER) ? whole : 0).toLocaleString(locale);
  const wholeDisplay =
    whole <= BigInt(Number.MAX_SAFE_INTEGER) ? wholeFormatted : whole.toString();

  const symbolMap: Record<string, string> = {
    INR: '₹',
    USD: '$',
    EUR: '€',
    GBP: '£',
    AED: 'AED ',
    SAR: 'SAR ',
  };
  const prefix = symbolMap[currency] ?? `${currency} `;
  const formatted = exponent > 0 ? `${prefix}${wholeDisplay}.${frac}` : `${prefix}${wholeDisplay}`;
  return negative ? `-${formatted}` : formatted;
}

export function minorToPlainDecimal(amountMinor: bigint | string | number, exponent = 2): string {
  const val = toMinorBigInt(amountMinor);
  const negative = val < 0n;
  const abs = negative ? -val : val;
  const factor = 10n ** BigInt(exponent);
  const whole = abs / factor;
  const frac = (abs % factor).toString().padStart(exponent, '0');
  const raw = exponent > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${raw}` : raw;
}
