import { describe, expect, it } from 'vitest';
import {
  bpsOf,
  calculateInvoiceTotals,
  calculateWage,
  formatMinorToMajor,
  getDateRangeForPreset,
  getOrgDateString,
  hasPermission,
  parseMajorToMinor,
  roundHalfUp,
} from '../index.js';

describe('Money integer minor-unit arithmetic', () => {
  it('parses decimal major values to exact BigInt minor units without floats', () => {
    expect(parseMajorToMinor('1250.50')).toBe(125050n);
    expect(parseMajorToMinor('0.01')).toBe(1n);
    expect(parseMajorToMinor('850')).toBe(85000n);
    expect(parseMajorToMinor('-45.25')).toBe(-4525n);
    // Classic JS float trap 19.99 * 100 = 1998.9999999999998
    expect(parseMajorToMinor('19.99')).toBe(1999n);
  });

  it('formats minor units cleanly', () => {
    expect(formatMinorToMajor(125050n, 'INR')).toBe('₹1,250.50');
    expect(formatMinorToMajor(-5000n, 'INR')).toBe('-₹50.00');
  });

  it('rounds half-up accurately', () => {
    expect(roundHalfUp(5n, 2n)).toBe(3n);
    expect(roundHalfUp(4n, 2n)).toBe(2n);
    expect(bpsOf(100000n, 1800)).toBe(18000n);
  });
});

describe('Wage Calculation Engine', () => {
  it('calculates full day, half day, hourly, and overtime wages accurately', () => {
    const fullDay = calculateWage({
      attendanceType: 'FULL_DAY',
      dailyWageRateMinor: 90000n, // ₹900.00
      overtimeHoursCenti: 250, // 2.5 hrs
      overtimeHourlyRateMinor: 15000n, // ₹150/hr
      allowanceMinor: 5000n, // ₹50 food allowance
    });
    expect(fullDay.unitsMilli).toBe(1000);
    expect(fullDay.baseWageMinor).toBe(90000n);
    expect(fullDay.overtimeWageMinor).toBe(37500n);
    expect(fullDay.totalWageMinor).toBe(132500n);

    const halfDay = calculateWage({
      attendanceType: 'HALF_DAY',
      dailyWageRateMinor: 85100n, // ₹851 -> half = ₹425.50
    });
    expect(halfDay.unitsMilli).toBe(500);
    expect(halfDay.baseWageMinor).toBe(42550n);

    const hourly = calculateWage({
      attendanceType: 'HOURLY',
      dailyWageRateMinor: 80000n,
      hoursWorkedCenti: 400, // 4 of 8 hrs -> 0.500 day -> ₹400
      standardWorkHoursCenti: 800,
    });
    expect(hourly.unitsMilli).toBe(500);
    expect(hourly.baseWageMinor).toBe(40000n);
  });
});

describe('Invoice Calculation Engine', () => {
  it('computes service charge, markup, discount, CGST/SGST and balance due', () => {
    const res = calculateInvoiceTotals({
      lineTotalsMinor: [1000000n, 500000n], // ₹15,000
      serviceChargeBps: 1000, // 10% = ₹1,500
      markupType: 'FIXED',
      markupValue: 50000n, // ₹500
      discountMinor: 100000n, // ₹1,000 -> taxable ₹16,000
      gstRateBps: 1800, // 18% -> ₹2,880 (CGST ₹1,440 + SGST ₹1,440)
      isInterstateGst: false,
      advanceAppliedMinor: 500000n, // ₹5,000
      amountPaidMinor: 388000n, // ₹3,880
    });
    expect(res.subtotalMinor).toBe(1500000n);
    expect(res.serviceChargeMinor).toBe(150000n);
    expect(res.markupMinor).toBe(50000n);
    expect(res.taxableAmountMinor).toBe(1600000n);
    expect(res.cgstMinor).toBe(144000n);
    expect(res.sgstMinor).toBe(144000n);
    expect(res.igstMinor).toBe(0n);
    expect(res.totalAmountMinor).toBe(1888000n);
    expect(res.balanceDueMinor).toBe(1000000n);
  });
});

describe('Timezone & Date Boundaries (Asia/Kolkata)', () => {
  it('maps late-night UTC timestamps accurately to IST calendar date', () => {
    // 2026-03-15T18:45:00Z is 2026-03-16 00:15 IST
    const utcLate = new Date('2026-03-15T18:45:00.000Z');
    expect(getOrgDateString(utcLate, 'Asia/Kolkata')).toBe('2026-03-16');

    // 2026-03-15T18:00:00Z is 2026-03-15 23:30 IST
    const utcEarlier = new Date('2026-03-15T18:00:00.000Z');
    expect(getOrgDateString(utcEarlier, 'Asia/Kolkata')).toBe('2026-03-15');
  });

  it('resolves weekly, monthly, quarterly, and yearly presets', () => {
    expect(getDateRangeForPreset('WEEKLY', 'Asia/Kolkata', { referenceDate: '2026-03-18' })).toEqual({
      from: '2026-03-16',
      to: '2026-03-22',
    });
    expect(getDateRangeForPreset('MONTHLY', 'Asia/Kolkata', { referenceDate: '2026-02-10' })).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(getDateRangeForPreset('QUARTERLY', 'Asia/Kolkata', { referenceDate: '2026-05-12' })).toEqual({
      from: '2026-04-01',
      to: '2026-06-30',
    });
  });
});

describe('RBAC permission matrix', () => {
  it('restricts sensitive financial actions appropriately', () => {
    expect(hasPermission('OWNER', 'org:manage_settings')).toBe(true);
    expect(hasPermission('SITE_SUPERVISOR', 'attendance:mark')).toBe(true);
    expect(hasPermission('SITE_SUPERVISOR', 'attendance:override_cross_project')).toBe(false);
    expect(hasPermission('SITE_SUPERVISOR', 'workers:read_sensitive_bank')).toBe(false);
    expect(hasPermission('ACCOUNTANT', 'worker_payments:create')).toBe(true);
    expect(hasPermission('CLIENT', 'workers:read')).toBe(false);
    expect(hasPermission('CLIENT', 'invoices:view')).toBe(true);
  });
});
