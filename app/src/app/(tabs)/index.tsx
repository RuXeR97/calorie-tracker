import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/components/theme';
import { Button, Card, MacroBar, Notice, Ring, SectionTitle, Stat } from '@/components/ui';
import { confirm, showError } from '@/lib/confirm';
import { useConnection } from '@/lib/connection';
import { dayLabel, duration, isoDate, num, shiftDate } from '@/lib/format';
import type { Activity, Meal, Summary } from '@/lib/types';

const ACTIVITY_ICONS: Record<string, keyof typeof MaterialCommunityIcons.glyphMap> = {
  running: 'run',
  trail_running: 'run',
  treadmill_running: 'run',
  walking: 'walk',
  hiking: 'hiking',
  cycling: 'bike',
  indoor_cycling: 'bike',
  strength_training: 'dumbbell',
  swimming: 'swim',
  lap_swimming: 'swim',
};

export default function TodayScreen() {
  const t = useTheme();
  const { api, ready, revision, bump } = useConnection();
  const [date, setDate] = useState(isoDate());
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!ready || !api.configured) return;
    setLoading(true);
    try {
      setSummary(await api.summary(date));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // revision: odśwież po zapisaniu posiłku albo wagi
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, date, ready, revision]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const removeMeal = async (meal: Meal) => {
    if (!(await confirm('Usunąć posiłek?', `${meal.name} (${num(meal.totals?.kcal)} kcal)`))) return;
    try {
      await api.deleteMeal(meal.id);
      bump();
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  if (ready && !api.configured) {
    return (
      <ScrollView contentContainerStyle={[s.container, { backgroundColor: t.bg }]}>
        <Card>
          <Text style={[s.h2, { color: t.text }]}>Połącz aplikację z Home Assistantem</Text>
          <Text style={{ color: t.muted, marginVertical: 8, lineHeight: 20 }}>
            Dane (posiłki, waga, Garmin) trzyma integracja „Kalorie” w Twoim Home Assistancie. Wpisz jego adres i token w
            ustawieniach.
          </Text>
          <Button title="Przejdź do ustawień" onPress={() => router.navigate('/settings')} />
        </Card>
      </ScrollView>
    );
  }

  const target = summary?.target_kcal ?? null;
  const eaten = summary?.eaten.kcal ?? 0;
  const remaining = summary?.remaining_kcal ?? null;
  const macroKcal = summary ? summary.eaten.protein * 4 + summary.eaten.fat * 9 + summary.eaten.carbs * 4 : 0;
  const today = summary?.today ?? isoDate();

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView
        contentContainerStyle={s.container}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      >
        <View style={s.dateRow}>
          <Pressable hitSlop={12} onPress={() => setDate(shiftDate(date, -1))}>
            <MaterialCommunityIcons name="chevron-left" size={30} color={t.text} />
          </Pressable>
          <Pressable onPress={() => setDate(isoDate())}>
            <Text style={[s.dateText, { color: t.text }]}>{dayLabel(date, today)}</Text>
          </Pressable>
          <Pressable hitSlop={12} disabled={date >= today} onPress={() => setDate(shiftDate(date, 1))}>
            <MaterialCommunityIcons name="chevron-right" size={30} color={date >= today ? t.border : t.text} />
          </Pressable>
        </View>

        {error ? <Notice tone="danger" text={error} /> : null}

        <Card style={{ alignItems: 'center' }}>
          <Ring value={eaten} max={target ?? 0}>
            <Text style={[s.big, { color: t.text }]}>{num(eaten)}</Text>
            <Text style={{ color: t.muted }}>{target ? `z ${num(target)} kcal` : 'kcal'}</Text>
          </Ring>
          <Text style={[s.remaining, { color: remaining !== null && remaining < 0 ? t.warn : t.text }]}>
            {remaining === null
              ? 'Cel pojawi się po synchronizacji z Garminem lub uzupełnieniu profilu'
              : remaining >= 0
                ? `Zostało ${num(remaining)} kcal`
                : `Ponad cel o ${num(-remaining)} kcal`}
          </Text>
          <View style={[s.row, { gap: 16, marginTop: 14, alignSelf: 'stretch' }]}>
            <MacroBar label="Białko" grams={summary?.eaten.protein ?? 0} color={t.protein} share={macroKcal ? (summary!.eaten.protein * 4) / macroKcal : 0} />
            <MacroBar label="Tłuszcz" grams={summary?.eaten.fat ?? 0} color={t.fat} share={macroKcal ? (summary!.eaten.fat * 9) / macroKcal : 0} />
            <MacroBar label="Węglowodany" grams={summary?.eaten.carbs ?? 0} color={t.carbs} share={macroKcal ? (summary!.eaten.carbs * 4) / macroKcal : 0} />
          </View>
        </Card>

        {summary?.warnings.map((w) => <Notice key={w} text={w} />)}

        <SectionTitle>Posiłki</SectionTitle>
        {summary && summary.meals.length === 0 ? (
          <Text style={{ color: t.muted, marginBottom: 12 }}>Brak posiłków tego dnia.</Text>
        ) : null}
        {summary?.meals.map((meal) => (
          <Pressable
            key={meal.id}
            onPress={() => router.push({ pathname: '/meal', params: { id: meal.id, date: meal.date } })}
            onLongPress={() => removeMeal(meal)}
          >
            <Card style={{ paddingVertical: 12 }}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.mealName, { color: t.text }]}>
                    {meal.name} <Text style={{ color: t.muted, fontWeight: '400' }}>· {meal.time}</Text>
                  </Text>
                  <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
                    {meal.items.map((i) => i.name).join(', ')}
                  </Text>
                  {meal.added_by ? <Text style={{ color: t.muted, fontSize: 12 }}>dodał(a): {meal.added_by}</Text> : null}
                </View>
                <Text style={[s.mealKcal, { color: t.text }]}>{num(meal.totals?.kcal)}</Text>
                <Text style={{ color: t.muted }}> kcal</Text>
              </View>
            </Card>
          </Pressable>
        ))}

        {summary?.garmin_status.configured ? (
          <>
            <SectionTitle>Garmin</SectionTitle>
            <Card>
              <View style={s.row}>
                <Stat label="Spalone" value={`${num(summary.garmin_today?.total_kcal)}`} sub="kcal łącznie" />
                <Stat label="Aktywne" value={`${num(summary.garmin_today?.active_kcal)}`} sub="kcal" />
                <Stat label="Kroki" value={num(summary.garmin_today?.steps)} />
              </View>
              {summary.activities.map((a) => (
                <ActivityRow key={a.id} activity={a} />
              ))}
              {summary.garmin_status.error ? (
                <Text style={{ color: t.danger, marginTop: 8, fontSize: 13 }}>{summary.garmin_status.error}</Text>
              ) : null}
            </Card>
          </>
        ) : null}
        <View style={{ height: 90 }} />
      </ScrollView>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dodaj posiłek"
        onPress={() => router.push({ pathname: '/meal', params: { date } })}
        style={({ pressed }) => [s.fab, { backgroundColor: t.primary, opacity: pressed ? 0.85 : 1 }]}
      >
        <MaterialCommunityIcons name="camera-plus-outline" size={24} color={t.onPrimary} />
        <Text style={{ color: t.onPrimary, fontWeight: '700', fontSize: 16 }}>Dodaj posiłek</Text>
      </Pressable>
    </View>
  );
}

function ActivityRow({ activity }: { activity: Activity }) {
  const t = useTheme();
  const icon = (activity.type && ACTIVITY_ICONS[activity.type]) || 'heart-pulse';
  return (
    <View style={[s.row, { marginTop: 12, gap: 10 }]}>
      <MaterialCommunityIcons name={icon} size={22} color={t.primary} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontWeight: '600' }}>{activity.name}</Text>
        <Text style={{ color: t.muted, fontSize: 13 }}>
          {[
            activity.distance_m ? `${num(activity.distance_m / 1000, 2)} km` : null,
            duration(activity.duration_s),
            activity.start?.slice(11, 16),
          ]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>
      <Text style={{ color: t.text, fontWeight: '600' }}>{num(activity.kcal)} kcal</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
  dateRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  dateText: { fontSize: 18, fontWeight: '700', textTransform: 'capitalize' },
  big: { fontSize: 36, fontWeight: '800' },
  remaining: { fontSize: 16, fontWeight: '600', marginTop: 10, textAlign: 'center' },
  h2: { fontSize: 18, fontWeight: '700' },
  mealName: { fontSize: 16, fontWeight: '600' },
  mealKcal: { fontSize: 18, fontWeight: '700' },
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
