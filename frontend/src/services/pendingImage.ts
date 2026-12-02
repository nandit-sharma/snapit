import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

const DRAFT_IMAGE_KEY = '@snapit/submit-image-uri';
const CAMERA_ACTIVE_KEY = '@snapit/camera-in-progress';

/**
 * Checks for any pending image result from Android activity recreation,
 * or returns previously persisted draft image URI.
 */
export async function getDraftImageUri(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      const pending = await ImagePicker.getPendingResultAsync();

      if (pending && !('code' in pending) && !pending.canceled) {
        const uri = pending.assets?.[0]?.uri;
        if (uri) {
          console.log('[SnapIT] Recovered pending camera result after activity restart:', uri);
          await AsyncStorage.setItem(DRAFT_IMAGE_KEY, uri);
          await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
          return uri;
        }
      }
    }
  } catch (error) {
    console.warn('[SnapIT] Could not retrieve getPendingResultAsync:', error);
  }

  try {
    return await AsyncStorage.getItem(DRAFT_IMAGE_KEY);
  } catch (error) {
    console.error('[SnapIT] Could not read draft image from storage:', error);
    return null;
  }
}

export async function saveDraftImageUri(uri: string): Promise<void> {
  try {
    await AsyncStorage.setItem(DRAFT_IMAGE_KEY, uri);
  } catch (error) {
    console.error('[SnapIT] Could not save draft image URI:', error);
  }
}

export async function clearDraftImageUri(): Promise<void> {
  try {
    await AsyncStorage.removeItem(DRAFT_IMAGE_KEY);
    await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
  } catch (error) {
    console.error('[SnapIT] Could not clear draft image URI:', error);
  }
}

export async function setCameraActiveFlag(): Promise<void> {
  try {
    await AsyncStorage.setItem(CAMERA_ACTIVE_KEY, 'true');
  } catch (error) {
    console.warn('[SnapIT] Could not set camera active flag:', error);
  }
}

export async function clearCameraActiveFlag(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
  } catch (error) {
    console.warn('[SnapIT] Could not clear camera active flag:', error);
  }
}

export async function hasPendingCameraSession(): Promise<boolean> {
  try {
    const flag = await AsyncStorage.getItem(CAMERA_ACTIVE_KEY);
    return flag === 'true';
  } catch {
    return false;
  }
}
