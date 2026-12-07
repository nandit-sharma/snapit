import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  Image,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Modal,
  ScrollView,
  Alert,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import {
  Bot,
  Camera,
  Image as ImageIcon,
  Send,
  Sparkles,
  X,
  CheckCircle2,
  Edit3,
  Plus,
  History,
  AlertTriangle,
  ChevronRight,
} from 'lucide-react-native';
import { lostFoundService } from '../../src/services/lostFoundService';
import {
  setCameraActiveFlag,
  clearCameraActiveFlag,
  saveLostFoundChatImage,
  saveLostFoundChatId,
  getLostFoundChatRecovery,
} from '../../src/services/pendingImage';
import {
  LostFoundChat,
  LostFoundExtractedData,
  LostFoundItemType,
  LostFoundMessage,
} from '../../src/types';
import { Header } from '../../src/components/Header';
import { Button } from '../../src/components/Button';
import { FeedbackModal, FeedbackModalProps } from '../../src/components/FeedbackModal';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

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

const STARTER_PROMPTS = [
  'I lost my blue water bottle near Block A',
  'I found a black keychain near the canteen',
  'I lost my scientific calculator in the library',
  'I found wireless earbuds in CS Lab 2',
];

export default function LostFoundChatbotScreen() {
  const router = useRouter();
  const listRef = useRef<FlatList>(null);

  const [chatId, setChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LostFoundMessage[]>([]);
  const [extracted, setExtracted] = useState<LostFoundExtractedData>({});
  const [readyToSubmit, setReadyToSubmit] = useState(false);

  const [inputText, setInputText] = useState('');
  const [pendingImageUri, setPendingImageUri] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recentChats, setRecentChats] = useState<LostFoundChat[]>([]);
  const [loadingChats, setLoadingChats] = useState(false);

  // Review & Edit Modal
  const [reviewOpen, setReviewOpen] = useState(false);
  const [editType, setEditType] = useState<LostFoundItemType>('lost');
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('Other');
  const [editColor, setEditColor] = useState('');
  const [editBrand, setEditBrand] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDate, setEditDate] = useState(new Date().toISOString().slice(0, 10));
  const [editFeatures, setEditFeatures] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedbackModal, setFeedbackModal] = useState<FeedbackModalProps | null>(null);
  const [coords, setCoords] = useState<{ lat: number | null; lng: number | null }>({
    lat: null,
    lng: null,
  });

  useEffect(() => {
    Location.requestForegroundPermissionsAsync()
      .then(({ status }) => {
        if (status === 'granted') {
          return Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        }
        return null;
      })
      .then((pos) => {
        if (pos?.coords) {
          setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        }
      })
      .catch(() => {});
  }, []);

  // Recover pending camera image & active chatId if Android restarted the activity during camera capture
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const recovered = await getLostFoundChatRecovery();
          if (!active) return;
          if (recovered.chatId && !chatId) {
            const res = await lostFoundService.getChat(recovered.chatId).catch(() => null);
            if (active && res) {
              setChatId(res.chat.id);
              setMessages(res.messages || []);
              setExtracted(res.extracted_data || {});
              setReadyToSubmit(Boolean(res.extracted_data?.ready_to_submit));
            }
          }
          if (recovered.imageUri) {
            setPendingImageUri(recovered.imageUri);
          }
        } catch (err) {
          console.warn('Could not recover Lost & Found chat camera image:', err);
        }
      })();
      return () => {
        active = false;
      };
    }, [chatId])
  );

  const scrollToEnd = () => {
    setTimeout(() => {
      listRef.current?.scrollToEnd({ animated: true });
    }, 120);
  };

  const startNewChat = () => {
    setChatId(null);
    setMessages([]);
    setExtracted({});
    setReadyToSubmit(false);
    setPendingImageUri(null);
    setInputText('');
    setErrorMsg('');
    saveLostFoundChatId(null);
    saveLostFoundChatImage(null);
  };

  const openHistory = async () => {
    setHistoryOpen(true);
    setLoadingChats(true);
    try {
      const list = await lostFoundService.listChats();
      setRecentChats(list);
    } catch {
      setRecentChats([]);
    } finally {
      setLoadingChats(false);
    }
  };

  const loadChatSession = async (id: string) => {
    setHistoryOpen(false);
    setErrorMsg('');
    try {
      const res = await lostFoundService.getChat(id);
      setChatId(res.chat.id);
      await saveLostFoundChatId(res.chat.id);
      setMessages(res.messages || []);
      setExtracted(res.extracted_data || {});
      setReadyToSubmit(Boolean(res.extracted_data?.ready_to_submit));
      scrollToEnd();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load conversation.');
    }
  };

  const pickImage = async (source: 'camera' | 'gallery') => {
    try {
      const perm =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!perm.granted) {
        Alert.alert(
          'Permission Required',
          `Please enable ${source} permission to attach item photos.`
        );
        return;
      }

      if (source === 'camera') {
        await setCameraActiveFlag('lost-found-chat', { chatId });
      }

      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.5 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: false, quality: 0.7 });

      if (source === 'camera') {
        await clearCameraActiveFlag();
      }

      if (!result.canceled && result.assets?.length > 0) {
        const uri = result.assets[0].uri;
        setPendingImageUri(uri);
        await saveLostFoundChatImage(uri);
      }
    } catch {
      await clearCameraActiveFlag();
      Alert.alert('Image Notice', 'Unable to open image selector.');
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? inputText).trim();
    const imgUri = pendingImageUri;

    if (!text && !imgUri) return;
    if (sending) return;

    setErrorMsg('');
    setSending(true);
    if (!overrideText) setInputText('');
    setPendingImageUri(null);
    await saveLostFoundChatImage(null);

    const optimisticUser: LostFoundMessage = {
      id: `local-${Date.now()}`,
      chat_id: chatId || 'pending',
      sender: 'user',
      message: text || '(Uploaded an image)',
      image_url: imgUri,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    scrollToEnd();

    try {
      const res = await lostFoundService.sendChatMessage({
        chatId,
        message: text,
        imageUri: imgUri,
        existingImagePath: extracted.image_path || null,
      });

      setChatId(res.chat_id);
      await saveLostFoundChatId(res.chat_id);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimisticUser.id),
        res.user_message,
        res.assistant_message,
      ]);
      setExtracted(res.extracted_data || {});
      setReadyToSubmit(Boolean(res.ready_to_submit));
      scrollToEnd();
    } catch (err: any) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      setErrorMsg(err?.message || 'Could not reach AI assistant. Make sure Ollama is running.');
    } finally {
      setSending(false);
    }
  };

  const openReviewModal = () => {
    setEditType(extracted.item_type === 'found' ? 'found' : 'lost');
    setEditName(extracted.item_name || '');
    setEditCategory(CATEGORIES.includes(extracted.category || '') ? extracted.category! : 'Other');
    setEditColor(extracted.color || '');
    setEditBrand(extracted.brand || '');
    setEditLocation(extracted.location || '');
    setEditDate(
      extracted.item_date && /^\d{4}-\d{2}-\d{2}/.test(extracted.item_date)
        ? extracted.item_date.slice(0, 10)
        : new Date().toISOString().slice(0, 10)
    );
    setEditFeatures(extracted.distinctive_features || '');
    setEditContact(extracted.contact_number || '');
    setEditDescription(extracted.description || '');
    setReviewOpen(true);
  };

  const handleConfirmSubmit = async () => {
    if (!editName.trim() || !editLocation.trim()) {
      Alert.alert('Missing Fields', 'Please enter at least the item name and location.');
      return;
    }
    if (editType === 'found' && !extracted.image_path) {
      Alert.alert(
        'Photo Requested',
        'Please attach a photo of the found item in the chat before submitting.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await lostFoundService.createItem({
        item_type: editType,
        item_name: editName.trim(),
        category: editCategory,
        color: editColor.trim(),
        brand: editBrand.trim(),
        location: editLocation.trim(),
        item_date: editDate.trim(),
        distinctive_features: editFeatures.trim(),
        contact_number: editContact.trim(),
        description: editDescription.trim(),
        image_path: extracted.image_path || null,
        chat_id: chatId,
        latitude: coords.lat,
        longitude: coords.lng,
      });

      setReviewOpen(false);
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

      let summary =
        editType === 'lost'
          ? matchCount > 0
            ? `Your lost report is saved! AI found ${matchCount} potential matching found item${matchCount > 1 ? 's' : ''}.`
            : 'Your lost report is saved! We will alert you when a matching found item is reported.'
          : notifCount > 0
          ? `Found item saved! ${notifCount} matching lost report${notifCount > 1 ? 's' : ''} matched and owners were notified.`
          : 'Found item saved! Potential owners can now discover and claim it.';

      if (dupCount > 0) {
        summary += `\n\nHeads up: ${dupCount} similar found report already exists.`;
      }

      setFeedbackModal({
        visible: true,
        type: hasHighMatch ? 'celebration' : dupCount > 0 ? 'warning' : 'success',
        badgeText: highLostMatch
          ? `${highLostMatch.match_percentage}% Semantic Match Found!`
          : highFoundNotif
          ? `${highFoundNotif.match_percentage}% Match Notified!`
          : 'Report Submitted',
        title: hasHighMatch ? 'High-Confidence Match Found!' : 'Lost & Found Report Saved',
        message: summary,
        details: [
          { label: 'Item', value: res.item.item_name },
          { label: 'Location', value: res.item.location, icon: 'location' },
          ...(highLostMatch
            ? [{ label: 'Top Match', value: `${highLostMatch.found_item?.item_name || 'Found Item'} (${highLostMatch.match_percentage}%)` }]
            : highFoundNotif
            ? [{ label: 'Matched Lost Item', value: `${highFoundNotif.lost_item_name} (${highFoundNotif.match_percentage}%)` }]
            : []),
        ],
        primaryButton: {
          text: editType === 'lost' && matchCount > 0 ? 'View Matches' : 'View Listing',
          onPress: () => {
            setFeedbackModal(null);
            if (editType === 'lost' && matchCount > 0) {
              router.push('/lost-found/matches');
            } else {
              router.push(`/lost-found/item/${res.item.id}` as any);
            }
          },
        },
        secondaryButton: {
          text: 'Start New Chat',
          onPress: () => {
            setFeedbackModal(null);
            startNewChat();
          },
        },
      });
    } catch (err: any) {
      Alert.alert('Submission Failed', err?.message || 'Please check your inputs and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderMessage = ({ item }: { item: LostFoundMessage }) => {
    const isUser = item.sender === 'user';
    const data = item.extracted_data;
    const pills = data
      ? [
          data.item_type ? data.item_type.toUpperCase() : '',
          data.item_name || '',
          data.color || '',
          data.brand || '',
          data.location || '',
          data.contact_number ? `📞 ${data.contact_number}` : '',
        ].filter(Boolean)
      : [];

    return (
      <View style={[styles.msgRow, isUser ? styles.msgRowUser : styles.msgRowBot]}>
        {!isUser ? (
          <View style={styles.botAvatar}>
            <Bot size={16} color="#FFFFFF" />
          </View>
        ) : null}

        <View style={[styles.bubble, isUser ? styles.bubbleUser : styles.bubbleBot]}>
          {item.image_url ? (
            <Image source={{ uri: item.image_url }} style={styles.msgImage} resizeMode="cover" />
          ) : null}
          <Text style={[styles.msgText, isUser ? styles.msgTextUser : styles.msgTextBot]}>
            {item.message}
          </Text>

          {!isUser && pills.length > 0 ? (
            <View style={styles.extractedWrap}>
              {pills.map((p, idx) => (
                <View key={idx} style={styles.extractedPill}>
                  <Text style={styles.extractedPillText}>{p}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    );
  };

  const hasAnyDraft = Boolean(
    extracted.item_type || extracted.item_name || extracted.location || extracted.image_path
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="AI Lost & Found"
        subtitle="Qwen3-VL Vision + Llama 3.1 Assistant"
        rightAction={
          <View style={styles.headerActions}>
            <TouchableOpacity onPress={openHistory} style={styles.headerIconBtn}>
              <History size={18} color={colors.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={startNewChat} style={styles.headerIconBtn}>
              <Plus size={18} color={colors.primary} />
            </TouchableOpacity>
          </View>
        }
      />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        {errorMsg ? (
          <View style={styles.errorBanner}>
            <AlertTriangle size={15} color={colors.error} />
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(item, idx) => item.id || String(idx)}
          renderItem={renderMessage}
          contentContainerStyle={styles.chatContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <View style={styles.heroIconCircle}>
                <Sparkles size={28} color={colors.tealDark} />
              </View>
              <Text style={styles.emptyTitle}>Tell me what you lost or found</Text>
              <Text style={styles.emptySub}>
                Describe the item naturally or attach a photo. I will extract details, ask quick follow-ups, and run AI similarity matching.
              </Text>

              <View style={styles.starterList}>
                {STARTER_PROMPTS.map((prompt) => (
                  <TouchableOpacity
                    key={prompt}
                    activeOpacity={0.8}
                    onPress={() => handleSend(prompt)}
                    style={styles.starterChip}
                  >
                    <Text style={styles.starterText}>{prompt}</Text>
                    <ChevronRight size={15} color={colors.tealDark} />
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          }
          ListFooterComponent={
            sending ? (
              <View style={styles.typingRow}>
                <View style={styles.botAvatar}>
                  <Bot size={16} color="#FFFFFF" />
                </View>
                <View style={styles.typingBubble}>
                  <ActivityIndicator size="small" color={colors.tealDark} />
                  <Text style={styles.typingText}>Analyzing with local AI...</Text>
                </View>
              </View>
            ) : undefined
          }
        />

        {/* Review & Submit Draft Bar */}
        {hasAnyDraft ? (
          <View style={[styles.draftBar, readyToSubmit && styles.draftBarReady]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.draftTitle} numberOfLines={1}>
                {extracted.item_type ? `[${extracted.item_type.toUpperCase()}] ` : ''}
                {extracted.item_name || 'Draft in progress'}
              </Text>
              <Text style={styles.draftSub} numberOfLines={1}>
                {[extracted.color, extracted.location].filter(Boolean).join(' • ') ||
                  'Tap Review to edit & submit'}
              </Text>
            </View>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={openReviewModal}
              style={[styles.reviewBtn, readyToSubmit && styles.reviewBtnReady]}
            >
              {readyToSubmit ? (
                <CheckCircle2 size={15} color="#FFFFFF" />
              ) : (
                <Edit3 size={15} color="#FFFFFF" />
              )}
              <Text style={styles.reviewBtnText}>
                {readyToSubmit ? 'Review & Submit' : 'Edit Draft'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Pending image preview */}
        {pendingImageUri ? (
          <View style={styles.pendingImgBar}>
            <Image source={{ uri: pendingImageUri }} style={styles.pendingThumb} />
            <Text style={styles.pendingLabel}>Photo attached for Qwen3-VL inspection</Text>
            <TouchableOpacity
              onPress={() => {
                setPendingImageUri(null);
                saveLostFoundChatImage(null);
              }}
              style={styles.removeThumbBtn}
            >
              <X size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Composer */}
        <View style={styles.composer}>
          <TouchableOpacity
            onPress={() => pickImage('camera')}
            style={styles.mediaBtn}
            disabled={sending}
          >
            <Camera size={20} color={colors.tealDark} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => pickImage('gallery')}
            style={styles.mediaBtn}
            disabled={sending}
          >
            <ImageIcon size={20} color={colors.primary} />
          </TouchableOpacity>

          <TextInput
            value={inputText}
            onChangeText={setInputText}
            placeholder="Type details (e.g. Black wallet near canteen)..."
            placeholderTextColor={colors.textTertiary}
            style={styles.input}
            multiline
            maxLength={1000}
            editable={!sending}
          />

          <TouchableOpacity
            onPress={() => handleSend()}
            disabled={sending || (!inputText.trim() && !pendingImageUri)}
            style={[
              styles.sendBtn,
              (sending || (!inputText.trim() && !pendingImageUri)) && { opacity: 0.45 },
            ]}
          >
            <Send size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Review & Edit Modal */}
      <Modal visible={reviewOpen} animationType="slide" onRequestClose={() => setReviewOpen(false)}>
        <SafeAreaView style={styles.modalSafe}>
          <Header
            title="Review & Edit Report"
            subtitle="Confirm extracted details before submitting"
            showBack
            onBack={() => setReviewOpen(false)}
          />
          <ScrollView contentContainerStyle={styles.modalScroll} keyboardShouldPersistTaps="handled">
            <Text style={styles.fieldLabel}>Report Type *</Text>
            <View style={styles.typeToggleRow}>
              {(['lost', 'found'] as LostFoundItemType[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  onPress={() => setEditType(t)}
                  style={[styles.typeBtn, editType === t && styles.typeBtnActive]}
                >
                  <Text style={[styles.typeBtnText, editType === t && styles.typeBtnTextActive]}>
                    {t === 'lost' ? 'I Lost This Item' : 'I Found This Item'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {extracted.image_url ? (
              <Image source={{ uri: extracted.image_url }} style={styles.modalImg} resizeMode="cover" />
            ) : editType === 'found' ? (
              <View style={styles.photoNotice}>
                <AlertTriangle size={16} color={colors.amber} />
                <Text style={styles.photoNoticeText}>
                  Found items require a photo. Close this dialog and tap Camera/Gallery in the chat.
                </Text>
              </View>
            ) : null}

            <Text style={styles.fieldLabel}>Item Name *</Text>
            <TextInput value={editName} onChangeText={setEditName} style={styles.modalInput} placeholder="e.g. Insulated Water Bottle" />

            <Text style={styles.fieldLabel}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.sm }}>
              {CATEGORIES.map((cat) => (
                <TouchableOpacity
                  key={cat}
                  onPress={() => setEditCategory(cat)}
                  style={[styles.catChip, editCategory === cat && styles.catChipActive]}
                >
                  <Text style={[styles.catChipText, editCategory === cat && styles.catChipTextActive]}>
                    {cat}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.row2}>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Color</Text>
                <TextInput value={editColor} onChangeText={setEditColor} style={styles.modalInput} placeholder="e.g. Navy Blue" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Brand</Text>
                <TextInput value={editBrand} onChangeText={setEditBrand} style={styles.modalInput} placeholder="e.g. Milton / Apple" />
              </View>
            </View>

            <View style={styles.row2}>
              <View style={{ flex: 1.4 }}>
                <Text style={styles.fieldLabel}>Campus Location *</Text>
                <TextInput value={editLocation} onChangeText={setEditLocation} style={styles.modalInput} placeholder="e.g. Block A / Canteen" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.fieldLabel}>Date (YYYY-MM-DD)</Text>
                <TextInput value={editDate} onChangeText={setEditDate} style={styles.modalInput} placeholder="2026-12-07" />
              </View>
            </View>

            <Text style={styles.fieldLabel}>Distinctive Features</Text>
            <TextInput
              value={editFeatures}
              onChangeText={setEditFeatures}
              style={styles.modalInput}
              placeholder="Stickers, scratches, keychain tag, etc. (or Not specified)"
            />

            <Text style={styles.fieldLabel}>Contact Number (shared upon ownership claim)</Text>
            <TextInput
              value={editContact}
              onChangeText={setEditContact}
              style={styles.modalInput}
              keyboardType="phone-pad"
              placeholder="e.g. +91 9876543210"
            />

            <Text style={styles.fieldLabel}>Description</Text>
            <TextInput
              value={editDescription}
              onChangeText={setEditDescription}
              style={[styles.modalInput, { minHeight: 86 }]}
              multiline
              textAlignVertical="top"
              placeholder="Additional context about the item..."
            />

            <Button
              title={editType === 'lost' ? 'Submit & Search Matches' : 'Submit Found Report'}
              onPress={handleConfirmSubmit}
              loading={submitting}
              icon={<CheckCircle2 size={18} color="#FFFFFF" />}
              style={{ marginTop: spacing.lg, backgroundColor: colors.tealDark }}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Recent Chats Modal */}
      <Modal visible={historyOpen} animationType="fade" transparent onRequestClose={() => setHistoryOpen(false)}>
        <View style={styles.histOverlay}>
          <View style={styles.histSheet}>
            <View style={styles.histHeader}>
              <Text style={styles.histTitle}>Previous AI Conversations</Text>
              <TouchableOpacity onPress={() => setHistoryOpen(false)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            {loadingChats ? (
              <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.xl }} />
            ) : recentChats.length === 0 ? (
              <Text style={styles.histEmpty}>No saved conversations yet.</Text>
            ) : (
              <ScrollView style={{ maxHeight: 320 }}>
                {recentChats.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => loadChatSession(c.id)}
                    style={styles.histItem}
                  >
                    <View>
                      <Text style={styles.histItemTitle}>
                        {c.intent && c.intent !== 'unknown'
                          ? `${c.intent.toUpperCase()} Report Chat`
                          : 'Lost & Found Chat'}
                      </Text>
                      <Text style={styles.histItemMeta}>
                        {new Date(c.updated_at).toLocaleString()} • {c.status}
                      </Text>
                    </View>
                    <ChevronRight size={16} color={colors.textTertiary} />
                  </TouchableOpacity>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      {feedbackModal ? (
        <FeedbackModal {...feedbackModal} onClose={() => setFeedbackModal(null)} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  headerActions: { flexDirection: 'row', gap: 8 },
  headerIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.severityCriticalBg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  errorText: { flex: 1, fontSize: 12, color: colors.error },
  chatContent: { padding: spacing.md, paddingBottom: spacing.xl, flexGrow: 1 },
  emptyWrap: { alignItems: 'center', paddingTop: spacing.xl, paddingHorizontal: spacing.md },
  heroIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.tealSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  emptyTitle: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: typography.sizes.sm,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: spacing.xs,
    marginBottom: spacing.lg,
  },
  starterList: { width: '100%', gap: spacing.sm },
  starterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    ...shadows.sm,
  },
  starterText: { flex: 1, fontSize: typography.sizes.sm, color: colors.textPrimary, fontWeight: typography.weights.medium },
  msgRow: { flexDirection: 'row', marginBottom: spacing.md, alignItems: 'flex-end', gap: 8 },
  msgRowUser: { justifyContent: 'flex-end' },
  msgRowBot: { justifyContent: 'flex-start' },
  botAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.tealDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubble: {
    maxWidth: '80%',
    borderRadius: radii.lg,
    padding: spacing.md,
  },
  bubbleUser: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 4,
  },
  bubbleBot: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderBottomLeftRadius: 4,
    ...shadows.sm,
  },
  msgImage: {
    width: 200,
    height: 150,
    borderRadius: radii.md,
    marginBottom: spacing.sm,
  },
  msgText: { fontSize: typography.sizes.sm + 0.5, lineHeight: 20 },
  msgTextUser: { color: '#FFFFFF' },
  msgTextBot: { color: colors.textPrimary },
  extractedWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: spacing.sm,
    paddingTop: spacing.xs + 2,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  extractedPill: {
    backgroundColor: colors.tealBg,
    borderWidth: 1,
    borderColor: colors.tealSoft,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  extractedPillText: { fontSize: 10, fontWeight: typography.weights.bold, color: colors.tealDark },
  typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: spacing.xs },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  typingText: { fontSize: 12, color: colors.textSecondary },
  draftBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  draftBarReady: { backgroundColor: colors.tealBg, borderTopColor: '#5EEAD4' },
  draftTitle: { fontSize: 13, fontWeight: typography.weights.bold, color: colors.textPrimary },
  draftSub: { fontSize: 11, color: colors.textSecondary },
  reviewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radii.full,
  },
  reviewBtnReady: { backgroundColor: colors.tealDark },
  reviewBtnText: { fontSize: 12, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  pendingImgBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  pendingThumb: { width: 38, height: 38, borderRadius: radii.sm },
  pendingLabel: { flex: 1, fontSize: 12, color: colors.textSecondary, fontWeight: typography.weights.medium },
  removeThumbBtn: { padding: 4 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.xs + 2,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: spacing.sm,
  },
  mediaBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 100,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: typography.sizes.sm + 0.5,
    color: colors.textPrimary,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.tealDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSafe: { flex: 1, backgroundColor: colors.background },
  modalScroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  fieldLabel: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.md,
    marginBottom: 5,
  },
  typeToggleRow: { flexDirection: 'row', gap: spacing.sm },
  typeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
  },
  typeBtnActive: { backgroundColor: colors.tealDark, borderColor: colors.tealDark },
  typeBtnText: { fontSize: 13, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  typeBtnTextActive: { color: '#FFFFFF' },
  modalImg: { width: '100%', height: 180, borderRadius: radii.lg, marginTop: spacing.md },
  photoNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.amberBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  photoNoticeText: { flex: 1, fontSize: 12, color: '#92400E' },
  modalInput: {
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
  catChipText: { fontSize: 12, color: colors.textSecondary, fontWeight: typography.weights.medium },
  catChipTextActive: { color: '#FFFFFF', fontWeight: typography.weights.bold },
  row2: { flexDirection: 'row', gap: spacing.sm },
  histOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  histSheet: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    padding: spacing.lg,
    ...shadows.lg,
  },
  histHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md },
  histTitle: { fontSize: typography.sizes.md, fontWeight: typography.weights.bold, color: colors.textPrimary },
  histEmpty: { fontSize: typography.sizes.sm, color: colors.textSecondary, textAlign: 'center', paddingVertical: spacing.lg },
  histItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  histItemTitle: { fontSize: typography.sizes.sm, fontWeight: typography.weights.semibold, color: colors.textPrimary },
  histItemMeta: { fontSize: 11, color: colors.textTertiary, marginTop: 2 },
});
