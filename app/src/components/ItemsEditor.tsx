import { MaterialCommunityIcons } from '@expo/vector-icons';
import { type Dispatch, type SetStateAction, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { applyFood, type Draft, type NumField, toItem } from '@/lib/drafts';
import { itemMacros, num } from '@/lib/format';
import type { FoodEntry } from '@/lib/types';
import { useTheme } from './theme';
import { Card, Chip } from './ui';

/** Lista edytowalnych produktów: nazwa, gramy, kcal/100 g, makro, podpowiedzi ze słownika. */
export function ItemsEditor({
  drafts,
  setDrafts,
  foods,
}: {
  drafts: Draft[];
  setDrafts: Dispatch<SetStateAction<Draft[]>>;
  foods: FoodEntry[];
}) {
  const t = useTheme();
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const update = (key: string, change: Partial<Draft>) =>
    setDrafts((prev) => prev.map((d) => (d.key === key ? { ...d, ...change } : d)));

  const setValue = (d: Draft, field: NumField, value: string) =>
    update(d.key, {
      values: { ...d.values, [field]: value },
      // poprawione wartości odżywcze trafią do słownika jako sprawdzone
      edited: field === 'grams' ? d.edited : true,
    });

  return (
    <>
      {drafts.map((d) => {
        const m = itemMacros(toItem(d));
        const query = d.name.trim().toLowerCase();
        const suggestions =
          focusedKey === d.key && query.length >= 2
            ? foods.filter((f) => f.name.toLowerCase().includes(query) && f.name !== d.name).slice(0, 4)
            : [];
        return (
          <Card key={d.key} style={d.confidence === 'low' ? { borderColor: t.warn, borderWidth: 1.5 } : undefined}>
            <View style={[s.row, { gap: 8 }]}>
              <TextInput
                value={d.name}
                onChangeText={(v) => update(d.key, { name: v })}
                onFocus={() => setFocusedKey(d.key)}
                onBlur={() => setTimeout(() => setFocusedKey((k) => (k === d.key ? null : k)), 200)}
                placeholder="Nazwa produktu"
                placeholderTextColor={t.muted}
                style={[s.nameInput, { color: t.text, borderColor: t.border, backgroundColor: t.input }]}
              />
              <Pressable
                hitSlop={10}
                accessibilityLabel="Usuń produkt"
                onPress={() => setDrafts((p) => p.filter((x) => x.key !== d.key))}
              >
                <MaterialCommunityIcons name="close" size={22} color={t.muted} />
              </Pressable>
            </View>
            {suggestions.length ? (
              <View style={[s.row, { flexWrap: 'wrap', gap: 6, marginTop: 6 }]}>
                {suggestions.map((f) => (
                  <Chip
                    key={f.key}
                    label={`${f.name} · ${num(f.kcal_100)}`}
                    onPress={() => setDrafts((prev) => prev.map((x) => (x.key === d.key ? applyFood(x, f) : x)))}
                  />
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
            <Pressable onPress={() => update(d.key, { expanded: !d.expanded })} style={{ marginTop: 8 }}>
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
    </>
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

export function Badge({ text, color }: { text: string; color: string }) {
  return (
    <View style={[s.badge, { borderColor: color }]}>
      <Text style={{ color, fontSize: 11, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  nameInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16 },
  numInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 16 },
  badge: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
});
