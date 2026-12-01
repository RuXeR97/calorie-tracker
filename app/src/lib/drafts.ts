import { parseNum } from './format';
import type { FoodEntry, FoodItem } from './types';

export const MEAL_NAMES = ['Śniadanie', 'II śniadanie', 'Obiad', 'Podwieczorek', 'Kolacja', 'Przekąska'];

export const NUM_FIELDS = ['grams', 'kcal_100', 'protein_100', 'fat_100', 'carbs_100'] as const;
export type NumField = (typeof NUM_FIELDS)[number];

/** Pozycja w trakcie edycji — liczby jako tekst, żeby dało się wpisać „12,” . */
export interface Draft {
  key: string;
  name: string;
  values: Record<NumField, string>;
  source: FoodItem['source'];
  confidence?: FoodItem['confidence'];
  note?: string | null;
  edited: boolean;
  expanded: boolean;
}

let keySeq = 0;
export const newKey = () => `d${Date.now()}_${keySeq++}`;
export const numStr = (v: number | undefined | null) =>
  v === undefined || v === null ? '' : String(v).replace('.', ',');

export function toDraft(item: FoodItem): Draft {
  return {
    key: newKey(),
    name: item.name,
    values: {
      grams: numStr(item.grams),
      kcal_100: numStr(item.kcal_100),
      protein_100: numStr(item.protein_100),
      fat_100: numStr(item.fat_100),
      carbs_100: numStr(item.carbs_100),
    },
    source: item.source ?? 'manual',
    confidence: item.confidence,
    note: item.note,
    edited: Boolean(item.edited),
    expanded: false,
  };
}

export function toItem(d: Draft): FoodItem {
  const n = (f: NumField) => parseNum(d.values[f]) ?? 0;
  return {
    name: d.name.trim(),
    grams: n('grams'),
    kcal_100: n('kcal_100'),
    protein_100: n('protein_100'),
    fat_100: n('fat_100'),
    carbs_100: n('carbs_100'),
    source: d.source,
    confidence: d.confidence,
    note: d.note ?? undefined,
    edited: d.edited,
  };
}

export const emptyDraft = (): Draft => ({
  key: newKey(),
  name: '',
  values: { grams: '', kcal_100: '', protein_100: '', fat_100: '', carbs_100: '' },
  source: 'manual',
  edited: true,
  expanded: false,
});

export function applyFood(d: Draft, food: FoodEntry): Draft {
  return {
    ...d,
    name: food.name,
    values: {
      ...d.values,
      kcal_100: numStr(food.kcal_100),
      protein_100: numStr(food.protein_100),
      fat_100: numStr(food.fat_100),
      carbs_100: numStr(food.carbs_100),
    },
    source: 'dict',
    edited: false,
    confidence: undefined,
    note: undefined,
  };
}

/** Walidacja przed zapisem; zwraca komunikat błędu albo null. */
export function validateItems(items: FoodItem[]): string | null {
  const valid = items.filter((i) => i.name);
  if (!valid.length) return 'Dodaj przynajmniej jeden produkt.';
  if (valid.some((i) => i.grams <= 0)) return 'Uzupełnij gramaturę wszystkich produktów.';
  return null;
}
