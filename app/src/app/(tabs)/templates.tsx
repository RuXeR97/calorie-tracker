import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TemplateRow } from '@/components/TemplateCard';
import { useTheme } from '@/components/theme';
import { Chip, Notice } from '@/components/ui';
import { useConnection } from '@/lib/connection';
import { MEAL_NAMES } from '@/lib/drafts';
import type { MealTemplate } from '@/lib/types';

/** Lista typowych posiłków z filtrem po kategorii. */
export default function TemplatesScreen() {
  const t = useTheme();
  const { api, ready, revision } = useConnection();
  const [templates, setTemplates] = useState<MealTemplate[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!ready || !api.configured) return;
    setLoading(true);
    try {
      setTemplates((await api.templates()).templates);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ready, revision]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const shown = category ? templates.filter((tpl) => tpl.categories.includes(category)) : templates;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
          <Chip label="Wszystkie" selected={category === null} onPress={() => setCategory(null)} />
          {MEAL_NAMES.map((name) => (
            <Chip key={name} label={name} selected={category === name} onPress={() => setCategory(name)} />
          ))}
        </ScrollView>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(tpl) => tpl.id}
        contentContainerStyle={{ padding: 16, paddingTop: 4, paddingBottom: 100 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        ListHeaderComponent={error ? <Notice tone="danger" text={error} /> : undefined}
        ListEmptyComponent={
          loading ? undefined : (
            <View style={{ paddingVertical: 24 }}>
              <Text style={{ color: t.text, fontSize: 16, fontWeight: '600', marginBottom: 6 }}>
                {category ? `Brak typowych posiłków na ${category.toLowerCase()}` : 'Nie masz jeszcze typowych posiłków'}
              </Text>
              <Text style={{ color: t.muted, lineHeight: 20 }}>
                Zapisz posiłki, które jecie często — np. owsiankę na śniadanie. Przy dodawaniu posiłku aplikacja podpowie je
                dla wybranej pory dnia.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <TemplateRow
            template={item}
            photoUri={api.absoluteUrl(item.photo_url)}
            onPress={() => router.push({ pathname: '/template', params: { id: item.id } })}
          />
        )}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Nowy typowy posiłek"
        onPress={() => router.push({ pathname: '/template', params: category ? { category } : {} })}
        style={({ pressed }) => [s.fab, { backgroundColor: t.primary, opacity: pressed ? 0.85 : 1 }]}
      >
        <MaterialCommunityIcons name="plus" size={24} color={t.onPrimary} />
        <Text style={{ color: t.onPrimary, fontWeight: '700', fontSize: 16 }}>Nowy typowy posiłek</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  filters: { gap: 8, paddingHorizontal: 16, paddingVertical: 12 },
  fab: {
    position: 'absolute',
    right: 16,
    bottom: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 28,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
  },
});
