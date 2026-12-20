import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  Gauge,
  Star,
  ShieldCheck,
  AlertTriangle,
  BarChart3,
  Clock,
} from 'lucide-react-native';
import { feedbackService } from '../services/feedbackService';
import { FeedbackAnalytics } from '../types';
import {
  AccuracyRing,
  HorizontalBarChart,
  StackedDistributionBar,
} from './FeedbackCharts';
import { colors, radii, shadows, spacing, typography } from '../theme';

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return 'N/A';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export interface AdminAnalyticsPanelProps {
  embedded?: boolean;
}

export const AdminAnalyticsPanel: React.FC<AdminAnalyticsPanelProps> = ({ embedded = false }) => {
  const [analytics, setAnalytics] = useState<FeedbackAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadAnalytics = async () => {
    setErrorText(null);
    try {
      const data = await feedbackService.adminGetAnalytics();
      setAnalytics(data);
    } catch (err: any) {
      setErrorText(err?.message || 'Could not load analytics.');
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadAnalytics();
    }, [])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAnalytics();
    setRefreshing(false);
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Computing verified HITL analytics...</Text>
      </View>
    );
  }

  if (errorText || !analytics) {
    return (
      <View style={styles.center}>
        <AlertTriangle size={28} color={colors.error} />
        <Text style={styles.errorTitle}>{errorText || 'No analytics data'}</Text>
        <TouchableOpacity onPress={loadAnalytics} style={styles.retryBtn}>
          <Text style={styles.retryText}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const starItems = [5, 4, 3, 2, 1].map((s) => {
    const count = analytics.student_satisfaction.star_distribution[String(s)] || 0;
    const total = analytics.student_satisfaction.response_count || 1;
    return {
      label: `${s} ★`,
      value: count,
      maxValue: total,
      displayValue: `${count}`,
      color: s >= 4 ? colors.statusResolved : s === 3 ? colors.warning : colors.statusRejected,
    };
  });

  const deptItems = analytics.department_accuracy.map((d) => ({
    label: d.department,
    value: d.accuracy_pct ?? 0,
    maxValue: 100,
    displayValue: d.accuracy_pct !== null ? `${Math.round(d.accuracy_pct)}% (${d.correct}/${d.total})` : 'N/A',
    color:
      (d.accuracy_pct ?? 0) >= 80
        ? colors.statusResolved
        : (d.accuracy_pct ?? 0) >= 60
        ? colors.amber
        : colors.statusRejected,
  }));

  const scoreBucketItems = analytics.match_score_breakdown.map((b) => ({
    label: `Score ${b.label}`,
    value: b.precision_pct ?? 0,
    maxValue: 100,
    displayValue: b.total > 0 ? `${Math.round(b.precision_pct ?? 0)}% (${b.correct}/${b.total})` : 'No data',
    color: colors.tealDark,
  }));

  const hasAnyVerified =
    analytics.ai_feedback_counts.verified > 0 ||
    analytics.lost_found_feedback_counts.verified > 0;

  const content = (
    <>
      {/* Verified-Only Policy Banner */}
      <View style={styles.infoBanner}>
        <ShieldCheck size={16} color={colors.primary} />
        <Text style={styles.infoBannerText}>
          Accuracy & match precision are computed strictly from{' '}
          <Text style={{ fontWeight: '700' }}>admin-verified</Text> feedback records.
        </Text>
      </View>

      {!hasAnyVerified ? (
        <View style={styles.insufficientBanner}>
          <AlertTriangle size={15} color={colors.amber} />
          <Text style={styles.insufficientText}>
            Insufficient verified data yet. Verify AI or Lost & Found feedback items in the Feedback tab to populate accuracy metrics.
          </Text>
        </View>
      ) : null}

      {/* Top Accuracy Rings Grid */}
      <Text style={styles.sectionTitle}>Verified AI Accuracy Metrics</Text>
      <View style={styles.ringsGrid}>
        <AccuracyRing
          label="Classification Accuracy"
          percentage={analytics.classification_accuracy.percentage}
          correct={analytics.classification_accuracy.correct}
          total={analytics.classification_accuracy.total}
          color={colors.primaryLight}
          lowSample={analytics.classification_accuracy.low_sample}
        />
        <AccuracyRing
          label="Dept Routing Accuracy"
          percentage={analytics.department_routing_accuracy.percentage}
          correct={analytics.department_routing_accuracy.correct}
          total={analytics.department_routing_accuracy.total}
          color={colors.aiBadge}
          lowSample={analytics.department_routing_accuracy.low_sample}
        />
        <AccuracyRing
          label="Severity Accuracy"
          percentage={analytics.severity_accuracy.percentage}
          correct={analytics.severity_accuracy.correct}
          total={analytics.severity_accuracy.total}
          color={colors.amber}
          lowSample={analytics.severity_accuracy.low_sample}
        />
        <AccuracyRing
          label="Match Precision"
          percentage={analytics.match_precision.percentage}
          correct={analytics.match_precision.correct}
          total={analytics.match_precision.total}
          color={colors.tealDark}
          lowSample={analytics.match_precision.low_sample}
        />
      </View>

      {/* Latency & Satisfaction KPI Cards */}
      <View style={styles.kpiRow}>
        <View style={styles.kpiCard}>
          <View style={styles.kpiHeader}>
            <Gauge size={16} color={colors.primary} />
            <Text style={styles.kpiLabel}>Avg Inference Time</Text>
          </View>
          <Text style={styles.kpiValue}>{formatMs(analytics.inference_time.avg_ms)}</Text>
          <Text style={styles.kpiMeta}>
            {analytics.inference_time.sample_count > 0
              ? `${analytics.inference_time.sample_count} measured · Median ${formatMs(
                  analytics.inference_time.median_ms
                )}`
              : 'Insufficient data'}
          </Text>
          {analytics.inference_time.sample_count > 0 ? (
            <Text style={styles.kpiSubMeta}>
              Range: {formatMs(analytics.inference_time.min_ms)} –{' '}
              {formatMs(analytics.inference_time.max_ms)}
            </Text>
          ) : null}
        </View>

        <View style={styles.kpiCard}>
          <View style={styles.kpiHeader}>
            <Star size={16} color={colors.warning} fill={colors.warning} />
            <Text style={styles.kpiLabel}>Student Satisfaction</Text>
          </View>
          <Text style={styles.kpiValue}>
            {analytics.student_satisfaction.avg_rating !== null
              ? `${analytics.student_satisfaction.avg_rating.toFixed(2)} / 5`
              : 'N/A'}
          </Text>
          <Text style={styles.kpiMeta}>
            {analytics.student_satisfaction.response_count > 0
              ? `${analytics.student_satisfaction.response_count} rating${
                  analytics.student_satisfaction.response_count !== 1 ? 's' : ''
                }`
              : 'Insufficient data'}
          </Text>
          {analytics.student_satisfaction.issue_resolved_pct !== null ? (
            <Text style={styles.kpiSubMeta}>
              {analytics.student_satisfaction.issue_resolved_pct}% confirmed resolved
            </Text>
          ) : null}
        </View>
      </View>

      {/* Verification Pipeline Stacked Bars */}
      <View style={styles.chartCard}>
        <View style={styles.chartHeader}>
          <Clock size={16} color={colors.primaryDark} />
          <Text style={styles.chartTitle}>AI Feedback Verification Pipeline</Text>
        </View>
        <StackedDistributionBar
          emptyText="No AI feedback records logged yet."
          segments={[
            { label: 'Verified', count: analytics.ai_feedback_counts.verified, color: colors.statusResolved },
            { label: 'Pending', count: analytics.ai_feedback_counts.pending, color: colors.amber },
            { label: 'Rejected', count: analytics.ai_feedback_counts.rejected, color: colors.statusRejected },
          ]}
        />
        <Text style={styles.pipelineNote}>
          {analytics.ai_feedback_counts.with_student_corrections} student edit(s) captured ·{' '}
          {analytics.ai_feedback_counts.with_admin_corrections} admin authoritative correction(s)
        </Text>
      </View>

      {/* Verified Rating Breakdown */}
      <View style={styles.chartCard}>
        <View style={styles.chartHeader}>
          <BarChart3 size={16} color={colors.aiBadge} />
          <Text style={styles.chartTitle}>AI Feedback Ratings (Verified)</Text>
        </View>
        <StackedDistributionBar
          emptyText="No verified AI feedback ratings yet."
          segments={[
            {
              label: 'Correct',
              count: analytics.rating_distribution_verified.correct,
              color: colors.statusResolved,
            },
            {
              label: 'Partially',
              count: analytics.rating_distribution_verified.partially_correct,
              color: colors.amber,
            },
            {
              label: 'Incorrect',
              count: analytics.rating_distribution_verified.incorrect,
              color: colors.statusRejected,
            },
            {
              label: 'Unrated',
              count: analytics.rating_distribution_verified.unrated,
              color: colors.textTertiary,
            },
          ]}
        />
      </View>

      {/* Department Routing Accuracy */}
      <View style={styles.chartCard}>
        <Text style={styles.chartTitle}>Department Routing Accuracy (Verified)</Text>
        <HorizontalBarChart
          items={deptItems}
          emptyText="Insufficient verified department data yet."
        />
      </View>

      {/* Lost & Found Match Precision by Score Bucket */}
      <View style={styles.chartCard}>
        <Text style={styles.chartTitle}>Lost & Found Precision by Match Score</Text>
        <StackedDistributionBar
          emptyText="No Lost & Found match feedback records yet."
          segments={[
            {
              label: 'Verified',
              count: analytics.lost_found_feedback_counts.verified,
              color: colors.tealDark,
            },
            {
              label: 'Pending',
              count: analytics.lost_found_feedback_counts.pending,
              color: colors.amber,
            },
            {
              label: 'Rejected',
              count: analytics.lost_found_feedback_counts.rejected,
              color: colors.statusRejected,
            },
          ]}
        />
        <View style={{ marginTop: spacing.md }}>
          <HorizontalBarChart
            items={scoreBucketItems}
            emptyText="No verified match feedback in score buckets yet."
          />
        </View>
      </View>

      {/* Resolution Rating Distribution */}
      <View style={styles.chartCard}>
        <Text style={styles.chartTitle}>Resolution Satisfaction Distribution</Text>
        <HorizontalBarChart
          items={
            analytics.student_satisfaction.response_count > 0 ? starItems : []
          }
          emptyText="No student resolution ratings submitted yet."
        />
      </View>

      <Text style={styles.generatedText}>
        Updated {new Date(analytics.generated_at).toLocaleString()}
      </Text>
    </>
  );

  if (embedded) {
    return <View style={styles.scroll}>{content}</View>;
  }

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
      }
    >
      {content}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { padding: spacing.md, paddingBottom: spacing.xxxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.xl },
  loadingText: { fontSize: typography.sizes.sm, color: colors.textSecondary },
  errorTitle: { fontSize: 13, color: colors.error, textAlign: 'center' },
  retryBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radii.md,
    marginTop: spacing.xs,
  },
  retryText: { fontSize: 12, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    backgroundColor: colors.primarySoft,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.sm,
  },
  infoBannerText: { flex: 1, fontSize: 11.5, color: colors.primary, lineHeight: 16 },
  insufficientBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xs + 2,
    backgroundColor: colors.amberBg,
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    marginBottom: spacing.md,
  },
  insufficientText: { flex: 1, fontSize: 11.5, color: '#92400E', lineHeight: 16 },
  sectionTitle: {
    fontSize: typography.sizes.sm + 1,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: spacing.sm,
  },
  ringsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: spacing.sm,
    marginBottom: spacing.md,
  },
  kpiRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 4,
    ...shadows.sm,
  },
  kpiHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  kpiLabel: { fontSize: 11, fontWeight: typography.weights.bold, color: colors.textSecondary, flex: 1 },
  kpiValue: { fontSize: typography.sizes.xl, fontWeight: typography.weights.bold, color: colors.textPrimary },
  kpiMeta: { fontSize: 10.5, color: colors.textSecondary },
  kpiSubMeta: { fontSize: 10, color: colors.textTertiary },
  chartCard: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
    ...shadows.sm,
  },
  chartHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  chartTitle: { fontSize: typography.sizes.sm, fontWeight: typography.weights.bold, color: colors.textPrimary },
  pipelineNote: { fontSize: 11, color: colors.textSecondary, marginTop: 2 },
  generatedText: { fontSize: 10.5, color: colors.textTertiary, textAlign: 'center', marginTop: spacing.xs },
});
