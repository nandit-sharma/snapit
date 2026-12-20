import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
  RefreshControl,
  Switch,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import {
  CheckCircle2,
  XCircle,
  Sparkles,
  PackageSearch,
  Star,
  Edit3,
  X,
  Clock,
  ThumbsUp,
  ThumbsDown,
  AlertCircle,
} from 'lucide-react-native';
import { feedbackService } from '../services/feedbackService';
import {
  AIFeedback,
  ComplaintSeverity,
  Department,
  LostFoundFeedback,
  ResolutionFeedback,
  VerificationStatus,
} from '../types';
import { EmptyState } from './EmptyState';
import { Button } from './Button';
import { StarRating } from './StarRating';
import { colors, radii, shadows, spacing, typography } from '../theme';

type FeedbackSubTab = 'ai' | 'lost_found' | 'resolution';
type StatusFilter = 'all' | VerificationStatus;

interface AdminFeedbackPanelProps {
  departments: Department[];
  onDataChanged?: () => void;
}

const SEVERITIES: ComplaintSeverity[] = ['low', 'medium', 'high', 'critical'];

function formatShortDate(iso?: string | null) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export const AdminFeedbackPanel: React.FC<AdminFeedbackPanelProps> = ({
  departments,
  onDataChanged,
}) => {
  const [subTab, setSubTab] = useState<FeedbackSubTab>('ai');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  const [aiRows, setAiRows] = useState<AIFeedback[]>([]);
  const [lfRows, setLfRows] = useState<LostFoundFeedback[]>([]);
  const [resRows, setResRows] = useState<ResolutionFeedback[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Authoritative Admin Correction modal state
  const [reviewTarget, setReviewTarget] = useState<AIFeedback | null>(null);
  const [corrIssue, setCorrIssue] = useState('');
  const [corrDeptId, setCorrDeptId] = useState('');
  const [corrSeverity, setCorrSeverity] = useState<ComplaintSeverity>('medium');
  const [corrDescription, setCorrDescription] = useState('');
  const [corrNotes, setCorrNotes] = useState('');
  const [applyToComplaint, setApplyToComplaint] = useState(false);
  const [savingReview, setSavingReview] = useState(false);

  const loadAll = async () => {
    setErrorText(null);
    try {
      const [ai, lf, res] = await Promise.all([
        feedbackService.adminListAIFeedback(),
        feedbackService.adminListLostFoundFeedback(),
        feedbackService.adminListResolutionFeedback(),
      ]);
      setAiRows(ai);
      setLfRows(lf);
      setResRows(res);
    } catch (err: any) {
      setErrorText(err?.message || 'Failed to load feedback records.');
    } finally {
      setLoading(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  };

  const openCorrectionModal = (row: AIFeedback) => {
    const adminCorr = row.admin_correction || {};
    const studentFinal = row.student_correction?.final || {};
    const orig = row.original_prediction || {};

    setCorrIssue(adminCorr.issue_type || studentFinal.issue_type || orig.issue || '');
    setCorrDeptId(
      adminCorr.department_id ||
        studentFinal.department_id ||
        orig.department_id ||
        row.complaint?.department_id ||
        ''
    );
    const sevCandidate = String(
      adminCorr.severity || studentFinal.severity || orig.severity || 'medium'
    ).toLowerCase();
    setCorrSeverity(
      (SEVERITIES.includes(sevCandidate as ComplaintSeverity)
        ? sevCandidate
        : 'medium') as ComplaintSeverity
    );
    setCorrDescription(
      adminCorr.description || studentFinal.description || orig.description || ''
    );
    setCorrNotes(adminCorr.notes || '');
    setApplyToComplaint(false);
    setReviewTarget(row);
  };

  const handleSubmitAIReview = async (decision: 'verified' | 'rejected') => {
    if (!reviewTarget) return;
    setSavingReview(true);
    try {
      const selectedDept = departments.find((d) => d.id === corrDeptId);
      await feedbackService.adminVerifyAIFeedback(reviewTarget.id, {
        decision,
        apply_to_complaint: decision === 'verified' ? applyToComplaint : false,
        admin_correction: {
          issue_type: corrIssue.trim() || undefined,
          department_id: corrDeptId || undefined,
          department_name: selectedDept?.name || undefined,
          severity: corrSeverity,
          description: corrDescription.trim() || undefined,
          notes: corrNotes.trim() || undefined,
        },
      });
      setReviewTarget(null);
      Alert.alert(
        decision === 'verified' ? 'Feedback Verified' : 'Feedback Rejected',
        decision === 'verified'
          ? 'Authoritative review saved and included in verified accuracy analytics.'
          : 'Feedback marked as rejected and excluded from accuracy analytics.'
      );
      await loadAll();
      onDataChanged?.();
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Could not save verification.');
    } finally {
      setSavingReview(false);
    }
  };

  const handleQuickAIVerify = async (row: AIFeedback, decision: 'verified' | 'rejected') => {
    setActionBusyId(row.id);
    try {
      await feedbackService.adminVerifyAIFeedback(row.id, { decision });
      await loadAll();
      onDataChanged?.();
    } catch (err: any) {
      Alert.alert('Review Error', err?.message || 'Could not update feedback status.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleVerifyLF = async (row: LostFoundFeedback, decision: 'verified' | 'rejected') => {
    setActionBusyId(row.id);
    try {
      await feedbackService.adminVerifyLostFoundFeedback(row.id, decision);
      await loadAll();
      onDataChanged?.();
    } catch (err: any) {
      Alert.alert('Verification Error', err?.message || 'Could not verify match feedback.');
    } finally {
      setActionBusyId(null);
    }
  };

  const filteredAi = aiRows.filter(
    (r) => statusFilter === 'all' || r.verification_status === statusFilter
  );
  const filteredLf = lfRows.filter(
    (r) => statusFilter === 'all' || r.verification_status === statusFilter
  );

  const pendingAiCount = aiRows.filter((r) => r.verification_status === 'pending').length;
  const pendingLfCount = lfRows.filter((r) => r.verification_status === 'pending').length;

  const statusBadgeStyle = (status: VerificationStatus) => {
    if (status === 'verified') {
      return { bg: colors.statusResolvedBg, fg: colors.statusResolved };
    }
    if (status === 'rejected') {
      return { bg: colors.statusRejectedBg, fg: colors.statusRejected };
    }
    return { bg: colors.amberBg, fg: colors.amber };
  };

  const ratingChip = (rating?: string | null) => {
    if (rating === 'correct') {
      return {
        label: 'Correct',
        bg: colors.statusResolvedBg,
        fg: colors.statusResolved,
        icon: <ThumbsUp size={11} color={colors.statusResolved} />,
      };
    }
    if (rating === 'partially_correct') {
      return {
        label: 'Partially Correct',
        bg: colors.amberBg,
        fg: colors.amber,
        icon: <AlertCircle size={11} color={colors.amber} />,
      };
    }
    if (rating === 'incorrect') {
      return {
        label: 'Incorrect',
        bg: colors.statusRejectedBg,
        fg: colors.statusRejected,
        icon: <ThumbsDown size={11} color={colors.statusRejected} />,
      };
    }
    return {
      label: 'Auto-logged',
      bg: colors.surfaceAlt,
      fg: colors.textSecondary,
      icon: <Clock size={11} color={colors.textSecondary} />,
    };
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading feedback queue...</Text>
      </View>
    );
  }

  return (
    <ScrollView
      contentContainerStyle={styles.scroll}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
      }
    >
      {errorText ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
          <TouchableOpacity onPress={loadAll} style={styles.retryBtn}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Sub-tabs */}
      <View style={styles.subTabs}>
        <TouchableOpacity
          onPress={() => setSubTab('ai')}
          style={[styles.subTab, subTab === 'ai' && styles.subTabActive]}
        >
          <Sparkles size={13} color={subTab === 'ai' ? colors.aiBadge : colors.textSecondary} />
          <Text style={[styles.subTabText, subTab === 'ai' && { color: colors.aiBadge }]}>
            AI ({pendingAiCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setSubTab('lost_found')}
          style={[styles.subTab, subTab === 'lost_found' && styles.subTabActive]}
        >
          <PackageSearch
            size={13}
            color={subTab === 'lost_found' ? colors.tealDark : colors.textSecondary}
          />
          <Text style={[styles.subTabText, subTab === 'lost_found' && { color: colors.tealDark }]}>
            Matches ({pendingLfCount})
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setSubTab('resolution')}
          style={[styles.subTab, subTab === 'resolution' && styles.subTabActive]}
        >
          <Star size={13} color={subTab === 'resolution' ? colors.warning : colors.textSecondary} />
          <Text style={[styles.subTabText, subTab === 'resolution' && { color: colors.amber }]}>
            Ratings ({resRows.length})
          </Text>
        </TouchableOpacity>
      </View>

      {/* Verification Status Filter (AI & Match tabs) */}
      {subTab !== 'resolution' ? (
        <View style={styles.filterRow}>
          {(['all', 'pending', 'verified', 'rejected'] as StatusFilter[]).map((st) => (
            <TouchableOpacity
              key={st}
              onPress={() => setStatusFilter(st)}
              style={[styles.filterChip, statusFilter === st && styles.filterChipActive]}
            >
              <Text
                style={[styles.filterChipText, statusFilter === st && styles.filterChipTextActive]}
              >
                {st.charAt(0).toUpperCase() + st.slice(1)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {/* AI FEEDBACK QUEUE */}
      {subTab === 'ai' ? (
        filteredAi.length === 0 ? (
          <EmptyState
            title="No AI feedback records"
            description="Student AI reviews and auto-captured corrections will appear here."
          />
        ) : (
          filteredAi.map((row) => {
            const st = statusBadgeStyle(row.verification_status);
            const rc = ratingChip(row.feedback_rating);
            const orig = row.original_prediction || {};
            const corr = row.student_correction;
            const adminCorr = row.admin_correction;
            return (
              <View key={row.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View style={[styles.badge, { backgroundColor: rc.bg }]}>
                    {rc.icon}
                    <Text style={[styles.badgeText, { color: rc.fg }]}>{rc.label}</Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: st.bg }]}>
                    <Text style={[styles.badgeText, { color: st.fg }]}>
                      {row.verification_status.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <Text style={styles.metaText}>
                  {row.student_name || 'Student'} · {formatShortDate(row.created_at)}
                  {row.inference_time_ms != null
                    ? ` · ${(row.inference_time_ms / 1000).toFixed(1)}s`
                    : ''}
                  {row.model_name ? ` · ${row.model_name}` : ''}
                </Text>

                {/* Original AI Prediction Box */}
                <View style={styles.diffBox}>
                  <Text style={styles.diffHeading}>Original AI Prediction</Text>
                  <Text style={styles.diffLine}>
                    <Text style={styles.bold}>Issue:</Text> {orig.issue || '—'}
                  </Text>
                  <Text style={styles.diffLine}>
                    <Text style={styles.bold}>Dept:</Text>{' '}
                    {orig.department_name || orig.category || '—'}
                  </Text>
                  <Text style={styles.diffLine}>
                    <Text style={styles.bold}>Severity:</Text>{' '}
                    {String(orig.severity || '—').toUpperCase()}
                  </Text>
                </View>

                {/* Student Corrections Diff Box */}
                {corr?.edited_fields?.length ? (
                  <View style={[styles.diffBox, styles.studentDiffBox]}>
                    <Text style={[styles.diffHeading, { color: '#92400E' }]}>
                      Student Corrections ({corr.edited_fields.join(', ')})
                    </Text>
                    {Object.entries(corr.changes || {}).map(([field, change]) => (
                      <Text key={field} style={styles.diffLine}>
                        <Text style={styles.bold}>{field.replace('_', ' ')}:</Text>{' '}
                        <Text style={styles.strike}>{String(change.original || '—')}</Text> →{' '}
                        <Text style={{ fontWeight: '700', color: '#92400E' }}>
                          {String(change.corrected || '—')}
                        </Text>
                      </Text>
                    ))}
                  </View>
                ) : null}

                {row.feedback_comment ? (
                  <Text style={styles.commentQuote}>“{row.feedback_comment}”</Text>
                ) : null}

                {/* Authoritative Admin Correction */}
                {adminCorr ? (
                  <View style={[styles.diffBox, styles.adminDiffBox]}>
                    <Text style={[styles.diffHeading, { color: colors.statusResolved }]}>
                      Admin Authoritative Correction
                    </Text>
                    {adminCorr.issue_type ? (
                      <Text style={styles.diffLine}>
                        <Text style={styles.bold}>Issue:</Text> {adminCorr.issue_type}
                      </Text>
                    ) : null}
                    {adminCorr.department_name ? (
                      <Text style={styles.diffLine}>
                        <Text style={styles.bold}>Dept:</Text> {adminCorr.department_name}
                      </Text>
                    ) : null}
                    {adminCorr.severity ? (
                      <Text style={styles.diffLine}>
                        <Text style={styles.bold}>Severity:</Text>{' '}
                        {adminCorr.severity.toUpperCase()}
                      </Text>
                    ) : null}
                    {adminCorr.notes ? (
                      <Text style={styles.diffLine}>
                        <Text style={styles.bold}>Notes:</Text> {adminCorr.notes}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {row.verifier_name ? (
                  <Text style={styles.verifiedByText}>
                    Reviewed by {row.verifier_name} · {formatShortDate(row.verified_at)}
                  </Text>
                ) : null}

                {/* Admin Actions */}
                <View style={styles.actionsRow}>
                  <TouchableOpacity
                    disabled={actionBusyId === row.id}
                    onPress={() => openCorrectionModal(row)}
                    style={[styles.actionBtn, styles.editBtn]}
                  >
                    <Edit3 size={13} color={colors.primary} />
                    <Text style={[styles.actionBtnText, { color: colors.primary }]}>
                      Review & Correct
                    </Text>
                  </TouchableOpacity>

                  {row.verification_status !== 'verified' ? (
                    <TouchableOpacity
                      disabled={actionBusyId === row.id}
                      onPress={() => handleQuickAIVerify(row, 'verified')}
                      style={[styles.actionBtn, styles.verifyBtn]}
                    >
                      <CheckCircle2 size={13} color="#FFFFFF" />
                      <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>Verify</Text>
                    </TouchableOpacity>
                  ) : null}

                  {row.verification_status !== 'rejected' ? (
                    <TouchableOpacity
                      disabled={actionBusyId === row.id}
                      onPress={() => handleQuickAIVerify(row, 'rejected')}
                      style={[styles.actionBtn, styles.rejectBtn]}
                    >
                      <XCircle size={13} color="#FFFFFF" />
                      <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>Reject</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            );
          })
        )
      ) : null}

      {/* LOST & FOUND MATCH FEEDBACK QUEUE */}
      {subTab === 'lost_found' ? (
        filteredLf.length === 0 ? (
          <EmptyState
            title="No match feedback yet"
            description="User feedback on AI Lost & Found match candidates will appear here."
          />
        ) : (
          filteredLf.map((row) => {
            const st = statusBadgeStyle(row.verification_status);
            const scorePct =
              row.original_match_score != null
                ? Math.round(
                    Number(row.original_match_score) <= 1
                      ? Number(row.original_match_score) * 100
                      : Number(row.original_match_score)
                  )
                : null;
            return (
              <View key={row.id} style={styles.card}>
                <View style={styles.cardHeader}>
                  <View
                    style={[
                      styles.badge,
                      {
                        backgroundColor: row.is_correct_match
                          ? colors.statusResolvedBg
                          : colors.statusRejectedBg,
                      },
                    ]}
                  >
                    {row.is_correct_match ? (
                      <ThumbsUp size={11} color={colors.statusResolved} />
                    ) : (
                      <ThumbsDown size={11} color={colors.statusRejected} />
                    )}
                    <Text
                      style={[
                        styles.badgeText,
                        {
                          color: row.is_correct_match
                            ? colors.statusResolved
                            : colors.statusRejected,
                        },
                      ]}
                    >
                      {row.is_correct_match ? 'CORRECT MATCH' : 'INCORRECT MATCH'}
                    </Text>
                  </View>
                  <View style={[styles.badge, { backgroundColor: st.bg }]}>
                    <Text style={[styles.badgeText, { color: st.fg }]}>
                      {row.verification_status.toUpperCase()}
                    </Text>
                  </View>
                </View>

                <Text style={styles.metaText}>
                  {row.student_name || 'Student'} · {formatShortDate(row.created_at)}
                  {scorePct !== null ? ` · Match Score: ${scorePct}%` : ''}
                </Text>

                {row.match ? (
                  <View style={styles.diffBox}>
                    <Text style={styles.diffLine}>
                      <Text style={styles.bold}>Lost:</Text>{' '}
                      {row.match.lost_item?.item_name || '—'}
                    </Text>
                    <Text style={styles.diffLine}>
                      <Text style={styles.bold}>Found:</Text>{' '}
                      {row.match.found_item?.item_name || '—'}
                    </Text>
                    {row.match.match_reason ? (
                      <Text style={styles.diffLine}>
                        <Text style={styles.bold}>AI Reason:</Text> {row.match.match_reason}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {row.feedback_comment ? (
                  <Text style={styles.commentQuote}>“{row.feedback_comment}”</Text>
                ) : null}

                <View style={styles.actionsRow}>
                  {row.verification_status !== 'verified' ? (
                    <TouchableOpacity
                      disabled={actionBusyId === row.id}
                      onPress={() => handleVerifyLF(row, 'verified')}
                      style={[styles.actionBtn, styles.verifyBtn]}
                    >
                      <CheckCircle2 size={13} color="#FFFFFF" />
                      <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>Verify</Text>
                    </TouchableOpacity>
                  ) : null}
                  {row.verification_status !== 'rejected' ? (
                    <TouchableOpacity
                      disabled={actionBusyId === row.id}
                      onPress={() => handleVerifyLF(row, 'rejected')}
                      style={[styles.actionBtn, styles.rejectBtn]}
                    >
                      <XCircle size={13} color="#FFFFFF" />
                      <Text style={[styles.actionBtnText, { color: '#FFFFFF' }]}>Reject</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            );
          })
        )
      ) : null}

      {/* RESOLUTION RATINGS */}
      {subTab === 'resolution' ? (
        resRows.length === 0 ? (
          <EmptyState
            title="No resolution ratings yet"
            description="Student 1–5 star ratings for resolved complaints will appear here."
          />
        ) : (
          resRows.map((row) => (
            <View key={row.id} style={styles.card}>
              <View style={styles.cardHeader}>
                <StarRating value={row.rating} readonly size={18} />
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: row.issue_resolved
                        ? colors.statusResolvedBg
                        : colors.statusRejectedBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      {
                        color: row.issue_resolved
                          ? colors.statusResolved
                          : colors.statusRejected,
                      },
                    ]}
                  >
                    {row.issue_resolved ? 'RESOLVED' : 'NOT RESOLVED'}
                  </Text>
                </View>
              </View>
              <Text style={styles.cardTitle}>
                {row.complaint?.issue_type || 'Campus Complaint'}
              </Text>
              <Text style={styles.metaText}>
                {row.student_name || 'Student'} · {row.complaint?.department_name || '—'} ·{' '}
                {formatShortDate(row.updated_at)}
              </Text>
              {row.comment ? <Text style={styles.commentQuote}>“{row.comment}”</Text> : null}
            </View>
          ))
        )
      ) : null}

      {/* Authoritative Admin Correction Modal */}
      <Modal
        visible={Boolean(reviewTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setReviewTarget(null)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Authoritative AI Review</Text>
              <TouchableOpacity onPress={() => setReviewTarget(null)}>
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.inputLabel}>Authoritative Issue Type</Text>
              <TextInput
                value={corrIssue}
                onChangeText={setCorrIssue}
                placeholder="Issue type"
                style={styles.modalInput}
              />

              <Text style={styles.inputLabel}>Authoritative Department</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: spacing.sm }}
              >
                {departments.map((d) => {
                  const active = d.id === corrDeptId;
                  return (
                    <TouchableOpacity
                      key={d.id}
                      onPress={() => setCorrDeptId(d.id)}
                      style={[styles.deptChip, active && styles.deptChipActive]}
                    >
                      <Text style={[styles.deptChipText, active && { color: '#FFFFFF' }]}>
                        {d.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={styles.inputLabel}>Authoritative Severity</Text>
              <View style={styles.sevRow}>
                {SEVERITIES.map((sev) => {
                  const active = corrSeverity === sev;
                  return (
                    <TouchableOpacity
                      key={sev}
                      onPress={() => setCorrSeverity(sev)}
                      style={[styles.sevChip, active && styles.sevChipActive]}
                    >
                      <Text style={[styles.sevChipText, active && { color: '#FFFFFF' }]}>
                        {sev.toUpperCase()}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.inputLabel}>Authoritative Description</Text>
              <TextInput
                value={corrDescription}
                onChangeText={setCorrDescription}
                placeholder="Corrected description"
                multiline
                textAlignVertical="top"
                style={[styles.modalInput, { minHeight: 72 }]}
              />

              <Text style={styles.inputLabel}>Admin Review Notes (optional)</Text>
              <TextInput
                value={corrNotes}
                onChangeText={setCorrNotes}
                placeholder="Reason for verification or adjustment..."
                multiline
                textAlignVertical="top"
                style={[styles.modalInput, { minHeight: 60 }]}
              />

              <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>
                  Also apply corrections to linked complaint
                </Text>
                <Switch
                  value={applyToComplaint}
                  onValueChange={setApplyToComplaint}
                  trackColor={{ true: colors.primaryLight, false: colors.borderDark }}
                />
              </View>
            </ScrollView>

            <View style={styles.modalActions}>
              <Button
                title="Verify & Save"
                onPress={() => handleSubmitAIReview('verified')}
                loading={savingReview}
                variant="primary"
                style={{ flex: 1, backgroundColor: colors.statusResolved }}
              />
              <Button
                title="Reject"
                onPress={() => handleSubmitAIReview('rejected')}
                disabled={savingReview}
                variant="outline"
                style={{ borderColor: colors.statusRejected }}
              />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { padding: spacing.md, paddingBottom: spacing.xxxl },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  loadingText: { fontSize: typography.sizes.sm, color: colors.textSecondary },
  errorBox: {
    backgroundColor: colors.severityCriticalBg,
    borderRadius: radii.md,
    padding: spacing.md,
    marginBottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  errorText: { flex: 1, fontSize: 12, color: colors.error },
  retryBtn: {
    backgroundColor: colors.error,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.sm,
  },
  retryText: { fontSize: 11, fontWeight: typography.weights.bold, color: '#FFFFFF' },
  subTabs: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: 4,
    marginBottom: spacing.sm,
    gap: 4,
  },
  subTab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    borderRadius: radii.sm,
  },
  subTabActive: { backgroundColor: colors.surface, ...shadows.sm },
  subTabText: { fontSize: 11.5, fontWeight: typography.weights.bold, color: colors.textSecondary },
  filterRow: { flexDirection: 'row', gap: 6, marginBottom: spacing.md },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  filterChipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  filterChipText: { fontSize: 11, fontWeight: typography.weights.semibold, color: colors.textSecondary },
  filterChipTextActive: { color: '#FFFFFF' },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.sm,
    gap: spacing.xs + 2,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { fontSize: 14, fontWeight: typography.weights.bold, color: colors.textPrimary },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
  },
  badgeText: { fontSize: 10, fontWeight: typography.weights.bold },
  metaText: { fontSize: 11, color: colors.textSecondary },
  diffBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radii.md,
    padding: spacing.sm + 2,
    gap: 2,
  },
  studentDiffBox: { backgroundColor: colors.amberBg, borderWidth: 1, borderColor: '#FDE68A' },
  adminDiffBox: { backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#A7F3D0' },
  diffHeading: {
    fontSize: 10.5,
    fontWeight: typography.weights.bold,
    color: colors.textSecondary,
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  diffLine: { fontSize: 12, color: colors.textPrimary, lineHeight: 17 },
  bold: { fontWeight: typography.weights.bold },
  strike: { textDecorationLine: 'line-through', color: colors.textTertiary },
  commentQuote: {
    fontSize: 12,
    fontStyle: 'italic',
    color: colors.textSecondary,
    paddingLeft: spacing.sm,
    borderLeftWidth: 2,
    borderLeftColor: colors.borderDark,
  },
  verifiedByText: { fontSize: 10.5, color: colors.textTertiary },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: radii.md,
  },
  editBtn: { backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: '#BFDBFE' },
  verifyBtn: { backgroundColor: colors.statusResolved },
  rejectBtn: { backgroundColor: colors.statusRejected },
  actionBtnText: { fontSize: 11.5, fontWeight: typography.weights.bold },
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
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  modalTitle: { fontSize: typography.sizes.lg, fontWeight: typography.weights.bold, color: colors.textPrimary },
  inputLabel: {
    fontSize: 12,
    fontWeight: typography.weights.bold,
    color: colors.textPrimary,
    marginBottom: 4,
    marginTop: spacing.xs,
  },
  modalInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    fontSize: 13,
    color: colors.textPrimary,
    marginBottom: spacing.xs,
  },
  deptChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
    marginRight: 6,
  },
  deptChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  deptChipText: { fontSize: 11.5, fontWeight: typography.weights.semibold, color: colors.textPrimary },
  sevRow: { flexDirection: 'row', gap: 6, marginBottom: spacing.xs },
  sevChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 7,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  sevChipActive: { backgroundColor: colors.primaryDark, borderColor: colors.primaryDark },
  sevChipText: { fontSize: 10.5, fontWeight: typography.weights.bold, color: colors.textSecondary },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  switchLabel: { flex: 1, fontSize: 12, color: colors.textSecondary, fontWeight: typography.weights.medium },
  modalActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
});
