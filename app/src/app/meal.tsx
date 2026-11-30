import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useTheme } from '@/components/theme';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '@/components/ui';
import { confirm, showError } from '@/lib/confirm';
import { useConnection } from '@/lib/connection';
import { defaultMealName, isoDate, itemMacros, num, nowTime, parseNum, sumMacros } from '@/lib/format';
import { pickPhoto, type PreparedImage, takePhoto } from '@/lib/image';
import type { FoodEntry, FoodItem } from '@/lib/types';

const MEAL_NAMES = ['Śniadanie', 'II śniadanie', 'Obiad', 'Podwieczorek', 'Kolacja', 'Przekąska'];
const NUM_FIELDS = ['grams', 'kcal_100', 'protein_100', 'fat_100', 'carbs_100'] as const;
type NumField = (typeof NUM_FIELDS)[number];

interface Draft {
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
const newKey = () => `d${Date.now()}_${keySeq++}`;
const str = (v: number | undefined) => (v === undefined || v === null ? '' : String(v).replace('.', ','));

function toDraft(item: FoodItem): Draft {
  return {
    key: newKey(),
    name: item.name,
    values: {
      grams: str(item.grams),
      kcal_100: str(item.kcal_100),
      protein_100: str(item.protein_100),
      fat_100: str(item.fat_100),
      carbs_100: str(item.carbs_100),
    },
    source: item.source ?? 'manual',
    confidence: item.confidence,
    note: item.note,
    edited: Boolean(item.edited),
    expanded: false,
  };
}

function toItem(d: Draft): FoodItem {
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

const emptyDraft = (): Draft => ({
  key: newKey(),
  name: '',
  values: { grams: '', kcal_100: '', protein_100: '', fat_100: '', carbs_100: '' },
  source: 'manual',
  edited: true,
  expanded: false,
});

export default function MealScreen() {
  const t = useTheme();
  const { api, bump } = useConnection();
  const params = useLocalSearchParams<{ id?: string; date?: string }>();
  const editingId = params.id;

  const [date, setDate] = useState(params.date ?? isoDate());
  const [time, setTime] = useState(nowTime());
  const [name, setName] = useState<string>(defaultMealName(nowTime()));
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [photo, setPhoto] = useState<PreparedImage | null>(null);
  const [fromPhoto, setFromPhoto] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const [text, setText] = useState('');
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingMeal, setLoadingMeal] = useState(Boolean(editingId));
  const [error, setError] = useState<string | null>(null);
  const [foods, setFoods] = useState<FoodEntry[]>([]);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const nameTouched = useRef(false);

  useEffect(() => {
    api.foods().then((r) => setFoods(r.foods)).catch(() => undefined);
  }, [api]);

  useEffect(() => {
    if (!editingId || !params.date) return;
    api
      .meals(params.date, params.date)
      .then(({ meals }) => {
        const meal = meals.find((m) => m.id === editingId);
        if (!meal) throw new Error('Nie znaleziono posiłku.');
        setDate(meal.date);
        setTime(meal.time);
        setName(meal.name);
        nameTouched.current = true;
        setDrafts(meal.items.map(toDraft));
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingMeal(false));
  }, [api, editingId, params.date]);

  const items = useMemo(() => drafts.map(toItem), [drafts]);
  const totals = useMemo(() => sumMacros(items), [items]);

  const runParse = async (input: { image?: PreparedImage; text?: string }) => {
    setParsing(true);
    setError(null);
    try {
      const result = await api.parse(
        input.image ? { image_base64: input.image.base64, media_type: input.image.mediaType } : { text: input.text },
      );
      setDrafts((prev) => [...prev.filter((d) => d.name.trim()), ...result.items.map(toDraft)]);
      setUnreadable(result.unreadable);
      if (result.meal_name && !nameTouched.current) setName(result.meal_name);
      if (input.image) setFromPhoto(true);
      if (!result.items.length) setError('Nie udało się odczytać żadnego produktu. Spróbuj wyraźniejszego zdjęcia.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsing(false);
    }
  };

  const fromCamera = async (gallery: boolean) => {
    try {
      const image = gallery ? await pickPhoto() : await takePhoto();
      if (!image) return;
      setPhoto(image);
      await runParse({ image });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const updateDraft = (key: string, change: Partial<Draft>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...change } : d)));

  const setValue = (d: Draft, field: NumField, value: string) =>
    updateDraft(d.key, {
      values: { ...d.values, [field]: value },
      // poprawione wartości odżywcze trafią do słownika jako sprawdzone
      edited: field === 'grams' ? d.edited : true,
    });

  const applyFood = (d: Draft, food: FoodEntry) =>
    updateDraft(d.key, {
      name: food.name,
      values: {
        ...d.values,
        kcal_100: str(food.kcal_100),
        protein_100: str(food.protein_100),
        fat_100: str(food.fat_100),
        carbs_100: str(food.carbs_100),
      },
      source: 'dict',
      edited: false,
      confidence: undefined,
      note: undefined,
    });

  const save = async () => {
    const valid = items.filter((i) => i.name);
    if (!valid.length) return setError('Dodaj przynajmniej jeden produkt.');
    if (valid.some((i) => i.grams <= 0)) return setError('Uzupełnij gramaturę wszystkich produktów.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
      return setError('Data w formacie RRRR-MM-DD, godzina GG:MM.');
    setSaving(true);
    try {
      if (editingId) await api.updateMeal(editingId, { date, time, name, items: valid });
      else await api.addMeal({ date, time, name, items: valid, from_photo: fromPhoto });
      bump();
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editingId || !(await confirm('Usunąć posiłek?', name))) return;
    try {
      await api.deleteMeal(editingId);
      bump();
      router.back();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  if (loadingMeal) {
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <ActivityIndicator color={t.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: editingId ? 'Edycja posiłku' : 'Nowy posiłek' }} />
      <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
        <View style={[s.row, { gap: 8 }]}>
          <Button
            title="Zdjęcie kartki"
            icon={<MaterialCommunityIcons name="camera" size={20} color={t.onPrimary} />}
            onPress={() => fromCamera(false)}
            disabled={parsing}
            style={{ flex: 1 }}
          />
          <Button
            title="Galeria"
            variant="secondary"
            icon={<MaterialCommunityIcons name="image-outline" size={20} color={t.primary} />}
            onPress={() => fromCamera(true)}
            disabled={parsing}
          />
        </View>
        <Pressable onPress={() => setTextMode((v) => !v)} style={{ paddingVertical: 12 }}>
          <Text style={{ color: t.primary, fontWeight: '600' }}>
            {textMode ? '▾ Wpisz listę tekstem' : '▸ Wpisz listę tekstem (np. „twaróg 200 g, chleb 2 kromki”)'}
          </Text>
        </Pressable>
        {textMode ? (
          <Card>
            <TextInput
              multiline
              value={text}
              onChangeText={setText}
              placeholder={'płatki owsiane 60 g\nmleko 2% 200 ml\nbanan 1 szt.'}
              placeholderTextColor={t.muted}
              style={[s.textArea, { color: t.text, backgroundColor: t.input, borderColor: t.border }]}
            />
            <Button
              title="Policz kalorie"
              variant="secondary"
              onPress={() => runParse({ text })}
              disabled={!text.trim() || parsing}
              style={{ marginTop: 10 }}
            />
          </Card>
        ) : null}

        {photo ? <Image source={{ uri: photo.uri }} style={[s.photo, { backgroundColor: t.card }]} resizeMode="contain" /> : null}

        {parsing ? (
          <Card style={{ alignItems: 'center' }}>
            <ActivityIndicator color={t.primary} />
            <Text style={{ color: t.muted, marginTop: 8 }}>Claude czyta listę i liczy kalorie…</Text>
          </Card>
        ) : null}

        {error ? <Notice tone="danger" text={error} /> : null}
        {unreadable.length ? (
          <Notice text={`Nie udało się odczytać: ${unreadable.join(', ')} — dopisz ręcznie.`} />
        ) : null}

        <SectionTitle
          right={
            <Pressable onPress={() => setDrafts((p) => [...p, emptyDraft()])} hitSlop={8}>
              <Text style={{ color: t.primary, fontWeight: '600' }}>+ Dodaj produkt</Text>
            </Pressable>
          }
        >
          Produkty
        </SectionTitle>

        {drafts.length === 0 && !parsing ? (
          <Text style={{ color: t.muted, marginBottom: 12 }}>
            Zrób zdjęcie kartki z listą produktów i wagą albo dodaj produkty ręcznie.
          </Text>
        ) : null}

        {drafts.map((d) => {
          const item = toItem(d);
          const m = itemMacros(item);
          const suggestions =
            focusedKey === d.key && d.name.trim().length >= 2
              ? foods
                  .filter((f) => f.name.toLowerCase().includes(d.name.trim().toLowerCase()) && f.name !== d.name)
                  .slice(0, 4)
              : [];
          const lowConfidence = d.confidence === 'low';
          return (
            <Card key={d.key} style={lowConfidence ? { borderColor: t.warn, borderWidth: 1.5 } : undefined}>
              <View style={[s.row, { gap: 8 }]}>
                <TextInput
                  value={d.name}
                  onChangeText={(v) => updateDraft(d.key, { name: v })}
                  onFocus={() => setFocusedKey(d.key)}
                  onBlur={() => setTimeout(() => setFocusedKey((k) => (k === d.key ? null : k)), 200)}
                  placeholder="Nazwa produktu"
                  placeholderTextColor={t.muted}
                  style={[s.nameInput, { color: t.text, borderColor: t.border, backgroundColor: t.input }]}
                />
                <Pressable hitSlop={10} onPress={() => setDrafts((p) => p.filter((x) => x.key !== d.key))}>
                  <MaterialCommunityIcons name="close" size={22} color={t.muted} />
                </Pressable>
              </View>
              {suggestions.length ? (
                <View style={[s.row, { flexWrap: 'wrap', gap: 6, marginTop: 6 }]}>
                  {suggestions.map((f) => (
                    <Chip key={f.key} label={`${f.name} · ${num(f.kcal_100)}`} onPress={() => applyFood(d, f)} />
                  ))}
                </View>
              ) : null}
              <View style={[s.row, { gap: 8, marginTop: 8 }]}>
                <NumInput label="g" value={d.values.grams} onChange={(v) => setValue(d, 'grams', v)} />
                <NumInput label="kcal/100 g" value={d.values.kcal_100} onChange={(v) => setValue(d, 'kcal_100', v)} />
                <View style={{ flex: 1.1, alignItems: 'flex-end' }}>
                  <Text style={{ color: t.text, fontSize: 18, fontWeight: '700' }}>{num(m.kcal)}</Text>
                  <Text style={{ color: t.muted, fontSize: 12 }}>kcal</Text>
                </View>
              </View>
              <Pressable onPress={() => updateDraft(d.key, { expanded: !d.expanded })} style={{ marginTop: 8 }}>
                <Text style={{ color: t.muted, fontSize: 13 }}>
                  B {num(m.protein, 1)} g · T {num(m.fat, 1)} g · W {num(m.carbs, 1)} g {d.expanded ? '▴' : '▾'}
                </Text>
              </Pressable>
              {d.expanded ? (
                <View style={[s.row, { gap: 8, marginTop: 6 }]}>
                  <NumInput label="Białko/100 g" value={d.values.protein_100} onChange={(v) => setValue(d, 'protein_100', v)} />
                  <NumInput label="Tłuszcz/100 g" value={d.values.fat_100} onChange={(v) => setValue(d, 'fat_100', v)} />
                  <NumInput label="Węgl./100 g" value={d.values.carbs_100} onChange={(v) => setValue(d, 'carbs_100', v)} />
                </View>
              ) : null}
              <View style={[s.row, { gap: 6, marginTop: 6, flexWrap: 'wrap' }]}>
                {d.source === 'dict' ? <Badge text="ze słownika" color={t.primary} /> : null}
                {d.source === 'ai' && d.confidence ? (
                  <Badge
                    text={d.confidence === 'high' ? 'AI: pewne' : d.confidence === 'medium' ? 'AI: założenie' : 'AI: niepewne — sprawdź'}
                    color={d.confidence === 'high' ? t.muted : t.warn}
                  />
                ) : null}
                {d.edited && d.source !== 'manual' ? <Badge text="poprawione" color={t.primary} /> : null}
              </View>
              {d.note ? <Text style={{ color: t.muted, fontSize: 12, marginTop: 4 }}>{d.note}</Text> : null}
            </Card>
          );
        })}

        <SectionTitle>Posiłek</SectionTitle>
        <View style={[s.row, { flexWrap: 'wrap', gap: 8, marginBottom: 12 }]}>
          {MEAL_NAMES.map((n) => (
            <Chip
              key={n}
              label={n}
              selected={name === n}
              onPress={() => {
                nameTouched.current = true;
                setName(n);
              }}
            />
          ))}
        </View>
        <View style={[s.row, { gap: 12 }]}>
          <View style={{ flex: 1 }}>
            <Field label="Data" value={date} onChangeText={setDate} placeholder="RRRR-MM-DD" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Godzina" value={time} onChangeText={setTime} placeholder="GG:MM" />
          </View>
        </View>
        {editingId ? <Button title="Usuń posiłek" variant="ghost" onPress={remove} style={{ marginBottom: 8 }} /> : null}
        <View style={{ height: 110 }} />
      </ScrollView>

      <View style={[s.footer, { backgroundColor: t.card, borderTopColor: t.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>{num(totals.kcal)} kcal</Text>
          <Text style={{ color: t.muted, fontSize: 12 }}>
            B {num(totals.protein)} · T {num(totals.fat)} · W {num(totals.carbs)} g
          </Text>
        </View>
        <Button title="Zapisz" onPress={save} loading={saving} disabled={parsing || !drafts.length} />
      </View>
    </KeyboardAvoidingView>
  );
}

function NumInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <TextInput
        value={value}
        onChangeText={onChange}
        keyboardType="decimal-pad"
        selectTextOnFocus
        style={[s.numInput, { color: t.text, borderColor: t.border, backgroundColor: t.input }]}
      />
      <Text style={{ color: t.muted, fontSize: 11, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <View style={[s.badge, { borderColor: color }]}>
      <Text style={{ color, fontSize: 11, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  textArea: { minHeight: 100, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16, textAlignVertical: 'top' },
  photo: { width: '100%', height: 220, borderRadius: 12, marginBottom: 12 },
  nameInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16 },
  numInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16 },
  badge: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    paddingBottom: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
