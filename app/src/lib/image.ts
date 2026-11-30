import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

export interface PreparedImage {
  uri: string;
  base64: string;
  mediaType: 'image/jpeg';
}

// Claude najlepiej czyta obrazy do ok. 1568 px na dłuższym boku;
// większe i tak są zmniejszane, a wysyłanie ich tylko spowalnia.
const MAX_EDGE = 1568;

async function prepare(asset: ImagePicker.ImagePickerAsset): Promise<PreparedImage> {
  const landscape = (asset.width ?? 0) >= (asset.height ?? 0);
  const longEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const context = ImageManipulator.manipulate(asset.uri);
  if (longEdge > MAX_EDGE) {
    context.resize(landscape ? { width: MAX_EDGE } : { height: MAX_EDGE });
  }
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ base64: true, compress: 0.75, format: SaveFormat.JPEG });
  if (!result.base64) throw new Error('Nie udało się przygotować zdjęcia.');
  return { uri: result.uri, base64: result.base64, mediaType: 'image/jpeg' };
}

export async function takePhoto(): Promise<PreparedImage | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error('Brak zgody na użycie aparatu.');
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 });
  if (result.canceled || !result.assets?.length) return null;
  return prepare(result.assets[0]);
}

export async function pickPhoto(): Promise<PreparedImage | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  if (result.canceled || !result.assets?.length) return null;
  return prepare(result.assets[0]);
}
