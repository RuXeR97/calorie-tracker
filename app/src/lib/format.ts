import type { FoodItem, Macros } from './types';

const pad = (n: number) => String(n).padStart(2, '0');

export function isoDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function nowTime(d: Date = new Date()): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function shiftDate(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + days);
  return isoDate(date);
}

const WEEKDAYS = ['niedziela', 'poniedziałek', 'wtorek', 'środa', 'czwartek', 'piątek', 'sobota'];
const MONTHS = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];

export function dayLabel(iso: string, today: string = isoDate()): string {
  if (iso === today) return 'Dziś';
  if (iso === shiftDate(today, -1)) return 'Wczoraj';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${WEEKDAYS[date.getDay()]}, ${d} ${MONTHS[m - 1]}`;
}

export function shortDate(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

/** Liczba z polskim przecinkiem dziesiętnym. */
export function num(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  return value.toLocaleString('pl-PL', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Parsuje liczbę wpisaną z przecinkiem albo kropką. */
export function parseNum(text: string): number | null {
  const cleaned = text.replace(/\s/g, '').replace(',', '.');
  if (!cleaned) return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

export function itemMacros(item: FoodItem): Macros {
  const f = (item.grams || 0) / 100;
  return {
    kcal: (item.kcal_100 || 0) * f,
    protein: (item.protein_100 || 0) * f,
    fat: (item.fat_100 || 0) * f,
    carbs: (item.carbs_100 || 0) * f,
  };
}

export function sumMacros(items: FoodItem[]): Macros {
  return items.reduce<Macros>(
    (acc, item) => {
      const m = itemMacros(item);
      return { kcal: acc.kcal + m.kcal, protein: acc.protein + m.protein, fat: acc.fat + m.fat, carbs: acc.carbs + m.carbs };
    },
    { kcal: 0, protein: 0, fat: 0, carbs: 0 },
  );
}

export function duration(seconds: number | null): string {
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

export function defaultMealName(time: string): string {
  const h = Number(time.split(':')[0]);
  if (h < 10) return 'Śniadanie';
  if (h < 12) return 'II śniadanie';
  if (h < 16) return 'Obiad';
  if (h < 18) return 'Podwieczorek';
  if (h < 22) return 'Kolacja';
  return 'Przekąska';
}
