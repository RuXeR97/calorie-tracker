import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useTheme } from '@/components/theme';
import { Button, Card, Chip, Notice, SectionTitle, Stat } from '@/components/ui';
import { WeightChart } from '@/components/WeightChart';
import { useConnection } from '@/lib/connection';
import { isoDate, num, parseNum, shortDate } from '@/lib/format';
import type { Summary, WeightPoint } from '@/lib/types';

const RANGES = [30, 90, 365];
const SOURCE_LABEL: Record<string, string> = {
  mixed: 'z Twojego jedzenia i wagi + Garmin',
  adaptive: 'z Twojego jedzenia i zmian wagi',
  garmin: 'średnia z Garmina',
  formula: 'wzór Mifflina-St Jeora',
};

export default function ProgressScreen() {
  const t = useTheme();
  const { api, ready, revision, bump } = useConnection();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [series, setSeries] = useState<WeightPoint[]>([]);
  const [range, setRange] = useState(90);
  const [weightText, setWeightText] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!ready || !api.configured) return;
    setLoading(true);
    try {
      const [sum, weights] = await Promise.all([api.summary(), api.weights(range)]);
      setSummary(sum);
      setSeries(weights.series);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, ready, range, revision]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const today = summary?.today ?? isoDate();
  const todayWeight = summary?.history.find((h) => h.date === today)?.weight_kg ?? null;

  const saveWeight = async () => {
    const kg = parseNum(weightText);
    if (kg === null || kg < 30 || kg > 300) return setError('Wpisz wagę w kg, np. 106,8');
    setSaving(true);
    try {
      await api.addWeight(kg, today);
      setWeightText('');
      bump();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const w = summary?.weight;
  const tdee = summary?.tdee;
  const history = [...(summary?.history ?? [])].reverse().slice(0, 14);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={s.container}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      keyboardShouldPersistTaps="handled"
    >
      {error ? <Notice tone="danger" text={error} /> : null}

      <Card>
        <Text style={[s.h2, { color: t.text }]}>Poranne ważenie</Text>
        <Text style={{ color: t.muted, marginTop: 2, marginBottom: 10 }}>
          {todayWeight ? `Dziś zapisano ${num(todayWeight, 1)} kg — możesz poprawić.` : 'Najlepiej rano, po toalecie, przed jedzeniem.'}
        </Text>
        <View style={[s.row, { gap: 10 }]}>
          <TextInput
            value={weightText}
            onChangeText={setWeightText}
            keyboardType="decimal-pad"
            placeholder={todayWeight ? num(todayWeight, 1) : '106,8'}
            placeholderTextColor={t.muted}
            onSubmitEditing={saveWeight}
            style={[s.weightInput, { color: t.text, borderColor: t.border, backgroundColor: t.input }]}
          />
          <Text style={{ color: t.muted, fontSize: 18 }}>kg</Text>
          <Button title="Zapisz" onPress={saveWeight} loading={saving} disabled={!weightText} style={{ flex: 1 }} />
        </View>
      </Card>

      <Card>
        <View style={[s.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
          <Text style={[s.h2, { color: t.text }]}>Waga</Text>
          <View style={[s.row, { gap: 6 }]}>
            {RANGES.map((r) => (
              <Chip key={r} label={r === 365 ? 'rok' : `${r} dni`} selected={range === r} onPress={() => setRange(r)} />
            ))}
          </View>
        </View>
        <WeightChart points={series} goal={w?.goal_kg ?? null} />
        <View style={[s.row, { marginTop: 12 }]}>
          <Stat label="Trend" value={w?.trend_kg ? `${num(w.trend_kg, 1)} kg` : '–'} />
          <Stat
            label="Tempo"
            value={w?.rate_kg_week !== null && w?.rate_kg_week !== undefined ? `${w.rate_kg_week > 0 ? '+' : ''}${num(w.rate_kg_week, 2)}` : '–'}
            sub="kg / tydzień"
          />
          <Stat label="Do celu" value={w?.to_goal_kg !== null && w?.to_goal_kg !== undefined ? `${num(w.to_goal_kg, 1)} kg` : '–'} sub={w?.goal_kg ? `cel ${num(w.goal_kg, 1)} kg` : 'ustaw cel'} />
        </View>
        <Text style={{ color: t.muted, fontSize: 12, marginTop: 10 }}>
          Kropki to pomiary, linia to trend — wygładza codzienne wahania wody.
        </Text>
      </Card>

      {summary?.warnings.map((warning) => <Notice key={warning} text={warning} />)}

      <Card>
        <Text style={[s.h2, { color: t.text }]}>Zapotrzebowanie</Text>
        <View style={[s.row, { marginTop: 10 }]}>
          <Stat label="TDEE" value={tdee?.value ? `${num(tdee.value)}` : '–'} sub={tdee?.source ? SOURCE_LABEL[tdee.source] : 'brak danych'} />
          <Stat label="Cel dzienny" value={summary?.target_kcal ? `${num(summary.target_kcal)}` : '–'} sub={`deficyt ${num(summary?.profile.deficit_kcal)} kcal`} />
        </View>
        <View style={{ marginTop: 12, gap: 4 }}>
          <Row
            label="Z jedzenia i wagi"
            value={
              tdee?.adaptive
                ? `${num(tdee.adaptive.tdee)} kcal (${tdee.adaptive.logged_days}/${tdee.adaptive.window_days} dni z jedzeniem)`
                : 'potrzeba ok. 2 tygodni zapisów jedzenia i wagi'
            }
          />
          <Row label="Garmin (śr. 14 dni)" value={tdee?.garmin ? `${num(tdee.garmin.tdee)} kcal` : summary?.garmin_status.configured ? 'brak danych' : 'nie skonfigurowano'} />
          <Row label="Wzór" value={tdee?.formula ? `${num(tdee.formula)} kcal` : 'uzupełnij rok urodzenia w ustawieniach'} />
        </View>
        <Text style={{ color: t.muted, fontSize: 12, marginTop: 10, lineHeight: 17 }}>
          Garmin często zawyża spalanie. Gdy uzbiera się kilka tygodni zapisów, aplikacja coraz bardziej opiera się na tym, ile
          faktycznie jesz i jak zmienia się Twoja waga.
        </Text>
      </Card>

      <SectionTitle>Ostatnie dni</SectionTitle>
      <Card style={{ paddingVertical: 8 }}>
        <View style={[s.row, s.tableRow, { borderBottomColor: t.border }]}>
          <Text style={[s.cell, s.cellDate, { color: t.muted }]}>Dzień</Text>
          <Text style={[s.cell, { color: t.muted }]}>Zjedzone</Text>
          <Text style={[s.cell, { color: t.muted }]}>Garmin</Text>
          <Text style={[s.cell, { color: t.muted }]}>Waga</Text>
        </View>
        {history.map((h) => (
          <View key={h.date} style={[s.row, s.tableRow, { borderBottomColor: t.border }]}>
            <Text style={[s.cell, s.cellDate, { color: t.text }]}>{shortDate(h.date)}</Text>
            <Text style={[s.cell, { color: t.text }]}>{h.intake_kcal ? num(h.intake_kcal) : '–'}</Text>
            <Text style={[s.cell, { color: t.text }]}>{h.garmin_total_kcal ? num(h.garmin_total_kcal) : '–'}</Text>
            <Text style={[s.cell, { color: t.text }]}>{h.weight_kg ? num(h.weight_kg, 1) : '–'}</Text>
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={[s.row, { justifyContent: 'space-between', gap: 12 }]}>
      <Text style={{ color: t.muted, fontSize: 13 }}>{label}</Text>
      <Text style={{ color: t.text, fontSize: 13, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
  h2: { fontSize: 17, fontWeight: '700' },
  weightInput: { width: 110, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 22, fontWeight: '700' },
  tableRow: { paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  cell: { flex: 1, fontSize: 14, textAlign: 'right' },
  cellDate: { textAlign: 'left' },
});
