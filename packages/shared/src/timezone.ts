/**
 * Timezone-aware calendar date helpers (defaulting to Asia/Kolkata).
 * Ensures reporting boundaries (23:30 IST vs 00:30 IST) never shift due to UTC server clock.
 */

export type DateFilterPreset =
  | 'TODAY'
  | 'DAILY'
  | 'WEEKLY'
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'YEARLY'
  | 'CUSTOM';

export function getOrgDateString(date: Date = new Date(), timezone = 'Asia/Kolkata'): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA formats YYYY-MM-DD
  return formatter.format(date);
}

export function getOrgTimeParts(date: Date = new Date(), timezone = 'Asia/Kolkata'): {
  dateStr: string;
  hour: number;
  minute: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    hour: Number(map.hour),
    minute: Number(map.minute),
  };
}

export function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export function parseDateStrToUtcMidnight(dateStr: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(`Invalid YYYY-MM-DD date: "${dateStr}"`);
  }
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export function getWeekBounds(dateStr: string): { start: string; end: string } {
  const dt = parseDateStrToUtcMidnight(dateStr);
  // Monday as start of construction week
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const start = addDaysToDateStr(dateStr, diffToMon);
  const end = addDaysToDateStr(start, 6);
  return { start, end };
}

export function getDateRangeForPreset(
  preset: DateFilterPreset,
  timezone = 'Asia/Kolkata',
  options?: { referenceDate?: string; customFrom?: string; customTo?: string; now?: Date }
): { from: string; to: string } {
  const today = options?.referenceDate ?? getOrgDateString(options?.now ?? new Date(), timezone);
  const [year, month] = today.split('-').map(Number);

  switch (preset) {
    case 'TODAY':
      return { from: today, to: today };
    case 'DAILY': {
      const target = options?.customFrom ?? today;
      return { from: target, to: target };
    }
    case 'WEEKLY': {
      const wb = getWeekBounds(today);
      return { from: wb.start, to: wb.end };
    }
    case 'MONTHLY': {
      const start = `${year}-${String(month).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const end = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return { from: start, to: end };
    }
    case 'QUARTERLY': {
      const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
      const qEndMonth = qStartMonth + 2;
      const start = `${year}-${String(qStartMonth).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(year, qEndMonth, 0)).getUTCDate();
      const end = `${year}-${String(qEndMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
      return { from: start, to: end };
    }
    case 'YEARLY': {
      // Standard construction/FY or Calendar year — calendar Jan 1..Dec 31 for predictable yearly filter
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
    case 'CUSTOM': {
      const from = options?.customFrom ?? today;
      const to = options?.customTo ?? from;
      if (from > to) {
        throw new Error(`Invalid date range: ${from} > ${to}`);
      }
      return { from, to };
    }
  }
}

export function enumerateDateRange(from: string, to: string): string[] {
  const dates: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    dates.push(cursor);
    cursor = addDaysToDateStr(cursor, 1);
  }
  return dates;
}
