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

import { ItemsEditor } from '@/components/ItemsEditor';
import { TemplateTile } from '@/components/TemplateCard';
import { useTheme } from '@/components/theme';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '@/components/ui';
import { confirm, showError } from '@/lib/confirm';
import { useConnection } from '@/lib/connection';
import { type Draft, emptyDraft, MEAL_NAMES, toDraft, toItem, validateItems } from '@/lib/drafts';
import { defaultMealName, isoDate, num, nowTime, sumMacros } from '@/lib/format';
import { pickPhoto, type PreparedImage, takePhoto } from '@/lib/image';
import type { FoodEntry, MealTemplate } from '@/lib/types';

export default function MealScreen() {
  const t = useTheme();
  const { api, bump, revision } = useConnection();
  const params = useLocalSearchParams<{ id?: string; date?: string; templateId?: string }>();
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
  const [templates, setTemplates] = useState<MealTemplate[]>([]);
  const [showAllTemplates, setShowAllTemplates] = useState(false);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const nameTouched = useRef(false);
  const templateApplied = useRef(false);

  useEffect(() => {
    api.foods().then((r) => setFoods(r.foods)).catch(() => undefined);
  }, [api]);

  const applyTemplate = (tpl: MealTemplate) => {
    if (tpl.id === templateId) return; // już wybrany — bez dublowania składników
    setDrafts((prev) => [...prev.filter((d) => d.name.trim()), ...tpl.items.map(toDraft)]);
    setTemplateId(tpl.id);
    if (!nameTouched.current && tpl.categories.length && !tpl.categories.includes(name)) {
      setName(tpl.categories[0]);
    }
  };

  useEffect(() => {
    api
      .templates()
      .then((r) => {
        setTemplates(r.templates);
        // „Zjedz teraz” z ekranu typowego posiłku
        const pending = params.templateId && !templateApplied.current
          ? r.templates.find((x) => x.id === params.templateId)
          : undefined;
        if (pending) {
          templateApplied.current = true;
          applyTemplate(pending);
        }
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, revision]);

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
        setTemplateId(meal.template_id ?? null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingMeal(false));
  }, [api, editingId, params.date]);

  const items = useMemo(() => drafts.map(toItem), [drafts]);
  const totals = useMemo(() => sumMacros(items), [items]);
  const suggested = useMemo(
    () => (showAllTemplates ? templates : templates.filter((tpl) => tpl.categories.includes(name))),
    [templates, name, showAllTemplates],
  );

  const runParse = async (input: { image?: PreparedImage; text?: string }) => {
    setParsing(true);
    setError(null);
    try {
      const result = await api.parse(
        input.image ? { image_base64: input.image.base64, media_type: input.image.mediaType } : { text: input.text },
      );
      setDrafts((prev) => [...prev.filter((d) => d.name.trim()), ...result.items.map(toDraft)]);
      setUnreadable(result.unreadable);
      if (result.meal_name && !nameTouched.current && MEAL_NAMES.includes(result.meal_name)) setName(result.meal_name);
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

  const save = async () => {
    const problem = validateItems(items);
    if (problem) return setError(problem);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time))
      return setError('Data w formacie RRRR-MM-DD, godzina GG:MM.');
    const valid = items.filter((i) => i.name);
    setSaving(true);
    try {
      if (editingId) await api.updateMeal(editingId, { date, time, name, items: valid });
      else await api.addMeal({ date, time, name, items: valid, from_photo: fromPhoto, template_id: templateId });
      bump();
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const saveAsTemplate = () => {
    const problem = validateItems(items);
    if (problem) return setError(problem);
    router.push({
      pathname: '/template',
      params: {
        prefill: JSON.stringify({ categories: [name], items: items.filter((i) => i.name) }),
      },
    });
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

  const appliedTemplate = templates.find((x) => x.id === templateId);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: editingId ? 'Edycja posiłku' : 'Nowy posiłek' }} />
      <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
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
        </ScrollView>

        {templates.length ? (
          <>
            <SectionTitle
              right={
                <Pressable onPress={() => setShowAllTemplates((v) => !v)} hitSlop={8}>
                  <Text style={{ color: t.primary, fontWeight: '600' }}>
                    {showAllTemplates ? `Tylko: ${name.toLowerCase()}` : 'Pokaż wszystkie'}
                  </Text>
                </Pressable>
              }
            >
              {showAllTemplates ? 'Typowe posiłki' : `Typowe: ${name.toLowerCase()}`}
            </SectionTitle>
            {suggested.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 10, paddingBottom: 12 }}
              >
                {suggested.map((tpl) => (
                  <TemplateTile
                    key={tpl.id}
                    template={tpl}
                    photoUri={api.absoluteUrl(tpl.photo_url)}
                    selected={tpl.id === templateId}
                    onPress={() => applyTemplate(tpl)}
                  />
                ))}
              </ScrollView>
            ) : (
              <Text style={{ color: t.muted, marginBottom: 12 }}>
                Brak typowych posiłków przypisanych do tej pory dnia.
              </Text>
            )}
          </>
        ) : null}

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
        {appliedTemplate ? (
          <Text style={{ color: t.muted, fontSize: 13, marginBottom: 8 }}>
            Z typowego posiłku „{appliedTemplate.name}” — możesz zmienić gramatury.
          </Text>
        ) : null}

        {drafts.length === 0 && !parsing ? (
          <Text style={{ color: t.muted, marginBottom: 12 }}>
            Wybierz typowy posiłek, zrób zdjęcie kartki z listą produktów albo dodaj produkty ręcznie.
          </Text>
        ) : null}

        <ItemsEditor drafts={drafts} setDrafts={setDrafts} foods={foods} />

        <View style={[s.row, { gap: 12, marginTop: 8 }]}>
          <View style={{ flex: 1 }}>
            <Field label="Data" value={date} onChangeText={setDate} placeholder="RRRR-MM-DD" />
          </View>
          <View style={{ flex: 1 }}>
            <Field label="Godzina" value={time} onChangeText={setTime} placeholder="GG:MM" />
          </View>
        </View>
        {drafts.length && !appliedTemplate ? (
          <Button
            title="Zapisz jako typowy posiłek"
            variant="secondary"
            icon={<MaterialCommunityIcons name="bookmark-plus-outline" size={18} color={t.primary} />}
            onPress={saveAsTemplate}
            style={{ marginBottom: 8 }}
          />
        ) : null}
        {editingId ? <Button title="Usuń posiłek" variant="ghost" onPress={remove} style={{ marginBottom: 8 }} /> : null}
        <View style={{ height: 110 }} />
      </ScrollView>

      <View style={[s.footer, { backgroundColor: t.card, borderTopColor: t.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>{num(totals.kcal)} kcal</Text>
          <Text style={{ color: t.muted, fontSize: 12 }}>
            {name} · B {num(totals.protein)} · T {num(totals.fat)} · W {num(totals.carbs)} g
          </Text>
        </View>
        <Button title="Zapisz" onPress={save} loading={saving} disabled={parsing || !drafts.length} />
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  textArea: { minHeight: 100, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16, textAlignVertical: 'top' },
  photo: { width: '100%', height: 220, borderRadius: 12, marginBottom: 12 },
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
