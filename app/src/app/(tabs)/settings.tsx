import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '@/components/theme';
import { Button, Card, Chip, Field, Notice, SectionTitle } from '@/components/ui';
import { KalorieApi } from '@/lib/api';
import { useConnection } from '@/lib/connection';
import { num, parseNum } from '@/lib/format';
import { normalizeUrl } from '@/lib/settings';
import type { Profile, ProfileInfo, Summary } from '@/lib/types';

const DEFICITS = [300, 500, 750];

export default function SettingsScreen() {
  const t = useTheme();
  const { settings, update, api, ready, bump } = useConnection();

  const [internalUrl, setInternalUrl] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [token, setToken] = useState('');
  const [profiles, setProfiles] = useState<ProfileInfo[]>([]);
  const [connMsg, setConnMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [testing, setTesting] = useState(false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [form, setForm] = useState({ birth_year: '', height_cm: '', goal_weight_kg: '', deficit_kcal: '500' });
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [garmin, setGarmin] = useState<Summary['garmin_status'] | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!ready) return;
    setInternalUrl(settings.internalUrl);
    setExternalUrl(settings.externalUrl);
    setToken(settings.token);
  }, [ready, settings]);

  const loadProfile = useCallback(async () => {
    if (!api.configured) return;
    try {
      const [p, sum] = await Promise.all([api.profile(), api.summary()]);
      setProfile(p);
      setGarmin(sum.garmin_status);
      setForm({
        birth_year: p.birth_year ? String(p.birth_year) : '',
        height_cm: p.height_cm ? String(p.height_cm).replace('.', ',') : '',
        goal_weight_kg: p.goal_weight_kg ? String(p.goal_weight_kg).replace('.', ',') : '',
        deficit_kcal: String(p.deficit_kcal ?? 500),
      });
    } catch {
      // brak połączenia — sekcja profilu pozostanie ukryta
    }
  }, [api]);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile]),
  );

  const testAndSave = async () => {
    setTesting(true);
    setConnMsg(null);
    const next = {
      internalUrl: internalUrl ? normalizeUrl(internalUrl) : '',
      externalUrl: externalUrl ? normalizeUrl(externalUrl) : '',
      token: token.trim(),
      profileId: settings.profileId,
    };
    try {
      const probe = new KalorieApi({ ...next, profileId: '' });
      const result = await probe.profiles();
      setProfiles(result.profiles);
      if (!result.profiles.length) throw new Error('Integracja działa, ale nie ma jeszcze żadnego profilu.');
      if (!result.profiles.some((p) => p.id === next.profileId)) next.profileId = result.profiles[0].id;
      await update(next);
      setConnMsg({ text: `Połączono przez ${probe.baseUrl} jako ${result.user ?? 'użytkownik HA'}.`, ok: true });
      bump();
    } catch (err) {
      setConnMsg({ text: err instanceof Error ? err.message : String(err), ok: false });
    } finally {
      setTesting(false);
    }
  };

  const chooseProfile = async (id: string) => {
    await update({ ...settings, profileId: id });
    bump();
  };

  const saveProfile = async () => {
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const birth = parseNum(form.birth_year);
      const goal = parseNum(form.goal_weight_kg);
      const updated = await api.updateProfile({
        birth_year: birth ? Math.round(birth) : null,
        height_cm: parseNum(form.height_cm) ?? profile?.height_cm ?? 190,
        goal_weight_kg: goal,
        deficit_kcal: Math.round(parseNum(form.deficit_kcal) ?? 500),
      });
      setProfile(updated);
      setProfileMsg('Zapisano.');
      bump();
    } catch (err) {
      setProfileMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const syncGarmin = async () => {
    setSyncing(true);
    try {
      const result = await api.syncGarmin();
      setGarmin((g) => (g ? { ...g, error: result.error, last_sync: result.last_sync } : g));
      bump();
    } catch (err) {
      setGarmin((g) => (g ? { ...g, error: err instanceof Error ? err.message : String(err) } : g));
    } finally {
      setSyncing(false);
    }
  };

  const deficit = parseNum(form.deficit_kcal) ?? 0;

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
      <SectionTitle>Home Assistant</SectionTitle>
      <Card>
        <Field
          label="Adres w domu"
          value={internalUrl}
          onChangeText={setInternalUrl}
          placeholder="http://192.168.1.10:8123"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        <Field
          label="Adres zdalny (poza domem)"
          value={externalUrl}
          onChangeText={setExternalUrl}
          placeholder="https://xxxx.ui.nabu.casa"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          hint="Aplikacja najpierw próbuje adresu domowego, potem zdalnego."
        />
        <Field
          label="Token dostępu"
          value={token}
          onChangeText={setToken}
          placeholder="eyJhbGciOi…"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          hint="HA → Twój profil → Bezpieczeństwo → Tokeny długoterminowe → Utwórz token."
        />
        <Button title="Połącz i zapisz" onPress={testAndSave} loading={testing} disabled={!token || (!internalUrl && !externalUrl)} />
        {connMsg ? (
          <Text style={{ color: connMsg.ok ? t.primary : t.danger, marginTop: 10 }}>{connMsg.text}</Text>
        ) : null}
        {profiles.length > 1 ? (
          <View style={{ marginTop: 12 }}>
            <Text style={{ color: t.muted, marginBottom: 6 }}>Profil (czyje posiłki dodajesz):</Text>
            <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
              {profiles.map((p) => (
                <Chip key={p.id} label={p.name} selected={settings.profileId === p.id} onPress={() => chooseProfile(p.id)} />
              ))}
            </View>
          </View>
        ) : null}
      </Card>

      {profile ? (
        <>
          <SectionTitle>Profil {profile.name ? `– ${profile.name}` : ''}</SectionTitle>
          <Card>
            <View style={[s.row, { gap: 12 }]}>
              <View style={{ flex: 1 }}>
                <Field label="Rok urodzenia" value={form.birth_year} onChangeText={(v) => setForm({ ...form, birth_year: v })} keyboardType="number-pad" placeholder="1986" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Wzrost [cm]" value={form.height_cm} onChangeText={(v) => setForm({ ...form, height_cm: v })} keyboardType="decimal-pad" />
              </View>
            </View>
            <Field label="Waga docelowa [kg]" value={form.goal_weight_kg} onChangeText={(v) => setForm({ ...form, goal_weight_kg: v })} keyboardType="decimal-pad" placeholder="np. 90" />
            <Text style={{ color: t.muted, fontSize: 13, marginBottom: 6 }}>Dzienny deficyt [kcal]</Text>
            <View style={[s.row, { gap: 8, marginBottom: 8 }]}>
              {DEFICITS.map((d) => (
                <Chip key={d} label={`${d}`} selected={deficit === d} onPress={() => setForm({ ...form, deficit_kcal: String(d) })} />
              ))}
            </View>
            <Text style={{ color: t.muted, fontSize: 12, marginBottom: 12 }}>
              {deficit
                ? `≈ ${num((deficit * 7) / 7700, 2)} kg mniej tygodniowo. 500–750 kcal to typowy, umiarkowany deficyt.`
                : 'Bez deficytu — utrzymanie wagi.'}
            </Text>
            <Button title="Zapisz profil" variant="secondary" onPress={saveProfile} loading={savingProfile} />
            {profileMsg ? <Text style={{ color: t.muted, marginTop: 8 }}>{profileMsg}</Text> : null}
          </Card>

          <SectionTitle>Garmin</SectionTitle>
          <Card>
            {garmin?.configured ? (
              <>
                <Text style={{ color: t.text }}>
                  Ostatnia synchronizacja:{' '}
                  {garmin.last_sync ? new Date(garmin.last_sync).toLocaleString('pl-PL') : 'jeszcze nie było (po restarcie HA)'}
                </Text>
                {garmin.error ? <Notice tone="danger" text={garmin.error} /> : null}
                <Button title="Synchronizuj teraz" variant="secondary" onPress={syncGarmin} loading={syncing} style={{ marginTop: 10 }} />
              </>
            ) : (
              <Text style={{ color: t.muted, lineHeight: 20 }}>
                Garmin nie jest podłączony. Wygeneruj klucz Personal API na connect.garmin.com → Ustawienia → Personal API i wpisz go
                w HA: Ustawienia → Urządzenia i usługi → Kalorie → Konfiguruj.
              </Text>
            )}
          </Card>

          <SectionTitle>Dane</SectionTitle>
          <Button title="Słownik produktów" variant="secondary" onPress={() => router.push('/foods')} />
        </>
      ) : null}
      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center' },
});
