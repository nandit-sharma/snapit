
import React, { useState, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import {
  Camera,
  Image as ImageIcon,
  Trash2,
  Sparkles,
  MapPin,
  CheckCircle,
  ThumbsUp,
  AlertCircle,
  ThumbsDown,
} from 'lucide-react-native';

import { complaintService } from '../../src/services/complaintService';
import { AIFeedbackRating } from '../../src/types';
import { Button } from '../../src/components/Button';
import { Header } from '../../src/components/Header';
import {
  FeedbackModal,
  FeedbackModalProps,
} from '../../src/components/FeedbackModal';
import {
  clearDraftImageUri,
  consumePendingVoiceComplaintDraft,
  getDraftImageUri,
  saveDraftImageUri,
  setCameraActiveFlag,
  clearCameraActiveFlag,
} from '../../src/services/pendingImage';
import { colors, radii, spacing, typography } from '../../src/theme';

const SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;

export default function SubmitComplaintScreen() {
  const router = useRouter();

  const [imageUri, setImageUri] = useState<string | null>(null);

  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);

  const [locationLoading, setLocationLoading] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState(0);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [errorMessage, setErrorMessage] = useState('');
  const [feedbackModal, setFeedbackModal] =
    useState<FeedbackModalProps | null>(null);

  // AI analysis and editable student values
  const [analysisResult, setAnalysisResult] = useState<any>(null);
  const [departments, setDepartments] = useState<any[]>([]);

  const [issueType, setIssueType] = useState('');
  const [departmentName, setDepartmentName] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [severity, setSeverity] = useState<string>('medium');
  const [description, setDescription] = useState('');
  const [voiceOrigin, setVoiceOrigin] = useState(false);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [voiceBlock, setVoiceBlock] = useState('');
  const [voiceFloor, setVoiceFloor] = useState('');
  const [voiceRoom, setVoiceRoom] = useState('');

  // Human-in-the-Loop AI feedback state
  const [feedbackRating, setFeedbackRating] = useState<AIFeedbackRating | null>(null);
  const [feedbackComment, setFeedbackComment] = useState('');

  // Capture GPS when the screen opens
  useEffect(() => {
    (async () => {
      try {
        const { status } =
          await Location.requestForegroundPermissionsAsync();

        if (status === 'granted') {
          const loc = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }).catch(() => null);

          if (loc?.coords) {
            setLatitude(loc.coords.latitude);
            setLongitude(loc.coords.longitude);
          }
        }
      } catch {
        // GPS is optional
      }
    })();
  }, []);

  // Restore a pending voice draft or camera result when returning to this screen
  useFocusEffect(
    useCallback(() => {
      let active = true;

      const restorePendingState = async () => {
        // Check voice assistant handoff first so it populates the complaint form automatically.
        const voiceDraft = consumePendingVoiceComplaintDraft();
        if (active && voiceDraft) {
          setVoiceOrigin(true);
          setErrorMessage('');
          if (voiceDraft.image_uri) {
            setImageUri(voiceDraft.image_uri);
          } else if (voiceDraft.image_url) {
            setImageUri(voiceDraft.image_url);
          } else {
            setImageUri(null);
          }
          if (voiceDraft.latitude !== null && voiceDraft.latitude !== undefined) {
            setLatitude(voiceDraft.latitude);
          }
          if (voiceDraft.longitude !== null && voiceDraft.longitude !== undefined) {
            setLongitude(voiceDraft.longitude);
          }
          setIssueType(voiceDraft.issue_type || '');
          setDepartmentName(voiceDraft.department_name || 'General Maintenance');
          setDepartmentId(voiceDraft.department_id || '');
          setSeverity(String(voiceDraft.severity || 'medium').toLowerCase());
          setDescription(voiceDraft.description || '');
          setLocationId(voiceDraft.location_id || null);
          setVoiceBlock(voiceDraft.block || '');
          setVoiceFloor(voiceDraft.floor || '');
          setVoiceRoom(voiceDraft.room_number || '');
          setAnalysisResult({
            image_url: voiceDraft.image_url || '',
            department_id: voiceDraft.department_id || '',
            department_name: voiceDraft.department_name || 'General Maintenance',
            ai_analysis: voiceDraft.ai_analysis,
            analysis_token: voiceDraft.analysis_token || undefined,
            model_name: voiceDraft.model_name,
            inference_time_ms: voiceDraft.inference_time_ms ?? null,
          });
          // Fetch departments list for validation when editing
          complaintService
            .getDepartments()
            .then((list) => {
              if (active && list) setDepartments(list);
            })
            .catch(() => {});
          return;
        }

        try {
          const uri = await getDraftImageUri();

          if (active && uri) {
            setImageUri(uri);
            resetAnalysis();
            setErrorMessage('');
          }
        } catch (error) {
          console.error('Could not restore the complaint image:', error);
          if (active) {
            setErrorMessage('Could not restore the selected photo. Please choose it again.');
          }
        }
      };

      restorePendingState();

      return () => {
        active = false;
      };
    }, [])
  );

  const selectImage = async (uri: string) => {
    setImageUri(uri);
    resetAnalysis();
    setErrorMessage('');

    try {
      await saveDraftImageUri(uri);
    } catch (error) {
      console.error('Could not save the selected photo:', error);
      setErrorMessage('Photo selected, but it could not be saved after an app restart.');
    }
  };

  const removeImage = async () => {
    setImageUri(null);
    resetAnalysis();

    try {
      await clearDraftImageUri();
    } catch (error) {
      console.error('Could not clear the saved photo:', error);
      setErrorMessage('Could not clear the saved photo. Please try again.');
    }
  };

  const resetAnalysis = () => {
    setAnalysisResult(null);
    setIssueType('');
    setDepartmentName('');
    setDepartmentId('');
    setSeverity('medium');
    setDescription('');
    setVoiceOrigin(false);
    setLocationId(null);
    setVoiceBlock('');
    setVoiceFloor('');
    setVoiceRoom('');
    setFeedbackRating(null);
    setFeedbackComment('');
  };

  // Camera
  const pickFromCamera = async () => {
    try {
      console.log('CAMERA: requesting permission');
      const permission =
        await ImagePicker.requestCameraPermissionsAsync();

      if (!permission.granted) {
        setFeedbackModal({
          visible: true,
          type: 'warning',
          title: 'Camera Permission',
          message:
            'Camera permission is required to capture campus issues.',
          primaryButton: {
            text: 'Got It',
            onPress: () => setFeedbackModal(null),
          },
        });
        return;
      }
      console.log('CAMERA: launching native camera');
      await setCameraActiveFlag();
      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.5,
      });
      await clearCameraActiveFlag();
      console.log('CAMERA: returned from native camera', result);
      if (!result.canceled && result.assets?.length > 0) {
        await selectImage(result.assets[0].uri);
      }
    } catch (err) {
      await clearCameraActiveFlag();
      console.error('CAMERA ERROR:', err);
      console.warn('Camera error:', err);

      Alert.alert(
        'Camera Notice',
        'Could not open camera directly. You can also select a photo from your gallery.'
      );
    }
  };

  // Gallery
  const pickFromGallery = async () => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        setFeedbackModal({
          visible: true,
          type: 'warning',
          title: 'Gallery Permission',
          message:
            'Gallery permission is required to select a photo.',
          primaryButton: {
            text: 'Got It',
            onPress: () => setFeedbackModal(null),
          },
        });
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.7,
      });

      if (!result.canceled && result.assets?.length > 0) {
        await selectImage(result.assets[0].uri);
      }
    } catch (err) {
      console.warn('Gallery error:', err);

      Alert.alert(
        'Gallery Notice',
        'Could not open the image library.'
      );
    }
  };

  // Capture GPS coordinates
  const captureGPSLocation = async (): Promise<{
    latitude: number | null;
    longitude: number | null;
  }> => {
    try {
      setLocationLoading(true);

      const { status } =
        await Location.requestForegroundPermissionsAsync();

      if (status !== 'granted') {
        return { latitude: null, longitude: null };
      }

      const lastKnown =
        await Location.getLastKnownPositionAsync().catch(() => null);

      if (lastKnown) {
        setLatitude(lastKnown.coords.latitude);
        setLongitude(lastKnown.coords.longitude);
      }

      const locationPromise = Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });

      const timeoutPromise = new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), 5000)
      );

      const location = await Promise.race([
        locationPromise,
        timeoutPromise,
      ]);

      if (location && 'coords' in location) {
        const lat = location.coords.latitude;
        const long = location.coords.longitude;

        setLatitude(lat);
        setLongitude(long);

        return { latitude: lat, longitude: long };
      }

      if (lastKnown) {
        return {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        };
      }

      return { latitude: null, longitude: null };
    } catch {
      return { latitude: null, longitude: null };
    } finally {
      setLocationLoading(false);
    }
  };

  // Analyze image using backend and Ollama
  const handleAnalyze = async () => {
    setErrorMessage('');

    if (!imageUri) {
      setErrorMessage(
        'Please capture or select an image first.'
      );
      return;
    }

    if (isAnalyzing) return;

    setIsAnalyzing(true);
    setAnalyzeProgress(0);
    setAnalyzeStage('Preparing photo & GPS...');

    // Smoothly advance the progress bar (0 -> 92%) while the AI pipeline runs.
    let currentProgress = 0;
    const progressTimer = setInterval(() => {
      currentProgress =
        currentProgress < 25
          ? currentProgress + 6
          : currentProgress < 60
          ? currentProgress + 3
          : currentProgress < 82
          ? currentProgress + 1.5
          : currentProgress < 92
          ? currentProgress + 0.5
          : 92;

      const rounded = Math.min(92, Math.round(currentProgress));
      setAnalyzeProgress(rounded);
      if (rounded < 25) {
        setAnalyzeStage('Uploading image securely...');
      } else if (rounded < 65) {
        setAnalyzeStage('Running AI vision analysis...');
      } else {
        setAnalyzeStage('Routing department & severity...');
      }
    }, 350);

    try {
      // Load department list for validating student edits
      const departmentList =
        await complaintService.getDepartments();

      setDepartments(departmentList || []);

      const gps = await captureGPSLocation();

      const result = await complaintService.analyzeComplaint({
        imageUri,
        latitude: gps.latitude ?? undefined,
        longitude: gps.longitude ?? undefined,
      });

      clearInterval(progressTimer);
      setAnalyzeProgress(100);
      setAnalyzeStage('Analysis complete!');

      setAnalysisResult(result);

      const ai = result.ai_analysis as {
        issue?: string;
        issue_type?: string;
        category?: string;
        department?: string;
        description?: string;
        severity?: string;
        confidence?: number | string;
      };

      const detectedDepartment =
        ai.category ||
        ai.department ||
        'General Maintenance';

      setIssueType(ai.issue || ai.issue_type || '');
      setDepartmentName(detectedDepartment);
      setDepartmentId(result.department_id || '');
      setSeverity(
        String(ai.severity || 'medium').toLowerCase()
      );
      setDescription(ai.description || '');

      // Brief pause at 100% so the user sees completion before turning back into a button
      await new Promise((resolve) => setTimeout(resolve, 600));

    } catch (error: any) {
      clearInterval(progressTimer);
      console.warn('AI analysis error:', error);

      setErrorMessage(
        error?.message ||
          'Could not analyze the image. Please check your connection and try again.'
      );
    } finally {
      clearInterval(progressTimer);
      setIsAnalyzing(false);
      setAnalyzeProgress(0);
      setAnalyzeStage('');
    }
  };

  // Resolve the department ID from the editable department name
  const getSelectedDepartmentId = () => {
    const selected = departments.find((department) => {
      const name = String(
        department.name || department.department_name || ''
      );

      return (
        name.trim().toLowerCase() ===
        departmentName.trim().toLowerCase()
      );
    });

    return selected?.id || departmentId;
  };

  // Submit student-confirmed complaint
  const handleSubmit = async () => {
    setErrorMessage('');

    if (!analysisResult || (!voiceOrigin && (!imageUri || !analysisResult?.image_url))) {
      setErrorMessage(
        'Please select an image and analyze it before submitting.'
      );
      return;
    }

    if (!issueType.trim()) {
      setErrorMessage('Please enter the issue type.');
      return;
    }

    if (!departmentName.trim()) {
      setErrorMessage('Please enter the department.');
      return;
    }

    if (!description.trim()) {
      setErrorMessage('Please enter a description.');
      return;
    }

    if (!SEVERITIES.includes(severity as any)) {
      setErrorMessage('Please select a valid severity.');
      return;
    }

    const selectedDepartmentId = getSelectedDepartmentId();

    if (!selectedDepartmentId) {
      setErrorMessage(
        'The selected department could not be matched. Please choose a valid department name.'
      );
      return;
    }

    if (isSubmitting) return;

    setIsSubmitting(true);

    try {
      const gps = await captureGPSLocation();

      const aiAnalysisPayload = voiceOrigin
        ? {
            ...(analysisResult.ai_analysis || {}),
            voice_details: {
              ...(analysisResult.ai_analysis?.voice_details || {}),
              block: voiceBlock.trim() || null,
              floor: voiceFloor.trim() || null,
              room_number: voiceRoom.trim() || null,
              location_id: locationId,
            },
          }
        : analysisResult.ai_analysis;

      const result = await complaintService.submitComplaint({
        image_url: analysisResult.image_url || '',
        department_id: selectedDepartmentId,
        location_id: locationId || null,
        issue_type: issueType.trim(),
        description: description.trim(),
        severity: severity.toLowerCase(),
        ai_analysis: aiAnalysisPayload,
        latitude: gps.latitude,
        longitude: gps.longitude,
        analysis_token: analysisResult.analysis_token,
        ai_feedback: feedbackRating || feedbackComment.trim()
          ? {
              feedback_rating: feedbackRating,
              feedback_comment: feedbackComment.trim() || null,
            }
          : undefined,
      });

      // Support either a direct complaint response or wrapped response
      const complaint = result.complaint || result;

      try {
        await clearDraftImageUri();
      } catch (error) {
        console.error('Could not clear the submitted photo draft:', error);
      }

      const locationLabel =
        gps.latitude !== null && gps.longitude !== null
          ? `Lat: ${gps.latitude.toFixed(4)}, Long: ${gps.longitude.toFixed(4)}`
          : 'Campus Grounds';

      setFeedbackModal({
        visible: true,
        type: 'celebration',
        title: 'Complaint Registered! 🎉',
        message:
          'Your complaint has been submitted successfully.',
        badgeText: 'Ticket Created',
        details: [
          {
            label: 'Ticket ID',
            value: `#${String(complaint.id).slice(0, 10)}`,
            icon: 'id',
          },
          {
            label: 'Department',
            value: departmentName,
            icon: 'department',
          },
          {
            label: 'Priority',
            value: severity.toUpperCase(),
            icon: 'severity',
          },
          {
            label: 'Location Mark',
            value: locationLabel,
            icon: 'location',
          },
        ],
        primaryButton: {
          text: 'View Complaint Details',
          onPress: () => {
            setFeedbackModal(null);
            router.push(`/complaint/${complaint.id}` as any);
          },
        },
        secondaryButton: {
          text: 'Back to Dashboard',
          onPress: () => {
            setFeedbackModal(null);
            router.replace('/(student)/home');
          },
        },
      });
    } catch (error: any) {
      console.warn('Complaint submission error:', error);

      setErrorMessage(
        error?.message ||
          'Failed to submit complaint. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="Report Campus Issue"
        subtitle="AI-Powered Defect Identification"
        showBack
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/home'))}
      />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.keyboardView}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {errorMessage ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>
                {errorMessage}
              </Text>
            </View>
          ) : null}

          {/* Photo Section */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
              Photo Proof of Issue *
            </Text>

            {imageUri ? (
              <View style={styles.imagePreviewContainer}>
                <Image
                  source={{ uri: imageUri }}
                  style={styles.imagePreview}
                  resizeMode="cover"
                />

                <View style={styles.imageActionOverlay}>
                  <TouchableOpacity
                    style={styles.actionPill}
                    onPress={pickFromCamera}
                    disabled={isAnalyzing || isSubmitting}
                  >
                    <Camera size={14} color="#FFFFFF" />
                    <Text style={styles.actionPillText}>
                      Retake
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[styles.actionPill, styles.removePill]}
                    onPress={removeImage}
                    disabled={isAnalyzing || isSubmitting}
                  >
                    <Trash2 size={14} color="#FFFFFF" />
                    <Text style={styles.actionPillText}>
                      Remove
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.pickerBox}>
                <Text style={styles.pickerTitle}>
                  No photo captured yet
                </Text>

                <Text style={styles.pickerSub}>
                  Upload a clear image showing the campus fault or hazard.
                </Text>

                <View style={styles.pickerBtnRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={pickFromCamera}
                    style={styles.pickerBtn}
                    disabled={isAnalyzing || isSubmitting}
                  >
                    <Camera size={20} color={colors.primary} />
                    <Text style={styles.pickerBtnText}>
                      Use Camera
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={pickFromGallery}
                    style={[styles.pickerBtn, styles.galleryBtn]}
                    disabled={isAnalyzing || isSubmitting}
                  >
                    <ImageIcon
                      size={20}
                      color={colors.textPrimary}
                    />
                    <Text style={styles.pickerBtnTextDark}>
                      Choose Gallery
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          {/* AI Information */}
          <View style={styles.aiInfoCard}>
            <View style={styles.aiInfoHeader}>
              <Sparkles size={18} color={colors.aiBadge} />
              <Text style={styles.aiInfoTitle}>
                AI-Powered Issue Detection
              </Text>
            </View>

            <Text style={styles.aiInfoDescription}>
              Analyze your photograph using AI. Review the detected description
              and share optional feedback before submitting your complaint.
            </Text>
          </View>

          {/* Analyze Button -> transforms into 0-100% progress loading bar */}
          {isAnalyzing ? (
            <View style={[styles.submitBtn, styles.progressBarContainer]}>
              <View style={styles.progressBarHeader}>
                <View style={styles.progressStageRow}>
                  <Sparkles size={15} color={colors.aiBadge} />
                  <Text style={styles.progressStageText} numberOfLines={1}>
                    {analyzeStage || 'Analyzing with AI...'}
                  </Text>
                </View>
                <Text style={styles.progressPercentText}>{analyzeProgress}%</Text>
              </View>
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${Math.max(4, Math.min(100, analyzeProgress))}%`,
                      backgroundColor:
                        analyzeProgress >= 100 ? colors.statusResolved : colors.primary,
                    },
                  ]}
                />
              </View>
            </View>
          ) : (
            <Button
              title="Analyze with AI"
              onPress={handleAnalyze}
              disabled={!imageUri || isSubmitting}
              variant="primary"
              icon={<Sparkles size={18} color="#FFFFFF" />}
              style={styles.submitBtn}
            />
          )}

          {/* Read-only AI Analysis Description + Feedback */}
          {analysisResult ? (
            <View style={styles.analysisCard}>
              <View style={styles.analysisHeader}>
                <Sparkles size={18} color={colors.aiBadge} />
                <Text style={styles.analysisTitle}>
                  AI Analysis Results
                </Text>
              </View>
              <Text style={styles.editHint}>
                {voiceOrigin
                  ? 'Pre-filled from your voice conversation. Review or adjust any field before submitting.'
                  : 'Review the description generated by AI before submitting your complaint.'}
              </Text>

              {voiceOrigin ? (
                <>
                  <Text style={styles.fieldLabel}>Issue Type</Text>
                  <TextInput
                    value={issueType}
                    onChangeText={setIssueType}
                    placeholder="Issue type"
                    style={styles.textInput}
                  />

                  <Text style={styles.fieldLabel}>Department</Text>
                  <TextInput
                    value={departmentName}
                    onChangeText={setDepartmentName}
                    placeholder="Department"
                    style={styles.textInput}
                  />

                  <Text style={styles.fieldLabel}>Severity</Text>
                  <View style={styles.ratingRow}>
                    {SEVERITIES.map((sev) => (
                      <TouchableOpacity
                        key={sev}
                        onPress={() => setSeverity(sev)}
                        style={[
                          styles.ratingPill,
                          severity === sev && {
                            backgroundColor: colors.primary,
                            borderColor: colors.primary,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.ratingPillText,
                            severity === sev && styles.ratingPillTextActive,
                          ]}
                        >
                          {sev.toUpperCase()}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  <Text style={styles.fieldLabel}>Block / Building</Text>
                  <TextInput
                    value={voiceBlock}
                    onChangeText={setVoiceBlock}
                    placeholder="e.g., Lab Block A"
                    style={styles.textInput}
                  />

                  <Text style={styles.fieldLabel}>Floor</Text>
                  <TextInput
                    value={voiceFloor}
                    onChangeText={setVoiceFloor}
                    placeholder="e.g., 2nd floor (optional)"
                    style={styles.textInput}
                  />

                  <Text style={styles.fieldLabel}>Room Number</Text>
                  <TextInput
                    value={voiceRoom}
                    onChangeText={setVoiceRoom}
                    placeholder="e.g., 203"
                    style={styles.textInput}
                  />

                  <Text style={styles.fieldLabel}>Description</Text>
                  <TextInput
                    value={description}
                    onChangeText={setDescription}
                    multiline
                    textAlignVertical="top"
                    style={[styles.textInput, styles.feedbackCommentInput]}
                  />
                </>
              ) : (
                <>
                  <Text style={styles.fieldLabel}>Description</Text>
                  <View style={styles.readOnlyBox}>
                    <Text style={styles.readOnlyText} selectable>
                      {description || 'No description generated.'}
                    </Text>
                  </View>
                </>
              )}

              {analysisResult.ai_analysis?.confidence !== undefined ||
              analysisResult.inference_time_ms != null ? (
                <Text style={styles.confidenceText}>
                  {analysisResult.ai_analysis?.confidence !== undefined
                    ? `AI Confidence: ${
                        typeof analysisResult.ai_analysis.confidence === 'number'
                          ? `${Math.round(
                              analysisResult.ai_analysis.confidence <= 1
                                ? analysisResult.ai_analysis.confidence * 100
                                : analysisResult.ai_analysis.confidence
                            )}%`
                          : String(analysisResult.ai_analysis.confidence)
                      }`
                    : ''}
                  {analysisResult.ai_analysis?.confidence !== undefined &&
                  analysisResult.inference_time_ms != null
                    ? '  •  '
                    : ''}
                  {analysisResult.inference_time_ms != null
                    ? `Analyzed in ${(analysisResult.inference_time_ms / 1000).toFixed(1)}s`
                    : ''}
                </Text>
              ) : null}

              {/* Human-in-the-Loop AI Prediction Feedback */}
              <View style={styles.hitlSection}>
                <Text style={styles.hitlTitle}>How accurate was the AI prediction?</Text>
                <Text style={styles.hitlSub}>
                  Optional feedback helps admins verify and improve campus issue triage.
                </Text>
                <View style={styles.ratingRow}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() =>
                      setFeedbackRating(feedbackRating === 'correct' ? null : 'correct')
                    }
                    style={[
                      styles.ratingPill,
                      feedbackRating === 'correct' && styles.ratingPillCorrect,
                    ]}
                  >
                    <ThumbsUp
                      size={14}
                      color={feedbackRating === 'correct' ? '#FFFFFF' : colors.statusResolved}
                    />
                    <Text
                      style={[
                        styles.ratingPillText,
                        feedbackRating === 'correct' && styles.ratingPillTextActive,
                      ]}
                    >
                      Correct
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() =>
                      setFeedbackRating(
                        feedbackRating === 'partially_correct' ? null : 'partially_correct'
                      )
                    }
                    style={[
                      styles.ratingPill,
                      feedbackRating === 'partially_correct' && styles.ratingPillPartial,
                    ]}
                  >
                    <AlertCircle
                      size={14}
                      color={feedbackRating === 'partially_correct' ? '#FFFFFF' : colors.amber}
                    />
                    <Text
                      style={[
                        styles.ratingPillText,
                        feedbackRating === 'partially_correct' && styles.ratingPillTextActive,
                      ]}
                    >
                      Partially
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() =>
                      setFeedbackRating(feedbackRating === 'incorrect' ? null : 'incorrect')
                    }
                    style={[
                      styles.ratingPill,
                      feedbackRating === 'incorrect' && styles.ratingPillIncorrect,
                    ]}
                  >
                    <ThumbsDown
                      size={14}
                      color={feedbackRating === 'incorrect' ? '#FFFFFF' : colors.statusRejected}
                    />
                    <Text
                      style={[
                        styles.ratingPillText,
                        feedbackRating === 'incorrect' && styles.ratingPillTextActive,
                      ]}
                    >
                      Incorrect
                    </Text>
                  </TouchableOpacity>
                </View>

                <TextInput
                  value={feedbackComment}
                  onChangeText={setFeedbackComment}
                  placeholder="Optional remark about the AI analysis..."
                  multiline
                  maxLength={1500}
                  textAlignVertical="top"
                  style={[styles.textInput, styles.feedbackCommentInput]}
                />
              </View>

              <Button
                title="Confirm & Submit Complaint"
                onPress={handleSubmit}
                loading={isSubmitting}
                disabled={isAnalyzing}
                variant="primary"
                icon={
                  <CheckCircle size={18} color="#FFFFFF" />
                }
                style={styles.submitBtn}
              />
            </View>
          ) : null}

          {/* GPS Location */}
          <View style={styles.locationCard}>
            <View style={styles.locationHeader}>
              <MapPin size={19} color={colors.primary} />

              <View style={styles.locationTextContainer}>
                <Text style={styles.locationTitle}>
                  Automatic GPS Location
                </Text>

                <Text style={styles.locationDescription}>
                  Your current coordinates will be recorded with your complaint.
                </Text>
              </View>
            </View>

            {locationLoading ? (
              <Text style={styles.locationStatus}>
                Fetching your location...
              </Text>
            ) : latitude !== null && longitude !== null ? (
              <Text style={styles.locationStatus}>
                Location detected: {latitude.toFixed(6)}, {longitude.toFixed(6)}
              </Text>
            ) : (
              <Text style={styles.locationPending}>
                GPS coordinates will be captured when needed.
              </Text>
            )}
          </View>

          <Text style={styles.footerNote}>
            Your photograph and confirmed complaint details will be
            submitted for campus complaint resolution.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>

      {feedbackModal ? (
        <FeedbackModal
          {...feedbackModal}
          visible={Boolean(feedbackModal)}
          onClose={() => setFeedbackModal(null)}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  errorBox: {
    backgroundColor: colors.severityCriticalBg,
    padding: spacing.md,
    borderRadius: radii.md,
    marginBottom: spacing.md,
    borderLeftWidth: 4,
    borderLeftColor: colors.error,
  },
  errorText: {
    color: colors.error,
    fontSize: typography.sizes.sm,
  },
  section: {
    marginBottom: spacing.lg,
  },
  sectionLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: spacing.xs + 2,
  },
  imagePreviewContainer: {
    position: 'relative',
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
  },
  imagePreview: {
    width: '100%',
    height: 200,
  },
  imageActionOverlay: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    flexDirection: 'row',
    gap: spacing.xs,
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radii.full,
    gap: 4,
  },
  removePill: {
    backgroundColor: 'rgba(220, 38, 38, 0.85)',
  },
  actionPillText: {
    fontSize: typography.sizes.xs,
    color: '#FFFFFF',
    fontWeight: typography.weights.medium,
  },
  pickerBox: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderDark,
    borderStyle: 'dashed',
    borderRadius: radii.lg,
    padding: spacing.xl,
    alignItems: 'center',
  },
  pickerTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: 2,
  },
  pickerSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginBottom: spacing.md,
    textAlign: 'center',
  },
  pickerBtnRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  pickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.md,
    gap: spacing.xs,
  },
  galleryBtn: {
    backgroundColor: colors.surfaceAlt,
  },
  pickerBtnText: {
    fontSize: typography.sizes.xs + 1,
    color: colors.primary,
    fontWeight: typography.weights.semibold,
  },
  pickerBtnTextDark: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textPrimary,
    fontWeight: typography.weights.semibold,
  },
  aiInfoCard: {
    backgroundColor: '#FAF5FF',
    borderWidth: 1,
    borderColor: '#E9D5FF',
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  aiInfoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  aiInfoTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.aiBadge,
  },
  aiInfoDescription: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textSecondary,
    lineHeight: 19,
  },
  analysisCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.lg,
    marginBottom: spacing.lg,
  },
  analysisHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    marginBottom: spacing.xs,
  },
  analysisTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  editHint: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 18,
    marginBottom: spacing.md,
  },
  fieldLabel: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  textInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
  },
  readOnlyBox: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 88,
  },
  readOnlyText: {
    color: colors.textPrimary,
    fontSize: typography.sizes.sm,
    lineHeight: 20,
  },
  confidenceText: {
    color: colors.textSecondary,
    fontSize: typography.sizes.xs,
    marginTop: spacing.md,
  },
  hitlSection: {
    marginTop: spacing.md,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  hitlTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  hitlSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 2,
    marginBottom: spacing.sm,
  },
  ratingRow: {
    flexDirection: 'row',
    gap: spacing.xs + 2,
  },
  ratingPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surfaceAlt,
  },
  ratingPillCorrect: {
    backgroundColor: colors.statusResolved,
    borderColor: colors.statusResolved,
  },
  ratingPillPartial: {
    backgroundColor: colors.amber,
    borderColor: colors.amber,
  },
  ratingPillIncorrect: {
    backgroundColor: colors.statusRejected,
    borderColor: colors.statusRejected,
  },
  ratingPillText: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  ratingPillTextActive: {
    color: '#FFFFFF',
  },
  feedbackCommentInput: {
    marginTop: spacing.sm,
    minHeight: 68,
  },
  locationCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  locationHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  locationTextContainer: {
    flex: 1,
  },
  locationTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    marginBottom: 3,
  },
  locationDescription: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  locationStatus: {
    fontSize: typography.sizes.xs,
    color: colors.success || colors.primary,
    marginTop: spacing.sm,
  },
  locationPending: {
    fontSize: typography.sizes.xs,
    color: colors.textTertiary,
    marginTop: spacing.sm,
  },
  submitBtn: {
    marginTop: spacing.md,
  },
  progressBarContainer: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    minHeight: 56,
    justifyContent: 'center',
    gap: spacing.xs + 2,
  },
  progressBarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  progressStageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  progressStageText: {
    fontSize: typography.sizes.xs + 0.5,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
    flex: 1,
  },
  progressPercentText: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    minWidth: 38,
    textAlign: 'right',
  },
  progressTrack: {
    height: 10,
    borderRadius: radii.full,
    backgroundColor: colors.primarySoft,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.full,
  },
  footerNote: {
    fontSize: typography.sizes.xs,
    color: colors.textTertiary,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: spacing.md,
  },
});
