import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Image,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Sparkles,
  CheckCircle,
  XCircle,
  ShieldCheck,
  Flag,
  Copy,
  Package,
  ArrowLeftRight,
  Send,
  X,
} from 'lucide-react-native';
import { lostFoundService } from '../../src/services/lostFoundService';
import {
  LostFoundAdminSummary,
  LostFoundClaim,
  LostFoundItem,
  LostFoundMatch,
} from '../../src/types';
import { Header } from '../../src/components/Header';
import { Button } from '../../src/components/Button';
import { EmptyState } from '../../src/components/EmptyState';
import { LostFoundStatusBadge, LostFoundTypeBadge } from '../../src/components/LostFoundBadge';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

type LfAdminTab = 'matches' | 'items' | 'claims' | 'flagged';
type MatchStatusFilter = 'all' | 'pending' | 'confirmed' | 'rejected';

export default function AdminLostFoundScreen() {
  const router = useRouter();

  const [lfTab, setLfTab] = useState<LfAdminTab>('matches');
  const [matchFilter, setMatchFilter] = useState<MatchStatusFilter>('pending');
  const [summary, setSummary] = useState<LostFoundAdminSummary | null>(null);
  const [matches, setMatches] = useState<LostFoundMatch[]>([]);
  const [items, setItems] = useState<LostFoundItem[]>([]);
  const [claims, setClaims] = useState<LostFoundClaim[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Match approval modal
  const [approveTarget, setApproveTarget] = useState<LostFoundMatch | null>(null);
  const [approvalNote, setApprovalNote] = useState('');
  const [reviewingMatch, setReviewingMatch] = useState(false);

  const loadData = async () => {
    const [sumRes, matchRes, itemRes, claimRes] = await Promise.all([
      lostFoundService.adminGetSummary().catch(() => null),
      lostFoundService.adminListMatches('all').catch(() => []),
      lostFoundService.adminListItems().catch(() => []),
      lostFoundService.adminListClaims().catch(() => []),
    ]);
    setSummary(sumRes);
    setMatches(matchRes);
    setItems(itemRes);
    setClaims(claimRes);
    setLoading(false);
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

  const handleReviewItem = async (
    itemId: string,
    action: 'approve' | 'flag_fraud' | 'mark_duplicate' | 'close' | 'mark_returned'
  ) => {
    try {
      await lostFoundService.adminReviewItem(itemId, action);
      await loadData();
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Failed to update item.');
    }
  };

  const handleVerifyClaim = async (claimId: string, decision: 'approve' | 'reject') => {
    try {
      await lostFoundService.adminVerifyClaim(claimId, decision);
      Alert.alert(
        'Claim Updated',
        `Claim ${decision === 'approve' ? 'approved and item marked returned' : 'rejected'}.`
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('Verification Error', err?.message || 'Failed to verify claim.');
    }
  };

  const handleConfirmMatchDecision = async (
    matchId: string,
    decision: 'approve' | 'reject',
    note?: string
  ) => {
    setReviewingMatch(true);
    try {
      await lostFoundService.adminReviewMatch(matchId, decision, note);
      setApproveTarget(null);
      setApprovalNote('');
      Alert.alert(
        decision === 'approve' ? 'Match Approved & Sent' : 'Match Rejected',
        decision === 'approve'
          ? 'The suggested match combination has been sent to the student who reported the lost item.'
          : 'This match suggestion has been rejected and remains hidden from students.'
      );
      await loadData();
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Could not update match suggestion.');
    } finally {
      setReviewingMatch(false);
    }
  };

  const flaggedItems = items.filter(
    (i) =>
      i.status === 'flagged' ||
      i.status === 'duplicate' ||
      Boolean(i.additional_details?.possible_duplicate)
  );

  const pendingMatchCount = matches.filter((m) => m.status === 'pending').length;
  const visibleMatches = matches.filter(
    (m) => matchFilter === 'all' || m.status === matchFilter
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="Lost & Found Operations"
        subtitle="Review AI match combinations before sending to students"
      />

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.tealDark]} />
        }
      >
        {/* KPI Strip */}
        <View style={styles.kpiRow}>
          <View style={styles.kpiCard}>
            <Text style={[styles.kpiNum, { color: colors.aiBadge }]}>{pendingMatchCount}</Text>
            <Text style={styles.kpiLbl}>AI Matches</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiNum}>{summary?.open_found ?? 0}</Text>
            <Text style={styles.kpiLbl}>Found</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiNum}>{summary?.open_lost ?? 0}</Text>
            <Text style={styles.kpiLbl}>Lost</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={[styles.kpiNum, { color: colors.amber }]}>{summary?.pending_claims ?? 0}</Text>
            <Text style={styles.kpiLbl}>Claims</Text>
          </View>
        </View>

        {/* Sub-tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.subTabs}
        >
          <TouchableOpacity
            onPress={() => setLfTab('matches')}
            style={[styles.subTab, lfTab === 'matches' && styles.subTabActive]}
          >
            <Sparkles
              size={13}
              color={lfTab === 'matches' ? colors.aiBadge : colors.textSecondary}
            />
            <Text style={[styles.subTabText, lfTab === 'matches' && { color: colors.aiBadge }]}>
              AI Matches ({pendingMatchCount})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setLfTab('items')}
            style={[styles.subTab, lfTab === 'items' && styles.subTabActive]}
          >
            <Text style={[styles.subTabText, lfTab === 'items' && { color: colors.tealDark }]}>
              All Listings ({items.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setLfTab('claims')}
            style={[styles.subTab, lfTab === 'claims' && styles.subTabActive]}
          >
            <Text style={[styles.subTabText, lfTab === 'claims' && { color: colors.tealDark }]}>
              Claims ({claims.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setLfTab('flagged')}
            style={[styles.subTab, lfTab === 'flagged' && styles.subTabActive]}
          >
            <Text style={[styles.subTabText, lfTab === 'flagged' && { color: colors.error }]}>
              Flagged ({flaggedItems.length})
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.tealDark} />
            <Text style={styles.loadingText}>Loading Lost & Found data...</Text>
          </View>
        ) : lfTab === 'matches' ? (
          <>
            <View style={styles.privacyNote}>
              <ShieldCheck size={15} color={colors.primary} />
              <Text style={styles.privacyNoteText}>
                Students cannot browse other users' items. Approving a combination below sends it directly to the student who reported the lost item.
              </Text>
            </View>

            <View style={styles.filterRow}>
              {(['pending', 'confirmed', 'rejected', 'all'] as MatchStatusFilter[]).map((st) => (
                <TouchableOpacity
                  key={st}
                  onPress={() => setMatchFilter(st)}
                  style={[styles.filterChip, matchFilter === st && styles.filterChipActive]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      matchFilter === st && styles.filterChipTextActive,
                    ]}
                  >
                    {st === 'confirmed' ? 'Approved' : st.charAt(0).toUpperCase() + st.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {visibleMatches.length === 0 ? (
              <EmptyState
                title={`No ${matchFilter === 'all' ? '' : matchFilter} match suggestions`}
                description="When students report lost and found items, AI semantic combinations will appear here for your approval."
              />
            ) : (
              visibleMatches.map((m) => {
                const lost = m.lost_item;
                const found = m.found_item;
                const statusColor =
                  m.status === 'confirmed'
                    ? colors.statusResolved
                    : m.status === 'rejected'
                    ? colors.statusRejected
                    : colors.amber;
                const statusBg =
                  m.status === 'confirmed'
                    ? colors.statusResolvedBg
                    : m.status === 'rejected'
                    ? colors.statusRejectedBg
                    : colors.amberBg;
                return (
                  <View key={m.id} style={styles.matchCard}>
                    <View style={styles.matchHeader}>
                      <View style={styles.scoreBadge}>
                        <Sparkles size={12} color={colors.aiBadge} />
                        <Text style={styles.scoreBadgeText}>
                          {m.match_percentage}% Semantic Match
                        </Text>
                      </View>
                      <View style={[styles.statusTag, { backgroundColor: statusBg }]}>
                        <Text style={[styles.statusTagText, { color: statusColor }]}>
                          {m.status === 'confirmed'
                            ? 'SENT TO STUDENT'
                            : m.status.toUpperCase()}
                        </Text>
                      </View>
                    </View>

                    {/* Side-by-side Lost ↔ Found Comparison */}
                    <View style={styles.compareRow}>
                      <TouchableOpacity
                        activeOpacity={0.8}
                        onPress={() => lost && router.push(`/lost-found/item/${lost.id}` as any)}
                        style={styles.compareSide}
                      >
                        <Text style={[styles.sideLabel, { color: colors.amber }]}>LOST REPORT</Text>
                        {lost?.image_url ? (
                          <Image source={{ uri: lost.image_url }} style={styles.compareImg} />
                        ) : (
                          <View style={[styles.compareImg, styles.compareImgEmpty]}>
                            <Package size={20} color={colors.textTertiary} />
                          </View>
                        )}
                        <Text style={styles.compareName} numberOfLines={2}>
                          {lost?.item_name || 'Lost Item'}
                        </Text>
                        <Text style={styles.compareMeta} numberOfLines={1}>
                          {[lost?.color, lost?.brand].filter(Boolean).join(' · ') || lost?.category}
                        </Text>
                        <Text style={styles.compareLoc} numberOfLines={1}>
                          {lost?.location}
                        </Text>
                        <Text style={styles.compareUser} numberOfLines={1}>
                          By: {lost?.reporter_name || 'Student'}
                        </Text>
                      </TouchableOpacity>

                      <View style={styles.compareArrow}>
                        <ArrowLeftRight size={16} color={colors.aiBadge} />
                      </View>

                      <TouchableOpacity
                        activeOpacity={0.8}
                        onPress={() => found && router.push(`/lost-found/item/${found.id}` as any)}
                        style={styles.compareSide}
                      >
                        <Text style={[styles.sideLabel, { color: colors.tealDark }]}>
                          FOUND REPORT
                        </Text>
                        {found?.image_url ? (
                          <Image source={{ uri: found.image_url }} style={styles.compareImg} />
                        ) : (
                          <View style={[styles.compareImg, styles.compareImgEmpty]}>
                            <Package size={20} color={colors.textTertiary} />
                          </View>
                        )}
                        <Text style={styles.compareName} numberOfLines={2}>
                          {found?.item_name || 'Found Item'}
                        </Text>
                        <Text style={styles.compareMeta} numberOfLines={1}>
                          {[found?.color, found?.brand].filter(Boolean).join(' · ') || found?.category}
                        </Text>
                        <Text style={styles.compareLoc} numberOfLines={1}>
                          {found?.location}
                        </Text>
                        <Text style={styles.compareUser} numberOfLines={1}>
                          By: {found?.reporter_name || 'Student'}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={styles.reasonBox}>
                      <Text style={styles.reasonLabel}>AI Match Reasoning:</Text>
                      <Text style={styles.reasonText}>{m.match_reason}</Text>
                    </View>

                    {m.approval_note ? (
                      <Text style={styles.approvalNoteText}>
                        Admin Note: “{m.approval_note}”
                      </Text>
                    ) : null}

                    {m.status === 'pending' ? (
                      <View style={styles.actionRow}>
                        <TouchableOpacity
                          onPress={() => {
                            setApprovalNote('');
                            setApproveTarget(m);
                          }}
                          style={[styles.actionBtn, { backgroundColor: colors.statusResolved }]}
                        >
                          <Send size={14} color="#FFFFFF" />
                          <Text style={styles.actionText}>Approve & Send to Student</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => handleConfirmMatchDecision(m.id, 'reject')}
                          style={[styles.actionBtnSmall, { backgroundColor: colors.error }]}
                        >
                          <XCircle size={14} color="#FFFFFF" />
                          <Text style={styles.actionText}>Reject</Text>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                  </View>
                );
              })
            )}
          </>
        ) : lfTab === 'claims' ? (
          claims.length === 0 ? (
            <EmptyState
              title="No ownership claims"
              description="Submitted ownership claims will appear here for verification."
            />
          ) : (
            claims.map((c) => (
              <View key={c.id} style={styles.adminCard}>
                <View style={styles.cardTop}>
                  <Text style={styles.cardTitle}>{c.item?.item_name || 'Item Claim'}</Text>
                  <LostFoundStatusBadge status={c.status} />
                </View>
                <Text style={styles.meta}>
                  Claimant: {c.claimant_name || 'Student'} ({c.claimant_email || c.claimant_id.slice(0, 8)})
                </Text>
                <Text style={styles.desc}>{c.claim_description}</Text>

                {c.status === 'pending' ? (
                  <View style={styles.actionRow}>
                    <TouchableOpacity
                      onPress={() => handleVerifyClaim(c.id, 'approve')}
                      style={[styles.actionBtn, { backgroundColor: colors.statusResolved }]}
                    >
                      <ShieldCheck size={14} color="#FFFFFF" />
                      <Text style={styles.actionText}>Verify & Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleVerifyClaim(c.id, 'reject')}
                      style={[styles.actionBtnSmall, { backgroundColor: colors.error }]}
                    >
                      <XCircle size={14} color="#FFFFFF" />
                      <Text style={styles.actionText}>Reject</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>
            ))
          )
        ) : (lfTab === 'flagged' ? flaggedItems : items).length === 0 ? (
          <EmptyState
            title={lfTab === 'flagged' ? 'No flagged items' : 'No listings yet'}
            description="Reported lost and found items will appear here for admin moderation."
          />
        ) : (
          (lfTab === 'flagged' ? flaggedItems : items).map((item) => (
            <View key={item.id} style={styles.adminCard}>
              <TouchableOpacity
                onPress={() => router.push(`/lost-found/item/${item.id}` as any)}
                style={{ flexDirection: 'row', gap: spacing.md }}
              >
                {item.image_url ? (
                  <Image source={{ uri: item.image_url }} style={styles.thumb} />
                ) : (
                  <View style={[styles.thumb, styles.compareImgEmpty]}>
                    <Package size={22} color={colors.textTertiary} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <View style={styles.cardTop}>
                    <LostFoundTypeBadge type={item.item_type} />
                    <LostFoundStatusBadge status={item.display_status || item.status} />
                  </View>
                  <Text style={styles.cardTitle}>{item.item_name}</Text>
                  <Text style={styles.meta}>
                    {item.location} · {item.reporter_name || 'Student'}
                  </Text>
                  {item.additional_details?.possible_duplicate ? (
                    <Text style={styles.dupHint}>AI Alert: Possible duplicate found report</Text>
                  ) : null}
                </View>
              </TouchableOpacity>

              <View style={styles.smallActionRow}>
                <TouchableOpacity
                  onPress={() => handleReviewItem(item.id, 'approve')}
                  style={[styles.smallBtn, { backgroundColor: colors.primarySoft }]}
                >
                  <CheckCircle size={13} color={colors.primary} />
                  <Text style={[styles.smallText, { color: colors.primary }]}>Approve</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleReviewItem(item.id, 'mark_duplicate')}
                  style={[styles.smallBtn, { backgroundColor: colors.amberBg }]}
                >
                  <Copy size={13} color={colors.amber} />
                  <Text style={[styles.smallText, { color: colors.amber }]}>Duplicate</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleReviewItem(item.id, 'flag_fraud')}
                  style={[styles.smallBtn, { backgroundColor: colors.severityCriticalBg }]}
                >
                  <Flag size={13} color={colors.error} />
                  <Text style={[styles.smallText, { color: colors.error }]}>Flag</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleReviewItem(item.id, 'close')}
                  style={[styles.smallBtn, { backgroundColor: colors.surfaceAlt }]}
                >
                  <XCircle size={13} color={colors.textSecondary} />
                  <Text style={[styles.smallText, { color: colors.textSecondary }]}>Close</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </ScrollView>

      {/* Approve Match Modal */}
      <Modal
        visible={Boolean(approveTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setApproveTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Approve & Send Match</Text>
              <TouchableOpacity onPress={() => setApproveTarget(null)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={styles.modalSub}>
              Send "{approveTarget?.found_item?.item_name}" as an approved match for{' '}
              {approveTarget?.lost_item?.reporter_name || 'the student'}'s lost "
              {approveTarget?.lost_item?.item_name}"?
            </Text>
            <TextInput
              value={approvalNote}
              onChangeText={setApprovalNote}
              placeholder="Optional note for student (e.g. Verified sticker color & location)..."
              multiline
              maxLength={1000}
              textAlignVertical="top"
              style={styles.modalInput}
            />
            <Button
              title="Approve & Notify Student"
              onPress={() =>
                approveTarget &&
                handleConfirmMatchDecision(approveTarget.id, 'approve', approvalNote.trim() || undefined)
              }
              loading={reviewingMatch}
              icon={<Send size={15} color="#FFFFFF" />}
              style={{ backgroundColor: colors.statusResolved }}
            />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.md, paddingBottom: spacing.xxxl },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxxl, gap: spacing.sm },
  loadingText: { fontSize: typography.sizes.sm, color: colors.textSecondary },
  kpiRow: { flexDirection: 'row', gap: spacing.xs + 2, marginBottom: spacing.md },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    alignItems: 'center',
    ...shadows.sm,
  },
  kpiNum: { fontSize: typography.sizes.lg, fontWeight: typography.weights.bold, color: colors.textPrimary },
  kpiLbl: { fontSize: 10.5, color: colors.textSecondary, marginTop: 2 },
  subTabs: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: 4,
    marginBottom: spacing.md,
    gap: 4,
  },
  subTab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: radii.sm,
  },
  subTabActive: { backgroundColor: colors.surface, ...shadows.sm },
  subTabText: { fontSize: 12, fontWeight: typography.weights.bold, color: colors.textSecondary },
  privacyNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  privacyNoteText: { flex: 1, fontSize: 11.5, color: colors.primary, lineHeight: 16 },
  filterRow: { flexDirection: 'row', gap: 6, marginBottom: spacing.md },
  filterChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  filterChipText: { fontSize: 11, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  filterChipTextActive: { color: '#FFFFFF' },
  matchCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.borderDark,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
    gap: spacing.sm,
  },
  matchHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  scoreBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.aiBadgeBg,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  scoreBadgeText: { fontSize: 11, fontWeight: typography.weights.bold, color: colors.aiBadge },
  statusTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radii.full },
  statusTagText: { fontSize: 9.5, fontWeight: typography.weights.bold },
  compareRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  compareSide: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.sm,
    gap: 3,
  },
  sideLabel: { fontSize: 9.5, fontWeight: typography.weights.bold, letterSpacing: 0.4 },
  compareImg: { width: '100%', height: 78, borderRadius: radii.sm, backgroundColor: colors.border },
  compareImgEmpty: { alignItems: 'center', justifyContent: 'center' },
  compareName: { fontSize: 12.5, fontWeight: typography.weights.bold, color: colors.textPrimary, marginTop: 2 },
  compareMeta: { fontSize: 10.5, color: colors.textSecondary },
  compareLoc: { fontSize: 10.5, color: colors.primary, fontWeight: typography.weights.medium },
  compareUser: { fontSize: 10, color: colors.textTertiary },
  compareArrow: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.aiBadgeBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reasonBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
  },
  reasonLabel: { fontSize: 10, fontWeight: typography.weights.bold, color: colors.textTertiary, textTransform: 'uppercase' },
  reasonText: { fontSize: 11.5, color: colors.textPrimary, marginTop: 2, lineHeight: 16 },
  approvalNoteText: { fontSize: 11.5, fontStyle: 'italic', color: colors.statusResolved },
  adminCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  thumb: { width: 64, height: 64, borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  cardTitle: { fontSize: 14, fontWeight: typography.weights.bold, color: colors.textPrimary },
  meta: { fontSize: 11.5, color: colors.textSecondary, marginTop: 2 },
  desc: { fontSize: 12.5, color: colors.textPrimary, marginTop: 6, lineHeight: 18 },
  dupHint: { fontSize: 11, color: colors.amber, fontWeight: typography.weights.bold, marginTop: 4 },
  actionRow: { flexDirection: 'row', gap: spacing.xs + 2, marginTop: 4 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    borderRadius: radii.md,
  },
  actionBtnSmall: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: radii.md,
  },
  actionText: { fontSize: 12, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  smallActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.md },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  smallText: { fontSize: 11, fontWeight: typography.weights.bold },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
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
  modalInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    padding: spacing.md,
    minHeight: 82,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: spacing.md,
  },
});
