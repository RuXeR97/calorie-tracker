import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { useTheme } from '@/components/theme';
import { ConnectionProvider } from '@/lib/connection';

export default function RootLayout() {
  const scheme = useColorScheme();
  const t = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <ConnectionProvider>
      <ThemeProvider
        value={{
          ...base,
          colors: { ...base.colors, primary: t.primary, background: t.bg, card: t.card, text: t.text, border: t.border },
        }}
      >
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="meal" options={{ presentation: 'modal', title: 'Posiłek' }} />
          <Stack.Screen name="template" options={{ presentation: 'modal', title: 'Typowy posiłek' }} />
          <Stack.Screen name="foods" options={{ title: 'Słownik produktów' }} />
        </Stack>
        <StatusBar style="auto" />
      </ThemeProvider>
    </ConnectionProvider>
  );
}
