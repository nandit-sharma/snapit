import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  RefreshControl,
  TouchableOpacity,
  ScrollView,
  Image,
  Alert,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Search,
  CheckCircle,
  Clock,
  RefreshCw,
  XCircle,
  AlertTriangle,
  ChevronRight,
  ArrowUpDown,
  Filter,
  MapPin,
  Wrench,
  PackageSearch,
  ShieldCheck,
  Flag,
  Copy,
} from 'lucide-react-native';
import { complaintService } from '../../src/services/complaintService';
import { lostFoundService } from '../../src/services/lostFoundService';
import {
  Complaint,
  ComplaintSeverity,
  Department,
  LostFoundAdminSummary,
  LostFoundClaim,
  LostFoundItem,
} from '../../src/types';
import { Header } from '../../src/components/Header';
import { Input } from '../../src/components/Input';
import { EmptyState } from '../../src/components/EmptyState';
import { StatusBadge } from '../../src/components/StatusBadge';
import { SeverityBadge } from '../../src/components/SeverityBadge';
import { LostFoundStatusBadge, LostFoundTypeBadge } from '../../src/components/LostFoundBadge';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

type AdminModule = 'complaints' | 'lost_found';
type LfAdminTab = 'items' | 'claims' | 'flagged';
type AdminTab = 'all' | 'submitted' | 'in_progress' | 'resolved' | 'rejected';
type SortMode = 'newest' | 'oldest' | 'critical_first' | 'severity_low';

const STATUS_TABS: { key: AdminTab; label: string; icon: React.ReactNode }[] = [
  { key: 'all', label: 'All', icon: <Filter size={13} color={colors.textSecondary} /> },
  { key: 'submitted', label: 'Unseen', icon: <Clock size={13} color={colors.statusSubmitted} /> },
  { key: 'in_progress', label: 'In Progress', icon: <RefreshCw size={13} color={colors.statusInProgress} /> },
  { key: 'resolved', label: 'Resolved', icon: <CheckCircle size={13} color={colors.statusResolved} /> },
  { key: 'rejected', label: 'Rejected', icon: <XCircle size={13} color={colors.statusRejected} /> },
];

const SORT_OPTIONS: { key: SortMode; label: string }[] = [
  { key: 'newest', label: 'Newest First' },
  { key: 'oldest', label: 'Oldest First' },
  { key: 'critical_first', label: 'Critical First' },
  { key: 'severity_low', label: 'Low Severity' },
];

const SEVERITY_RANK: Record<ComplaintSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function formatDate(iso: string) {
  try {
    const d = new Date(iso);
    return (
      d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) +
      ' · ' +
      d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
    );
  } catch {
    return iso;
  }
}

export default function AdminDashboardScreen() {
  const router = useRouter();

  const [moduleMode, setModuleMode] = useState<AdminModule>('complaints');

  // Complaints state (preserved)
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [activeTab, setActiveTab] = useState<AdminTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDept, setSelectedDept] = useState<string>('all');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('all');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [showSortMenu, setShowSortMenu] = useState(false);

  // Lost & Found Admin state
  const [lfTab, setLfTab] = useState<LfAdminTab>('items');
  const [lfSummary, setLfSummary] = useState<LostFoundAdminSummary | null>(null);
  const [lfItems, setLfItems] = useState<LostFoundItem[]>([]);
  const [lfClaims, setLfClaims] = useState<LostFoundClaim[]>([]);

  const [refreshing, setRefreshing] = useState(false);

  const loadData = async () => {
    const [list, depts, summary, items, claims] = await Promise.all([
      complaintService.getAllComplaints().catch(() => []),
      complaintService.getDepartments().catch(() => []),
      lostFoundService.adminGetSummary().catch(() => null),
      lostFoundService.adminListItems().catch(() => []),
      lostFoundService.adminListClaims().catch(() => []),
    ]);
    setComplaints(list);
    setDepartments(depts);
    setLfSummary(summary);
    setLfItems(items);
    setLfClaims(claims);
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
      Alert.alert('Claim Updated', `Claim ${decision === 'approve' ? 'approved and item marked returned' : 'rejected'}.`);
      await loadData();
    } catch (err: any) {
      Alert.alert('Verification Error', err?.message || 'Failed to verify claim.');
    }
  };

  const tabCount = (tab: AdminTab) =>
    tab === 'all' ? complaints.length : complaints.filter((c) => c.status === tab).length;

  const criticalCount = complaints.filter(
    (c) => c.severity === 'critical' && c.status !== 'resolved'
  ).length;

  const filtered = complaints
    .filter((item) => {
      if (activeTab !== 'all' && item.status !== activeTab) return false;
      if (selectedDept !== 'all' && item.department_id !== selectedDept) return false;
      if (selectedSeverity !== 'all' && item.severity !== selectedSeverity) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.id.toLowerCase().includes(q) ||
          (item.issue_type || '').toLowerCase().includes(q) ||
          (item.department_name || '').toLowerCase().includes(q) ||
          (item.userName || '').toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      switch (sortMode) {
        case 'newest':
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        case 'oldest':
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        case 'critical_first':
          return (SEVERITY_RANK[b.severity] || 0) - (SEVERITY_RANK[a.severity] || 0);
        case 'severity_low':
          return (SEVERITY_RANK[a.severity] || 0) - (SEVERITY_RANK[b.severity] || 0);
        default:
          return 0;
      }
    });

  const flaggedItems = lfItems.filter(
    (i) => i.status === 'flagged' || i.status === 'duplicate' || Boolean(i.additional_details?.possible_duplicate)
  );

  const renderComplaintItem = ({ item }: { item: Complaint }) => (
    <TouchableOpacity
      activeOpacity={0.78}
      style={styles.row}
      onPress={() => router.push(`/complaint/${item.id}` as any)}
    >
      <View style={[styles.stripe, { backgroundColor: severityColor(item.severity) }]} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.issueType} numberOfLines={1}>{item.issue_type}</Text>
          <View style={styles.badgeGroup}>
            <SeverityBadge severity={item.severity} size="sm" />
            <StatusBadge status={item.status} size="sm" />
          </View>
        </View>
        <View style={styles.rowMid}>
          <Text style={styles.deptText} numberOfLines={1}>{item.department_name}</Text>
          <Text style={styles.dateText}>{formatDate(item.created_at)}</Text>
        </View>
        <View style={styles.rowLocation}>
          <MapPin size={11} color={colors.primary} />
          <Text style={styles.locationSmallText} numberOfLines={1}>
            {item.location_name
              ? item.location_name
              : item.latitude && item.longitude
              ? `GPS: ${Number(item.latitude).toFixed(4)}, ${Number(item.longitude).toFixed(4)}`
              : 'Campus Location'}
          </Text>
        </View>
        <View style={styles.rowBot}>
          <Text style={styles.reporterText} numberOfLines={1}>
            {item.userName || 'Student'}
          </Text>
          <Text style={styles.ticketId}>#{item.id.slice(0, 8)}</Text>
        </View>
      </View>
      <ChevronRight size={16} color={colors.textTertiary} style={styles.chevron} />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <Header
        title="Admin Console"
        subtitle="Complaints Triage & Lost & Found Verification"
      />

      {/* Module Switcher */}
      <View style={styles.moduleSwitchBar}>
        <TouchableOpacity
          onPress={() => setModuleMode('complaints')}
          style={[styles.moduleBtn, moduleMode === 'complaints' && styles.moduleBtnActive]}
        >
          <Wrench size={14} color={moduleMode === 'complaints' ? '#FFFFFF' : colors.textSecondary} />
          <Text style={[styles.moduleBtnText, moduleMode === 'complaints' && styles.moduleBtnTextActive]}>
            Complaints ({complaints.length})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setModuleMode('lost_found')}
          style={[
            styles.moduleBtn,
            moduleMode === 'lost_found' && { backgroundColor: colors.tealDark, borderColor: colors.tealDark },
          ]}
        >
          <PackageSearch size={14} color={moduleMode === 'lost_found' ? '#FFFFFF' : colors.textSecondary} />
          <Text style={[styles.moduleBtnText, moduleMode === 'lost_found' && styles.moduleBtnTextActive]}>
            Lost & Found ({lfSummary?.pending_claims || 0} Claims)
          </Text>
        </TouchableOpacity>
      </View>

      {moduleMode === 'complaints' ? (
        <>
          <View style={styles.tabsContainer}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabsScroll}>
              {STATUS_TABS.map((tab) => {
                const active = activeTab === tab.key;
                const count = tabCount(tab.key);
                return (
                  <TouchableOpacity
                    key={tab.key}
                    onPress={() => setActiveTab(tab.key)}
                    style={[styles.tabPill, active && styles.tabPillActive]}
                  >
                    {tab.icon}
                    <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text>
                    <View style={[styles.tabBadge, active && styles.tabBadgeActive]}>
                      <Text style={[styles.tabBadgeText, active && styles.tabBadgeTextActive]}>{count}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}

              {criticalCount > 0 && (
                <View style={styles.criticalPill}>
                  <AlertTriangle size={12} color={colors.severityCritical} />
                  <Text style={styles.criticalPillText}>{criticalCount} Critical</Text>
                </View>
              )}
            </ScrollView>
          </View>

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            renderItem={renderComplaintItem}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
            }
            ListHeaderComponent={
              <View>
                <View style={styles.searchRow}>
                  <View style={styles.searchFlex}>
                    <Input
                      placeholder="Search by name, ID, issue…"
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      leftIcon={<Search size={16} color={colors.textTertiary} />}
                      style={{ height: 40 }}
                    />
                  </View>
                  <TouchableOpacity style={styles.sortBtn} onPress={() => setShowSortMenu((v) => !v)}>
                    <ArrowUpDown size={15} color={colors.primary} />
                    <Text style={styles.sortBtnText}>Sort</Text>
                  </TouchableOpacity>
                </View>

                {showSortMenu && (
                  <View style={styles.sortMenu}>
                    {SORT_OPTIONS.map((opt) => (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => {
                          setSortMode(opt.key);
                          setShowSortMenu(false);
                        }}
                        style={[styles.sortOption, sortMode === opt.key && styles.sortOptionActive]}
                      >
                        <Text style={[styles.sortOptionText, sortMode === opt.key && styles.sortOptionTextActive]}>
                          {sortMode === opt.key ? '✓ ' : ''}
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                <View style={styles.filterRow}>
                  <Text style={styles.filterLabel}>SEVERITY:</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {['all', 'critical', 'high', 'medium', 'low'].map((sev) => (
                      <TouchableOpacity
                        key={sev}
                        onPress={() => setSelectedSeverity(sev)}
                        style={[styles.chip, selectedSeverity === sev && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, selectedSeverity === sev && styles.chipTextActive]}>
                          {sev === 'all' ? 'All Severity' : sev.charAt(0).toUpperCase() + sev.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>

                <View style={styles.filterRow}>
                  <Text style={styles.filterLabel}>DEPT:</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <TouchableOpacity
                      onPress={() => setSelectedDept('all')}
                      style={[styles.chip, selectedDept === 'all' && styles.chipActive]}
                    >
                      <Text style={[styles.chipText, selectedDept === 'all' && styles.chipTextActive]}>All</Text>
                    </TouchableOpacity>
                    {departments.map((d) => (
                      <TouchableOpacity
                        key={d.id}
                        onPress={() => setSelectedDept(d.id)}
                        style={[styles.chip, selectedDept === d.id && styles.chipActive]}
                      >
                        <Text style={[styles.chipText, selectedDept === d.id && styles.chipTextActive]} numberOfLines={1}>
                          {d.name}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>

                <View style={styles.resultsRow}>
                  <Text style={styles.resultsText}>
                    {filtered.length} complaint{filtered.length !== 1 ? 's' : ''}
                  </Text>
                  <Text style={styles.sortIndicator}>
                    {SORT_OPTIONS.find((o) => o.key === sortMode)?.label}
                  </Text>
                </View>
              </View>
            }
            ListEmptyComponent={
              <EmptyState
                title="No complaints found"
                description={
                  searchQuery || selectedDept !== 'all' || selectedSeverity !== 'all'
                    ? 'Try clearing your filters.'
                    : `No complaints in '${activeTab}' section.`
                }
                actionTitle="Clear Filters"
                onAction={() => {
                  setActiveTab('all');
                  setSearchQuery('');
                  setSelectedDept('all');
                  setSelectedSeverity('all');
                }}
              />
            }
          />
        </>
      ) : (
        <ScrollView
          contentContainerStyle={styles.lfAdminScroll}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.tealDark]} />
          }
        >
          {/* KPI Cards */}
          <View style={styles.lfKpiRow}>
            <View style={styles.lfKpiCard}>
              <Text style={styles.lfKpiNum}>{lfSummary?.open_found ?? 0}</Text>
              <Text style={styles.lfKpiLbl}>Active Found</Text>
            </View>
            <View style={styles.lfKpiCard}>
              <Text style={styles.lfKpiNum}>{lfSummary?.open_lost ?? 0}</Text>
              <Text style={styles.lfKpiLbl}>Open Lost</Text>
            </View>
            <View style={styles.lfKpiCard}>
              <Text style={[styles.lfKpiNum, { color: colors.amber }]}>{lfSummary?.pending_claims ?? 0}</Text>
              <Text style={styles.lfKpiLbl}>Pending Claims</Text>
            </View>
            <View style={styles.lfKpiCard}>
              <Text style={[styles.lfKpiNum, { color: colors.error }]}>{lfSummary?.flagged_or_duplicate ?? 0}</Text>
              <Text style={styles.lfKpiLbl}>Flagged/Dup</Text>
            </View>
          </View>

          {/* Sub-tabs */}
          <View style={styles.lfSubTabs}>
            <TouchableOpacity
              onPress={() => setLfTab('items')}
              style={[styles.lfSubTab, lfTab === 'items' && styles.lfSubTabActive]}
            >
              <Text style={[styles.lfSubTabText, lfTab === 'items' && styles.lfSubTabTextActive]}>
                Listings ({lfItems.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setLfTab('claims')}
              style={[styles.lfSubTab, lfTab === 'claims' && styles.lfSubTabActive]}
            >
              <Text style={[styles.lfSubTabText, lfTab === 'claims' && styles.lfSubTabTextActive]}>
                Claims ({lfClaims.length})
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setLfTab('flagged')}
              style={[styles.lfSubTab, lfTab === 'flagged' && styles.lfSubTabActive]}
            >
              <Text style={[styles.lfSubTabText, lfTab === 'flagged' && styles.lfSubTabTextActive]}>
                Flagged/Dup ({flaggedItems.length})
              </Text>
            </TouchableOpacity>
          </View>

          {lfTab === 'claims' ? (
            lfClaims.length === 0 ? (
              <EmptyState title="No ownership claims" description="Submitted ownership claims will appear here for verification." />
            ) : (
              lfClaims.map((c) => (
                <View key={c.id} style={styles.lfAdminCard}>
                  <View style={styles.lfCardTop}>
                    <Text style={styles.lfCardTitle}>{c.item?.item_name || 'Item Claim'}</Text>
                    <LostFoundStatusBadge status={c.status} />
                  </View>
                  <Text style={styles.lfMeta}>
                    Claimant: {c.claimant_name || 'Student'} ({c.claimant_email || c.claimant_id.slice(0, 8)})
                  </Text>
                  <Text style={styles.lfDesc}>{c.claim_description}</Text>

                  {c.status === 'pending' ? (
                    <View style={styles.lfActionRow}>
                      <TouchableOpacity
                        onPress={() => handleVerifyClaim(c.id, 'approve')}
                        style={[styles.lfActionBtn, { backgroundColor: colors.statusResolved }]}
                      >
                        <ShieldCheck size={14} color="#FFFFFF" />
                        <Text style={styles.lfActionText}>Verify & Approve</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleVerifyClaim(c.id, 'reject')}
                        style={[styles.lfActionBtn, { backgroundColor: colors.error }]}
                      >
                        <XCircle size={14} color="#FFFFFF" />
                        <Text style={styles.lfActionText}>Reject</Text>
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              ))
            )
          ) : (
            (lfTab === 'flagged' ? flaggedItems : lfItems).map((item) => (
              <View key={item.id} style={styles.lfAdminCard}>
                <TouchableOpacity
                  onPress={() => router.push(`/lost-found/item/${item.id}` as any)}
                  style={{ flexDirection: 'row', gap: spacing.md }}
                >
                  {item.image_url ? (
                    <Image source={{ uri: item.image_url }} style={styles.lfThumb} />
                  ) : null}
                  <View style={{ flex: 1 }}>
                    <View style={styles.lfCardTop}>
                      <LostFoundTypeBadge type={item.item_type} />
                      <LostFoundStatusBadge status={item.display_status || item.status} />
                    </View>
                    <Text style={styles.lfCardTitle}>{item.item_name}</Text>
                    <Text style={styles.lfMeta}>
                      {item.location} • {item.reporter_name || 'Student'}
                    </Text>
                    {item.additional_details?.possible_duplicate ? (
                      <Text style={styles.dupHint}>AI Alert: Possible duplicate found report</Text>
                    ) : null}
                  </View>
                </TouchableOpacity>

                <View style={styles.lfActionRow}>
                  <TouchableOpacity
                    onPress={() => handleReviewItem(item.id, 'approve')}
                    style={[styles.lfSmallBtn, { backgroundColor: colors.primarySoft }]}
                  >
                    <CheckCircle size={13} color={colors.primary} />
                    <Text style={[styles.lfSmallText, { color: colors.primary }]}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleReviewItem(item.id, 'mark_duplicate')}
                    style={[styles.lfSmallBtn, { backgroundColor: colors.amberBg }]}
                  >
                    <Copy size={13} color={colors.amber} />
                    <Text style={[styles.lfSmallText, { color: colors.amber }]}>Duplicate</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleReviewItem(item.id, 'flag_fraud')}
                    style={[styles.lfSmallBtn, { backgroundColor: colors.severityCriticalBg }]}
                  >
                    <Flag size={13} color={colors.error} />
                    <Text style={[styles.lfSmallText, { color: colors.error }]}>Flag</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleReviewItem(item.id, 'close')}
                    style={[styles.lfSmallBtn, { backgroundColor: colors.surfaceAlt }]}
                  >
                    <XCircle size={13} color={colors.textSecondary} />
                    <Text style={[styles.lfSmallText, { color: colors.textSecondary }]}>Close</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function severityColor(severity: ComplaintSeverity): string {
  switch (severity) {
    case 'critical':
      return colors.severityCritical;
    case 'high':
      return '#F97316';
    case 'medium':
      return '#F59E0B';
    case 'low':
      return '#22C55E';
    default:
      return colors.border;
  }
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  moduleSwitchBar: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  moduleBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: radii.md,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  moduleBtnActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  moduleBtnText: { fontSize: 12, fontWeight: typography.weights.bold, color: colors.textSecondary },
  moduleBtnTextActive: { color: '#FFFFFF' },
  tabsContainer: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderDark,
    ...shadows.sm,
  },
  tabsScroll: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    gap: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabPillActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  tabLabel: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textPrimary },
  tabLabelActive: { color: '#FFFFFF' },
  tabBadge: {
    backgroundColor: colors.border,
    borderRadius: radii.full,
    minWidth: 18,
    paddingHorizontal: 4,
    paddingVertical: 1,
    alignItems: 'center',
  },
  tabBadgeActive: { backgroundColor: 'rgba(255,255,255,0.25)' },
  tabBadgeText: { fontSize: 10, fontWeight: typography.weights.bold, color: colors.textSecondary },
  tabBadgeTextActive: { color: '#FFFFFF' },
  criticalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.severityCriticalBg,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.severityCritical,
  },
  criticalPillText: { fontSize: 11, fontWeight: typography.weights.bold, color: colors.severityCritical },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    backgroundColor: colors.surface,
  },
  searchFlex: { flex: 1 },
  sortBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 9,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  sortBtnText: { fontSize: 12, fontWeight: typography.weights.bold, color: colors.primary },
  sortMenu: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderDark,
    borderRadius: radii.md,
    overflow: 'hidden',
    ...shadows.sm,
  },
  sortOption: {
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  sortOptionActive: { backgroundColor: colors.primarySoft },
  sortOptionText: { fontSize: typography.sizes.sm, color: colors.textPrimary, fontWeight: typography.weights.medium },
  sortOptionTextActive: { color: colors.primary, fontWeight: typography.weights.bold },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: spacing.md,
    paddingVertical: spacing.xs,
    gap: spacing.xs,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  filterLabel: {
    fontSize: 9,
    fontWeight: typography.weights.bold,
    color: colors.textTertiary,
    letterSpacing: 0.6,
    minWidth: 36,
  },
  chip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    marginRight: spacing.xs,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 11, fontWeight: typography.weights.medium, color: colors.textSecondary },
  chipTextActive: { color: '#FFFFFF', fontWeight: typography.weights.bold },
  resultsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
    backgroundColor: colors.background,
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  resultsText: { fontSize: typography.sizes.sm, fontWeight: typography.weights.bold, color: colors.textPrimary },
  sortIndicator: { fontSize: 11, color: colors.textTertiary },
  listContent: { paddingBottom: spacing.xxxl },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  stripe: { width: 4, minHeight: 70 },
  rowBody: { flex: 1, paddingHorizontal: spacing.sm + 2, paddingVertical: spacing.sm, gap: 3 },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  issueType: { flex: 1, fontSize: typography.sizes.sm, fontWeight: typography.weights.bold, color: colors.textPrimary },
  badgeGroup: { flexDirection: 'row', gap: 4, flexShrink: 0 },
  rowMid: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  deptText: { flex: 1, fontSize: 11, color: colors.textSecondary },
  dateText: { fontSize: 10, color: colors.textTertiary, flexShrink: 0 },
  rowLocation: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  locationSmallText: { fontSize: 10, color: colors.primary, fontWeight: typography.weights.medium, flex: 1 },
  rowBot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  reporterText: { fontSize: 11, color: colors.textTertiary, flex: 1 },
  ticketId: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radii.xs,
  },
  chevron: { alignSelf: 'center', marginRight: spacing.sm },
  lfAdminScroll: { padding: spacing.md, paddingBottom: spacing.xxxl },
  lfKpiRow: { flexDirection: 'row', gap: spacing.xs + 2, marginBottom: spacing.md },
  lfKpiCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: spacing.md,
    alignItems: 'center',
  },
  lfKpiNum: { fontSize: typography.sizes.lg, fontWeight: typography.weights.bold, color: colors.textPrimary },
  lfKpiLbl: { fontSize: 10, color: colors.textSecondary, marginTop: 2 },
  lfSubTabs: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: 4,
    marginBottom: spacing.md,
  },
  lfSubTab: { flex: 1, paddingVertical: 8, borderRadius: radii.sm, alignItems: 'center' },
  lfSubTabActive: { backgroundColor: colors.surface },
  lfSubTabText: { fontSize: 12, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  lfSubTabTextActive: { color: colors.tealDark, fontWeight: typography.weights.bold },
  lfAdminCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  lfThumb: { width: 64, height: 64, borderRadius: radii.md, backgroundColor: colors.surfaceAlt },
  lfCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  lfCardTitle: { fontSize: 14, fontWeight: typography.weights.bold, color: colors.textPrimary },
  lfMeta: { fontSize: 11.5, color: colors.textSecondary, marginTop: 2 },
  lfDesc: { fontSize: 12.5, color: colors.textPrimary, marginTop: 6, lineHeight: 18 },
  dupHint: { fontSize: 11, color: colors.amber, fontWeight: typography.weights.bold, marginTop: 4 },
  lfActionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.md },
  lfActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: radii.md,
  },
  lfActionText: { fontSize: 12, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  lfSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.md,
  },
  lfSmallText: { fontSize: 11, fontWeight: typography.weights.bold },
});
