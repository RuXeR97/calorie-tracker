import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export interface ConnectionSettings {
  internalUrl: string;
  externalUrl: string;
  token: string;
  profileId: string;
}

const KEY = 'kalorie_connection';

export const EMPTY_SETTINGS: ConnectionSettings = {
  internalUrl: '',
  externalUrl: '',
  token: '',
  profileId: '',
};

// Na telefonie token trzymamy w bezpiecznym magazynie systemu,
// w wersji przeglądarkowej (np. dla iPhone'a) w localStorage.
async function readRaw(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      return globalThis.localStorage?.getItem(KEY) ?? null;
    } catch {
      return null;
    }
  }
  return SecureStore.getItemAsync(KEY);
}

async function writeRaw(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      globalThis.localStorage?.setItem(KEY, value);
    } catch {
      // brak dostępu do localStorage — ustawienia zostaną tylko w pamięci
    }
    return;
  }
  await SecureStore.setItemAsync(KEY, value);
}

export async function loadSettings(): Promise<ConnectionSettings> {
  const raw = await readRaw();
  if (!raw) return { ...EMPTY_SETTINGS };
  try {
    return { ...EMPTY_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...EMPTY_SETTINGS };
  }
}

export async function saveSettings(settings: ConnectionSettings): Promise<void> {
  await writeRaw(JSON.stringify(settings));
}

export function normalizeUrl(url: string): string {
  let value = url.trim().replace(/\/+$/, '');
  if (value && !/^https?:\/\//i.test(value)) value = `http://${value}`;
  return value;
}
