import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

export type CameraTarget = 'complaint' | 'lost-found-chat' | 'lost-found-report';

const DRAFT_IMAGE_KEY = '@snapit/submit-image-uri';
const CAMERA_ACTIVE_KEY = '@snapit/camera-in-progress';
const CAMERA_TARGET_KEY = '@snapit/camera-target';
const LF_CHAT_IMAGE_KEY = '@snapit/lf-chat-image-uri';
const LF_CHAT_ID_KEY = '@snapit/lf-chat-id';
const LF_REPORT_IMAGE_KEY = '@snapit/lf-report-image-uri';
const LF_REPORT_TYPE_KEY = '@snapit/lf-report-type';

async function readPendingPickerUri(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      const pending = await ImagePicker.getPendingResultAsync();
      if (pending && !('code' in pending) && !pending.canceled) {
        const uri = pending.assets?.[0]?.uri;
        if (uri) return uri;
      }
    }
  } catch (error) {
    console.warn('[SnapIT] Could not retrieve getPendingResultAsync:', error);
  }
  return null;
}

/**
 * Recovers any pending camera session after Android activity recreation
 * and stores the captured image under the correct screen's draft key.
 */
export async function recoverPendingCameraSession(): Promise<{
  target: CameraTarget | null;
  uri: string | null;
  reportType: string | null;
}> {
  const [wasActive, rawTarget, reportType] = await Promise.all([
    AsyncStorage.getItem(CAMERA_ACTIVE_KEY).catch(() => null),
    AsyncStorage.getItem(CAMERA_TARGET_KEY).catch(() => null),
    AsyncStorage.getItem(LF_REPORT_TYPE_KEY).catch(() => null),
  ]);

  const target: CameraTarget | null =
    rawTarget === 'lost-found-chat' ||
    rawTarget === 'lost-found-report' ||
    rawTarget === 'complaint'
      ? rawTarget
      : wasActive === 'true'
      ? 'complaint'
      : null;

  const pendingUri = await readPendingPickerUri();
  if (pendingUri) {
    const destTarget = target || 'complaint';
    if (destTarget === 'lost-found-chat') {
      await AsyncStorage.setItem(LF_CHAT_IMAGE_KEY, pendingUri);
    } else if (destTarget === 'lost-found-report') {
      await AsyncStorage.setItem(LF_REPORT_IMAGE_KEY, pendingUri);
    } else {
      await AsyncStorage.setItem(DRAFT_IMAGE_KEY, pendingUri);
    }
    await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
    return { target: destTarget, uri: pendingUri, reportType };
  }

  if (wasActive === 'true' && target) {
    return { target, uri: null, reportType };
  }

  const complaintDraft = await AsyncStorage.getItem(DRAFT_IMAGE_KEY).catch(() => null);
  if (complaintDraft) {
    return { target: 'complaint', uri: complaintDraft, reportType };
  }

  return { target: null, uri: null, reportType };
}

/**
 * Checks for any pending image result from Android activity recreation
 * for the complaint submit screen.
 */
export async function getDraftImageUri(): Promise<string | null> {
  const rawTarget = await AsyncStorage.getItem(CAMERA_TARGET_KEY).catch(() => null);
  if (!rawTarget || rawTarget === 'complaint') {
    const pendingUri = await readPendingPickerUri();
    if (pendingUri) {
      await AsyncStorage.setItem(DRAFT_IMAGE_KEY, pendingUri);
      await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
      return pendingUri;
    }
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
    await AsyncStorage.removeItem(CAMERA_TARGET_KEY);
  } catch (error) {
    console.error('[SnapIT] Could not clear draft image URI:', error);
  }
}

export async function setCameraActiveFlag(
  target: CameraTarget = 'complaint',
  meta?: { chatId?: string | null; reportType?: string | null }
): Promise<void> {
  try {
    await AsyncStorage.setItem(CAMERA_ACTIVE_KEY, 'true');
    await AsyncStorage.setItem(CAMERA_TARGET_KEY, target);
    if (meta?.chatId) {
      await AsyncStorage.setItem(LF_CHAT_ID_KEY, meta.chatId);
    }
    if (meta?.reportType) {
      await AsyncStorage.setItem(LF_REPORT_TYPE_KEY, meta.reportType);
    }
  } catch (error) {
    console.warn('[SnapIT] Could not set camera active flag:', error);
  }
}

export async function clearCameraActiveFlag(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
    await AsyncStorage.removeItem(CAMERA_TARGET_KEY);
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

// Lost & Found Chat persistence helpers
export async function saveLostFoundChatImage(uri: string | null): Promise<void> {
  try {
    if (uri) {
      await AsyncStorage.setItem(LF_CHAT_IMAGE_KEY, uri);
    } else {
      await AsyncStorage.removeItem(LF_CHAT_IMAGE_KEY);
    }
  } catch {}
}

export async function saveLostFoundChatId(chatId: string | null): Promise<void> {
  try {
    if (chatId) {
      await AsyncStorage.setItem(LF_CHAT_ID_KEY, chatId);
    } else {
      await AsyncStorage.removeItem(LF_CHAT_ID_KEY);
    }
  } catch {}
}

export async function getLostFoundChatRecovery(): Promise<{
  imageUri: string | null;
  chatId: string | null;
}> {
  const rawTarget = await AsyncStorage.getItem(CAMERA_TARGET_KEY).catch(() => null);
  if (rawTarget === 'lost-found-chat') {
    const pendingUri = await readPendingPickerUri();
    if (pendingUri) {
      await AsyncStorage.setItem(LF_CHAT_IMAGE_KEY, pendingUri);
      await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
      await AsyncStorage.removeItem(CAMERA_TARGET_KEY);
    }
  }
  const [imageUri, chatId] = await Promise.all([
    AsyncStorage.getItem(LF_CHAT_IMAGE_KEY).catch(() => null),
    AsyncStorage.getItem(LF_CHAT_ID_KEY).catch(() => null),
  ]);
  return { imageUri, chatId };
}

// Lost & Found Report persistence helpers
export async function saveLostFoundReportImage(uri: string | null): Promise<void> {
  try {
    if (uri) {
      await AsyncStorage.setItem(LF_REPORT_IMAGE_KEY, uri);
    } else {
      await AsyncStorage.removeItem(LF_REPORT_IMAGE_KEY);
    }
  } catch {}
}

export async function getLostFoundReportRecovery(): Promise<string | null> {
  const rawTarget = await AsyncStorage.getItem(CAMERA_TARGET_KEY).catch(() => null);
  if (rawTarget === 'lost-found-report') {
    const pendingUri = await readPendingPickerUri();
    if (pendingUri) {
      await AsyncStorage.setItem(LF_REPORT_IMAGE_KEY, pendingUri);
      await AsyncStorage.removeItem(CAMERA_ACTIVE_KEY);
      await AsyncStorage.removeItem(CAMERA_TARGET_KEY);
      return pendingUri;
    }
  }
  return AsyncStorage.getItem(LF_REPORT_IMAGE_KEY).catch(() => null);
}

// Voice Complaint -> Submit Form handoff (in-memory so it never triggers stale restores)
export interface PendingVoiceComplaintDraft {
  issue_type: string;
  description: string;
  department_name: string;
  department_id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  block: string;
  floor: string;
  room_number: string;
  location_id: string | null;
  location_verified: boolean;
  location_note?: string;
  image_uri?: string | null;
  image_url: string;
  ai_analysis: any;
  analysis_token?: string | null;
  model_name?: string;
  inference_time_ms?: number | null;
  latitude?: number | null;
  longitude?: number | null;
}

let pendingVoiceDraft: PendingVoiceComplaintDraft | null = null;

export function setPendingVoiceComplaintDraft(draft: PendingVoiceComplaintDraft | null): void {
  pendingVoiceDraft = draft;
}

export function consumePendingVoiceComplaintDraft(): PendingVoiceComplaintDraft | null {
  const current = pendingVoiceDraft;
  pendingVoiceDraft = null;
  return current;
}
