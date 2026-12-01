import type {
  FoodEntry,
  FoodItem,
  Meal,
  MealTemplate,
  ParseResult,
  Profile,
  ProfileInfo,
  Summary,
  TemplateInput,
  WeightPoint,
} from './types';
import { type ConnectionSettings, normalizeUrl } from './settings';

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

const QUICK_TIMEOUT = 2500;
const DEFAULT_TIMEOUT = 20000;
const PARSE_TIMEOUT = 120000;

async function fetchWithTimeout(url: string, init: RequestInit, timeout: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Klient API integracji Kalorie w Home Assistancie.
 * Najpierw próbuje adresu domowego (szybki timeout), potem zdalnego.
 */
export class KalorieApi {
  private activeBase: string | null = null;

  constructor(private settings: ConnectionSettings) {}

  get configured(): boolean {
    return Boolean(this.settings.token && (this.settings.internalUrl || this.settings.externalUrl));
  }

  get baseUrl(): string | null {
    return this.activeBase;
  }

  private candidates(): string[] {
    const sameOrigin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? [window.location.origin]
        : [];
    const urls = [this.settings.internalUrl, this.settings.externalUrl]
      .filter(Boolean)
      .map(normalizeUrl);
    return [...new Set(urls.length ? urls : sameOrigin)];
  }

  private async resolveBase(): Promise<string> {
    if (this.activeBase) return this.activeBase;
    const urls = this.candidates();
    if (!urls.length) throw new ApiError('Ustaw adres Home Assistanta w Ustawieniach.');
    for (const url of urls) {
      try {
        const resp = await fetchWithTimeout(
          `${url}/api/`,
          { headers: { Authorization: `Bearer ${this.settings.token}` } },
          urls.length > 1 && url === urls[0] ? QUICK_TIMEOUT : DEFAULT_TIMEOUT,
        );
        if (resp.status === 401) throw new ApiError('Token odrzucony przez Home Assistanta.', 401);
        if (resp.ok) {
          this.activeBase = url;
          return url;
        }
      } catch (err) {
        if (err instanceof ApiError) throw err;
      }
    }
    throw new ApiError('Nie mogę połączyć się z Home Assistantem (sprawdź adres i sieć).');
  }

  private async request<T>(
    path: string,
    options: { method?: string; body?: unknown; query?: Record<string, string | undefined>; timeout?: number } = {},
  ): Promise<T> {
    const base = await this.resolveBase();
    const query = new URLSearchParams();
    if (this.settings.profileId) query.set('profile', this.settings.profileId);
    for (const [k, v] of Object.entries(options.query ?? {})) if (v !== undefined) query.set(k, v);
    const qs = query.toString();
    let resp: Response;
    try {
      resp = await fetchWithTimeout(
        `${base}/api/kalorie${path}${qs ? `?${qs}` : ''}`,
        {
          method: options.method ?? 'GET',
          headers: {
            Authorization: `Bearer ${this.settings.token}`,
            'Content-Type': 'application/json',
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        },
        options.timeout ?? DEFAULT_TIMEOUT,
      );
    } catch (err) {
      this.activeBase = null; // następnym razem sprawdź adresy od nowa (np. wyjście z domu)
      const aborted = err instanceof Error && err.name === 'AbortError';
      throw new ApiError(aborted ? 'Przekroczono czas oczekiwania na odpowiedź.' : 'Brak połączenia z Home Assistantem.');
    }
    const text = await resp.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!resp.ok) {
      const jsonMessage =
        data !== null && typeof data === 'object' && 'message' in data
          ? String((data as { message: unknown }).message)
          : '';
      const message = jsonMessage || text || `Błąd ${resp.status}`;
      if (resp.status === 404 && !text.includes('Kalorie') && !text.includes('posiłku'))
        throw new ApiError('Integracja Kalorie nie jest zainstalowana w Home Assistancie.', 404);
      throw new ApiError(message, resp.status);
    }
    return data as T;
  }

  profiles() {
    return this.request<{ profiles: ProfileInfo[]; user: string | null }>('/profiles');
  }

  summary(date?: string) {
    return this.request<Summary>('/summary', { query: { date } });
  }

  meals(from: string, to: string) {
    return this.request<{ meals: Meal[] }>('/meals', { query: { from, to } });
  }

  /** Pełny adres zasobu HA (np. podpisanego zdjęcia) — po pierwszym udanym zapytaniu. */
  absoluteUrl(path: string | null | undefined): string | null {
    if (!path || !this.activeBase) return null;
    return `${this.activeBase}${path}`;
  }

  addMeal(meal: {
    date: string;
    time: string;
    name: string;
    items: FoodItem[];
    from_photo?: boolean;
    template_id?: string | null;
  }) {
    return this.request<Meal>('/meals', { method: 'POST', body: meal });
  }

  updateMeal(id: string, meal: Partial<Pick<Meal, 'date' | 'time' | 'name' | 'items'>>) {
    return this.request<Meal>(`/meals/${id}`, { method: 'PUT', body: meal });
  }

  deleteMeal(id: string) {
    return this.request<{ deleted: string }>(`/meals/${id}`, { method: 'DELETE' });
  }

  parse(input: { image_base64?: string; media_type?: string; text?: string; hint?: string }) {
    return this.request<ParseResult>('/parse', { method: 'POST', body: input, timeout: PARSE_TIMEOUT });
  }

  weights(days: number) {
    return this.request<{ series: WeightPoint[] }>('/weight', { query: { days: String(days) } });
  }

  addWeight(kg: number, date?: string) {
    return this.request<{ date: string; kg: number }>('/weight', { method: 'POST', body: { kg, date } });
  }

  deleteWeight(date: string) {
    return this.request<{ deleted: string }>(`/weight/${date}`, { method: 'DELETE' });
  }

  foods(q?: string) {
    return this.request<{ foods: FoodEntry[] }>('/foods', { query: { q } });
  }

  saveFood(food: Omit<FoodEntry, 'key'>) {
    return this.request<FoodEntry>('/foods', { method: 'POST', body: food });
  }

  deleteFood(key: string) {
    return this.request<{ deleted: string }>(`/foods/${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  templates(category?: string) {
    return this.request<{ templates: MealTemplate[] }>('/templates', { query: { category } });
  }

  template(id: string) {
    return this.request<MealTemplate>(`/templates/${id}`);
  }

  addTemplate(input: TemplateInput) {
    return this.request<MealTemplate>('/templates', { method: 'POST', body: input, timeout: 60000 });
  }

  updateTemplate(id: string, input: Partial<TemplateInput>) {
    return this.request<MealTemplate>(`/templates/${id}`, { method: 'PUT', body: input, timeout: 60000 });
  }

  deleteTemplate(id: string) {
    return this.request<{ deleted: string }>(`/templates/${id}`, { method: 'DELETE' });
  }

  profile() {
    return this.request<Profile>('/profile');
  }

  updateProfile(changes: Partial<Profile>) {
    return this.request<Profile>('/profile', { method: 'PUT', body: changes });
  }

  syncGarmin() {
    return this.request<{ ok: boolean; error: string | null; last_sync: string | null }>('/garmin/sync', {
      method: 'POST',
      timeout: 90000,
    });
  }
}
