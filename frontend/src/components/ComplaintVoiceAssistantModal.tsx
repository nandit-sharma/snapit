import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AudioQuality,
  IOSOutputFormat,
  RecordingOptions,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import { useRouter } from 'expo-router';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ExternalLink,
  FileEdit,
  Image as ImageIcon,
  Mic,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { colors, radii, shadows, spacing, typography } from '../theme';
import {
  ConverseVoiceComplaintResponse,
  VoiceComplaintDraft,
  VoiceConversationState,
  voiceService,
} from '../services/voiceService';
import { complaintService } from '../services/complaintService';
import {
  clearCameraActiveFlag,
  setCameraActiveFlag,
  setPendingVoiceComplaintDraft,
} from '../services/pendingImage';
import { Complaint } from '../types';

type AssistantStage =
  | 'idle'
  | 'requesting_permission'
  | 'permission_denied'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'confirming'
  | 'submitting'
  | 'submitted'
  | 'error';

interface ChatEntry {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
}

const MAX_RECORDING_SECONDS = 60;
const MIN_RECORDING_MS = 600;
const SPEECH_ECHO_COOLDOWN_MS = 500;
const INTERRUPT_MIC_COOLDOWN_MS = 220;
// Auto end-of-speech thresholds (metering in dBFS when supported by device)
const SILENCE_THRESHOLD_DB = -38;
const SILENCE_STOP_MS = 1800;
const MIN_MS_BEFORE_AUTO_STOP = 1400;

const COMPLAINT_RECORDING_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 64000,
  isMeteringEnabled: true,
  android: {
    extension: '.m4a',
    sampleRate: 16000,
    outputFormat: 'mpeg4',
    audioEncoder: 'aac',
  },
  ios: {
    extension: '.m4a',
    sampleRate: 16000,
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.MEDIUM,
  },
  web: {
    mimeType: 'audio/webm',
    bitsPerSecond: 64000,
  },
};

const ENGLISH_SPEECH_RATE = Platform.OS === 'web' ? 0.96 : 0.92;
const PREFERRED_NATURAL_VOICES = [
  'ava',
  'zoe',
  'samantha',
  'nicky',
  'allison',
  'susan',
  'karen',
  'moira',
  'serena',
  'daniel',
  'tessa',
  'aria',
  'jenny',
  'guy',
  'sonia',
  'libby',
  'neerja',
  'prabhat',
  'google us english',
  'google uk english female',
  'google uk english male',
  'en-us-x-tpf',
  'en-us-x-sfg',
  'en-us-x-iob',
  'en-gb-x-gba',
  'en-in-x-enc',
  'neural',
  'natural',
  'premium',
  'enhanced',
  'wavenet',
  'studio',
];

function pickBestEnglishVoice(voices: Speech.Voice[]): Speech.Voice | null {
  const english = voices.filter((v) =>
    (v.language || '').toLowerCase().startsWith('en')
  );
  if (english.length === 0) return null;

  let best: Speech.Voice | null = null;
  let bestScore = -999;

  for (const voice of english) {
    const id = (voice.identifier || '').toLowerCase();
    const name = (voice.name || '').toLowerCase();
    const lang = (voice.language || '').toLowerCase();
    const combined = `${id} ${name}`;

    let score = 0;
    if (voice.quality === Speech.VoiceQuality.Enhanced) score += 50;
    if (combined.includes('network')) score += 20;
    if (PREFERRED_NATURAL_VOICES.some((kw) => combined.includes(kw))) score += 30;
    if (lang === 'en-us' || lang === 'en-gb' || lang === 'en-in') score += 12;
    if (combined.includes('compact') || combined.includes('espeak') || combined.includes('novelty')) {
      score -= 35;
    }

    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return best;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function createEntryId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatDraftLocation(draft: VoiceComplaintDraft | null): string {
  if (!draft) return '';
  const parts: string[] = [];
  if (draft.block) parts.push(draft.block);
  if (draft.floor) {
    parts.push(/floor/i.test(draft.floor) ? draft.floor : `${draft.floor} floor`);
  }
  if (draft.room_number) {
    parts.push(
      /room|lab|hall|washroom|corridor/i.test(draft.room_number)
        ? draft.room_number
        : `Room ${draft.room_number}`
    );
  }
  return parts.join(', ');
}

export interface ComplaintVoiceAssistantModalProps {
  visible: boolean;
  onClose: () => void;
  onSubmitted?: (complaint: Complaint) => void;
}

export function ComplaintVoiceAssistantModal({
  visible,
  onClose,
  onSubmitted,
}: ComplaintVoiceAssistantModalProps) {
  const router = useRouter();

  const [stage, setStage] = useState<AssistantStage>('idle');
  const languageMode = 'en' as const;
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [autoListen, setAutoListen] = useState(true);
  const [chatLog, setChatLog] = useState<ChatEntry[]>([]);
  const [typedInput, setTypedInput] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [activeSpeechText, setActiveSpeechText] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [inlineError, setInlineError] = useState('');
  const [canAskAgain, setCanAskAgain] = useState(true);

  const [conversationState, setConversationState] = useState<VoiceConversationState | null>(null);
  const [lastTurn, setLastTurn] = useState<ConverseVoiceComplaintResponse | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [uploadedImageUrl, setUploadedImageUrl] = useState<string>('');
  const [visionAnalysis, setVisionAnalysis] = useState<Record<string, any> | null>(null);
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [submittedComplaint, setSubmittedComplaint] = useState<Complaint | null>(null);

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const recordingStartRef = useRef<number | null>(null);
  const stoppingRef = useRef(false);
  const submittingRef = useRef(false);
  const speechDetectedRef = useRef(false);
  const silenceStartRef = useRef<number | null>(null);
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const turnTokenRef = useRef(0);
  const visibleRef = useRef(visible);
  const conversationActiveRef = useRef(false);
  const autoListenRef = useRef(autoListen);
  const voiceEnabledRef = useRef(voiceEnabled);
  const selectedVoiceRef = useRef<Speech.Voice | null>(null);
  const startListeningRef = useRef<() => Promise<void>>(async () => {});

  // Discover the highest-quality natural English voice available on the device
  useEffect(() => {
    let active = true;
    Speech.getAvailableVoicesAsync()
      .then((voices) => {
        if (!active || !Array.isArray(voices) || voices.length === 0) return;
        selectedVoiceRef.current = pickBestEnglishVoice(voices);
      })
      .catch(() => {
        // Fallback to platform default en-US voice
      });
    return () => {
      active = false;
    };
  }, []);

  // Keep refs synchronized for async Speech callbacks
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);
  useEffect(() => {
    autoListenRef.current = autoListen;
  }, [autoListen]);
  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  const recorder = useAudioRecorder(COMPLAINT_RECORDING_OPTIONS, (status) => {
    if (status.hasError && status.error) {
      setErrorMessage(status.error || 'Recording interrupted. Please try again.');
      setStage('error');
    }
  });
  const recorderState = useAudioRecorderState(recorder, 180);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current) {
      clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  const stopSpeechSafely = useCallback(async () => {
    clearResumeTimer();
    turnTokenRef.current += 1;
    try {
      await Speech.stop();
    } catch {
      // Non-fatal on platforms without active speech queue
    }
    setActiveSpeechText('');
  }, [clearResumeTimer]);

  const restoreAudioMode = useCallback(async () => {
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // Non-fatal on web
    }
  }, []);

  const stopRecorderSafely = useCallback(async (): Promise<{
    uri: string | null;
    durationMs: number;
  }> => {
    const startMs = recordingStartRef.current;
    const elapsedMs = startMs ? Date.now() - startMs : 0;
    const reportedMs = recorderState.durationMillis || 0;
    const durationMs = Math.max(elapsedMs, reportedMs);
    recordingStartRef.current = null;
    speechDetectedRef.current = false;
    silenceStartRef.current = null;

    let uri: string | null = null;
    try {
      if (recorder.isRecording) {
        await recorder.stop();
      }
      uri = recorder.uri || recorderState.url || null;
    } catch {
      uri = recorder.uri || recorderState.url || null;
    } finally {
      await restoreAudioMode();
    }

    return { uri, durationMs };
  }, [recorder, recorderState.durationMillis, recorderState.url, restoreAudioMode]);

  // Pulse animation while listening or speaking
  useEffect(() => {
    if (stage !== 'listening' && stage !== 'speaking') {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.16,
          duration: stage === 'speaking' ? 520 : 750,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: stage === 'speaking' ? 520 : 750,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [stage, pulseAnim]);

  // Auto-scroll chat log when new messages arrive
  useEffect(() => {
    if (chatLog.length > 0) {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    }
  }, [chatLog.length, stage]);

  // Stop speech and recording if modal closes or unmounts
  useEffect(() => {
    if (!visible) {
      conversationActiveRef.current = false;
      void stopSpeechSafely();
      if (recorder.isRecording) {
        void stopRecorderSafely();
      }
    }
  }, [visible, recorder.isRecording, stopRecorderSafely, stopSpeechSafely]);

  useEffect(() => {
    return () => {
      conversationActiveRef.current = false;
      clearResumeTimer();
      void Speech.stop().catch(() => {});
      if (recorder.isRecording) {
        void recorder.stop().catch(() => {});
        void restoreAudioMode();
      }
    };
  }, [clearResumeTimer, recorder, restoreAudioMode]);

  const appendMessage = useCallback((sender: 'user' | 'assistant', text: string) => {
    const cleaned = (text || '').trim();
    if (!cleaned) return;
    setChatLog((prev) => [...prev, { id: createEntryId(), sender, text: cleaned }]);
  }, []);

  const captureOptionalGPS = useCallback(async (): Promise<{
    latitude: number | null;
    longitude: number | null;
  }> => {
    try {
      const currentPerm = await Location.getForegroundPermissionsAsync();
      let status = currentPerm.status;
      if (status !== 'granted') {
        const req = await Location.requestForegroundPermissionsAsync();
        status = req.status;
      }
      if (status !== 'granted') {
        return { latitude: null, longitude: null };
      }

      const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
      if (lastKnown?.coords) {
        setLatitude(lastKnown.coords.latitude);
        setLongitude(lastKnown.coords.longitude);
      }

      const location = await Promise.race([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
      ]);

      if (location && 'coords' in location) {
        setLatitude(location.coords.latitude);
        setLongitude(location.coords.longitude);
        return {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        };
      }
      if (lastKnown?.coords) {
        return {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        };
      }
      return { latitude: null, longitude: null };
    } catch {
      return { latitude: null, longitude: null };
    }
  }, []);

  // Pre-fetch GPS when modal opens
  useEffect(() => {
    if (visible && latitude === null && longitude === null) {
      void captureOptionalGPS();
    }
  }, [visible, latitude, longitude, captureOptionalGPS]);

  const speakAndThen = useCallback(
    async (
      text: string,
      options: {
        resumeListening?: boolean;
        afterStage?: AssistantStage;
      } = {}
    ) => {
      const { resumeListening = false, afterStage = 'confirming' } = options;
      const cleaned = (text || '').trim();
      clearResumeTimer();

      // CRITICAL: guarantee the mic is completely stopped & audio session released BEFORE TTS starts
      if (recorder.isRecording) {
        await stopRecorderSafely();
      } else {
        await restoreAudioMode();
      }

      const token = (turnTokenRef.current += 1);

      const finishSpeech = () => {
        if (token !== turnTokenRef.current || !visibleRef.current) return;
        setActiveSpeechText('');

        if (resumeListening && autoListenRef.current && conversationActiveRef.current) {
          setStage(afterStage);
          // Wait briefly after speaker output finishes so mic doesn't catch room echo
          resumeTimerRef.current = setTimeout(() => {
            if (token === turnTokenRef.current && visibleRef.current && conversationActiveRef.current) {
              void startListeningRef.current();
            }
          }, SPEECH_ECHO_COOLDOWN_MS);
        } else {
          setStage(afterStage);
        }
      };

      if (!cleaned || !voiceEnabledRef.current) {
        finishSpeech();
        return;
      }

      try {
        await Speech.stop();
      } catch {
        // Ignore stop errors
      }

      if (token !== turnTokenRef.current || !visibleRef.current) return;
      setActiveSpeechText(cleaned);
      setStage('speaking');

      try {
        const chosenVoice = selectedVoiceRef.current;
        Speech.speak(cleaned, {
          language: chosenVoice?.language || 'en-US',
          voice: chosenVoice?.identifier,
          rate: ENGLISH_SPEECH_RATE,
          pitch: 1.0,
          onDone: finishSpeech,
          onError: finishSpeech,
          onStopped: () => {
            if (token === turnTokenRef.current) {
              setActiveSpeechText('');
            }
          },
        });
      } catch {
        finishSpeech();
      }
    },
    [clearResumeTimer, recorder.isRecording, restoreAudioMode, stopRecorderSafely]
  );

  const ensureMicrophonePermission = useCallback(async (): Promise<boolean> => {
    try {
      const current = await getRecordingPermissionsAsync();
      if (current.granted) {
        setCanAskAgain(true);
        return true;
      }
      const requested = await requestRecordingPermissionsAsync();
      setCanAskAgain(requested.canAskAgain ?? false);
      return requested.granted;
    } catch {
      setErrorMessage(
        'Could not check microphone permission. Please verify app permissions in device settings.'
      );
      setStage('error');
      return false;
    }
  }, []);

  const handleStartListening = useCallback(async () => {
    if (submittingRef.current) return;
    await stopSpeechSafely();
    setErrorMessage('');
    setInlineError('');
    conversationActiveRef.current = true;
    setStage('requesting_permission');

    const granted = await ensureMicrophonePermission();
    if (!granted) {
      setStage((prev) => (prev === 'error' ? 'error' : 'permission_denied'));
      return;
    }

    // Small pause after TTS/stop so speaker audio never leaks into the new recording
    await new Promise((r) => setTimeout(r, INTERRUPT_MIC_COOLDOWN_MS));
    if (!visibleRef.current || !conversationActiveRef.current) return;

    try {
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
      });
      await recorder.prepareToRecordAsync();
      speechDetectedRef.current = false;
      silenceStartRef.current = null;
      recordingStartRef.current = Date.now();
      recorder.record({ forDuration: MAX_RECORDING_SECONDS });
      setStage('listening');
    } catch (err: any) {
      await restoreAudioMode();
      recordingStartRef.current = null;
      setErrorMessage(
        err?.message ||
          'Failed to start microphone recording. Make sure no other app is using the microphone.'
      );
      setStage('error');
    }
  }, [ensureMicrophonePermission, recorder, restoreAudioMode, stopSpeechSafely]);

  useEffect(() => {
    startListeningRef.current = handleStartListening;
  }, [handleStartListening]);

  const submitConfirmedComplaint = useCallback(
    async (turnData: ConverseVoiceComplaintResponse | null) => {
      const target = turnData || lastTurn;
      if (!target?.draft?.department_id || !target?.draft?.issue_type) {
        setInlineError('Complaint details are incomplete. Please describe the issue first.');
        setStage('confirming');
        return;
      }
      if (submittingRef.current) return;
      submittingRef.current = true;
      conversationActiveRef.current = false;
      await stopSpeechSafely();
      setInlineError('');
      setStage('submitting');
      setStatusMessage('Submitting your complaint…');

      try {
        const gps =
          latitude !== null && longitude !== null
            ? { latitude, longitude }
            : await captureOptionalGPS();

        const response = await complaintService.submitComplaint({
          image_url: target.image_url || uploadedImageUrl || '',
          department_id: target.draft.department_id,
          location_id: target.draft.location_id || null,
          issue_type: target.draft.issue_type,
          description: target.draft.description || target.draft.issue_type,
          severity: target.draft.severity || 'medium',
          ai_analysis: target.ai_analysis,
          latitude: gps.latitude,
          longitude: gps.longitude,
          analysis_token: target.analysis_token || undefined,
        });

        const created = response.complaint || (response as unknown as Complaint);
        setSubmittedComplaint(created);
        onSubmitted?.(created);

        const successMsg = 'Your complaint has been submitted successfully.';
        appendMessage('assistant', successMsg);
        await speakAndThen(successMsg, {
          resumeListening: false,
          afterStage: 'submitted',
        });
      } catch (err: any) {
        const msg =
          err?.message || 'Failed to submit complaint. Please check your connection and try again.';
        setInlineError(msg);
        await speakAndThen('Sorry, I could not submit the complaint right now. Please try again.', {
          resumeListening: false,
          afterStage: 'confirming',
        });
      } finally {
        setStatusMessage('');
        submittingRef.current = false;
      }
    },
    [
      appendMessage,
      captureOptionalGPS,
      lastTurn,
      latitude,
      longitude,
      onSubmitted,
      speakAndThen,
      stopSpeechSafely,
      uploadedImageUrl,
    ]
  );

  const processConversationTurn = useCallback(
    async ({
      message = '',
      newPhotoUri = null,
    }: {
      message?: string;
      newPhotoUri?: string | null;
    }) => {
      setInlineError('');
      setErrorMessage('');
      setStage('processing');
      setStatusMessage(
        newPhotoUri
          ? 'Analyzing photo with Qwen3-VL & updating complaint…'
          : 'Understanding your complaint with Llama 3.1…'
      );

      try {
        const turn = await voiceService.converseVoiceComplaint({
          message,
          state: conversationState || {},
          language: languageMode,
          imageUri: newPhotoUri,
          imageUrl: newPhotoUri ? undefined : uploadedImageUrl || undefined,
          visionAnalysis: newPhotoUri ? undefined : visionAnalysis || undefined,
          latitude,
          longitude,
        });

        setConversationState(turn.state);
        setLastTurn(turn);
        if (turn.image_url) setUploadedImageUrl(turn.image_url);
        if (turn.vision_analysis) setVisionAnalysis(turn.vision_analysis);

        if (turn.action === 'cancel') {
          conversationActiveRef.current = false;
          setConversationState(null);
          setLastTurn(null);
          setPhotoUri(null);
          setUploadedImageUrl('');
          setVisionAnalysis(null);
          appendMessage('assistant', turn.assistant_reply);
          await speakAndThen(turn.assistant_reply, {
            resumeListening: false,
            afterStage: 'idle',
          });
          return;
        }

        if (turn.action === 'restart') {
          setPhotoUri(null);
          setUploadedImageUrl('');
          setVisionAnalysis(null);
          appendMessage('assistant', turn.assistant_reply);
          await speakAndThen(turn.assistant_reply, {
            resumeListening: true,
            afterStage: 'confirming',
          });
          return;
        }

        if (turn.action === 'submit') {
          await submitConfirmedComplaint(turn);
          return;
        }

        if (turn.action === 'open_camera') {
          appendMessage('assistant', turn.assistant_reply);
          await speakAndThen(turn.assistant_reply, {
            resumeListening: false,
            afterStage: 'confirming',
          });
          return;
        }

        appendMessage('assistant', turn.assistant_reply);
        await speakAndThen(turn.assistant_reply, {
          resumeListening: true,
          afterStage: 'confirming',
        });
      } catch (err: any) {
        const msg =
          err?.message || 'Unable to process your message. Please try again.';
        setInlineError(msg);
        await speakAndThen('Sorry, I had trouble understanding that. Please try again.', {
          resumeListening: false,
          afterStage: chatLog.length > 0 ? 'confirming' : 'idle',
        });
      } finally {
        setStatusMessage('');
      }
    },
    [
      appendMessage,
      chatLog.length,
      conversationState,
      languageMode,
      latitude,
      longitude,
      speakAndThen,
      submitConfirmedComplaint,
      uploadedImageUrl,
      visionAnalysis,
    ]
  );

  const handleStopAndSend = useCallback(async () => {
    if (stoppingRef.current || stage !== 'listening') return;
    stoppingRef.current = true;

    try {
      const { uri, durationMs } = await stopRecorderSafely();

      if (durationMs < MIN_RECORDING_MS) {
        setInlineError('Recording was too short. Tap the mic and speak clearly.');
        setStage(chatLog.length > 0 ? 'confirming' : 'idle');
        return;
      }
      if (!uri) {
        setErrorMessage('Could not access the recorded audio file. Please try again.');
        setStage('error');
        return;
      }

      setStage('processing');
      setStatusMessage('Transcribing your voice…');

      const stt = await voiceService.transcribeAudio({
        uri,
        languageMode,
      });

      const spokenText = (stt.text || '').trim();
      if (stt.empty_speech || !spokenText) {
        setInlineError('No clear speech detected. Tap the mic to speak again.');
        await speakAndThen('I did not catch that. Could you please say it again?', {
          resumeListening: true,
          afterStage: chatLog.length > 0 ? 'confirming' : 'idle',
        });
        return;
      }

      appendMessage('user', spokenText);
      await processConversationTurn({ message: spokenText });
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to transcribe your recording.');
      setStage('error');
    } finally {
      setStatusMessage('');
      stoppingRef.current = false;
    }
  }, [
    appendMessage,
    chatLog.length,
    languageMode,
    processConversationTurn,
    speakAndThen,
    stage,
    stopRecorderSafely,
  ]);

  // Automatic silence end-of-speech detection during listening
  useEffect(() => {
    if (stage !== 'listening' || !autoListen) return;
    const elapsed = recordingStartRef.current ? Date.now() - recordingStartRef.current : 0;
    if (elapsed >= MAX_RECORDING_SECONDS * 1000) {
      void handleStopAndSend();
      return;
    }
    const metering = recorderState.metering;
    if (typeof metering !== 'number' || !Number.isFinite(metering)) return;

    if (metering > SILENCE_THRESHOLD_DB) {
      speechDetectedRef.current = true;
      silenceStartRef.current = null;
      return;
    }

    if (speechDetectedRef.current && elapsed >= MIN_MS_BEFORE_AUTO_STOP) {
      if (silenceStartRef.current === null) {
        silenceStartRef.current = Date.now();
      } else if (Date.now() - silenceStartRef.current >= SILENCE_STOP_MS) {
        void handleStopAndSend();
      }
    }
  }, [autoListen, handleStopAndSend, recorderState.durationMillis, recorderState.metering, stage]);

  const handleSendTyped = useCallback(async () => {
    const text = typedInput.trim();
    if (!text || stage === 'processing' || stage === 'submitting') return;
    await stopSpeechSafely();
    if (recorder.isRecording) {
      await stopRecorderSafely();
    }
    setTypedInput('');
    conversationActiveRef.current = true;
    appendMessage('user', text);
    await processConversationTurn({ message: text });
  }, [
    appendMessage,
    processConversationTurn,
    recorder.isRecording,
    stage,
    stopRecorderSafely,
    stopSpeechSafely,
    typedInput,
  ]);

  const handleAttachPhoto = useCallback(
    async (source: 'camera' | 'gallery') => {
      if (stage === 'processing' || stage === 'submitting') return;
      await stopSpeechSafely();
      if (recorder.isRecording) {
        await stopRecorderSafely();
      }
      setInlineError('');

      try {
        const perm =
          source === 'camera'
            ? await ImagePicker.requestCameraPermissionsAsync()
            : await ImagePicker.requestMediaLibraryPermissionsAsync();

        if (!perm.granted) {
          setInlineError(
            `${source === 'camera' ? 'Camera' : 'Gallery'} permission is required to attach a photo.`
          );
          return;
        }

        if (source === 'camera') {
          await setCameraActiveFlag('complaint');
        }
        const result =
          source === 'camera'
            ? await ImagePicker.launchCameraAsync({
                mediaTypes: ['images'],
                allowsEditing: false,
                quality: 0.5,
              })
            : await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ['images'],
                allowsEditing: false,
                quality: 0.7,
              });
        if (source === 'camera') {
          await clearCameraActiveFlag();
        }

        if (!result.canceled && result.assets?.length > 0) {
          const uri = result.assets[0].uri;
          setPhotoUri(uri);
          conversationActiveRef.current = true;
          appendMessage('user', '📷 Attached a photo of the issue.');
          await processConversationTurn({ newPhotoUri: uri });
        }
      } catch {
        if (source === 'camera') {
          await clearCameraActiveFlag();
        }
        setInlineError(`Could not open ${source}. Please try again.`);
      }
    },
    [appendMessage, processConversationTurn, recorder.isRecording, stage, stopRecorderSafely, stopSpeechSafely]
  );

  const handleReset = useCallback(async () => {
    conversationActiveRef.current = false;
    await stopSpeechSafely();
    if (recorder.isRecording) {
      await stopRecorderSafely();
    }
    setChatLog([]);
    setTypedInput('');
    setConversationState(null);
    setLastTurn(null);
    setPhotoUri(null);
    setUploadedImageUrl('');
    setVisionAnalysis(null);
    setSubmittedComplaint(null);
    setErrorMessage('');
    setInlineError('');
    setStatusMessage('');
    setStage('idle');
  }, [recorder.isRecording, stopRecorderSafely, stopSpeechSafely]);

  const handleClose = useCallback(async () => {
    if (stage === 'processing' || stage === 'submitting') return;
    conversationActiveRef.current = false;
    await stopSpeechSafely();
    if (recorder.isRecording) {
      await stopRecorderSafely();
    }
    if (stage === 'submitted') {
      await handleReset();
    }
    onClose();
  }, [handleReset, onClose, recorder.isRecording, stage, stopRecorderSafely, stopSpeechSafely]);

  const handleOpenInForm = useCallback(async () => {
    if (!lastTurn?.draft) return;
    conversationActiveRef.current = false;
    await stopSpeechSafely();
    if (recorder.isRecording) {
      await stopRecorderSafely();
    }
    const d = lastTurn.draft;
    setPendingVoiceComplaintDraft({
      issue_type: d.issue_type || '',
      description: d.description || '',
      department_name: d.department || 'General Maintenance',
      department_id: d.department_id || '',
      severity: d.severity || 'medium',
      block: d.block || '',
      floor: d.floor || '',
      room_number: d.room_number || '',
      location_id: d.location_id || null,
      location_verified: Boolean(d.location_verified),
      location_note: d.location_note || '',
      image_uri: photoUri,
      image_url: lastTurn.image_url || uploadedImageUrl || '',
      ai_analysis: lastTurn.ai_analysis,
      analysis_token: lastTurn.analysis_token || null,
      model_name: lastTurn.model_name,
      inference_time_ms: lastTurn.inference_time_ms ?? null,
      latitude,
      longitude,
    });
    onClose();
    router.push('/(student)/submit' as any);
  }, [
    lastTurn,
    latitude,
    longitude,
    onClose,
    photoUri,
    recorder.isRecording,
    router,
    stopRecorderSafely,
    stopSpeechSafely,
    uploadedImageUrl,
  ]);

  const handleViewSubmittedComplaint = useCallback(async () => {
    const complaintId = submittedComplaint?.id;
    await handleReset();
    onClose();
    if (complaintId) {
      router.push(`/complaint/${complaintId}` as any);
    }
  }, [handleReset, onClose, router, submittedComplaint?.id]);

  const handleOpenSettings = useCallback(() => {
    if (Platform.OS !== 'web') {
      Linking.openSettings().catch(() => {});
    }
  }, []);

  const draft = lastTurn?.draft || conversationState?.draft || null;
  const formattedLoc = formatDraftLocation(draft);
  const hasAnyDraftData = Boolean(
    draft && (draft.issue_type || draft.block || draft.room_number || draft.floor || draft.department)
  );
  const isBusy = stage === 'processing' || stage === 'submitting';
  const activeDurationMs =
    recorderState.durationMillis > 0
      ? recorderState.durationMillis
      : recordingStartRef.current
      ? Date.now() - recordingStartRef.current
      : 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.overlay}
      >
        <TouchableOpacity
          style={styles.backdrop}
          activeOpacity={1}
          onPress={isBusy ? undefined : handleClose}
        />

        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleWrap}>
              <View
                style={[
                  styles.headerIcon,
                  stage === 'listening' && { backgroundColor: colors.error },
                  stage === 'speaking' && { backgroundColor: colors.tealDark },
                  stage === 'submitted' && { backgroundColor: colors.statusResolved },
                ]}
              >
                {stage === 'speaking' ? (
                  <Volume2 size={18} color="#FFFFFF" />
                ) : stage === 'submitted' ? (
                  <CheckCircle2 size={18} color="#FFFFFF" />
                ) : (
                  <Mic size={18} color="#FFFFFF" />
                )}
              </View>
              <View style={{ flex: 1 }}>
                <View style={styles.badgeRow}>
                  <Sparkles size={10} color={colors.primaryLight} />
                  <Text style={styles.badgeText}>
                    {stage === 'listening'
                      ? 'LISTENING…'
                      : stage === 'speaking'
                      ? 'ASSISTANT SPEAKING'
                      : stage === 'processing'
                      ? 'ANALYZING'
                      : stage === 'submitting'
                      ? 'SUBMITTING'
                      : 'AI VOICE ASSISTANT'}
                  </Text>
                </View>
                <Text style={styles.title}>
                  {stage === 'submitted' ? 'Complaint Submitted' : 'Conversational Complaint Agent'}
                </Text>
              </View>
            </View>

            <View style={styles.headerControls}>
              <TouchableOpacity
                onPress={() => {
                  setVoiceEnabled((v) => {
                    if (v) void stopSpeechSafely();
                    return !v;
                  });
                }}
                style={styles.iconPillBtn}
                accessibilityRole="button"
                accessibilityLabel={voiceEnabled ? 'Mute voice replies' : 'Enable voice replies'}
              >
                {voiceEnabled ? (
                  <Volume2 size={16} color={colors.primary} />
                ) : (
                  <VolumeX size={16} color={colors.textTertiary} />
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleClose}
                disabled={isBusy}
                style={[styles.closeBtn, isBusy && styles.disabledBtn]}
                accessibilityRole="button"
                accessibilityLabel="Close voice assistant"
              >
                <X size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.bodyContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* English-only Badge + Auto-Listen Toggle */}
            {stage !== 'submitted' ? (
              <View style={styles.controlsBar}>
                <View style={styles.langRow}>
                  <View style={[styles.langChip, styles.langChipSelected]}>
                    <Text style={[styles.langChipText, styles.langChipTextSelected]}>
                      English Only
                    </Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={() => setAutoListen((v) => !v)}
                  style={[styles.autoChip, autoListen && styles.autoChipOn]}
                >
                  <Text style={[styles.autoChipText, autoListen && styles.autoChipTextOn]}>
                    Auto-listen {autoListen ? 'ON' : 'OFF'}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Live Structured Draft Summary Card */}
            {hasAnyDraftData && stage !== 'submitted' ? (
              <View style={styles.draftCard}>
                <View style={styles.draftHeader}>
                  <Text style={styles.draftTitle}>Extracted Complaint Details</Text>
                  {lastTurn?.draft?.location_verified ? (
                    <View style={styles.verifiedPill}>
                      <Text style={styles.verifiedPillText}>DB Verified</Text>
                    </View>
                  ) : null}
                </View>
                <View style={styles.draftGrid}>
                  <View style={styles.draftItemFull}>
                    <Text style={styles.draftLabel}>Issue</Text>
                    <Text style={styles.draftValue}>{draft?.issue_type || '—'}</Text>
                  </View>
                  <View style={styles.draftItemHalf}>
                    <Text style={styles.draftLabel}>Department</Text>
                    <Text style={styles.draftValue}>{draft?.department || '—'}</Text>
                  </View>
                  <View style={styles.draftItemHalf}>
                    <Text style={styles.draftLabel}>Severity</Text>
                    <Text style={styles.draftValue}>
                      {(draft?.severity || 'medium').toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.draftItemFull}>
                    <Text style={styles.draftLabel}>Location</Text>
                    <Text style={styles.draftValue}>{formattedLoc || 'Waiting for block/room…'}</Text>
                  </View>
                </View>
                {photoUri ? (
                  <View style={styles.attachedPhotoRow}>
                    <Image source={{ uri: photoUri }} style={styles.draftThumb} />
                    <Text style={styles.attachedPhotoText}>
                      Photo analyzed with Qwen3-VL
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Conversation History */}
            {chatLog.length > 0 && stage !== 'submitted' ? (
              <View style={styles.chatContainer}>
                {chatLog.map((entry) => {
                  const isUser = entry.sender === 'user';
                  return (
                    <View
                      key={entry.id}
                      style={[
                        styles.bubble,
                        isUser ? styles.userBubble : styles.assistantBubble,
                      ]}
                    >
                      <Text style={[styles.bubbleRole, isUser && styles.userBubbleRole]}>
                        {isUser ? 'You' : 'SnapIT Assistant'}
                      </Text>
                      <Text style={[styles.bubbleText, isUser && styles.userBubbleText]}>
                        {entry.text}
                      </Text>
                    </View>
                  );
                })}
              </View>
            ) : null}

            {/* IDLE HERO */}
            {stage === 'idle' && chatLog.length === 0 ? (
              <View style={styles.centerStage}>
                <TouchableOpacity
                  onPress={handleStartListening}
                  activeOpacity={0.85}
                  style={styles.micCircle}
                  accessibilityRole="button"
                  accessibilityLabel="Start voice conversation"
                >
                  <Mic size={36} color="#FFFFFF" strokeWidth={2.2} />
                </TouchableOpacity>
                <Text style={styles.stageTitle}>Start a voice conversation</Text>
                <Text style={styles.stageSub}>
                  Speak naturally in English. I&apos;ll ask follow-up questions one at a time, ask if
                  you&apos;d like to attach a photo, read back the summary, and only submit after you
                  confirm.
                </Text>
                <View style={styles.exampleBox}>
                  <Text style={styles.exampleLabel}>TRY SAYING</Text>
                  <Text style={styles.exampleText}>
                    “Water is leaking from the ceiling.”
                  </Text>
                  <Text style={styles.exampleText}>
                    “The ceiling fan in Lab Block A Room 203 is not working.”
                  </Text>
                </View>
              </View>
            ) : null}

            {/* PERMISSION CHECK / DENIED */}
            {stage === 'requesting_permission' ? (
              <View style={styles.compactStatus}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.compactStatusText}>Checking microphone access…</Text>
              </View>
            ) : null}

            {stage === 'permission_denied' ? (
              <View style={styles.centerStage}>
                <View style={styles.warningIconCircle}>
                  <AlertCircle size={28} color={colors.amber} />
                </View>
                <Text style={styles.stageTitle}>Microphone Access Required</Text>
                <Text style={styles.stageSub}>
                  {canAskAgain
                    ? 'Please allow microphone access to talk with the assistant.'
                    : 'Enable Microphone permission for SnapIT in your device settings.'}
                </Text>
                <View style={styles.actionRow}>
                  {Platform.OS !== 'web' ? (
                    <TouchableOpacity onPress={handleOpenSettings} style={styles.secondaryActionBtn}>
                      <Settings size={16} color={colors.primary} />
                      <Text style={styles.secondaryActionText}>Settings</Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity onPress={handleStartListening} style={styles.primaryActionBtn}>
                    <Mic size={16} color="#FFFFFF" />
                    <Text style={styles.primaryActionText}>Try Again</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* LISTENING INDICATOR */}
            {stage === 'listening' ? (
              <View style={styles.voiceActiveCard}>
                <View style={styles.pulseWrap}>
                  <Animated.View
                    style={[
                      styles.pulseRing,
                      {
                        transform: [{ scale: pulseAnim }],
                        opacity: pulseAnim.interpolate({
                          inputRange: [1, 1.16],
                          outputRange: [0.42, 0.08],
                        }),
                      },
                    ]}
                  />
                  <TouchableOpacity
                    onPress={handleStopAndSend}
                    style={[styles.micCircleSmall, { backgroundColor: colors.error }]}
                    accessibilityRole="button"
                    accessibilityLabel="Stop speaking and send"
                  >
                    <Square size={22} color="#FFFFFF" fill="#FFFFFF" />
                  </TouchableOpacity>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.voiceActiveTitle}>
                    Listening… {formatDuration(activeDurationMs)}
                  </Text>
                  <Text style={styles.voiceActiveSub}>
                    {autoListen
                      ? 'Pause briefly when done, or tap Done.'
                      : 'Tap Done when you finish speaking.'}
                  </Text>
                </View>
                <TouchableOpacity onPress={handleStopAndSend} style={styles.doneSpeakBtn}>
                  <Text style={styles.doneSpeakBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* SPEAKING INDICATOR */}
            {stage === 'speaking' ? (
              <View style={[styles.voiceActiveCard, { borderColor: '#5EEAD4', backgroundColor: colors.tealBg }]}>
                <Animated.View
                  style={[
                    styles.micCircleSmall,
                    { backgroundColor: colors.tealDark, transform: [{ scale: pulseAnim }] },
                  ]}
                >
                  <Volume2 size={22} color="#FFFFFF" />
                </Animated.View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.voiceActiveTitle, { color: colors.tealDark }]}>
                    Speaking aloud…
                  </Text>
                  <Text style={styles.voiceActiveSub} numberOfLines={2}>
                    {activeSpeechText || 'Mic paused so I do not record my own voice.'}
                  </Text>
                </View>
                <TouchableOpacity onPress={handleStartListening} style={styles.interruptBtn}>
                  <Text style={styles.interruptBtnText}>Speak</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* PROCESSING / SUBMITTING */}
            {stage === 'processing' || stage === 'submitting' ? (
              <View style={styles.compactStatus}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.compactStatusText}>
                  {statusMessage || 'Processing…'}
                </Text>
              </View>
            ) : null}

            {/* ERROR */}
            {stage === 'error' ? (
              <View style={styles.errorCard}>
                <AlertCircle size={18} color={colors.error} />
                <Text style={styles.errorCardText}>{errorMessage}</Text>
                <TouchableOpacity onPress={handleStartListening} style={styles.retryLink}>
                  <Text style={styles.retryLinkText}>Try Again</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {inlineError ? <Text style={styles.inlineErrorText}>{inlineError}</Text> : null}

            {/* PHOTO CHOICE BANNER (triggered conversationally before final summary) */}
            {stage === 'confirming' &&
            (lastTurn?.action === 'ask_photo' || lastTurn?.action === 'open_camera') &&
            !photoUri ? (
              <View style={styles.photoChoiceBanner}>
                <Text style={styles.photoChoiceTitle}>Attach a photo of the issue?</Text>
                <Text style={styles.photoChoiceSub}>
                  Say “yes” to add a photo, say “continue without photo”, or choose below.
                </Text>
                <View style={styles.actionRowCompact}>
                  <TouchableOpacity
                    onPress={() => void handleAttachPhoto('camera')}
                    style={styles.primaryActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Take photo"
                  >
                    <Camera size={15} color="#FFFFFF" />
                    <Text style={styles.primaryActionText}>Take Photo</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => void handleAttachPhoto('gallery')}
                    style={styles.secondaryActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Choose photo from gallery"
                  >
                    <ImageIcon size={15} color={colors.primary} />
                    <Text style={styles.secondaryActionText}>Gallery</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    appendMessage('user', 'Continue without a photo.');
                    void processConversationTurn({ message: 'Continue without a photo.' });
                  }}
                  style={styles.skipPhotoBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Continue without photo"
                >
                  <Text style={styles.skipPhotoBtnText}>Continue Without Photo</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* FINAL CONFIRMATION ACTION BAR */}
            {stage === 'confirming' && lastTurn?.ready_for_confirmation ? (
              <View style={styles.confirmBanner}>
                <Text style={styles.confirmBannerTitle}>Ready to submit this complaint?</Text>
                <Text style={styles.confirmBannerSub}>
                  Say “Yes” to submit, tell me any correction, or tap a button below.
                </Text>
                <View style={styles.actionRowCompact}>
                  <TouchableOpacity
                    onPress={() => void submitConfirmedComplaint(lastTurn)}
                    style={[styles.primaryActionBtn, { backgroundColor: colors.statusResolved }]}
                    accessibilityRole="button"
                    accessibilityLabel="Confirm and submit complaint"
                  >
                    <Send size={15} color="#FFFFFF" />
                    <Text style={styles.primaryActionText}>Confirm & Submit</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleOpenInForm}
                    style={styles.secondaryActionBtn}
                    accessibilityRole="button"
                    accessibilityLabel="Open in complaint form"
                  >
                    <FileEdit size={15} color={colors.primary} />
                    <Text style={styles.secondaryActionText}>Edit in Form</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* SUBMITTED SUCCESS */}
            {stage === 'submitted' && submittedComplaint ? (
              <View style={styles.centerStage}>
                <View style={styles.successIconCircle}>
                  <CheckCircle2 size={36} color={colors.statusResolved} />
                </View>
                <Text style={styles.stageTitle}>Complaint Submitted!</Text>
                <Text style={styles.stageSub}>
                  Your complaint has been registered successfully.
                </Text>

                <View style={styles.submittedDetailsCard}>
                  <View style={styles.submittedDetailRow}>
                    <Text style={styles.submittedDetailLabel}>Ticket ID</Text>
                    <Text style={styles.submittedDetailValue}>
                      #{String(submittedComplaint.id).slice(0, 10)}
                    </Text>
                  </View>
                  <View style={styles.submittedDetailRow}>
                    <Text style={styles.submittedDetailLabel}>Issue</Text>
                    <Text style={styles.submittedDetailValue} numberOfLines={1}>
                      {submittedComplaint.issue_type}
                    </Text>
                  </View>
                  <View style={styles.submittedDetailRow}>
                    <Text style={styles.submittedDetailLabel}>Department</Text>
                    <Text style={styles.submittedDetailValue}>
                      {submittedComplaint.department_name || draft?.department || 'General Maintenance'}
                    </Text>
                  </View>
                  {formattedLoc ? (
                    <View style={styles.submittedDetailRow}>
                      <Text style={styles.submittedDetailLabel}>Location</Text>
                      <Text style={styles.submittedDetailValue}>{formattedLoc}</Text>
                    </View>
                  ) : null}
                  <View style={[styles.submittedDetailRow, { borderBottomWidth: 0 }]}>
                    <Text style={styles.submittedDetailLabel}>Severity</Text>
                    <Text style={styles.submittedDetailValue}>
                      {String(submittedComplaint.severity || 'medium').toUpperCase()}
                    </Text>
                  </View>
                </View>

                <View style={styles.actionRow}>
                  <TouchableOpacity onPress={handleClose} style={styles.secondaryActionBtn}>
                    <Text style={styles.secondaryActionText}>Done</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleViewSubmittedComplaint}
                    style={styles.primaryActionBtn}
                  >
                    <ExternalLink size={16} color="#FFFFFF" />
                    <Text style={styles.primaryActionText}>View Complaint</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}
          </ScrollView>

          {/* Bottom Interactive Composer + Photo + Restart */}
          {stage !== 'submitted' ? (
            <View style={styles.footerDock}>
              <View style={styles.quickToolsRow}>
                <TouchableOpacity
                  disabled={isBusy}
                  onPress={() => void handleAttachPhoto('camera')}
                  style={styles.toolChip}
                >
                  <Camera size={14} color={colors.primary} />
                  <Text style={styles.toolChipText}>Photo</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isBusy}
                  onPress={() => void handleAttachPhoto('gallery')}
                  style={styles.toolChip}
                >
                  <ImageIcon size={14} color={colors.primary} />
                  <Text style={styles.toolChipText}>Gallery</Text>
                </TouchableOpacity>
                {hasAnyDraftData ? (
                  <TouchableOpacity
                    disabled={isBusy}
                    onPress={handleOpenInForm}
                    style={styles.toolChip}
                  >
                    <FileEdit size={14} color={colors.primary} />
                    <Text style={styles.toolChipText}>Fill Form</Text>
                  </TouchableOpacity>
                ) : null}
                <View style={{ flex: 1 }} />
                {chatLog.length > 0 ? (
                  <TouchableOpacity
                    disabled={isBusy}
                    onPress={() => void handleReset()}
                    style={styles.toolChipDanger}
                  >
                    <RotateCcw size={13} color={colors.error} />
                    <Text style={styles.toolChipDangerText}>Restart</Text>
                  </TouchableOpacity>
                ) : null}
                {chatLog.length > 0 && photoUri ? (
                  <TouchableOpacity
                    disabled={isBusy}
                    onPress={() => {
                      setPhotoUri(null);
                      setUploadedImageUrl('');
                      setVisionAnalysis(null);
                    }}
                    style={styles.toolChipIcon}
                  >
                    <Trash2 size={13} color={colors.error} />
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.composerRow}>
                <TouchableOpacity
                  disabled={isBusy}
                  onPress={stage === 'listening' ? handleStopAndSend : handleStartListening}
                  style={[
                    styles.composerMicBtn,
                    stage === 'listening' && { backgroundColor: colors.error },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={stage === 'listening' ? 'Stop listening' : 'Speak'}
                >
                  {stage === 'listening' ? (
                    <Square size={18} color="#FFFFFF" fill="#FFFFFF" />
                  ) : (
                    <Mic size={20} color="#FFFFFF" />
                  )}
                </TouchableOpacity>

                <TextInput
                  value={typedInput}
                  onChangeText={setTypedInput}
                  placeholder="Or type a message / correction…"
                  placeholderTextColor={colors.textTertiary}
                  style={styles.composerInput}
                  editable={!isBusy}
                  onSubmitEditing={() => void handleSendTyped()}
                  returnKeyType="send"
                />

                <TouchableOpacity
                  disabled={isBusy || !typedInput.trim()}
                  onPress={() => void handleSendTyped()}
                  style={[
                    styles.composerSendBtn,
                    (!typedInput.trim() || isBusy) && styles.disabledBtn,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Send message"
                >
                  <Send size={17} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl + 4,
    borderTopRightRadius: radii.xl + 4,
    maxHeight: '90%',
    minHeight: '58%',
    ...shadows.lg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  headerTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    flex: 1,
  },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  badgeText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.primaryLight,
    letterSpacing: 0.7,
  },
  title: {
    fontSize: typography.sizes.md + 1,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: 1,
  },
  headerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  iconPillBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.45,
  },
  bodyContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  controlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginBottom: spacing.md,
    flexWrap: 'wrap',
  },
  langRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'wrap',
  },
  langChip: {
    paddingHorizontal: spacing.sm + 1,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.borderDark,
  },
  langChipSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  langChipText: {
    fontSize: 10.5,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  langChipTextSelected: {
    color: '#FFFFFF',
  },
  autoChip: {
    paddingHorizontal: spacing.sm + 1,
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surfaceAlt,
  },
  autoChipOn: {
    backgroundColor: colors.statusResolvedBg,
    borderColor: '#6EE7B7',
  },
  autoChipText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
  },
  autoChipTextOn: {
    color: '#065F46',
  },
  draftCard: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  draftHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.xs + 2,
  },
  draftTitle: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    letterSpacing: 0.4,
  },
  verifiedPill: {
    backgroundColor: colors.statusResolvedBg,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  verifiedPillText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: '#065F46',
  },
  draftGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs + 2,
  },
  draftItemFull: {
    width: '100%',
  },
  draftItemHalf: {
    width: '48%',
  },
  draftLabel: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
  },
  draftValue: {
    fontSize: typography.sizes.xs + 1,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  attachedPhotoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingTop: spacing.xs + 2,
    borderTopWidth: 1,
    borderTopColor: '#DBEAFE',
  },
  draftThumb: {
    width: 34,
    height: 34,
    borderRadius: radii.xs,
    backgroundColor: colors.surfaceAlt,
  },
  attachedPhotoText: {
    fontSize: 11,
    color: colors.primary,
    fontWeight: typography.weights.semibold,
  },
  chatContainer: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  bubble: {
    maxWidth: '88%',
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  userBubble: {
    alignSelf: 'flex-end',
    backgroundColor: colors.primary,
    borderBottomRightRadius: radii.xs,
  },
  assistantBubble: {
    alignSelf: 'flex-start',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: radii.xs,
  },
  bubbleRole: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.textTertiary,
    marginBottom: 2,
  },
  userBubbleRole: {
    color: '#DBEAFE',
  },
  bubbleText: {
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    lineHeight: 20,
  },
  userBubbleText: {
    color: '#FFFFFF',
  },
  centerStage: {
    alignItems: 'center',
    paddingVertical: spacing.md,
  },
  micCircle: {
    width: 82,
    height: 82,
    borderRadius: 41,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    borderColor: '#BFDBFE',
    marginBottom: spacing.md,
    ...shadows.md,
  },
  stageTitle: {
    fontSize: typography.sizes.md + 1,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  stageSub: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: spacing.xs,
  },
  exampleBox: {
    width: '100%',
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
    gap: 4,
  },
  exampleLabel: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  exampleText: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 17,
    fontStyle: 'italic',
  },
  warningIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.warningBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  successIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.statusResolvedBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  voiceActiveCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.severityCriticalBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.lg,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  pulseWrap: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.error,
  },
  micCircleSmall: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceActiveTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.statusRejected,
  },
  voiceActiveSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  doneSpeakBtn: {
    backgroundColor: colors.error,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  doneSpeakBtnText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  interruptBtn: {
    backgroundColor: colors.tealDark,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radii.md,
  },
  interruptBtnText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  compactStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  compactStatusText: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textSecondary,
    fontWeight: typography.weights.medium,
  },
  errorCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.severityCriticalBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  errorCardText: {
    flex: 1,
    fontSize: typography.sizes.xs,
    color: colors.statusRejected,
  },
  retryLink: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  retryLinkText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.error,
  },
  inlineErrorText: {
    fontSize: typography.sizes.xs,
    color: colors.error,
    fontWeight: typography.weights.medium,
    marginBottom: spacing.sm,
  },
  photoChoiceBanner: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  photoChoiceTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.primaryDark,
  },
  photoChoiceSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
  },
  skipPhotoBtn: {
    marginTop: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: radii.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderDark,
  },
  skipPhotoBtnText: {
    fontSize: typography.sizes.xs + 1,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  confirmBanner: {
    backgroundColor: colors.statusResolvedBg,
    borderWidth: 1,
    borderColor: '#6EE7B7',
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.xs,
    marginBottom: spacing.sm,
  },
  confirmBannerTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: '#065F46',
  },
  confirmBannerSub: {
    fontSize: typography.sizes.xs,
    color: '#047857',
    marginTop: 2,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
    width: '100%',
  },
  actionRowCompact: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
    width: '100%',
  },
  primaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary,
    borderRadius: radii.md,
    paddingVertical: spacing.sm + 4,
    paddingHorizontal: spacing.md,
    ...shadows.sm,
  },
  primaryActionText: {
    fontSize: typography.sizes.xs + 1,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: radii.md,
    paddingVertical: spacing.sm + 4,
    paddingHorizontal: spacing.md,
  },
  secondaryActionText: {
    fontSize: typography.sizes.xs + 1,
    fontWeight: typography.weights.semibold,
    color: colors.primary,
  },
  submittedDetailsCard: {
    width: '100%',
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    marginTop: spacing.lg,
  },
  submittedDetailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  submittedDetailLabel: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    fontWeight: typography.weights.medium,
  },
  submittedDetailValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: typography.sizes.xs + 1,
    color: colors.textPrimary,
    fontWeight: typography.weights.bold,
  },
  footerDock: {
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: Platform.OS === 'ios' ? spacing.xxl : spacing.md,
  },
  quickToolsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginBottom: spacing.sm,
  },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.full,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
  },
  toolChipText: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.primary,
  },
  toolChipDanger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.severityCriticalBg,
    borderRadius: radii.full,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
  },
  toolChipDangerText: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.error,
  },
  toolChipIcon: {
    padding: 5,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  composerMicBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.sm,
  },
  composerInput: {
    flex: 1,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: radii.full,
    paddingHorizontal: spacing.md,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
  },
  composerSendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.primaryDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
