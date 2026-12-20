import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  TextInput,
  Alert,
  Linking,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  MapPin,
  Calendar,
  Tag,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Package,
  AlertTriangle,
  PhoneCall,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react-native';
import { lostFoundService } from '../../../src/services/lostFoundService';
import { feedbackService } from '../../../src/services/feedbackService';
import { useAuth } from '../../../src/context/AuthContext';
import {
  LostFoundClaim,
  LostFoundFeedback,
  LostFoundItem,
  LostFoundMatch,
} from '../../../src/types';
import { Header } from '../../../src/components/Header';
import { Button } from '../../../src/components/Button';
import { LostFoundStatusBadge, LostFoundTypeBadge } from '../../../src/components/LostFoundBadge';
import { colors, radii, shadows, spacing, typography } from '../../../src/theme';

export default function LostFoundItemDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user, role } = useAuth();

  const [item, setItem] = useState<LostFoundItem | null>(null);
  const [matches, setMatches] = useState<LostFoundMatch[]>([]);
  const [claims, setClaims] = useState<LostFoundClaim[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);

  const [claimDesc, setClaimDesc] = useState('');
  const [claimContact, setClaimContact] = useState('');
  const [submittingClaim, setSubmittingClaim] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [rematching, setRematching] = useState(false);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, LostFoundFeedback>>({});
  const [savingMatchFbId, setSavingMatchFbId] = useState<string | null>(null);

  const isAdmin = role === 'admin' || user?.role === 'admin';

  const loadDetail = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const [res, myFb] = await Promise.all([
        lostFoundService.getItemDetail(id),
        feedbackService.getMyLostFoundFeedback().catch(() => []),
      ]);
      setItem(res.item);
      setMatches(res.matches || []);
      setClaims(res.claims || []);
      setIsOwner(res.is_owner);
      const map: Record<string, LostFoundFeedback> = {};
      for (const fb of myFb) {
        map[fb.match_id] = fb;
      }
      setFeedbackMap(map);
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not load item.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickMatchFeedback = async (matchId: string, isCorrect: boolean) => {
    setSavingMatchFbId(matchId);
    try {
      const saved = await feedbackService.submitLostFoundFeedback({
        match_id: matchId,
        is_correct_match: isCorrect,
      });
      setFeedbackMap((prev) => ({ ...prev, [saved.match_id]: saved }));
      Alert.alert('Feedback Saved', 'Thank you! Match feedback recorded for admin review.');
    } catch (err: any) {
      Alert.alert('Feedback Error', err?.message || 'Could not save match feedback.');
    } finally {
      setSavingMatchFbId(null);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [id]);

  const handleSubmitClaim = async () => {
    if (!item) return;
    if (claimDesc.trim().length < 10) {
      Alert.alert('Ownership Proof Required', 'Please enter at least 10 characters explaining why this item is yours.');
      return;
    }
    if (!claimContact.trim()) {
      Alert.alert('Contact Number Required', 'Please provide your phone number so you and the reporter can connect.');
      return;
    }
    setSubmittingClaim(true);
    try {
      await lostFoundService.submitClaim(item.id, claimDesc.trim(), claimContact.trim());
      setClaimDesc('');
      setClaimContact('');
      Alert.alert('Claim Submitted', 'Your claim has been sent. Mutual contact details are now visible below.');
      await loadDetail();
    } catch (err: any) {
      Alert.alert('Claim Error', err?.message || 'Unable to submit claim.');
    } finally {
      setSubmittingClaim(false);
    }
  };

  const handleResolve = async (status: 'recovered' | 'returned' | 'closed') => {
    if (!item) return;
    setUpdatingStatus(true);
    try {
      const res = await lostFoundService.resolveItem(item.id, status);
      setItem(res.item);
      Alert.alert('Status Updated', `Listing marked as ${status.toUpperCase()}.`);
    } catch (err: any) {
      Alert.alert('Update Error', err?.message || 'Could not update status.');
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleRerunMatch = async () => {
    if (!item) return;
    setRematching(true);
    try {
      const m = await lostFoundService.rerunMatch(item.id);
      setMatches(m);
    } catch (err: any) {
      Alert.alert('Matching Error', err?.message || 'Could not run matching.');
    } finally {
      setRematching(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Item Details"
          showBack
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/lost-found'))}
        />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.tealDark} />
        </View>
      </SafeAreaView>
    );
  }

  if (!item) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <Header
          title="Item Details"
          showBack
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/lost-found'))}
        />
        <View style={styles.center}>
          <Text style={styles.notFoundTitle}>Item not found</Text>
        </View>
      </SafeAreaView>
    );
  }

  const canClaim =
    !isOwner &&
    item.item_type === 'found' &&
    ['open', 'claimed'].includes(item.status) &&
    !claims.some((c) => c.status === 'pending');

  const isResolved = ['recovered', 'returned', 'closed'].includes(item.status);

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title={item.item_name}
        subtitle={`${item.item_type.toUpperCase()} • ${item.category}`}
        showBack
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/(student)/lost-found'))}
      />

      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.photoCard}>
          {item.image_url ? (
            <Image source={{ uri: item.image_url }} style={styles.photo} resizeMode="cover" />
          ) : (
            <View style={[styles.photo, styles.photoEmpty]}>
              <Package size={42} color={colors.textTertiary} />
              <Text style={styles.photoEmptyText}>No photo provided</Text>
            </View>
          )}
          <View style={styles.badgeOverlay}>
            <LostFoundTypeBadge type={item.item_type} />
            <LostFoundStatusBadge status={item.display_status || item.status} />
          </View>
        </View>

        {item.additional_details?.possible_duplicate ? (
          <View style={styles.dupAlert}>
            <AlertTriangle size={16} color={colors.amber} />
            <Text style={styles.dupAlertText}>
              AI flagged this listing as similar to an existing found report.
            </Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.title}>{item.item_name}</Text>

          <View style={styles.metaGrid}>
            <View style={styles.metaItem}>
              <Tag size={14} color={colors.primary} />
              <Text style={styles.metaText}>{item.category}</Text>
            </View>
            <View style={styles.metaItem}>
              <MapPin size={14} color={colors.tealDark} />
              <Text style={styles.metaText}>{item.approximate_location || item.location}</Text>
            </View>
            <View style={styles.metaItem}>
              <Calendar size={14} color={colors.textTertiary} />
              <Text style={styles.metaText}>
                {new Date(item.item_date || item.created_at).toLocaleDateString()}
              </Text>
            </View>
          </View>

          <View style={styles.attrRow}>
            {item.color ? (
              <View style={styles.attrChip}>
                <Text style={styles.attrLabel}>Color: {item.color}</Text>
              </View>
            ) : null}
            {item.brand ? (
              <View style={styles.attrChip}>
                <Text style={styles.attrLabel}>Brand: {item.brand}</Text>
              </View>
            ) : null}
          </View>

          {item.distinctive_features ? (
            <View style={styles.block}>
              <Text style={styles.blockTitle}>Distinctive Features</Text>
              <Text style={styles.blockText}>{item.distinctive_features}</Text>
            </View>
          ) : null}

          <View style={styles.block}>
            <Text style={styles.blockTitle}>Description</Text>
            <Text style={styles.blockText}>{item.description || 'No additional description.'}</Text>
          </View>

          {item.contact_number ? (
            <TouchableOpacity
              onPress={() => Linking.openURL(`tel:${item.contact_number}`).catch(() => {})}
              style={styles.contactBanner}
            >
              <PhoneCall size={15} color={colors.tealDark} />
              <Text style={styles.contactBannerText}>
                Reporter Contact: {item.contact_number}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Owner / Admin Resolution Controls */}
        {(isOwner || isAdmin) && !isResolved ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Manage Listing Status</Text>
            <View style={styles.actionRow}>
              <TouchableOpacity
                disabled={updatingStatus}
                onPress={() => handleResolve(item.item_type === 'lost' ? 'recovered' : 'returned')}
                style={[styles.resBtn, { backgroundColor: colors.statusResolved }]}
              >
                <CheckCircle2 size={15} color="#FFFFFF" />
                <Text style={styles.resBtnText}>
                  {item.item_type === 'lost' ? 'Mark Recovered' : 'Mark Returned'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={updatingStatus}
                onPress={() => handleResolve('closed')}
                style={[styles.resBtn, { backgroundColor: colors.textSecondary }]}
              >
                <XCircle size={15} color="#FFFFFF" />
                <Text style={styles.resBtnText}>Close Listing</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        {/* Initiate Ownership Claim for Found Items */}
        {canClaim ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Think This Is Yours?</Text>
            <Text style={styles.helperText}>
              Submit an ownership claim describing hidden or distinctive details. Admins verify claims before handover.
            </Text>
            <TextInput
              value={claimDesc}
              onChangeText={setClaimDesc}
              placeholder="Describe unique identifiers (stickers, contents, lockscreen, serial marks)..."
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
        ) : null}

        {/* Approved Matches for Lost Item */}
        {item.item_type === 'lost' && (isOwner || isAdmin) ? (
          <View style={styles.card}>
            <View style={styles.matchHeaderRow}>
              <Text style={styles.sectionTitle}>
                {isAdmin ? `AI Matches (${matches.length})` : `Admin-Approved Matches (${matches.length})`}
              </Text>
              {isAdmin ? (
                <TouchableOpacity onPress={handleRerunMatch} disabled={rematching} style={styles.refreshBtn}>
                  <RefreshCw size={13} color={colors.aiBadge} />
                  <Text style={styles.refreshText}>{rematching ? 'Scanning...' : 'Re-scan'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            {matches.length === 0 ? (
              <Text style={styles.emptySub}>
                {isAdmin
                  ? 'No AI match candidates generated yet.'
                  : 'No admin-approved matches have been sent yet. Our Admin Desk reviews all AI suggestions privately first.'}
              </Text>
            ) : (
              matches.map((m) => {
                const existingFb = feedbackMap[m.id];
                const locked =
                  existingFb &&
                  (existingFb.verification_status === 'verified' ||
                    existingFb.verification_status === 'rejected');
                return (
                  <View key={m.id} style={styles.miniMatchWrap}>
                    <TouchableOpacity
                      onPress={() =>
                        m.found_item && router.push(`/lost-found/item/${m.found_item.id}` as any)
                      }
                      style={styles.miniMatch}
                    >
                      {m.found_item?.image_url ? (
                        <Image source={{ uri: m.found_item.image_url }} style={styles.miniThumb} />
                      ) : null}
                      <View style={{ flex: 1 }}>
                        <View style={styles.miniTop}>
                          <Text style={styles.miniTitle}>
                            {m.found_item?.item_name || 'Found Item'}
                          </Text>
                          <View style={styles.scoreBadge}>
                            <Sparkles size={10} color={colors.aiBadge} />
                            <Text style={styles.scoreBadgeText}>{m.match_percentage}%</Text>
                          </View>
                        </View>
                        <Text style={styles.miniReason}>{m.match_reason}</Text>
                        <Text style={styles.miniHint}>
                          Potential match (unconfirmed) • Tap to inspect & claim
                        </Text>
                      </View>
                    </TouchableOpacity>

                    <View style={styles.miniFbBar}>
                      {existingFb ? (
                        <Text style={styles.miniFbStatus}>
                          Rated: {existingFb.is_correct_match ? 'Correct' : 'Incorrect'} (
                          {existingFb.verification_status})
                        </Text>
                      ) : (
                        <Text style={styles.miniFbStatus}>Match accurate?</Text>
                      )}
                      {!locked ? (
                        <View style={styles.miniFbBtns}>
                          <TouchableOpacity
                            disabled={savingMatchFbId === m.id}
                            onPress={() => handleQuickMatchFeedback(m.id, true)}
                            style={[
                              styles.miniFbBtn,
                              existingFb?.is_correct_match === true && {
                                backgroundColor: colors.statusResolved,
                                borderColor: colors.statusResolved,
                              },
                            ]}
                          >
                            <ThumbsUp
                              size={12}
                              color={
                                existingFb?.is_correct_match === true
                                  ? '#FFFFFF'
                                  : colors.statusResolved
                              }
                            />
                            <Text
                              style={[
                                styles.miniFbBtnText,
                                existingFb?.is_correct_match === true && { color: '#FFFFFF' },
                              ]}
                            >
                              Correct
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            disabled={savingMatchFbId === m.id}
                            onPress={() => handleQuickMatchFeedback(m.id, false)}
                            style={[
                              styles.miniFbBtn,
                              existingFb?.is_correct_match === false && {
                                backgroundColor: colors.statusRejected,
                                borderColor: colors.statusRejected,
                              },
                            ]}
                          >
                            <ThumbsDown
                              size={12}
                              color={
                                existingFb?.is_correct_match === false
                                  ? '#FFFFFF'
                                  : colors.statusRejected
                              }
                            />
                            <Text
                              style={[
                                styles.miniFbBtnText,
                                existingFb?.is_correct_match === false && { color: '#FFFFFF' },
                              ]}
                            >
                              Incorrect
                            </Text>
                          </TouchableOpacity>
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })
            )}
          </View>
        ) : null}

        {/* Claims History */}
        {claims.length > 0 ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Ownership Claims ({claims.length})</Text>
            {claims.map((c) => (
              <View key={c.id} style={styles.claimRow}>
                <View style={styles.claimHeader}>
                  <Text style={styles.claimName}>{c.claimant_name || 'Claimant'}</Text>
                  <LostFoundStatusBadge status={c.status} />
                </View>
                <Text style={styles.claimText}>{c.claim_description}</Text>
                {c.claimant_contact ? (
                  <TouchableOpacity
                    onPress={() => Linking.openURL(`tel:${c.claimant_contact}`).catch(() => {})}
                    style={styles.contactBanner}
                  >
                    <PhoneCall size={14} color={colors.tealDark} />
                    <Text style={styles.contactBannerText}>Claimant Contact: {c.claimant_contact}</Text>
                  </TouchableOpacity>
                ) : null}
                {c.owner_contact && !isOwner ? (
                  <TouchableOpacity
                    onPress={() => Linking.openURL(`tel:${c.owner_contact}`).catch(() => {})}
                    style={styles.contactBanner}
                  >
                    <PhoneCall size={14} color={colors.tealDark} />
                    <Text style={styles.contactBannerText}>Finder Contact: {c.owner_contact}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  notFoundTitle: { fontSize: typography.sizes.lg, fontWeight: typography.weights.bold, color: colors.textPrimary },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xxxl },
  photoCard: {
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: colors.surfaceAlt,
    marginBottom: spacing.md,
    position: 'relative',
    ...shadows.sm,
  },
  photo: { width: '100%', height: 230 },
  photoEmpty: { alignItems: 'center', justifyContent: 'center', gap: 6 },
  photoEmptyText: { fontSize: 12, color: colors.textTertiary },
  badgeOverlay: {
    position: 'absolute',
    top: spacing.md,
    left: spacing.md,
    right: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  dupAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.amberBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  dupAlertText: { flex: 1, fontSize: 12, color: '#92400E' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  title: { fontSize: typography.sizes.xl, fontWeight: typography.weights.bold, color: colors.textPrimary, marginBottom: spacing.sm },
  metaGrid: { gap: 6, marginBottom: spacing.md },
  metaItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { fontSize: 13, color: colors.textSecondary },
  attrRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: spacing.md },
  attrChip: {
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  attrLabel: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textPrimary },
  block: { marginTop: spacing.sm },
  blockTitle: { fontSize: 12, fontWeight: typography.weights.bold, color: colors.textTertiary, textTransform: 'uppercase', marginBottom: 3 },
  blockText: { fontSize: 14, color: colors.textSecondary, lineHeight: 20 },
  sectionTitle: { fontSize: typography.sizes.md, fontWeight: typography.weights.bold, color: colors.textPrimary, marginBottom: spacing.sm },
  actionRow: { flexDirection: 'row', gap: spacing.sm },
  resBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: radii.md,
  },
  resBtnText: { fontSize: 12.5, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  helperText: { fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: spacing.sm },
  claimInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: 88,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  matchHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.aiBadgeBg,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  refreshText: { fontSize: 11, fontWeight: typography.weights.bold, color: colors.aiBadge },
  emptySub: { fontSize: 12.5, color: colors.textSecondary },
  miniMatch: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  miniThumb: { width: 58, height: 58, borderRadius: radii.sm },
  miniTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  miniTitle: { fontSize: 13.5, fontWeight: typography.weights.bold, color: colors.textPrimary, flex: 1 },
  scoreBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.aiBadgeBg,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  scoreBadgeText: { fontSize: 10.5, fontWeight: typography.weights.bold, color: colors.aiBadge },
  miniReason: { fontSize: 11.5, color: colors.textSecondary, marginTop: 3 },
  miniHint: { fontSize: 10.5, color: colors.tealDark, fontWeight: typography.weights.semibold, marginTop: 3 },
  claimRow: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  claimHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  claimName: { fontSize: 13, fontWeight: typography.weights.bold, color: colors.textPrimary },
  claimText: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18 },
  contactInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
  contactBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.tealBg,
    borderWidth: 1,
    borderColor: '#99F6E4',
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
    borderRadius: radii.md,
    marginTop: spacing.sm,
    alignSelf: 'flex-start',
  },
  contactBannerText: {
    fontSize: 12.5,
    fontWeight: typography.weights.bold,
    color: colors.tealDark,
  },
  miniMatchWrap: {
    marginBottom: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  miniFbBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 7,
    backgroundColor: colors.surfaceAlt,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  miniFbStatus: {
    fontSize: 11,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
    flex: 1,
  },
  miniFbBtns: {
    flexDirection: 'row',
    gap: 6,
  },
  miniFbBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.borderDark,
    backgroundColor: colors.surface,
  },
  miniFbBtnText: {
    fontSize: 10.5,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
});
