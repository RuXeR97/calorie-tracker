import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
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
import { useTheme } from '@/components/theme';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '@/components/ui';
import { confirm, showError } from '@/lib/confirm';
import { useConnection } from '@/lib/connection';
import { type Draft, emptyDraft, MEAL_NAMES, toDraft, toItem, validateItems } from '@/lib/drafts';
import { num, sumMacros } from '@/lib/format';
import { DISH_PHOTO, pickPhoto, takePhoto } from '@/lib/image';
import type { FoodEntry, FoodItem } from '@/lib/types';

interface Prefill {
  name?: string;
  categories?: string[];
  items?: FoodItem[];
}

/** Edytor typowego posiłku: zdjęcie, nazwa, kategorie, składniki. */
export default function TemplateScreen() {
  const t = useTheme();
  const { api, bump } = useConnection();
  const params = useLocalSearchParams<{ id?: string; category?: string; prefill?: string }>();
  const editingId = params.id;

  const prefill = useMemo<Prefill>(() => {
    try {
      return params.prefill ? (JSON.parse(params.prefill) as Prefill) : {};
    } catch {
      return {};
    }
  }, [params.prefill]);

  const [name, setName] = useState(prefill.name ?? '');
  const [categories, setCategories] = useState<string[]>(
    prefill.categories ?? (params.category ? [params.category] : []),
  );
  const [drafts, setDrafts] = useState<Draft[]>(() => (prefill.items ?? []).map(toDraft));
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const [foods, setFoods] = useState<FoodEntry[]>([]);
  const [textMode, setTextMode] = useState(false);
  const [text, setText] = useState('');
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(Boolean(editingId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.foods().then((r) => setFoods(r.foods)).catch(() => undefined);
  }, [api]);

  useEffect(() => {
    if (!editingId) return;
    api
      .template(editingId)
      .then((tpl) => {
        setName(tpl.name);
        setCategories(tpl.categories);
        setDrafts(tpl.items.map(toDraft));
        setPhotoUri(api.absoluteUrl(tpl.photo_url));
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoading(false));
  }, [api, editingId]);

  const items = useMemo(() => drafts.map(toItem), [drafts]);
  const totals = useMemo(() => sumMacros(items), [items]);

  const toggleCategory = (category: string) =>
    setCategories((prev) => (prev.includes(category) ? prev.filter((c) => c !== category) : [...prev, category]));

  const choosePhoto = async (gallery: boolean) => {
    try {
      const image = gallery ? await pickPhoto(DISH_PHOTO) : await takePhoto(DISH_PHOTO);
      if (!image) return;
      setPhotoUri(image.uri);
      setPhotoBase64(image.base64);
      setRemovePhoto(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const parseIngredients = async (input: { gallery?: boolean; text?: string }) => {
    setParsing(true);
    setError(null);
    try {
      let result;
      if (input.text !== undefined) {
        result = await api.parse({ text: input.text });
      } else {
        const image = input.gallery ? await pickPhoto() : await takePhoto();
        if (!image) return;
        result = await api.parse({ image_base64: image.base64, media_type: image.mediaType });
      }
      setDrafts((prev) => [...prev.filter((d) => d.name.trim()), ...result.items.map(toDraft)]);
      setUnreadable(result.unreadable);
      if (!name.trim() && result.meal_name && !MEAL_NAMES.includes(result.meal_name)) setName(result.meal_name);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setParsing(false);
    }
  };

  const save = async () => {
    if (!name.trim()) return setError('Nadaj nazwę, np. „Owsianka z bananem”.');
    const problem = validateItems(items);
    if (problem) return setError(problem);
    setSaving(true);
    setError(null);
    const payload = {
      name: name.trim(),
      categories,
      items: items.filter((i) => i.name),
      ...(photoBase64 ? { photo_base64: photoBase64 } : {}),
      ...(removePhoto ? { remove_photo: true } : {}),
    };
    try {
      if (editingId) await api.updateTemplate(editingId, payload);
      else await api.addTemplate(payload);
      bump();
      router.back();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editingId || !(await confirm('Usunąć typowy posiłek?', name))) return;
    try {
      await api.deleteTemplate(editingId);
      bump();
      router.back();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const eatNow = () => {
    if (!editingId) return;
    router.replace({ pathname: '/meal', params: { templateId: editingId } });
  };

  if (loading) {
    return (
      <View style={[s.center, { backgroundColor: t.bg }]}>
        <ActivityIndicator color={t.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: editingId ? 'Typowy posiłek' : 'Nowy typowy posiłek' }} />
      <ScrollView contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
        {photoUri ? (
          <View>
            <Image source={{ uri: photoUri }} style={[s.photo, { backgroundColor: t.card }]} resizeMode="cover" />
            <View style={[s.row, { gap: 8, marginBottom: 12 }]}>
              <Button title="Zmień zdjęcie" variant="secondary" onPress={() => choosePhoto(false)} style={{ flex: 1 }} />
              <Button
                title="Usuń"
                variant="ghost"
                onPress={() => {
                  setPhotoUri(null);
                  setPhotoBase64(null);
                  setRemovePhoto(true);
                }}
              />
            </View>
          </View>
        ) : (
          <View style={[s.photoPlaceholder, { borderColor: t.border, backgroundColor: t.card }]}>
            <MaterialCommunityIcons name="image-plus" size={36} color={t.muted} />
            <Text style={{ color: t.muted, marginVertical: 8 }}>Zdjęcie potrawy (opcjonalnie)</Text>
            <View style={[s.row, { gap: 8 }]}>
              <Button
                title="Zrób zdjęcie"
                variant="secondary"
                icon={<MaterialCommunityIcons name="camera" size={18} color={t.primary} />}
                onPress={() => choosePhoto(false)}
              />
              <Button title="Galeria" variant="ghost" onPress={() => choosePhoto(true)} />
            </View>
          </View>
        )}

        <Field label="Nazwa" value={name} onChangeText={setName} placeholder="np. Owsianka z bananem" />

        <Text style={{ color: t.muted, fontSize: 13, marginBottom: 6 }}>Podpowiadaj na:</Text>
        <View style={[s.row, { flexWrap: 'wrap', gap: 8, marginBottom: 4 }]}>
          {MEAL_NAMES.map((category) => (
            <Chip
              key={category}
              label={category}
              selected={categories.includes(category)}
              onPress={() => toggleCategory(category)}
            />
          ))}
        </View>
        <Text style={{ color: t.muted, fontSize: 12, marginBottom: 12 }}>
          {categories.length
            ? 'Posiłek pojawi się w podpowiedziach tylko dla zaznaczonych pór.'
            : 'Bez zaznaczenia posiłek będzie dostępny tylko na liście „Wszystkie”.'}
        </Text>

        <SectionTitle
          right={
            <Pressable onPress={() => setDrafts((p) => [...p, emptyDraft()])} hitSlop={8}>
              <Text style={{ color: t.primary, fontWeight: '600' }}>+ Dodaj produkt</Text>
            </Pressable>
          }
        >
          Składniki
        </SectionTitle>

        <View style={[s.row, { gap: 8, marginBottom: 4 }]}>
          <Button
            title="Zdjęcie listy"
            variant="secondary"
            icon={<MaterialCommunityIcons name="text-recognition" size={18} color={t.primary} />}
            onPress={() => parseIngredients({})}
            disabled={parsing}
            style={{ flex: 1 }}
          />
          <Button title="Galeria" variant="ghost" onPress={() => parseIngredients({ gallery: true })} disabled={parsing} />
        </View>
        <Pressable onPress={() => setTextMode((v) => !v)} style={{ paddingVertical: 10 }}>
          <Text style={{ color: t.primary, fontWeight: '600' }}>{textMode ? '▾' : '▸'} Wpisz listę tekstem</Text>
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
              onPress={() => parseIngredients({ text })}
              disabled={!text.trim() || parsing}
              style={{ marginTop: 10 }}
            />
          </Card>
        ) : null}

        {parsing ? (
          <Card style={{ alignItems: 'center' }}>
            <ActivityIndicator color={t.primary} />
            <Text style={{ color: t.muted, marginTop: 8 }}>Claude czyta listę i liczy kalorie…</Text>
          </Card>
        ) : null}
        {error ? <Notice tone="danger" text={error} /> : null}
        {unreadable.length ? <Notice text={`Nie udało się odczytać: ${unreadable.join(', ')}`} /> : null}

        <ItemsEditor drafts={drafts} setDrafts={setDrafts} foods={foods} />
        {!drafts.length && !parsing ? (
          <Text style={{ color: t.muted, marginBottom: 12 }}>
            Dodaj składniki ze zdjęcia kartki, tekstem albo ręcznie. Gramatury będzie można zmienić przy każdym posiłku.
          </Text>
        ) : null}

        {editingId ? (
          <View style={{ gap: 8, marginTop: 4 }}>
            <Button title="Zjedz teraz" variant="secondary" onPress={eatNow} />
            <Button title="Usuń typowy posiłek" variant="ghost" onPress={remove} />
          </View>
        ) : null}
        <View style={{ height: 110 }} />
      </ScrollView>

      <View style={[s.footer, { backgroundColor: t.card, borderTopColor: t.border }]}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>{num(totals.kcal)} kcal</Text>
          <Text style={{ color: t.muted, fontSize: 12 }}>
            B {num(totals.protein)} · T {num(totals.fat)} · W {num(totals.carbs)} g
          </Text>
        </View>
        <Button title="Zapisz" onPress={save} loading={saving} disabled={parsing} />
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 14, marginBottom: 8 },
  photoPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 14,
    paddingVertical: 20,
    marginBottom: 14,
  },
  textArea: { minHeight: 100, borderWidth: 1, borderRadius: 10, padding: 10, fontSize: 16, textAlignVertical: 'top' },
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
