import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme } from '@/components/theme';
import { Button, Card, Notice } from '@/components/ui';
import { confirm } from '@/lib/confirm';
import { useConnection } from '@/lib/connection';
import { num, parseNum } from '@/lib/format';
import type { FoodEntry } from '@/lib/types';

/** Słownik produktów: wartości, których aplikacja używa zamiast szacunków AI. */
export default function FoodsScreen() {
  const t = useTheme();
  const { api } = useConnection();
  const [query, setQuery] = useState('');
  const [foods, setFoods] = useState<FoodEntry[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState({ kcal_100: '', protein_100: '', fat_100: '', carbs_100: '' });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setFoods((await api.foods(query || undefined)).foods);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [api, query]);

  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const startEdit = (f: FoodEntry) => {
    setEditing(f.key);
    setDraft({
      kcal_100: String(f.kcal_100).replace('.', ','),
      protein_100: String(f.protein_100).replace('.', ','),
      fat_100: String(f.fat_100).replace('.', ','),
      carbs_100: String(f.carbs_100).replace('.', ','),
    });
  };

  const save = async (f: FoodEntry) => {
    try {
      await api.saveFood({
        name: f.name,
        kcal_100: parseNum(draft.kcal_100) ?? 0,
        protein_100: parseNum(draft.protein_100) ?? 0,
        fat_100: parseNum(draft.fat_100) ?? 0,
        carbs_100: parseNum(draft.carbs_100) ?? 0,
      });
      setEditing(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = async (f: FoodEntry) => {
    if (!(await confirm('Usunąć ze słownika?', f.name))) return;
    await api.deleteFood(f.key).catch(() => undefined);
    load();
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ padding: 16, paddingBottom: 0 }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Szukaj produktu"
          placeholderTextColor={t.muted}
          style={[s.search, { color: t.text, borderColor: t.border, backgroundColor: t.card }]}
        />
        <Text style={{ color: t.muted, fontSize: 12, marginVertical: 8 }}>
          Produkty zapamiętane z posiłków. Wartości ze słownika mają pierwszeństwo przed szacunkami AI — popraw je raz (np. z
          etykiety), a kolejne posiłki policzą się dokładnie.
        </Text>
        {error ? <Notice tone="danger" text={error} /> : null}
      </View>
      <FlatList
        data={foods}
        keyExtractor={(f) => f.key}
        contentContainerStyle={{ padding: 16, paddingTop: 4 }}
        ListEmptyComponent={<Text style={{ color: t.muted }}>Słownik jest pusty — uzupełni się sam po zapisaniu posiłków.</Text>}
        renderItem={({ item: f }) => (
          <Card style={{ paddingVertical: 12 }}>
            <View style={[s.row, { gap: 8 }]}>
              <Pressable style={{ flex: 1 }} onPress={() => (editing === f.key ? setEditing(null) : startEdit(f))}>
                <Text style={{ color: t.text, fontWeight: '600', fontSize: 15 }}>
                  {f.name} {f.verified ? <MaterialCommunityIcons name="check-decagram" size={14} color={t.primary} /> : null}
                </Text>
                <Text style={{ color: t.muted, fontSize: 13 }}>
                  {num(f.kcal_100)} kcal · B {num(f.protein_100, 1)} · T {num(f.fat_100, 1)} · W {num(f.carbs_100, 1)} / 100 g
                </Text>
              </Pressable>
              <Pressable hitSlop={10} onPress={() => remove(f)}>
                <MaterialCommunityIcons name="trash-can-outline" size={20} color={t.muted} />
              </Pressable>
            </View>
            {editing === f.key ? (
              <View style={{ marginTop: 10 }}>
                <View style={[s.row, { gap: 8 }]}>
                  {(['kcal_100', 'protein_100', 'fat_100', 'carbs_100'] as const).map((field) => (
                    <View key={field} style={{ flex: 1 }}>
                      <TextInput
                        value={draft[field]}
                        onChangeText={(v) => setDraft({ ...draft, [field]: v })}
                        keyboardType="decimal-pad"
                        style={[s.input, { color: t.text, borderColor: t.border, backgroundColor: t.input }]}
                      />
                      <Text style={{ color: t.muted, fontSize: 11 }}>
                        {{ kcal_100: 'kcal', protein_100: 'białko', fat_100: 'tłuszcz', carbs_100: 'węgl.' }[field]}
                      </Text>
                    </View>
                  ))}
                </View>
                <Button title="Zapisz wartości" variant="secondary" onPress={() => save(f)} style={{ marginTop: 8 }} />
              </View>
            ) : null}
          </Card>
        )}
      />
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  search: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6, fontSize: 15 },
});
