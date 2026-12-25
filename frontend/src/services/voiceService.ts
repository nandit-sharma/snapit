import { Platform } from 'react-native';
import { api, apiRequest } from './api';
import type { AIAnalysis } from './complaintService';

export type VoiceLanguageMode = 'en';

export interface VoiceTranscriptionSegment {
  start: number;
  end: number;
  text: string;
}

export interface VoiceTranscriptionResponse {
  text: string;
  language: string;
  language_probability: number;
  language_mode: VoiceLanguageMode;
  duration_seconds: number;
  processing_time_ms: number;
  model: string;
  device: string;
  compute_type: string;
  segments: VoiceTranscriptionSegment[];
  empty_speech: boolean;
}

export interface VoiceHealthResponse {
  backend?: string;
  available: boolean;
  loaded: boolean;
  model: string;
  requested_device: string;
  active_device: string | null;
  compute_type: string | null;
  cuda_available?: boolean;
  gpu_name?: string | null;
  torch_version?: string | null;
  ffmpeg_available?: boolean;
  ffmpeg_source?: string | null;
  load_time_ms: number | null;
  max_audio_mb: number;
  max_duration_seconds: number;
  supported_language_modes: VoiceLanguageMode[];
  error: string | null;
}

export interface TranscribeAudioParams {
  uri: string;
  languageMode?: VoiceLanguageMode;
  filename?: string;
  mimeType?: string;
  timeoutMs?: number;
}

export interface PrepareVoiceComplaintParams {
  transcript: string;
  language?: string;
  imageUri?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  timeoutMs?: number;
}

export interface PrepareVoiceComplaintResponse {
  message: string;
  image_url: string;
  department_id: string;
  department_name: string;
  issue_type: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  latitude?: number | null;
  longitude?: number | null;
  ai_analysis: AIAnalysis;
  original_prediction?: Record<string, any>;
  model_name?: string;
  inference_time_ms?: number | null;
  analysis_token?: string;
}

export type VoiceConversationIntent =
  | 'report_complaint'
  | 'provide_info'
  | 'correct_info'
  | 'confirm_submit'
  | 'decline_submit'
  | 'attach_photo'
  | 'skip_photo'
  | 'cancel'
  | 'restart'
  | 'unclear';

export type VoiceConversationAction =
  | 'continue'
  | 'ask_photo'
  | 'open_camera'
  | 'confirm'
  | 'submit'
  | 'cancel'
  | 'restart';

export interface VoiceComplaintDraft {
  issue_type: string;
  description: string;
  department: string;
  department_id: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  block: string;
  floor: string;
  room_number: string;
  location_id: string | null;
  location_verified: boolean;
  location_validation_status: string;
  location_note: string;
  source: string;
  language: string;
  confidence: number;
}

export interface VoiceConversationState {
  draft: VoiceComplaintDraft;
  history: Array<{ sender: 'user' | 'assistant' | string; message: string }>;
  asked_fields: string[];
  declined_fields: string[];
  awaiting_confirmation: boolean;
  awaiting_photo_choice?: boolean;
  photo_status?: 'pending' | 'asked' | 'attached' | 'skipped';
  last_asked_field: string | null;
  vision_analysis?: Record<string, any> | null;
  image_url?: string;
  language?: string;
}

export interface VoiceLocationValidation {
  status: string;
  verified: boolean;
  location_id?: string | null;
  canonical_block?: string;
  canonical_floor?: string;
  canonical_room?: string;
  note?: string;
  valid_options?: string[];
}

export interface ConverseVoiceComplaintParams {
  message?: string;
  state?: VoiceConversationState | Record<string, any>;
  language?: string;
  imageUri?: string | null;
  imageUrl?: string | null;
  visionAnalysis?: Record<string, any> | null;
  latitude?: number | null;
  longitude?: number | null;
  timeoutMs?: number;
}

export interface ConverseVoiceComplaintResponse {
  assistant_reply: string;
  intent: VoiceConversationIntent;
  asked_field: string | null;
  action: VoiceConversationAction;
  draft: VoiceComplaintDraft;
  missing_fields: string[];
  ready_for_confirmation: boolean;
  state: VoiceConversationState;
  location_validation: VoiceLocationValidation;
  valid_departments: string[];
  ai_analysis: AIAnalysis;
  vision_analysis?: Record<string, any> | null;
  image_url: string;
  latitude?: number | null;
  longitude?: number | null;
  llm_model: string;
  llm_used: boolean;
  model_name?: string;
  inference_time_ms?: number | null;
  original_prediction?: Record<string, any> | null;
  analysis_token?: string | null;
}

function inferImageMetadata(uri: string): { filename: string; mimeType: string } {
  const cleanUri = uri.split('?')[0];
  const rawName = cleanUri.split('/').pop() || '';
  const hasExt = rawName.includes('.');
  const ext = hasExt ? rawName.split('.').pop()?.toLowerCase() || 'jpg' : 'jpg';

  if (ext === 'png') {
    return {
      filename: hasExt ? rawName : `voice-complaint-${Date.now()}.png`,
      mimeType: 'image/png',
    };
  }
  if (ext === 'webp') {
    return {
      filename: hasExt ? rawName : `voice-complaint-${Date.now()}.webp`,
      mimeType: 'image/webp',
    };
  }
  return {
    filename: hasExt && (ext === 'jpg' || ext === 'jpeg') ? rawName : `voice-complaint-${Date.now()}.jpg`,
    mimeType: 'image/jpeg',
  };
}

function inferAudioMetadata(uri: string, fallbackExt = 'm4a'): { filename: string; mimeType: string } {
  const cleanUri = uri.split('?')[0];
  const rawName = cleanUri.split('/').pop() || '';
  const hasExt = rawName.includes('.');
  const ext = hasExt ? rawName.split('.').pop()?.toLowerCase() || fallbackExt : fallbackExt;

  const mimeMap: Record<string, string> = {
    m4a: 'audio/m4a',
    mp4: 'audio/mp4',
    aac: 'audio/aac',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    webm: 'audio/webm',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    flac: 'audio/flac',
    '3gp': 'audio/3gpp',
    caf: 'audio/x-caf',
  };

  const safeExt = mimeMap[ext] ? ext : fallbackExt;
  const filename = hasExt && mimeMap[ext] ? rawName : `complaint-voice-${Date.now()}.${safeExt}`;
  return {
    filename,
    mimeType: mimeMap[safeExt] || 'audio/m4a',
  };
}

export const voiceService = {
  async getHealth(): Promise<VoiceHealthResponse> {
    return api.get<VoiceHealthResponse>('/complaints/voice/health');
  },

  async transcribeAudio({
    uri,
    languageMode = 'en',
    filename,
    mimeType,
    timeoutMs = 120000,
  }: TranscribeAudioParams): Promise<VoiceTranscriptionResponse> {
    if (!uri || typeof uri !== 'string') {
      throw new Error('No recorded audio file found. Please record your complaint again.');
    }

    const fallbackExt = Platform.OS === 'web' ? 'webm' : 'm4a';
    const inferred = inferAudioMetadata(uri, fallbackExt);
    const finalName = filename || inferred.filename;
    const finalMime = mimeType || inferred.mimeType;

    const formData = new FormData();

    if (Platform.OS === 'web') {
      const audioRes = await fetch(uri);
      const blob = await audioRes.blob();
      if (!blob || blob.size === 0) {
        throw new Error('Recorded audio is empty. Please try recording again.');
      }
      const webMime = blob.type || finalMime;
      const webExt = webMime.includes('mp4') ? 'm4a' : webMime.includes('ogg') ? 'ogg' : 'webm';
      formData.append('file', blob, filename || `complaint-voice-${Date.now()}.${webExt}`);
    } else {
      formData.append(
        'file',
        {
          uri,
          name: finalName,
          type: finalMime,
        } as any
      );
    }

    formData.append('language', languageMode);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await apiRequest<VoiceTranscriptionResponse>('/complaints/voice/transcribe', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(
          'Transcription timed out. Please try a shorter recording or verify the backend is responding.'
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  async prepareVoiceComplaint({
    transcript,
    language = 'en',
    imageUri,
    latitude,
    longitude,
    timeoutMs = 60000,
  }: PrepareVoiceComplaintParams): Promise<PrepareVoiceComplaintResponse> {
    const cleaned = (transcript || '').trim();
    if (!cleaned) {
      throw new Error('Complaint description cannot be empty.');
    }

    const formData = new FormData();
    formData.append('transcript', cleaned);
    formData.append('language', (language || 'auto').toLowerCase());

    if (latitude !== null && latitude !== undefined && !isNaN(latitude)) {
      formData.append('latitude', String(latitude));
    }
    if (longitude !== null && longitude !== undefined && !isNaN(longitude)) {
      formData.append('longitude', String(longitude));
    }

    if (imageUri) {
      const { filename, mimeType } = inferImageMetadata(imageUri);
      if (Platform.OS === 'web') {
        const imgRes = await fetch(imageUri);
        const blob = await imgRes.blob();
        if (!blob || blob.size === 0) {
          throw new Error('Selected photo is empty. Please capture or choose another photo.');
        }
        const webMime = blob.type || mimeType;
        const webExt = webMime.includes('png') ? 'png' : webMime.includes('webp') ? 'webp' : 'jpg';
        formData.append('file', blob, `voice-complaint-${Date.now()}.${webExt}`);
      } else {
        formData.append(
          'file',
          {
            uri: imageUri,
            name: filename,
            type: mimeType,
          } as any
        );
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await apiRequest<PrepareVoiceComplaintResponse>('/complaints/voice/prepare', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(
          'Preparing your complaint timed out. Please check your connection and try again.'
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },

  async converseVoiceComplaint({
    message = '',
    state = {},
    language = 'en',
    imageUri,
    imageUrl,
    visionAnalysis,
    latitude,
    longitude,
    timeoutMs = 120000,
  }: ConverseVoiceComplaintParams): Promise<ConverseVoiceComplaintResponse> {
    const formData = new FormData();
    formData.append('message', (message || '').trim());
    formData.append('state_json', JSON.stringify(state || {}));
    formData.append('language', 'en');

    if (imageUrl) {
      formData.append('image_url', imageUrl);
    }
    if (visionAnalysis) {
      formData.append('vision_analysis_json', JSON.stringify(visionAnalysis));
    }
    if (latitude !== null && latitude !== undefined && !isNaN(latitude)) {
      formData.append('latitude', String(latitude));
    }
    if (longitude !== null && longitude !== undefined && !isNaN(longitude)) {
      formData.append('longitude', String(longitude));
    }

    if (imageUri) {
      const { filename, mimeType } = inferImageMetadata(imageUri);
      if (Platform.OS === 'web') {
        const imgRes = await fetch(imageUri);
        const blob = await imgRes.blob();
        if (!blob || blob.size === 0) {
          throw new Error('Selected photo is empty. Please capture or choose another photo.');
        }
        const webMime = blob.type || mimeType;
        const webExt = webMime.includes('png') ? 'png' : webMime.includes('webp') ? 'webp' : 'jpg';
        formData.append('file', blob, `voice-complaint-${Date.now()}.${webExt}`);
      } else {
        formData.append(
          'file',
          {
            uri: imageUri,
            name: filename,
            type: mimeType,
          } as any
        );
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await apiRequest<ConverseVoiceComplaintResponse>('/complaints/voice/converse', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(
          'The assistant took too long to respond. Please check that Ollama (llama3.1:8b) is running and try again.'
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },
};
