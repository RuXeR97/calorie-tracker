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

export interface PhotoOptions {
  /** Dłuższy bok po zmniejszeniu. */
  maxEdge?: number;
  compress?: number;
  /** Kadrowanie 4:3 po zrobieniu zdjęcia (zdjęcia potraw). */
  crop?: boolean;
}

async function prepare(asset: ImagePicker.ImagePickerAsset, options: PhotoOptions = {}): Promise<PreparedImage> {
  const maxEdge = options.maxEdge ?? MAX_EDGE;
  const landscape = (asset.width ?? 0) >= (asset.height ?? 0);
  const longEdge = Math.max(asset.width ?? 0, asset.height ?? 0);
  const context = ImageManipulator.manipulate(asset.uri);
  if (longEdge > maxEdge) {
    context.resize(landscape ? { width: maxEdge } : { height: maxEdge });
  }
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({
    base64: true,
    compress: options.compress ?? 0.75,
    format: SaveFormat.JPEG,
  });
  if (!result.base64) throw new Error('Nie udało się przygotować zdjęcia.');
  return { uri: result.uri, base64: result.base64, mediaType: 'image/jpeg' };
}

export async function takePhoto(options: PhotoOptions = {}): Promise<PreparedImage | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error('Brak zgody na użycie aparatu.');
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.9,
    allowsEditing: options.crop ?? false,
    aspect: [4, 3],
  });
  if (result.canceled || !result.assets?.length) return null;
  return prepare(result.assets[0], options);
}

export async function pickPhoto(options: PhotoOptions = {}): Promise<PreparedImage | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.9,
    allowsEditing: options.crop ?? false,
    aspect: [4, 3],
  });
  if (result.canceled || !result.assets?.length) return null;
  return prepare(result.assets[0], options);
}

/** Zdjęcie potrawy do typowego posiłku: mniejsze, kadrowane 4:3. */
export const DISH_PHOTO: PhotoOptions = { maxEdge: 1024, compress: 0.7, crop: true };
