export type Confidence = 'high' | 'medium' | 'low';
export type ItemSource = 'ai' | 'dict' | 'manual';

export interface FoodItem {
  name: string;
  grams: number;
  kcal_100: number;
  protein_100: number;
  fat_100: number;
  carbs_100: number;
  source?: ItemSource;
  confidence?: Confidence;
  note?: string | null;
  edited?: boolean;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
}

export interface Macros {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface Meal {
  id: string;
  date: string;
  time: string;
  name: string;
  items: FoodItem[];
  from_photo?: boolean;
  template_id?: string | null;
  added_by?: string | null;
  totals?: Macros;
}

export interface Activity {
  id: string;
  date: string | null;
  start: string | null;
  name: string;
  type: string | null;
  duration_s: number | null;
  distance_m: number | null;
  kcal: number | null;
}

export interface Profile {
  name?: string;
  sex: 'male' | 'female';
  birth_year: number | null;
  height_cm: number;
  goal_weight_kg: number | null;
  deficit_kcal: number;
  tdee_window_days: number;
}

export interface HistoryDay {
  date: string;
  intake_kcal: number | null;
  garmin_total_kcal: number | null;
  weight_kg: number | null;
  trend_kg: number | null;
}

export interface Summary {
  date: string;
  today: string;
  profile: Profile;
  eaten: Macros;
  meals: Meal[];
  target_kcal: number | null;
  remaining_kcal: number | null;
  tdee: {
    value: number | null;
    source: 'mixed' | 'adaptive' | 'garmin' | 'formula' | null;
    adaptive_weight: number;
    adaptive: {
      tdee: number;
      mean_intake: number;
      weight_change_kg_week: number;
      logged_days: number;
      window_days: number;
    } | null;
    garmin: { tdee: number; days: number } | null;
    formula: number | null;
  };
  garmin_today: {
    total_kcal: number | null;
    active_kcal: number | null;
    bmr_kcal: number | null;
    steps: number | null;
  } | null;
  activities: Activity[];
  weight: {
    last: { date: string; kg: number } | null;
    trend_kg: number | null;
    rate_kg_week: number | null;
    goal_kg: number | null;
    to_goal_kg: number | null;
  };
  warnings: string[];
  history: HistoryDay[];
  garmin_status: { configured: boolean; last_sync: string | null; error: string | null };
  meal_names: string[];
  user: string | null;
  ai_configured: boolean;
}

export interface ParseResult {
  meal_name: string | null;
  items: FoodItem[];
  unreadable: string[];
}

export interface WeightPoint {
  date: string;
  kg: number | null;
  trend_kg: number | null;
}

export interface FoodEntry {
  key: string;
  name: string;
  kcal_100: number;
  protein_100: number;
  fat_100: number;
  carbs_100: number;
  aliases?: string[];
  verified?: boolean;
  uses?: number;
}

export interface ProfileInfo {
  id: string;
  name: string;
  garmin: boolean;
}

export interface MealTemplate {
  id: string;
  name: string;
  categories: string[];
  items: FoodItem[];
  photo: boolean;
  photo_url: string | null;
  uses: number;
  last_used: string | null;
  totals: Macros;
  created_by?: string | null;
}

export interface TemplateInput {
  name: string;
  categories: string[];
  items: FoodItem[];
  photo_base64?: string;
  remove_photo?: boolean;
}
