import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/tabs';

import { useTheme } from '@/components/theme';

export default function TabsLayout() {
  const t = useTheme();
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: t.primary, headerTitleStyle: { fontWeight: '700' } }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dziś',
          headerTitle: 'Kalorie',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="silverware-fork-knife" color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="templates"
        options={{
          title: 'Typowe',
          headerTitle: 'Typowe posiłki',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="book-open-variant" color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="progress"
        options={{
          title: 'Postępy',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="chart-line" color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Ustawienia',
          tabBarIcon: ({ color, size }) => <MaterialCommunityIcons name="cog-outline" color={color as string} size={size} />,
        }}
      />
    </Tabs>
  );
}
