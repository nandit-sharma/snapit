import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ShieldCheck,
  Wrench,
  Sparkles,
  PackageSearch,
  MessageSquareCheck,
  ChevronRight,
  AlertTriangle,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { complaintService } from '../../src/services/complaintService';
import { lostFoundService } from '../../src/services/lostFoundService';
import { feedbackService } from '../../src/services/feedbackService';
import { AdminAnalyticsPanel } from '../../src/components/AdminAnalyticsPanel';
import { colors, radii, shadows, spacing, typography } from '../../src/theme';

export default function AdminAnalyticsScreen() {
  const router = useRouter();
  const { user } = useAuth();

  const [openComplaints, setOpenComplaints] = useState(0);
  const [criticalComplaints, setCriticalComplaints] = useState(0);
  const [pendingMatches, setPendingMatches] = useState(0);
  const [pendingClaims, setPendingClaims] = useState(0);
  const [pendingFeedback, setPendingFeedback] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const loadSnapshot = async () => {
    const [complaints, lfSummary, analytics] = await Promise.all([
      complaintService.getAllComplaints().catch(() => []),
      lostFoundService.adminGetSummary().catch(() => null),
      feedbackService.adminGetAnalytics().catch(() => null),
    ]);
    setOpenComplaints(
      complaints.filter((c) => !['resolved', 'rejected'].includes(c.status)).length
    );
    setCriticalComplaints(
      complaints.filter((c) => c.severity === 'critical' && c.status !== 'resolved').length
    );
    setPendingMatches(lfSummary?.pending_matches || 0);
    setPendingClaims(lfSummary?.pending_claims || 0);
    setPendingFeedback(
      (analytics?.ai_feedback_counts?.pending || 0) +
        (analytics?.lost_found_feedback_counts?.pending || 0)
    );
  };

  useFocusEffect(
    useCallback(() => {
      loadSnapshot();
    }, [])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadSnapshot();
    setRefreshing(false);
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryDark]} />
        }
      >
        {/* Executive Hero Header */}
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={{ flex: 1 }}>
              <View style={styles.badgeRow}>
                <ShieldCheck size={12} color="#93C5FD" />
                <Text style={styles.badgeText}>SNAPIT ADMIN OPERATIONS</Text>
              </View>
              <Text style={styles.heroTitle}>Executive Analytics</Text>
              <Text style={styles.heroSub}>
                Welcome back, {user?.name?.split(' ')[0] || 'Administrator'}. Live operational telemetry & verified AI quality metrics.
              </Text>
            </View>
          </View>

          {criticalComplaints > 0 ? (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => router.push('/(admin)/complaints')}
              style={styles.criticalAlert}
            >
              <AlertTriangle size={14} color="#FCA5A5" />
              <Text style={styles.criticalAlertText}>
                {criticalComplaints} unresolved critical complaint{criticalComplaints > 1 ? 's' : ''} require attention
              </Text>
              <ChevronRight size={14} color="#FCA5A5" />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Action Queue Shortcuts */}
        <Text style={styles.sectionLabel}>OPERATIONAL QUEUES</Text>
        <View style={styles.queueGrid}>
          <TouchableOpacity
            activeOpacity={0.84}
            onPress={() => router.push('/(admin)/complaints')}
            style={styles.queueTile}
          >
            <View style={[styles.queueIcon, { backgroundColor: colors.primarySoft }]}>
              <Wrench size={17} color={colors.primary} />
            </View>
            <Text style={styles.queueValue}>{openComplaints}</Text>
            <Text style={styles.queueTitle}>Open Complaints</Text>
            <Text style={styles.queueLink}>Manage →</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.84}
            onPress={() => router.push('/(admin)/lost-found')}
            style={styles.queueTile}
          >
            <View style={[styles.queueIcon, { backgroundColor: colors.tealSoft }]}>
              <Sparkles size={17} color={colors.tealDark} />
            </View>
            <Text style={[styles.queueValue, { color: colors.tealDark }]}>{pendingMatches}</Text>
            <Text style={styles.queueTitle}>Pending Matches</Text>
            <Text style={[styles.queueLink, { color: colors.tealDark }]}>Approve →</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.84}
            onPress={() => router.push('/(admin)/lost-found')}
            style={styles.queueTile}
          >
            <View style={[styles.queueIcon, { backgroundColor: colors.amberBg }]}>
              <PackageSearch size={17} color={colors.amber} />
            </View>
            <Text style={[styles.queueValue, { color: colors.amber }]}>{pendingClaims}</Text>
            <Text style={styles.queueTitle}>Pending Claims</Text>
            <Text style={[styles.queueLink, { color: colors.amber }]}>Verify →</Text>
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.84}
            onPress={() => router.push('/(admin)/feedback')}
            style={styles.queueTile}
          >
            <View style={[styles.queueIcon, { backgroundColor: colors.aiBadgeBg }]}>
              <MessageSquareCheck size={17} color={colors.aiBadge} />
            </View>
            <Text style={[styles.queueValue, { color: colors.aiBadge }]}>{pendingFeedback}</Text>
            <Text style={styles.queueTitle}>Pending Feedback</Text>
            <Text style={[styles.queueLink, { color: colors.aiBadge }]}>Review →</Text>
          </TouchableOpacity>
        </View>

        {/* Embedded HITL Verified Analytics Panel */}
        <AdminAnalyticsPanel embedded />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { paddingBottom: spacing.xxxl },
  heroCard: {
    backgroundColor: colors.primaryDark,
    margin: spacing.md,
    borderRadius: radii.xl,
    padding: spacing.xl,
    ...shadows.md,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center' },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 4 },
  badgeText: {
    fontSize: 10,
    fontWeight: typography.weights.bold,
    color: '#93C5FD',
    letterSpacing: 0.9,
  },
  heroTitle: {
    fontSize: typography.sizes.xxl,
    fontWeight: typography.weights.bold,
    color: '#FFFFFF',
  },
  heroSub: {
    fontSize: typography.sizes.xs + 0.5,
    color: '#CBD5E1',
    lineHeight: 18,
    marginTop: 4,
  },
  criticalAlert: {
    marginTop: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(220, 38, 38, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(248, 113, 113, 0.5)',
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  criticalAlertText: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: typography.weights.semibold,
    color: '#FEE2E2',
  },
  sectionLabel: {
    fontSize: 10.5,
    fontWeight: typography.weights.bold,
    color: colors.textTertiary,
    letterSpacing: 0.8,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  queueGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    rowGap: spacing.sm,
    marginBottom: spacing.sm,
  },
  queueTile: {
    width: '48.5%',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    ...shadows.sm,
  },
  queueIcon: {
    width: 34,
    height: 34,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs + 2,
  },
  queueValue: {
    fontSize: typography.sizes.xxl,
    fontWeight: typography.weights.bold,
    color: colors.primaryDark,
  },
  queueTitle: {
    fontSize: 12,
    fontWeight: typography.weights.semibold,
    color: colors.textSecondary,
    marginTop: 1,
  },
  queueLink: {
    fontSize: 11,
    fontWeight: typography.weights.bold,
    color: colors.primary,
    marginTop: spacing.xs,
  },
});
