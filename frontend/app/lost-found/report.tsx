import React, { useState, useEffect, useCallback } from 'react';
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
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import {
  Camera,
  Image as ImageIcon,
  Sparkles,
  CheckCircle2,
  MapPin,
  Trash2,
  AlertTriangle,
} from 'lucide-react-native';
import { lostFoundService } from '../../src/services/lostFoundService';
import {
  setCameraActiveFlag,
  clearCameraActiveFlag,
  saveLostFoundReportImage,
  getLostFoundReportRecovery,
} from '../../src/services/pendingImage';
import { LostFoundItemType } from '../../src/types';
import { Header } from '../../src/components/Header';
import { Button } from '../../src/components/Button';
import { FeedbackModal, FeedbackModalProps } from '../../src/components/FeedbackModal';
import { colors, radii, spacing, typography } from '../../src/theme';

const CATEGORIES = [
  'Electronics',
  'Keys & ID Cards',
  'Bags & Wallets',
  'Bottles & Accessories',
  'Books & Stationery',
  'Clothing & Eyewear',
  'Jewellery & Watches',
  'Sports & Lab Gear',
  'Other',
];

export default function ReportLostFoundScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ type?: string }>();
  const initialType: LostFoundItemType = params.type === 'found' ? 'found' : 'lost';

  const [itemType, setItemType] = useState<LostFoundItemType>(initialType);
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [uploadedImagePath, setUploadedImagePath] = useState<string | null>(null);

  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState('Other');
  const [color, setColor] = useState('');
  const [brand, setBrand] = useState('');
  const [location, setLocation] = useState('');
  const [itemDate, setItemDate] = useState(new Date().toISOString().slice(0, 10));
  const [distinctiveFeatures, setDistinctiveFeatures] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [description, setDescription] = useState('');

  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [feedbackModal, setFeedbackModal] = useState<FeedbackModalProps | null>(null);

  useEffect(() => {
    Location.requestForegroundPermissionsAsync()
      .then(({ status }) =>
        status === 'granted'
          ? Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
          : null
      )
      .then((pos) => {
        if (pos?.coords) {
          setLatitude(pos.coords.latitude);
          setLongitude(pos.coords.longitude);
        }
      })
      .catch(() => {});
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getLostFoundReportRecovery().then((uri) => {
        if (active && uri) {
          setImageUri(uri);
        }
      });
      return () => {
        active = false;
      };
    }, [])
  );

  const pickImage = async (source: 'camera' | 'gallery') => {
    try {
      const perm =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!perm.granted) {
        Alert.alert('Permission Needed', `Allow ${source} permission to attach an item photo.`);
        return;
      }

      if (source === 'camera') {
        await setCameraActiveFlag('lost-found-report', { reportType: itemType });
      }

      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.5 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.7 });

      if (source === 'camera') {
        await clearCameraActiveFlag();
      }

      if (!res.canceled && res.assets?.length > 0) {
        const uri = res.assets[0].uri;
        setImageUri(uri);
        setUploadedImagePath(null);
        setErrorMessage('');
        await saveLostFoundReportImage(uri);
      }
    } catch {
      await clearCameraActiveFlag();
      Alert.alert('Image Notice', 'Could not access image picker.');
    }
  };

  const handleAnalyzePhoto = async () => {
    if (!imageUri) {
      setErrorMessage('Select or capture an image first.');
      return;
    }
    setErrorMessage('');
    setAnalyzing(true);
    try {
      const res = await lostFoundService.analyzeImage(imageUri, itemType);
      setUploadedImagePath(res.image_path);
      const ex = res.extraction;
      if (ex.item_name && !itemName.trim()) setItemName(ex.item_name);
      if (ex.category && CATEGORIES.includes(ex.category)) setCategory(ex.category);
      if (ex.color && !color.trim()) setColor(ex.color);
      if (ex.brand && !brand.trim()) setBrand(ex.brand);
      if (ex.distinctive_features && !distinctiveFeatures.trim()) {
        setDistinctiveFeatures(ex.distinctive_features);
      }
      if (ex.description && !description.trim()) setDescription(ex.description);
    } catch (err: any) {
      setErrorMessage(err?.message || 'AI extraction failed. You can still fill in details manually.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmit = async () => {
    setErrorMessage('');
    if (!itemName.trim()) {
      setErrorMessage('Please enter the item name.');
      return;
    }
    if (!location.trim()) {
      setErrorMessage('Please enter the campus location where the item was lost or found.');
      return;
    }
    if (itemType === 'found' && !imageUri && !uploadedImagePath) {
      setErrorMessage('A photograph is required when reporting a found item.');
      return;
    }

    setSubmitting(true);
    try {
      let finalPath = uploadedImagePath;
      if (imageUri && !finalPath) {
        const up = await lostFoundService.analyzeImage(imageUri, itemType);
        finalPath = up.image_path;
        setUploadedImagePath(finalPath);
      }

      const res = await lostFoundService.createItem({
        item_type: itemType,
        item_name: itemName.trim(),
        category,
        color: color.trim(),
        brand: brand.trim(),
        location: location.trim(),
        item_date: itemDate.trim(),
        distinctive_features: distinctiveFeatures.trim(),
        contact_number: contactNumber.trim(),
        description: description.trim(),
        image_path: finalPath,
        latitude,
        longitude,
      });

      await saveLostFoundReportImage(null);

      const matchCount = res.potential_matches?.length || 0;
      const dupCount = res.possible_duplicates?.length || 0;
      const notifCount = res.notified_lost_matches?.length || 0;
      const highLostMatch = (res.potential_matches || []).find(
        (m) => m.is_high_match || (m.match_percentage || 0) >= 75
      );
      const highFoundNotif = (res.notified_lost_matches || []).find(
        (n) => n.is_high_match || (n.match_percentage || 0) >= 75
      );
      const hasHighMatch = Boolean(highLostMatch || highFoundNotif);

      const msg =
        itemType === 'lost'
          ? matchCount > 0
            ? `AI found ${matchCount} potential match${matchCount > 1 ? 'es' : ''} in existing found listings!`
            : 'Your lost item report is active. AI will notify you if a matching item is found.'
          : notifCount > 0
          ? `Found item posted! ${notifCount} matching lost report${notifCount > 1 ? 's' : ''} matched and notified.`
          : 'Found item posted successfully with AI embedding for matching.';

      setFeedbackModal({
        visible: true,
        type: hasHighMatch ? 'celebration' : dupCount > 0 ? 'warning' : 'celebration',
        title: hasHighMatch
          ? '75%+ Match Found!'
          : itemType === 'lost'
          ? 'Lost Item Reported'
          : 'Found Item Posted',
        badgeText: highLostMatch
          ? `${highLostMatch.match_percentage}% Semantic Match`
          : highFoundNotif
          ? `${highFoundNotif.match_percentage}% Match Notified`
          : dupCount > 0
          ? 'Possible Duplicate Flagged'
          : 'AI Indexed',
        message: dupCount > 0 ? `${msg}\n\nNote: Similar found item already exists.` : msg,
        details: [
          { label: 'Item', value: res.item.item_name },
          { label: 'Location', value: res.item.location, icon: 'location' },
          {
            label: itemType === 'lost' ? 'Potential Matches' : 'Notified Owners',
            value: String(itemType === 'lost' ? matchCount : notifCount),
          },
        ],
        primaryButton: {
          text: itemType === 'lost' && matchCount > 0 ? 'View Potential Matches' : 'View Listing',
          onPress: () => {
            setFeedbackModal(null);
            if (itemType === 'lost' && matchCount > 0) {
              router.replace('/lost-found/matches');
            } else {
              router.replace(`/lost-found/item/${res.item.id}` as any);
            }
          },
        },
        secondaryButton: {
          text: 'Back to Lost & Found',
          onPress: () => {
            setFeedbackModal(null);
            router.replace('/(student)/lost-found');
          },
        },
      });
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to submit report.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title={itemType === 'lost' ? 'Report Lost Item' : 'Report Found Item'}
        subtitle="AI-assisted details & semantic matching"
        showBack
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/home'))}
      />

      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {errorMessage ? (
            <View style={styles.errorBox}>
              <AlertTriangle size={16} color={colors.error} />
              <Text style={styles.errorText}>{errorMessage}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Report Type</Text>
          <View style={styles.toggleRow}>
            {(['lost', 'found'] as LostFoundItemType[]).map((t) => (
              <TouchableOpacity
                key={t}
                onPress={() => setItemType(t)}
                style={[
                  styles.toggleBtn,
                  itemType === t && {
                    backgroundColor: t === 'lost' ? colors.amber : colors.tealDark,
                    borderColor: t === 'lost' ? colors.amber : colors.tealDark,
                  },
                ]}
              >
                <Text style={[styles.toggleText, itemType === t && { color: '#FFFFFF' }]}>
                  {t === 'lost' ? 'Lost Item' : 'Found Item'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.label}>
            Item Photograph {itemType === 'found' ? '(Required *)' : '(Optional Reference Photo)'}
          </Text>
          {imageUri ? (
            <View style={styles.previewWrap}>
              <Image source={{ uri: imageUri }} style={styles.previewImg} resizeMode="cover" />
              <TouchableOpacity
                onPress={() => {
                  setImageUri(null);
                  setUploadedImagePath(null);
                  saveLostFoundReportImage(null);
                }}
                style={styles.removeImgBtn}
              >
                <Trash2 size={14} color="#FFFFFF" />
                <Text style={styles.removeImgText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.photoPickerCard}>
              <Text style={styles.photoHint}>
                {itemType === 'found'
                  ? 'Upload a photo so Qwen3-VL can auto-extract item name, color, brand & features.'
                  : 'Optional: attach a reference photo if you have one.'}
              </Text>
              <View style={styles.photoBtnRow}>
                <TouchableOpacity onPress={() => pickImage('camera')} style={styles.photoBtn}>
                  <Camera size={18} color={colors.tealDark} />
                  <Text style={styles.photoBtnText}>Camera</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => pickImage('gallery')} style={styles.photoBtn}>
                  <ImageIcon size={18} color={colors.primary} />
                  <Text style={[styles.photoBtnText, { color: colors.primary }]}>Gallery</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {imageUri ? (
            <Button
              title={uploadedImagePath ? 'Re-extract Details with Qwen3-VL' : 'Auto-Fill Details with Qwen3-VL'}
              onPress={handleAnalyzePhoto}
              loading={analyzing}
              variant="outline"
              icon={<Sparkles size={16} color={colors.primary} />}
              style={{ marginTop: spacing.sm, marginBottom: spacing.md }}
            />
          ) : null}

          <Text style={styles.label}>Item Name *</Text>
          <TextInput
            value={itemName}
            onChangeText={setItemName}
            placeholder="e.g. Blue Insulated Water Bottle"
            style={styles.input}
          />

          <Text style={styles.label}>Category</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.xs }}>
            {CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat}
                onPress={() => setCategory(cat)}
                style={[styles.catChip, category === cat && styles.catChipActive]}
              >
                <Text style={[styles.catChipText, category === cat && styles.catChipTextActive]}>
                  {cat}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          <View style={styles.row2}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Color</Text>
              <TextInput value={color} onChangeText={setColor} placeholder="e.g. Black" style={styles.input} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Brand</Text>
              <TextInput value={brand} onChangeText={setBrand} placeholder="e.g. Casio / Wildcraft" style={styles.input} />
            </View>
          </View>

          <View style={styles.row2}>
            <View style={{ flex: 1.4 }}>
              <Text style={styles.label}>Campus Location *</Text>
              <TextInput
                value={location}
                onChangeText={setLocation}
                placeholder="e.g. Near Block A / Canteen"
                style={styles.input}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Date (YYYY-MM-DD)</Text>
              <TextInput value={itemDate} onChangeText={setItemDate} placeholder="2026-12-07" style={styles.input} />
            </View>
          </View>

          <Text style={styles.label}>Distinctive Features</Text>
          <TextInput
            value={distinctiveFeatures}
            onChangeText={setDistinctiveFeatures}
            placeholder="Stickers, dents, keychain charm, initials..."
            style={styles.input}
          />

          <Text style={styles.label}>Contact Number (shared on ownership claim)</Text>
          <TextInput
            value={contactNumber}
            onChangeText={setContactNumber}
            keyboardType="phone-pad"
            placeholder="e.g. +91 9876543210"
            style={styles.input}
          />

          <Text style={styles.label}>Description</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Describe condition, contents, or context..."
            multiline
            textAlignVertical="top"
            style={[styles.input, { minHeight: 88 }]}
          />

          <View style={styles.gpsRow}>
            <MapPin size={14} color={colors.tealDark} />
            <Text style={styles.gpsText}>
              {latitude && longitude
                ? `GPS attached: ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
                : 'Location text will be used for campus matching'}
            </Text>
          </View>

          <Button
            title={itemType === 'lost' ? 'Submit Lost Report & Find Matches' : 'Submit Found Report'}
            onPress={handleSubmit}
            loading={submitting}
            icon={<CheckCircle2 size={18} color="#FFFFFF" />}
            style={{ backgroundColor: itemType === 'lost' ? colors.amber : colors.tealDark, marginTop: spacing.md }}
          />
        </ScrollView>
      </KeyboardAvoidingView>

      {feedbackModal ? (
        <FeedbackModal {...feedbackModal} onClose={() => setFeedbackModal(null)} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.severityCriticalBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  errorText: { flex: 1, fontSize: 12, color: colors.error },
  label: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.md,
    marginBottom: 6,
  },
  toggleRow: { flexDirection: 'row', gap: spacing.sm },
  toggleBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  toggleText: { fontSize: 13, fontWeight: typography.weights.bold, color: colors.textSecondary },
  photoPickerCard: {
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.borderDark,
    borderRadius: radii.lg,
    padding: spacing.lg,
    alignItems: 'center',
  },
  photoHint: { fontSize: 12, color: colors.textSecondary, textAlign: 'center', marginBottom: spacing.md, lineHeight: 17 },
  photoBtnRow: { flexDirection: 'row', gap: spacing.md },
  photoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    borderRadius: radii.md,
  },
  photoBtnText: { fontSize: 13, fontWeight: typography.weights.bold, color: colors.tealDark },
  previewWrap: { position: 'relative', borderRadius: radii.lg, overflow: 'hidden' },
  previewImg: { width: '100%', height: 200, backgroundColor: colors.surfaceAlt },
  removeImgBtn: {
    position: 'absolute',
    bottom: spacing.sm,
    right: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(220, 38, 38, 0.85)',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
  },
  removeImgText: { color: '#FFFFFF', fontSize: 12, fontWeight: typography.weights.bold },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
  },
  catChip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.xs,
  },
  catChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  catChipText: { fontSize: 12, color: colors.textSecondary },
  catChipTextActive: { color: '#FFFFFF', fontWeight: typography.weights.bold },
  row2: { flexDirection: 'row', gap: spacing.sm },
  gpsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md },
  gpsText: { fontSize: 11, color: colors.textSecondary },
});
