import { bpsOf, roundHalfUp, toMinorBigInt } from './money.js';

export type AttendanceTypeCode = 'FULL_DAY' | 'HALF_DAY' | 'HOURLY' | 'ABSENT' | 'CUSTOM';

export interface WageCalculationInput {
  attendanceType: AttendanceTypeCode;
  dailyWageRateMinor: bigint;
  /** Milli-units of a day: 1000 = 1.00 day, 500 = 0.50 day. Derived automatically for FULL_DAY/HALF_DAY/ABSENT/HOURLY if omitted. */
  unitsMilli?: number;
  /** Hours worked in centi-hours (e.g., 450 = 4.50 hours) for HOURLY attendance */
  hoursWorkedCenti?: number;
  standardWorkHoursCenti?: number;
  /** Overtime in centi-hours (e.g., 250 = 2.50 OT hours) */
  overtimeHoursCenti?: number;
  overtimeHourlyRateMinor?: bigint;
  allowanceMinor?: bigint;
  specialAdjustmentMinor?: bigint;
}

export interface WageCalculationResult {
  unitsMilli: number;
  baseWageMinor: bigint;
  overtimeWageMinor: bigint;
  allowanceMinor: bigint;
  adjustmentMinor: bigint;
  totalWageMinor: bigint;
}

export function parseDecimalToScaledInt(input: string | number, scale: number): number {
  const str = typeof input === 'number' ? input.toString() : input.trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) {
    throw new Error(`Invalid decimal value: ${str}`);
  }
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, fracRaw = ''] = unsigned.split('.');
  const frac = fracRaw.slice(0, scale).padEnd(scale, '0');
  const val = Number(intPart + frac);
  return negative ? -val : val;
}

/**
 * Centralized deterministic Wage Calculation Engine using integer minor units.
 */
export function calculateWage(input: WageCalculationInput): WageCalculationResult {
  let unitsMilli: number;
  const standardHoursCenti = input.standardWorkHoursCenti ?? 800; // 8.00 hours

  switch (input.attendanceType) {
    case 'FULL_DAY':
      unitsMilli = 1000;
      break;
    case 'HALF_DAY':
      unitsMilli = 500;
      break;
    case 'ABSENT':
      unitsMilli = 0;
      break;
    case 'HOURLY': {
      const workedCenti = input.hoursWorkedCenti ?? 0;
      if (workedCenti < 0) throw new Error('Worked hours cannot be negative');
      if (standardHoursCenti <= 0) throw new Error('Standard work hours must be positive');
      unitsMilli = Number(roundHalfUp(BigInt(workedCenti) * 1000n, BigInt(standardHoursCenti)));
      break;
    }
    case 'CUSTOM': {
      if (input.unitsMilli === undefined || input.unitsMilli < 0) {
        throw new Error('Custom attendance requires non-negative unitsMilli');
      }
      unitsMilli = input.unitsMilli;
      break;
    }
  }

  if (input.dailyWageRateMinor < 0n) {
    throw new Error('Daily wage rate cannot be negative');
  }

  const baseWageMinor = roundHalfUp(input.dailyWageRateMinor * BigInt(unitsMilli), 1000n);
  const otHoursCenti = input.overtimeHoursCenti ?? 0;
  if (otHoursCenti < 0) {
    throw new Error('Overtime hours cannot be negative');
  }
  const otRate = input.overtimeHourlyRateMinor ?? 0n;
  if (otRate < 0n) {
    throw new Error('Overtime rate cannot be negative');
  }
  const overtimeWageMinor = roundHalfUp(otRate * BigInt(otHoursCenti), 100n);

  const allowanceMinor = input.allowanceMinor ?? 0n;
  const adjustmentMinor = input.specialAdjustmentMinor ?? 0n;
  if (allowanceMinor < 0n) {
    throw new Error('Allowance cannot be negative');
  }

  const totalWageMinor = baseWageMinor + overtimeWageMinor + allowanceMinor + adjustmentMinor;
  if (totalWageMinor < 0n) {
    throw new Error('Total calculated wage cannot be negative');
  }

  return {
    unitsMilli,
    baseWageMinor,
    overtimeWageMinor,
    allowanceMinor,
    adjustmentMinor,
    totalWageMinor,
  };
}

export interface InvoiceComputationInput {
  lineTotalsMinor: bigint[];
  serviceChargeBps: number;
  markupType: 'NONE' | 'PERCENTAGE' | 'FIXED';
  /** Percentage in bps (e.g. 1000 = 10%) or fixed minor amount */
  markupValue: bigint;
  discountMinor: bigint;
  gstRateBps: number;
  isInterstateGst: boolean;
  advanceAppliedMinor: bigint;
  amountPaidMinor: bigint;
}

export interface InvoiceComputationResult {
  subtotalMinor: bigint;
  serviceChargeMinor: bigint;
  markupMinor: bigint;
  discountMinor: bigint;
  taxableAmountMinor: bigint;
  cgstMinor: bigint;
  sgstMinor: bigint;
  igstMinor: bigint;
  totalAmountMinor: bigint;
  advanceAppliedMinor: bigint;
  balanceDueMinor: bigint;
}

export function calculateInvoiceTotals(input: InvoiceComputationInput): InvoiceComputationResult {
  const subtotalMinor = input.lineTotalsMinor.reduce((acc, v) => acc + toMinorBigInt(v), 0n);
  const serviceChargeMinor = bpsOf(subtotalMinor, input.serviceChargeBps);

  let markupMinor = 0n;
  if (input.markupType === 'PERCENTAGE') {
    markupMinor = bpsOf(subtotalMinor, Number(input.markupValue));
  } else if (input.markupType === 'FIXED') {
    markupMinor = input.markupValue;
  }

  const grossBeforeDiscount = subtotalMinor + serviceChargeMinor + markupMinor;
  const discountMinor = input.discountMinor > grossBeforeDiscount ? grossBeforeDiscount : input.discountMinor;
  const taxableAmountMinor = grossBeforeDiscount - discountMinor;

  const totalGst = bpsOf(taxableAmountMinor, input.gstRateBps);
  let cgstMinor = 0n;
  let sgstMinor = 0n;
  let igstMinor = 0n;

  if (input.isInterstateGst) {
    igstMinor = totalGst;
  } else {
    cgstMinor = totalGst / 2n;
    sgstMinor = totalGst - cgstMinor;
  }

  const totalAmountMinor = taxableAmountMinor + totalGst;
  const advanceAppliedMinor =
    input.advanceAppliedMinor > totalAmountMinor ? totalAmountMinor : input.advanceAppliedMinor;
  const netPayableAfterAdvance = totalAmountMinor - advanceAppliedMinor;
  const balanceDueMinor =
    input.amountPaidMinor >= netPayableAfterAdvance ? 0n : netPayableAfterAdvance - input.amountPaidMinor;

  return {
    subtotalMinor,
    serviceChargeMinor,
    markupMinor,
    discountMinor,
    taxableAmountMinor,
    cgstMinor,
    sgstMinor,
    igstMinor,
    totalAmountMinor,
    advanceAppliedMinor,
    balanceDueMinor,
  };
}
