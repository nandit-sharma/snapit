import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  Linking,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Sparkles,
  MapPin,
  ShieldCheck,
  X,
  CheckCircle2,
  AlertCircle,
  Package,
  PhoneCall,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react-native';
import { lostFoundService } from '../../src/services/lostFoundService';
import { feedbackService } from '../../src/services/feedbackService';
import {
  LostFoundClaim,
  LostFoundFeedback,
  LostFoundMatch,
  LostFoundNotification,
} from '../../src/types';
import { Header } from '../../src/components/Header';
import { Button } from '../../src/components/Button';
import { EmptyState } from '../../src/components/EmptyState';
import { LostFoundStatusBadge } from '../../src/components/LostFoundBadge';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

export default function MyMatchesScreen() {
  const router = useRouter();

  const [tab, setTab] = useState<'matches' | 'claims' | 'incoming'>('matches');
  const [matches, setMatches] = useState<LostFoundMatch[]>([]);
  const [notifications, setNotifications] = useState<LostFoundNotification[]>([]);
  const [myClaims, setMyClaims] = useState<LostFoundClaim[]>([]);
  const [incomingClaims, setIncomingClaims] = useState<LostFoundClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Claim modal
  const [claimTarget, setClaimTarget] = useState<LostFoundMatch | null>(null);
  const [claimDesc, setClaimDesc] = useState('');
  const [claimContact, setClaimContact] = useState('');
  const [submittingClaim, setSubmittingClaim] = useState(false);

  // Match feedback state
  const [feedbackMap, setFeedbackMap] = useState<Record<string, LostFoundFeedback>>({});
  const [feedbackTarget, setFeedbackTarget] = useState<{
    match: LostFoundMatch;
    isCorrect: boolean;
  } | null>(null);
  const [matchFeedbackComment, setMatchFeedbackComment] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const loadData = async () => {
    try {
      const [res, myFeedback] = await Promise.all([
        lostFoundService.getMyMatches(),
        feedbackService.getMyLostFoundFeedback().catch(() => []),
      ]);
      setMatches(res.potential_matches || []);
      setNotifications(res.notifications || []);
      setMyClaims(res.my_claims || []);
      setIncomingClaims(res.incoming_claims || []);
      const map: Record<string, LostFoundFeedback> = {};
      for (const fb of myFeedback) {
        map[fb.match_id] = fb;
      }
      setFeedbackMap(map);
    } catch (err: any) {
      Alert.alert('Load Error', err?.message || 'Could not load matches.');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenMatchFeedback = (match: LostFoundMatch, isCorrect: boolean) => {
    const existing = feedbackMap[match.id];
    if (existing && (existing.verification_status === 'verified' || existing.verification_status === 'rejected')) {
      Alert.alert('Already Reviewed', 'An admin has already verified this match feedback.');
      return;
    }
    setMatchFeedbackComment(existing?.feedback_comment || '');
    setFeedbackTarget({ match, isCorrect });
  };

  const handleSubmitMatchFeedback = async () => {
    if (!feedbackTarget) return;
    setSubmittingFeedback(true);
    try {
      const saved = await feedbackService.submitLostFoundFeedback({
        match_id: feedbackTarget.match.id,
        is_correct_match: feedbackTarget.isCorrect,
        feedback_comment: matchFeedbackComment.trim() || null,
      });
      setFeedbackMap((prev) => ({ ...prev, [saved.match_id]: saved }));
      setFeedbackTarget(null);
      setMatchFeedbackComment('');
      Alert.alert(
        'Feedback Recorded',
        'Thank you! Your match accuracy feedback has been submitted for admin verification.'
      );
    } catch (err: any) {
      Alert.alert('Feedback Error', err?.message || 'Could not submit match feedback.');
    } finally {
      setSubmittingFeedback(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const handleDismiss = async (matchId: string) => {
    try {
      await lostFoundService.dismissMatch(matchId);
      setMatches((prev) => prev.filter((m) => m.id !== matchId));
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not dismiss match.');
    }
  };

  const handleSubmitClaim = async () => {
    if (!claimTarget?.found_item) return;
    if (claimDesc.trim().length < 10) {
      Alert.alert(
        'More Details Needed',
        'Describe a unique detail (stickers, contents, scratches, where you lost it) to verify ownership.'
      );
      return;
    }

    if (!claimContact.trim()) {
      Alert.alert('Contact Number Required', 'Please provide your phone number so the finder can coordinate handover.');
      return;
    }

    setSubmittingClaim(true);
    try {
      await lostFoundService.submitClaim(
        claimTarget.found_item.id,
        claimDesc.trim(),
        claimContact.trim(),
        claimTarget.id
      );
      setClaimTarget(null);
      setClaimDesc('');
      setClaimContact('');
      Alert.alert(
        'Claim Submitted',
        'Your ownership claim has been submitted. You and the finder can now view each other’s contact number.'
      );
      await loadData();
      setTab('claims');
    } catch (err: any) {
      Alert.alert('Claim Failed', err?.message || 'Could not submit ownership claim.');
    } finally {
      setSubmittingClaim(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="My Matches & Claims"
        subtitle="AI semantic + attribute match candidates"
        showBack
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/lost-found'))}
      />

      <View style={styles.segmentWrap}>
        <TouchableOpacity
          onPress={() => setTab('matches')}
          style={[styles.segBtn, tab === 'matches' && styles.segBtnActive]}
        >
          <Text style={[styles.segText, tab === 'matches' && styles.segTextActive]}>
            Matches ({matches.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('claims')}
          style={[styles.segBtn, tab === 'claims' && styles.segBtnActive]}
        >
          <Text style={[styles.segText, tab === 'claims' && styles.segTextActive]}>
            My Claims ({myClaims.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('incoming')}
          style={[styles.segBtn, tab === 'incoming' && styles.segBtnActive]}
        >
          <Text style={[styles.segText, tab === 'incoming' && styles.segTextActive]}>
            Received ({incomingClaims.length})
          </Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centerWrap}>
          <ActivityIndicator size="large" color={colors.aiBadge} />
          <Text style={styles.loadingText}>Checking potential matches...</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scroll}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.aiBadge]} />
          }
        >
          {tab === 'matches' ? (
            <>
              <View style={styles.disclaimerBanner}>
                <AlertCircle size={16} color={colors.aiBadge} />
                <Text style={styles.disclaimerText}>
                  Only matches reviewed and approved by the Admin Desk appear here. Inspect the item, rate the match accuracy, and initiate a claim if it belongs to you.
                </Text>
              </View>

              {notifications.length > 0 ? (
                <View style={styles.notifSummary}>
                  <Sparkles size={15} color={colors.tealDark} />
                  <Text style={styles.notifSummaryText}>
                    {notifications.length} newly matched found item{notifications.length > 1 ? 's' : ''} await your review.
                  </Text>
                </View>
              ) : null}

              {matches.length === 0 ? (
                <EmptyState
                  title="No approved matches yet"
                  description="AI-suggested matches are reviewed privately by the Admin Desk first. When an admin approves a match for your lost item, it will appear here."
                  actionTitle="View My Reports"
                  onAction={() => router.push('/(student)/lost-found')}
                />
              ) : (
                matches.map((m) => {
                  const found = m.found_item;
                  if (!found) return null;
                  return (
                    <View key={m.id} style={styles.matchCard}>
                      <View style={styles.matchTop}>
                        <View style={styles.potentialTag}>
                          <Sparkles size={11} color={colors.aiBadge} />
                          <Text style={styles.potentialTagText}>
                            POTENTIAL MATCH • {m.match_percentage}%
                          </Text>
                        </View>
                        <LostFoundStatusBadge status={m.status} />
                      </View>

                      {m.lost_item ? (
                        <Text style={styles.lostRefText}>
                          For your lost: <Text style={{ fontWeight: '700' }}>{m.lost_item.item_name}</Text>
                        </Text>
                      ) : null}

                      <TouchableOpacity
                        activeOpacity={0.85}
                        onPress={() => router.push(`/lost-found/item/${found.id}` as any)}
                        style={styles.itemRow}
                      >
                        {found.image_url ? (
                          <Image source={{ uri: found.image_url }} style={styles.thumb} resizeMode="cover" />
                        ) : (
                          <View style={[styles.thumb, styles.thumbPlaceholder]}>
                            <Package size={24} color={colors.textTertiary} />
                          </View>
                        )}
                        <View style={{ flex: 1 }}>
                          <Text style={styles.itemTitle}>{found.item_name}</Text>
                          <Text style={styles.itemMeta}>
                            {[found.category, found.color, found.brand].filter(Boolean).join(' • ')}
                          </Text>
                          <View style={styles.locRow}>
                            <MapPin size={12} color={colors.tealDark} />
                            <Text style={styles.locText}>
                              {found.approximate_location || found.location}
                            </Text>
                          </View>
                          {found.description ? (
                            <Text style={styles.descText} numberOfLines={2}>
                              {found.description}
                            </Text>
                          ) : null}
                        </View>
                      </TouchableOpacity>

                      <View style={styles.reasonBox}>
                        <Text style={styles.reasonLabel}>Why AI ranked this:</Text>
                        <Text style={styles.reasonText}>{m.match_reason}</Text>
                      </View>

                      {/* HITL Match Accuracy Feedback */}
                      {(() => {
                        const existingFb = feedbackMap[m.id];
                        const locked =
                          existingFb &&
                          (existingFb.verification_status === 'verified' ||
                            existingFb.verification_status === 'rejected');
                        return (
                          <View style={styles.fbRowWrap}>
                            <View style={styles.fbHeaderLine}>
                              <Text style={styles.fbPromptText}>Is this AI match accurate?</Text>
                              {existingFb ? (
                                <View
                                  style={[
                                    styles.fbStatusPill,
                                    existingFb.verification_status === 'verified'
                                      ? { backgroundColor: colors.statusResolvedBg }
                                      : existingFb.verification_status === 'rejected'
                                      ? { backgroundColor: colors.statusRejectedBg }
                                      : { backgroundColor: colors.amberBg },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.fbStatusPillText,
                                      existingFb.verification_status === 'verified'
                                        ? { color: colors.statusResolved }
                                        : existingFb.verification_status === 'rejected'
                                        ? { color: colors.statusRejected }
                                        : { color: colors.amber },
                                    ]}
                                  >
                                    {existingFb.is_correct_match ? 'Correct' : 'Incorrect'} ·{' '}
                                    {existingFb.verification_status.toUpperCase()}
                                  </Text>
                                </View>
                              ) : null}
                            </View>
                            {!locked ? (
                              <View style={styles.fbBtnPair}>
                                <TouchableOpacity
                                  onPress={() => handleOpenMatchFeedback(m, true)}
                                  style={[
                                    styles.fbChoiceBtn,
                                    existingFb?.is_correct_match === true && styles.fbChoiceCorrect,
                                  ]}
                                >
                                  <ThumbsUp
                                    size={13}
                                    color={
                                      existingFb?.is_correct_match === true
                                        ? '#FFFFFF'
                                        : colors.statusResolved
                                    }
                                  />
                                  <Text
                                    style={[
                                      styles.fbChoiceText,
                                      existingFb?.is_correct_match === true && { color: '#FFFFFF' },
                                    ]}
                                  >
                                    Correct Match
                                  </Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  onPress={() => handleOpenMatchFeedback(m, false)}
                                  style={[
                                    styles.fbChoiceBtn,
                                    existingFb?.is_correct_match === false && styles.fbChoiceIncorrect,
                                  ]}
                                >
                                  <ThumbsDown
                                    size={13}
                                    color={
                                      existingFb?.is_correct_match === false
                                        ? '#FFFFFF'
                                        : colors.statusRejected
                                    }
                                  />
                                  <Text
                                    style={[
                                      styles.fbChoiceText,
                                      existingFb?.is_correct_match === false && { color: '#FFFFFF' },
                                    ]}
                                  >
                                    Incorrect Match
                                  </Text>
                                </TouchableOpacity>
                              </View>
                            ) : null}
                          </View>
                        );
                      })()}

                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          onPress={() => handleDismiss(m.id)}
                          style={styles.dismissBtn}
                        >
                          <X size={14} color={colors.textSecondary} />
                          <Text style={styles.dismissText}>Not Mine</Text>
                        </TouchableOpacity>

                        {m.status === 'claim_initiated' ? (
                          <View style={styles.claimedPill}>
                            <CheckCircle2 size={14} color={colors.tealDark} />
                            <Text style={styles.claimedPillText}>Claim Initiated</Text>
                          </View>
                        ) : (
                          <TouchableOpacity
                            onPress={() => setClaimTarget(m)}
                            style={styles.claimBtn}
                          >
                            <ShieldCheck size={14} color="#FFFFFF" />
                            <Text style={styles.claimBtnText}>Initiate Claim</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })
              )}
            </>
          ) : null}

          {tab === 'claims' ? (
            myClaims.length === 0 ? (
              <EmptyState
                title="No ownership claims submitted"
                description="When you spot a matching found item, initiate an ownership claim to verify and recover it."
              />
            ) : (
              myClaims.map((c) => {
                const finderContact = c.owner_contact || c.item?.contact_number;
                return (
                  <TouchableOpacity
                    key={c.id}
                    onPress={() => c.item && router.push(`/lost-found/item/${c.item.id}` as any)}
                    style={styles.claimCard}
                  >
                    <View style={styles.claimTop}>
                      <Text style={styles.claimTitle}>{c.item?.item_name || 'Found Item'}</Text>
                      <LostFoundStatusBadge status={c.status} />
                    </View>
                    <Text style={styles.claimDesc}>{c.claim_description}</Text>
                    {finderContact ? (
                      <TouchableOpacity
                        onPress={() => Linking.openURL(`tel:${finderContact}`).catch(() => {})}
                        style={styles.contactPill}
                      >
                        <PhoneCall size={13} color={colors.tealDark} />
                        <Text style={styles.contactPillText}>Finder Contact: {finderContact}</Text>
                      </TouchableOpacity>
                    ) : null}
                    <Text style={styles.claimDate}>
                      Submitted {new Date(c.created_at).toLocaleDateString()}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )
          ) : null}

          {tab === 'incoming' ? (
            incomingClaims.length === 0 ? (
              <EmptyState
                title="No claims received yet"
                description="Claims submitted by students on items you reported as found will appear here."
              />
            ) : (
              incomingClaims.map((c) => (
                <TouchableOpacity
                  key={c.id}
                  onPress={() => c.item && router.push(`/lost-found/item/${c.item.id}` as any)}
                  style={styles.claimCard}
                >
                  <View style={styles.claimTop}>
                    <Text style={styles.claimTitle}>{c.item?.item_name || 'Found Item'}</Text>
                    <LostFoundStatusBadge status={c.status} />
                  </View>
                  <Text style={styles.claimantLine}>
                    Claimant: {c.claimant_name || 'Campus Student'}
                  </Text>
                  <Text style={styles.claimDesc}>{c.claim_description}</Text>
                  {c.claimant_contact ? (
                    <TouchableOpacity
                      onPress={() => Linking.openURL(`tel:${c.claimant_contact}`).catch(() => {})}
                      style={styles.contactPill}
                    >
                      <PhoneCall size={13} color={colors.tealDark} />
                      <Text style={styles.contactPillText}>Claimant Contact: {c.claimant_contact}</Text>
                    </TouchableOpacity>
                  ) : null}
                  <Text style={styles.claimDate}>
                    Tap to inspect item or mark returned
                  </Text>
                </TouchableOpacity>
              ))
            )
          ) : null}
        </ScrollView>
      )}

      {/* Ownership Claim Modal */}
      <Modal
        visible={Boolean(claimTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setClaimTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Initiate Ownership Claim</Text>
              <TouchableOpacity onPress={() => setClaimTarget(null)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSub}>
              Provide specific proof that "{claimTarget?.found_item?.item_name}" belongs to you (serial mark, contents, stickers, exact place lost).
            </Text>
            <TextInput
              value={claimDesc}
              onChangeText={setClaimDesc}
              placeholder="e.g. It has a scratched cap and a blue mountain sticker on the bottom..."
              multiline
              textAlignVertical="top"
              style={styles.claimInput}
            />
            <TextInput
              value={claimContact}
              onChangeText={setClaimContact}
              placeholder="Your contact phone number (e.g. +91 9876543210)"
              keyboardType="phone-pad"
              style={styles.contactInput}
            />
            <Button
              title="Submit Ownership Claim"
              onPress={handleSubmitClaim}
              loading={submittingClaim}
              icon={<ShieldCheck size={17} color="#FFFFFF" />}
              style={{ backgroundColor: colors.tealDark }}
            />
          </View>
        </View>
      </Modal>

      {/* Match Feedback Modal */}
      <Modal
        visible={Boolean(feedbackTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setFeedbackTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {feedbackTarget?.isCorrect ? 'Confirm Correct Match' : 'Report Incorrect Match'}
              </Text>
              <TouchableOpacity onPress={() => setFeedbackTarget(null)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSub}>
              {feedbackTarget?.isCorrect
                ? `Help verify that "${feedbackTarget?.match.found_item?.item_name}" accurately matches your lost item.`
                : `Tell us why "${feedbackTarget?.match.found_item?.item_name}" is not a match (optional).`}
            </Text>
            <TextInput
              value={matchFeedbackComment}
              onChangeText={setMatchFeedbackComment}
              placeholder="Optional comment (e.g. different brand, color, or location)..."
              multiline
              maxLength={1500}
              textAlignVertical="top"
              style={styles.claimInput}
            />
            <Button
              title={
                feedbackTarget?.isCorrect ? 'Submit as Correct Match' : 'Submit as Incorrect Match'
              }
              onPress={handleSubmitMatchFeedback}
              loading={submittingFeedback}
              style={{
                backgroundColor: feedbackTarget?.isCorrect
                  ? colors.statusResolved
                  : colors.statusRejected,
              }}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  segmentWrap: {
    flexDirection: 'row',
    margin: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: 4,
  },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radii.sm, alignItems: 'center' },
  segBtnActive: { backgroundColor: colors.surface },
  segText: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  segTextActive: { color: colors.primary, fontWeight: typography.weights.bold },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  loadingText: { fontSize: 13, color: colors.textSecondary },
  scroll: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxxl },
  disclaimerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.aiBadgeBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  disclaimerText: { flex: 1, fontSize: 11.5, color: '#5B21B6', lineHeight: 16 },
  notifSummary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.tealBg,
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  notifSummaryText: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.tealDark },
  matchCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  matchTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs + 2,
  },
  potentialTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.aiBadgeBg,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  potentialTagText: { fontSize: 10.5, fontWeight: typography.weights.bold, color: colors.aiBadge },
  lostRefText: { fontSize: 12, color: colors.textSecondary, marginBottom: spacing.sm },
  itemRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.sm },
  thumb: { width: 78, height: 78, borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  thumbPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  itemTitle: { fontSize: typography.sizes.md, fontWeight: typography.weights.bold, color: colors.textPrimary },
  itemMeta: { fontSize: 11.5, color: colors.textSecondary, marginTop: 2 },
  locRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  locText: { fontSize: 11.5, color: colors.tealDark, fontWeight: typography.weights.semibold },
  descText: { fontSize: 12, color: colors.textSecondary, marginTop: 4, lineHeight: 16 },
  reasonBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  reasonLabel: { fontSize: 10, fontWeight: typography.weights.bold, color: colors.textTertiary, textTransform: 'uppercase' },
  reasonText: { fontSize: 12, color: colors.textPrimary, marginTop: 2, lineHeight: 17 },
  cardActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm },
  dismissBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceAlt,
  },
  dismissText: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  claimBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.tealDark,
  },
  claimBtnText: { fontSize: 12.5, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  claimedPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: radii.md,
    backgroundColor: colors.tealBg,
  },
  claimedPillText: { fontSize: 12.5, fontWeight: typography.weights.bold, color: colors.tealDark },
  claimCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  claimTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  claimTitle: { fontSize: typography.sizes.md, fontWeight: typography.weights.bold, color: colors.textPrimary, flex: 1 },
  claimantLine: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.primary, marginBottom: 4 },
  claimDesc: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18 },
  claimDate: { fontSize: 11, color: colors.textTertiary, marginTop: 6 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    padding: spacing.xl,
  },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  modalTitle: { fontSize: typography.sizes.lg, fontWeight: typography.weights.bold, color: colors.textPrimary },
  modalSub: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18, marginBottom: spacing.md },
  claimInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: 100,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  contactInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: typography.sizes.sm,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  contactPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: colors.tealBg,
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    marginTop: spacing.sm,
  },
  contactPillText: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.tealDark,
  },
  fbRowWrap: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    gap: spacing.xs + 2,
  },
  fbHeaderLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  fbPromptText: {
    fontSize: 11.5,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
  },
  fbStatusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  fbStatusPillText: {
    fontSize: 9.5,
    fontWeight: typography.weights.bold,
  },
  fbBtnPair: {
    flexDirection: 'row',
    gap: spacing.xs + 2,
  },
  fbChoiceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surfaceAlt,
  },
  fbChoiceCorrect: {
    backgroundColor: colors.statusResolved,
    borderColor: colors.statusResolved,
  },
  fbChoiceIncorrect: {
    backgroundColor: colors.statusRejected,
    borderColor: colors.statusRejected,
  },
  fbChoiceText: {
    fontSize: 11.5,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
});
