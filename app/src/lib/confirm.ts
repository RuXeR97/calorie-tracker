import { Alert, Platform } from 'react-native';

/** Potwierdzenie działające na telefonie i w przeglądarce. */
export function confirm(title: string, message: string, action = 'Usuń'): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? true);
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Anuluj', style: 'cancel', onPress: () => resolve(false) },
      { text: action, style: 'destructive', onPress: () => resolve(true) },
    ]);
  });
}

export function showError(message: string): void {
  if (Platform.OS === 'web') {
    globalThis.alert?.(message);
    return;
  }
  Alert.alert('Coś poszło nie tak', message);
}
