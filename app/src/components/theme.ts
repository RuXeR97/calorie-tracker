import { useColorScheme } from 'react-native';

const light = {
  bg: '#F4F6F4',
  card: '#FFFFFF',
  text: '#16201A',
  muted: '#66736B',
  border: '#E1E6E2',
  primary: '#2E7D4F',
  primarySoft: '#E3F1E8',
  onPrimary: '#FFFFFF',
  warn: '#B86E00',
  warnSoft: '#FFF3DC',
  danger: '#C0392B',
  protein: '#3A7BD5',
  fat: '#E0A021',
  carbs: '#8E5BC4',
  track: '#E6EAE7',
  input: '#F7F9F7',
};

const dark: typeof light = {
  bg: '#0F1411',
  card: '#18201B',
  text: '#E9EFEA',
  muted: '#9AA79F',
  border: '#28322C',
  primary: '#5CC48A',
  primarySoft: '#1E3527',
  onPrimary: '#0F1411',
  warn: '#F0A63A',
  warnSoft: '#3A2C12',
  danger: '#F07167',
  protein: '#6FA3EF',
  fat: '#F2C14E',
  carbs: '#B58AE6',
  track: '#28322C',
  input: '#1F2822',
};

export type Theme = typeof light;

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light;
}
