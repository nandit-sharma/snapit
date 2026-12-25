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
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  Camera,
  Clock,
  RefreshCw,
  CheckCircle2,
  ChevronRight,
  ShieldAlert,
  Sparkles,
  PhoneCall,
  Bot,
  Search,
  PackageSearch,
  PlusCircle,
  Bell,
  Wrench,
  FileText,
  Compass,
  AlertCircle,
  Mic,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { complaintService } from '../../src/services/complaintService';
import { lostFoundService } from '../../src/services/lostFoundService';
import { Complaint, LostFoundItem, LostFoundNotification } from '../../src/types';
import { ComplaintCard } from '../../src/components/ComplaintCard';
import { ComplaintVoiceAssistantModal } from '../../src/components/ComplaintVoiceAssistantModal';
import { FeedbackModal } from '../../src/components/FeedbackModal';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

const SEEN_HIGH_MATCHES_KEY = '@snapit/seen-high-matches';

export default function StudentHomeScreen() {
  const router = useRouter();
  const { user } = useAuth();

  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [myItems, setMyItems] = useState<LostFoundItem[]>([]);
  const [matchCount, setMatchCount] = useState(0);
  const [notifications, setNotifications] = useState<LostFoundNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [matchPopupNotif, setMatchPopupNotif] = useState<LostFoundNotification | null>(null);
  const [voiceModalVisible, setVoiceModalVisible] = useState(false);

  const checkHighMatchPopup = async (notifs: LostFoundNotification[]) => {
    const highMatches = notifs.filter(
      (n) => n.is_high_match || (n.match_percentage || 0) >= 75
    );
    if (highMatches.length === 0) return;

    try {
      const rawSeen = await AsyncStorage.getItem(SEEN_HIGH_MATCHES_KEY);
      const seenIds: string[] = rawSeen ? JSON.parse(rawSeen) : [];
      const unseen = highMatches.find((m) => !seenIds.includes(m.match_id));
      if (unseen) {
        setMatchPopupNotif(unseen);
        const updated = Array.from(new Set([...seenIds, unseen.match_id])).slice(-50);
        await AsyncStorage.setItem(SEEN_HIGH_MATCHES_KEY, JSON.stringify(updated));
      }
    } catch {
      setMatchPopupNotif(highMatches[0]);
    }
  };

  const loadData = async () => {
    if (!user) return;
    setLoadError('');
    try {
      const [cRes, mineRes, matchesRes] = await Promise.allSettled([
        complaintService.getUserComplaints(user.id),
        lostFoundService.getMyItems(),
        lostFoundService.getMyMatches(),
      ]);

      if (cRes.status === 'fulfilled') {
        setComplaints(cRes.value);
      } else {
        setLoadError('Some campus data could not be refreshed. Pull down to retry.');
      }
      if (mineRes.status === 'fulfilled') {
        setMyItems(mineRes.value.items || []);
      }
      if (matchesRes.status === 'fulfilled') {
        setMatchCount(matchesRes.value.potential_matches.length);
        const notifs = matchesRes.value.notifications || [];
        setNotifications(notifs);
        checkHighMatchPopup(notifs);
      }
    } catch (e: any) {
      setLoadError(e?.message || 'Unable to load dashboard.');
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [user])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const submittedCount = complaints.filter((c) => c.status === 'submitted').length;
  const inProgressCount = complaints.filter((c) =>
    ['in_progress', 'under_review', 'assigned'].includes(c.status)
  ).length;
  const resolvedCount = complaints.filter((c) => c.status === 'resolved').length;
  const recentComplaints = complaints.slice(0, 2);

  const openReportsCount = myItems.filter((i) =>
    ['open', 'claimed'].includes(i.status)
  ).length;

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
        }
      >
        {/* Top Greeting Header */}
        <View style={styles.headerCard}>
          <View style={styles.headerTextCol}>
            <View style={styles.brandTag}>
              <Sparkles size={11} color="#93C5FD" />
              <Text style={styles.brandTagText}>SNAPIT CAMPUS HUB</Text>
            </View>
            <Text style={styles.userName}>Hi, {user?.name?.split(' ')[0] || 'Student'}</Text>
            <Text style={styles.userMeta}>
              {user?.rollNumber ? `${user.rollNumber} • ` : ''}
              {user?.department || user?.hostelBlock || 'Campus Resident'}
            </Text>
          </View>
          <TouchableOpacity onPress={() => router.push('/(student)/profile')} activeOpacity={0.8}>
            {user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Text style={styles.avatarInitials}>
                  {user?.name?.charAt(0)?.toUpperCase() || 'S'}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {loadError ? (
          <TouchableOpacity onPress={onRefresh} style={styles.errorBanner} activeOpacity={0.85}>
            <AlertCircle size={16} color={colors.error} />
            <Text style={styles.errorBannerText}>{loadError}</Text>
          </TouchableOpacity>
        ) : null}

        {/* New Match Notification Banner */}
        {notifications.length > 0 ? (
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => router.push('/lost-found/matches')}
            style={styles.notificationCard}
          >
            <View style={styles.notifIconCircle}>
              <Bell size={18} color="#FFFFFF" />
            </View>
            <View style={styles.notifBody}>
              <Text style={styles.notifTitle}>
                {notifications.length} Admin-Approved Match{notifications.length > 1 ? 'es' : ''} Ready!
              </Text>
              <Text style={styles.notifSub} numberOfLines={2}>
                Admin verified "{notifications[0].found_item_name}" as a potential match for your lost "{notifications[0].lost_item_name}" ({notifications[0].match_percentage}%). Tap to inspect.
              </Text>
            </View>
            <ChevronRight size={18} color={colors.tealDark} />
          </TouchableOpacity>
        ) : null}

        {/* ================================================================ */}
        {/* SECTION 1: CAMPUS COMPLAINTS                                     */}
        {/* ================================================================ */}
        <View style={styles.moduleCard}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <View style={[styles.moduleIcon, { backgroundColor: colors.primarySoft }]}>
                <Wrench size={18} color={colors.primary} />
              </View>
              <View>
                <Text style={styles.moduleTitle}>Campus Complaints</Text>
                <Text style={styles.moduleSubtitle}>AI-routed facility & maintenance tickets</Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={() => router.push('/(student)/complaints')}
              style={styles.moduleLinkBtn}
            >
              <Text style={styles.moduleLinkText}>View All</Text>
              <ChevronRight size={14} color={colors.primary} />
            </TouchableOpacity>
          </View>

          {/* Mini KPI strip */}
          <View style={styles.kpiStrip}>
            <View style={styles.kpiBox}>
              <Clock size={14} color={colors.statusSubmitted} />
              <Text style={styles.kpiValue}>{submittedCount}</Text>
              <Text style={styles.kpiLabel}>Submitted</Text>
            </View>
            <View style={styles.kpiDivider} />
            <View style={styles.kpiBox}>
              <RefreshCw size={14} color={colors.statusInProgress} />
              <Text style={styles.kpiValue}>{inProgressCount}</Text>
              <Text style={styles.kpiLabel}>In Progress</Text>
            </View>
            <View style={styles.kpiDivider} />
            <View style={styles.kpiBox}>
              <CheckCircle2 size={14} color={colors.statusResolved} />
              <Text style={styles.kpiValue}>{resolvedCount}</Text>
              <Text style={styles.kpiLabel}>Resolved</Text>
            </View>
          </View>

          {/* Primary Complaint Action Grid */}
          <View style={styles.actionGrid}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => router.push('/(student)/submit')}
              style={[styles.actionTile, styles.actionTilePrimary]}
            >
              <Camera size={20} color="#FFFFFF" />
              <Text style={styles.actionTileTitleLight}>Report an Issue</Text>
              <Text style={styles.actionTileSubLight}>Snap photo for AI triage</Text>
            </TouchableOpacity>

            <View style={styles.actionCol}>
              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => router.push('/(student)/complaints')}
                style={styles.actionRowBtn}
              >
                <FileText size={16} color={colors.primary} />
                <Text style={styles.actionRowText}>My Complaints</Text>
                <ChevronRight size={14} color={colors.textTertiary} />
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.82}
                onPress={() => {
                  if (recentComplaints.length > 0) {
                    router.push(`/complaint/${recentComplaints[0].id}` as any);
                  } else {
                    router.push('/(student)/complaints');
                  }
                }}
                style={styles.actionRowBtn}
              >
                <Compass size={16} color={colors.accent} />
                <Text style={styles.actionRowText}>Track Complaint Status</Text>
                <ChevronRight size={14} color={colors.textTertiary} />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* ================================================================ */}
        {/* SECTION 2: LOST & FOUND                                          */}
        {/* ================================================================ */}
        <View style={[styles.moduleCard, styles.lfModuleCard]}>
          <View style={styles.moduleHeader}>
            <View style={styles.moduleTitleRow}>
              <View style={[styles.moduleIcon, { backgroundColor: colors.tealSoft }]}>
                <PackageSearch size={18} color={colors.tealDark} />
              </View>
              <View>
                <Text style={styles.moduleTitle}>Lost & Found</Text>
                <Text style={styles.moduleSubtitle}>AI Chatbot, vision & semantic matching</Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={() => router.push('/(student)/lost-found')}
              style={styles.moduleLinkBtn}
            >
              <Text style={[styles.moduleLinkText, { color: colors.tealDark }]}>Hub</Text>
              <ChevronRight size={14} color={colors.tealDark} />
            </TouchableOpacity>
          </View>

          {/* AI Chatbot Hero Pill */}
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={() => router.push('/(student)/lost-found-chat')}
            style={styles.aiChatBanner}
          >
            <View style={styles.aiChatIconBox}>
              <Bot size={22} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.aiBadgeRow}>
                <Sparkles size={11} color="#CCFBF1" />
                <Text style={styles.aiBadgeLabel}>CONVERSATIONAL AI ASSISTANT</Text>
              </View>
              <Text style={styles.aiChatTitle}>AI Lost & Found Chatbot</Text>
              <Text style={styles.aiChatSub}>
                Say "I lost my blue bottle" or upload a found photo to auto-fill & match
              </Text>
            </View>
            <ChevronRight size={20} color="#FFFFFF" />
          </TouchableOpacity>

          {/* Quick Lost & Found 2x2 Action Grid */}
          <View style={styles.lfGrid}>
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => router.push('/lost-found/report?type=lost')}
              style={[styles.lfBtn, { backgroundColor: colors.amberBg, borderColor: '#FDE68A' }]}
            >
              <PlusCircle size={18} color={colors.amber} />
              <Text style={[styles.lfBtnTitle, { color: '#92400E' }]}>Report Lost Item</Text>
              <Text style={styles.lfBtnSub}>Search & match</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => router.push('/lost-found/report?type=found')}
              style={[styles.lfBtn, { backgroundColor: colors.tealBg, borderColor: '#99F6E4' }]}
            >
              <Camera size={18} color={colors.tealDark} />
              <Text style={[styles.lfBtnTitle, { color: colors.tealDark }]}>Report Found Item</Text>
              <Text style={styles.lfBtnSub}>AI extracts details</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => router.push('/(student)/lost-found')}
              style={styles.lfBtnNeutral}
            >
              <Search size={18} color={colors.primary} />
              <Text style={styles.lfBtnTitleDark}>My Reports</Text>
              <Text style={styles.lfBtnSub}>{myItems.length} raised by you</Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => router.push('/lost-found/matches')}
              style={styles.lfBtnNeutral}
            >
              <View style={styles.matchIconRow}>
                <Sparkles size={18} color={colors.aiBadge} />
                {matchCount > 0 ? (
                  <View style={styles.countPill}>
                    <Text style={styles.countPillText}>{matchCount}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.lfBtnTitleDark}>Approved Matches</Text>
              <Text style={styles.lfBtnSub}>{openReportsCount} open reports</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Recent Complaints Preview */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent Complaint Tickets</Text>
          <TouchableOpacity
            onPress={() => router.push('/(student)/complaints')}
            style={styles.viewAllBtn}
          >
            <Text style={styles.viewAllText}>View All ({complaints.length})</Text>
            <ChevronRight size={16} color={colors.primaryLight} />
          </TouchableOpacity>
        </View>

        {loading && complaints.length === 0 ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator color={colors.primary} />
            <Text style={styles.loadingSub}>Loading your recent campus activity...</Text>
          </View>
        ) : recentComplaints.length === 0 ? (
          <View style={styles.emptyTickets}>
            <Text style={styles.emptyTicketsTitle}>No maintenance tickets yet</Text>
            <Text style={styles.emptyTicketsSub}>
              Spot an issue on campus? Tap "Report an Issue" above to submit one in seconds.
            </Text>
          </View>
        ) : (
          recentComplaints.map((item) => (
            <ComplaintCard
              key={item.id}
              complaint={item}
              onPress={() => router.push(`/complaint/${item.id}` as any)}
            />
          ))
        )}

        {/* Emergency Helpline */}
        <View style={styles.helpdeskCard}>
          <View style={styles.helpdeskHeader}>
            <ShieldAlert size={18} color={colors.primary} />
            <Text style={styles.helpdeskTitle}>Campus Security & Emergency Desk</Text>
          </View>
          <Text style={styles.helpdeskDesc}>
            For urgent safety hazards, electrical fires, or lost high-value IDs/keys handed to security:
          </Text>
          <View style={styles.phoneRow}>
            <PhoneCall size={14} color={colors.primary} />
            <Text style={styles.phoneNumber}>+91 1800-CAMPUS-911 (Ext. 2400)</Text>
          </View>
        </View>
      </ScrollView>

      {/* 75%+ Lost & Found Match Found Popup */}
      {matchPopupNotif ? (
        <FeedbackModal
          visible={Boolean(matchPopupNotif)}
          type="celebration"
          badgeText={`${matchPopupNotif.match_percentage}% Semantic Match`}
          title="Potential Match Found!"
          message={
            matchPopupNotif.notification_role === 'found_reporter'
              ? `Your found "${matchPopupNotif.found_item_name}" strongly matches someone's lost "${matchPopupNotif.lost_item_name}".`
              : `A found "${matchPopupNotif.found_item_name}" strongly matches your lost "${matchPopupNotif.lost_item_name}".`
          }
          details={[
            { label: 'Lost Item', value: matchPopupNotif.lost_item_name },
            { label: 'Found Item', value: matchPopupNotif.found_item_name },
            { label: 'Similarity', value: `${matchPopupNotif.match_percentage}%` },
          ]}
          primaryButton={{
            text: 'Inspect Match',
            onPress: () => {
              const targetId =
                matchPopupNotif.notification_role === 'found_reporter'
                  ? matchPopupNotif.found_item_id
                  : matchPopupNotif.found_item_id;
              setMatchPopupNotif(null);
              if (matchPopupNotif.notification_role === 'found_reporter') {
                router.push(`/lost-found/item/${targetId}` as any);
              } else {
                router.push('/lost-found/matches');
              }
            },
          }}
          secondaryButton={{
            text: 'Dismiss',
            onPress: () => setMatchPopupNotif(null),
          }}
          onClose={() => setMatchPopupNotif(null)}
        />
      ) : null}

      {/* Floating Complaint Voice Assistant Bubble Button */}
      <TouchableOpacity
        activeOpacity={0.88}
        onPress={() => setVoiceModalVisible(true)}
        style={styles.voiceBubble}
        accessibilityRole="button"
        accessibilityLabel="Open Complaint Voice Assistant"
        accessibilityHint="Record and submit a campus complaint in English"
      >
        <View style={styles.voiceBubbleInner}>
          <Mic size={24} color="#FFFFFF" strokeWidth={2.3} />
        </View>
        <View style={styles.voiceBubbleTag}>
          <Text style={styles.voiceBubbleTagText}>VOICE</Text>
        </View>
      </TouchableOpacity>

      <ComplaintVoiceAssistantModal
        visible={voiceModalVisible}
        onClose={() => setVoiceModalVisible(false)}
        onSubmitted={() => {
          void loadData();
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: 110,
  },
  headerCard: {
    backgroundColor: colors.primaryDark,
    borderRadius: radii.xl,
    padding: spacing.xl,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
    ...shadows.md,
  },
  headerTextCol: {
    flex: 1,
    paddingRight: spacing.md,
  },
  brandTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  brandTagText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#93C5FD',
    letterSpacing: 0.8,
  },
  userName: {
    fontSize: typography.sizes.xxl,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  userMeta: {
    fontSize: typography.sizes.xs,
    color: '#CBD5E1',
    marginTop: 2,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: '#60A5FA',
  },
  avatarPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#93C5FD',
  },
  avatarInitials: {
    color: '#FFFFFF',
    fontWeight: typography.weights.bold,
    fontSize: typography.sizes.lg,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.severityCriticalBg,
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  errorBannerText: {
    flex: 1,
    fontSize: typography.sizes.xs,
    color: colors.error,
    fontWeight: typography.weights.medium,
  },
  notificationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.tealBg,
    borderWidth: 1.5,
    borderColor: '#5EEAD4',
    borderRadius: radii.lg,
    padding: spacing.md,
    gap: spacing.md,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  notifIconCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifBody: {
    flex: 1,
  },
  notifTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.tealDark,
  },
  notifSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
    marginTop: 2,
  },
  moduleCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.lg,
    ...shadows.sm,
  },
  lfModuleCard: {
    borderColor: '#CCFBF1',
  },
  moduleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  moduleTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm + 2,
    flex: 1,
  },
  moduleIcon: {
    width: 38,
    height: 38,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moduleTitle: {
    fontSize: typography.sizes.md + 1,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  moduleSubtitle: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  moduleLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
  },
  moduleLinkText: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.primary,
  },
  kpiStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  kpiBox: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  kpiDivider: {
    width: 1,
    height: 28,
    backgroundColor: colors.border,
  },
  kpiValue: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  kpiLabel: {
    fontSize: 10,
    color: colors.textSecondary,
  },
  actionGrid: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionTile: {
    flex: 1,
    borderRadius: radii.lg,
    padding: spacing.md,
    justifyContent: 'space-between',
    minHeight: 96,
  },
  actionTilePrimary: {
    backgroundColor: colors.primary,
  },
  actionTileTitleLight: {
    fontSize: typography.sizes.sm + 1,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
    marginTop: spacing.sm,
  },
  actionTileSubLight: {
    fontSize: 11,
    color: '#DBEAFE',
    marginTop: 2,
  },
  actionCol: {
    flex: 1.25,
    gap: spacing.sm,
  },
  actionRowBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  actionRowText: {
    flex: 1,
    fontSize: typography.sizes.xs + 1,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  aiChatBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.tealDark,
    borderRadius: radii.lg,
    padding: spacing.md + 2,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  aiChatIconBox: {
    width: 42,
    height: 42,
    borderRadius: radii.md,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 2,
  },
  aiBadgeLabel: {
    fontSize: 9,
    fontWeight: typography.weights.bold,
    color: '#CCFBF1',
    letterSpacing: 0.6,
  },
  aiChatTitle: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  aiChatSub: {
    fontSize: 11,
    color: '#CCFBF1',
    marginTop: 2,
    lineHeight: 15,
  },
  lfGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  lfBtn: {
    width: '48.5%',
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing.md,
  },
  lfBtnNeutral: {
    width: '48.5%',
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    padding: spacing.md,
  },
  lfBtnTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    marginTop: spacing.xs + 2,
  },
  lfBtnTitleDark: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginTop: spacing.xs + 2,
  },
  lfBtnSub: {
    fontSize: 11,
    color: colors.textSecondary,
    marginTop: 2,
  },
  matchIconRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  countPill: {
    backgroundColor: colors.aiBadge,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  countPillText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: typography.weights.bold,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  sectionTitle: {
    fontSize: typography.sizes.md + 1,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  viewAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  viewAllText: {
    fontSize: typography.sizes.xs,
    color: colors.primaryLight,
    fontWeight: typography.weights.semibold,
  },
  loadingCard: {
    backgroundColor: colors.surface,
    padding: spacing.xl,
    borderRadius: radii.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  loadingSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
  },
  emptyTickets: {
    backgroundColor: colors.surface,
    padding: spacing.xl,
    borderRadius: radii.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: spacing.md,
  },
  emptyTicketsTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.semibold,
    color: colors.textPrimary,
  },
  emptyTicketsSub: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    marginTop: 4,
    textAlign: 'center',
    lineHeight: 18,
  },
  helpdeskCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.md,
    marginTop: spacing.xs,
  },
  helpdeskHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    marginBottom: 4,
  },
  helpdeskTitle: {
    fontSize: typography.sizes.sm,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  helpdeskDesc: {
    fontSize: typography.sizes.xs,
    color: colors.textSecondary,
    lineHeight: 16,
    marginBottom: spacing.sm,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  phoneNumber: {
    fontSize: typography.sizes.xs,
    fontWeight: typography.weights.semibold,
    color: colors.primary,
  },
  sheetOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xl + 4,
    borderTopRightRadius: radii.xl + 4,
    padding: spacing.xl,
    paddingBottom: spacing.xxxl,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xs,
  },
  sheetTitle: {
    fontSize: typography.sizes.lg,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  sheetClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetSub: {
    fontSize: typography.sizes.xs + 1,
    color: colors.textSecondary,
    marginBottom: spacing.lg,
    lineHeight: 18,
  },
  sheetOptionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.primary,
    borderRadius: radii.lg,
    padding: spacing.lg,
    marginBottom: spacing.md,
    ...shadows.sm,
  },
  sheetOptionTitleLight: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  sheetOptionSubLight: {
    fontSize: 11.5,
    color: '#DBEAFE',
    marginTop: 2,
  },
  sheetOptionSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.lg,
    padding: spacing.lg,
  },
  sheetOptionTitleDark: {
    fontSize: typography.sizes.md,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
  },
  sheetOptionSubDark: {
    fontSize: 11.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  voiceBubble: {
    position: 'absolute',
    right: spacing.lg,
    bottom: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceBubbleInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#60A5FA',
    ...shadows.lg,
  },
  voiceBubbleTag: {
    marginTop: -10,
    backgroundColor: colors.primaryDark,
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: '#93C5FD',
    ...shadows.sm,
  },
  voiceBubbleTagText: {
    fontSize: 8.5,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
    letterSpacing: 0.7,
  },
});
