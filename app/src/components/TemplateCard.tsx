import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Image, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { num } from '@/lib/format';
import type { MealTemplate } from '@/lib/types';
import { useTheme } from './theme';

/** Zdjęcie typowego posiłku albo ikona zastępcza. */
export function TemplatePhoto({ uri, size, style }: { uri: string | null; size: number; style?: ViewStyle }) {
  const t = useTheme();
  if (uri) {
    return <Image source={{ uri }} style={[{ width: size, height: size * 0.75, borderRadius: 10 }, style as object]} />;
  }
  return (
    <View
      style={[
        { width: size, height: size * 0.75, borderRadius: 10, backgroundColor: t.primarySoft },
        s.center,
        style,
      ]}
    >
      <MaterialCommunityIcons name="silverware-variant" size={size / 3} color={t.primary} />
    </View>
  );
}

/** Kafelek w poziomej liście podpowiedzi. */
export function TemplateTile({
  template,
  photoUri,
  onPress,
  selected,
}: {
  template: MealTemplate;
  photoUri: string | null;
  onPress: () => void;
  selected?: boolean;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Wybierz ${template.name}`}
      style={({ pressed }) => [
        s.tile,
        {
          backgroundColor: t.card,
          borderColor: selected ? t.primary : t.border,
          borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <TemplatePhoto uri={photoUri} size={132} />
      <Text numberOfLines={2} style={{ color: t.text, fontWeight: '600', marginTop: 6 }}>
        {template.name}
      </Text>
      <Text style={{ color: t.muted, fontSize: 12 }}>{num(template.totals.kcal)} kcal</Text>
    </Pressable>
  );
}

/** Wiersz na liście typowych posiłków. */
export function TemplateRow({
  template,
  photoUri,
  onPress,
}: {
  template: MealTemplate;
  photoUri: string | null;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        s.row,
        { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.85 : 1 },
      ]}
    >
      <TemplatePhoto uri={photoUri} size={88} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }} numberOfLines={1}>
          {template.name}
        </Text>
        <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
          {template.items.map((i) => i.name).join(', ')}
        </Text>
        <Text style={{ color: t.muted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
          {template.categories.length ? template.categories.join(' · ') : 'bez kategorii'}
          {template.uses ? ` · użyty ${template.uses}×` : ''}
        </Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: t.text, fontSize: 17, fontWeight: '700' }}>{num(template.totals.kcal)}</Text>
        <Text style={{ color: t.muted, fontSize: 12 }}>kcal</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  tile: { width: 148, padding: 8, borderRadius: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 10,
  },
});
