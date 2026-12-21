import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Sparkles,
  RefreshCw,
  Star,
  ArrowRight,
  Image as ImageIcon,
} from 'lucide-react';
import { apiFetch } from '../services/api';
import {
  AIFeedbackRow,
  ComplaintSeverity,
  DepartmentStats,
  ResolutionFeedbackRow,
} from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { SeverityBadge, VerificationBadge } from '../components/ui/Badges';
import { Modal } from '../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatDateTime, formatMs } from '../utils/format';

export function FeedbackPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'ai' | 'resolution'>('ai');
  const [statusFilter, setStatusFilter] = useState('all');
  const [ratingFilter, setRatingFilter] = useState('all');

  const [aiRows, setAiRows] = useState<AIFeedbackRow[]>([]);
  const [resRows, setResRows] = useState<ResolutionFeedbackRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Review Modal
  const [selected, setSelected] = useState<AIFeedbackRow | null>(null);
  const [adminIssue, setAdminIssue] = useState('');
  const [adminDeptId, setAdminDeptId] = useState('');
  const [adminSeverity, setAdminSeverity] = useState<ComplaintSeverity>('medium');
  const [adminNotes, setAdminNotes] = useState('');
  const [applyToComplaint, setApplyToComplaint] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [aiRes, rRes, dRes] = await Promise.all([
        apiFetch<{ feedback: AIFeedbackRow[] }>(
          `/admin/feedback/ai?verification_status=${statusFilter}&rating=${ratingFilter}`
        ),
        apiFetch<{ feedback: ResolutionFeedbackRow[] }>('/admin/feedback/resolution'),
        apiFetch<{ departments: DepartmentStats[] }>('/admin/portal/departments'),
      ]);
      setAiRows(aiRes.feedback);
      setResRows(rRes.feedback);
      setDepartments(dRes.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading feedback records');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [statusFilter, ratingFilter]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const openReview = (row: AIFeedbackRow) => {
    setSelected(row);
    const scFinal = row.student_correction?.final;
    const orig = row.original_prediction;
    setAdminIssue(
      String(row.admin_correction?.issue_type || scFinal?.issue_type || orig.issue || '')
    );
    setAdminDeptId(
      String(row.admin_correction?.department_id || scFinal?.department_id || orig.department_id || '')
    );
    const sev = (row.admin_correction?.severity || scFinal?.severity || orig.severity || 'medium') as ComplaintSeverity;
    setAdminSeverity(['low', 'medium', 'high', 'critical'].includes(sev) ? sev : 'medium');
    setAdminNotes(row.admin_correction?.notes || '');
    setApplyToComplaint(false);
  };

  const submitDecision = async (decision: 'verified' | 'rejected') => {
    if (!selected) return;
    const payload: Record<string, unknown> = {
      decision,
      apply_to_complaint: decision === 'verified' ? applyToComplaint : false,
    };
    if (decision === 'verified') {
      payload.admin_correction = {
        issue_type: adminIssue.trim() || undefined,
        department_id: adminDeptId || undefined,
        severity: adminSeverity,
        notes: adminNotes.trim() || undefined,
      };
    }
    await apiFetch(`/admin/feedback/ai/${selected.id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    toast.success(
      decision === 'verified' ? 'Feedback verified!' : 'Feedback rejected',
      decision === 'verified'
        ? 'Included in verified AI accuracy analytics.'
        : 'Excluded from accuracy calculations.'
    );
    setSelected(null);
    await load();
  };

  if (loading && aiRows.length === 0 && resRows.length === 0) {
    return <LoadingState label="Loading HITL feedback queues…" />;
  }
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-surface-darkCard p-1">
          <button
            onClick={() => setTab('ai')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'ai' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            AI Prediction Feedback ({aiRows.length})
          </button>
          <button
            onClick={() => setTab('resolution')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'resolution' ? 'bg-brand-600 text-white shadow-sm' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Resolution Ratings ({resRows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === 'ai' && (
            <>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="portal-select"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending Review</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
              </select>
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                className="portal-select"
              >
                <option value="all">All Ratings</option>
                <option value="correct">Correct</option>
                <option value="partially_correct">Partially Correct</option>
                <option value="incorrect">Incorrect</option>
              </select>
            </>
          )}
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Syncing…"
            onClick={load}
          >
            Refresh
          </ActionButton>
        </div>
      </div>

      {tab === 'ai' ? (
        aiRows.length === 0 ? (
          <EmptyState
            icon={<Sparkles className="w-6 h-6" />}
            title="No AI feedback entries match"
            description="Human-in-the-loop feedback submitted with campus complaints will appear here for administrator verification."
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {aiRows.map((row) => {
              const orig = row.original_prediction || {};
              const editedFields = row.student_correction?.edited_fields || [];
              return (
                <div key={row.id} className="portal-card p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    {row.complaint?.image_url ? (
                      <img
                        src={row.complaint.image_url}
                        alt={row.complaint.issue_type}
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                        <ImageIcon className="w-5 h-5" />
                      </div>
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {row.complaint?.issue_type || orig.issue || 'Complaint'}
                        </h3>
                        <VerificationBadge status={row.verification_status} />
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        By {row.student_name || 'Student'} · {formatDateTime(row.created_at)}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 capitalize">
                          Rating: {(row.feedback_rating || 'unrated').replace('_', ' ')}
                        </span>
                        {row.inference_time_ms != null && (
                          <span className="font-mono text-violet-600 dark:text-violet-400">
                            {formatMs(row.inference_time_ms)}
                          </span>
                        )}
                        {editedFields.length > 0 && (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">
                            {editedFields.length} field(s) edited
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Prediction Summary */}
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 dark:bg-slate-900/50 border border-slate-200/70 dark:border-slate-800 p-3 text-xs">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">AI Issue</p>
                      <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">{orig.issue || '—'}</p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">AI Dept</p>
                      <p className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {orig.department_name || orig.category || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">AI Severity</p>
                      <div className="mt-0.5">
                        <SeverityBadge severity={orig.severity} />
                      </div>
                    </div>
                  </div>

                  {/* Student correction diff preview */}
                  {row.student_correction?.changes && Object.keys(row.student_correction.changes).length > 0 && (
                    <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900 p-3 space-y-1.5 text-xs">
                      <p className="font-bold text-amber-800 dark:text-amber-300 text-[11px] uppercase tracking-wider">
                        Student Corrections
                      </p>
                      {Object.entries(row.student_correction.changes).map(([field, diff]) => (
                        <div key={field} className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold capitalize text-slate-700 dark:text-slate-200">
                            {field.replace('_', ' ')}:
                          </span>
                          <span className="line-through text-rose-600 dark:text-rose-400">
                            {String(diff.original || '—')}
                          </span>
                          <ArrowRight className="w-3 h-3 text-slate-400" />
                          <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                            {String(diff.corrected || '—')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {row.feedback_comment && (
                    <p className="text-xs italic text-slate-600 dark:text-slate-300">“{row.feedback_comment}”</p>
                  )}

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-[11px] text-slate-400">
                      {row.verifier_name ? `Reviewed by ${row.verifier_name}` : 'Awaiting admin review'}
                    </span>
                    <ActionButton size="sm" variant="secondary" burstOnClick={false} onClick={() => openReview(row)}>
                      {row.verification_status === 'pending' ? 'Review & Verify' : 'View / Re-verify'}
                    </ActionButton>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : resRows.length === 0 ? (
        <EmptyState
          icon={<Star className="w-6 h-6" />}
          title="No resolution ratings yet"
          description="Student satisfaction feedback submitted after complaint resolution will appear here."
        />
      ) : (
        <div className="portal-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Complaint</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Rating</th>
                  <th className="py-3 px-4">Resolved?</th>
                  <th className="py-3 px-4">Comment</th>
                  <th className="py-3 px-4">Submitted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {resRows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-slate-900 dark:text-white">
                        {r.complaint?.issue_type || 'Complaint'}
                      </p>
                      <p className="text-xs text-slate-500">{r.complaint?.department_name}</p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {r.student_name || r.student_email || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-0.5 text-amber-500">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className={`w-4 h-4 ${i < r.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-700'}`}
                          />
                        ))}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                          r.issue_resolved
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {r.issue_resolved ? 'Yes' : 'No'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 max-w-xs truncate">
                      {r.comment || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 whitespace-nowrap">
                      {formatDateTime(r.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Verify / Reject Modal */}
      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        size="xl"
        title="Verify AI Feedback"
        subtitle="Confirm authoritative ground-truth labels for verified AI accuracy analytics"
      >
        {selected && (
          <div className="space-y-5">
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs bg-slate-50/70 dark:bg-slate-900/40">
                <p className="font-bold uppercase tracking-wider text-slate-500">Original AI Prediction</p>
                <p><strong>Issue:</strong> {selected.original_prediction?.issue || '—'}</p>
                <p><strong>Department:</strong> {selected.original_prediction?.department_name || selected.original_prediction?.category || '—'}</p>
                <p><strong>Severity:</strong> {selected.original_prediction?.severity || '—'}</p>
                <p><strong>Model:</strong> {selected.model_name || '—'}</p>
                <p><strong>Inference:</strong> {formatMs(selected.inference_time_ms)}</p>
              </div>
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 p-4 space-y-2 text-xs bg-amber-50/60 dark:bg-amber-950/20">
                <p className="font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">Student Correction / Final</p>
                {selected.student_correction?.final ? (
                  <>
                    <p><strong>Issue:</strong> {String(selected.student_correction.final.issue_type || '—')}</p>
                    <p><strong>Department:</strong> {String(selected.student_correction.final.department_name || '—')}</p>
                    <p><strong>Severity:</strong> {String(selected.student_correction.final.severity || '—')}</p>
                  </>
                ) : (
                  <p className="text-slate-500 italic">No edits were made by the student.</p>
                )}
                <p><strong>Rating:</strong> {(selected.feedback_rating || 'unrated').replace('_', ' ')}</p>
                {selected.feedback_comment && <p className="italic">“{selected.feedback_comment}”</p>}
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-brand-200 dark:border-brand-900 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-brand-700 dark:text-sky-400">
                Authoritative Admin Correction
              </p>
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Issue Type</label>
                  <input value={adminIssue} onChange={(e) => setAdminIssue(e.target.value)} className="portal-input" />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Department</label>
                  <select value={adminDeptId} onChange={(e) => setAdminDeptId(e.target.value)} className="portal-select w-full">
                    <option value="">Keep original</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Severity</label>
                  <select
                    value={adminSeverity}
                    onChange={(e) => setAdminSeverity(e.target.value as ComplaintSeverity)}
                    className="portal-select w-full"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>
              <textarea
                rows={2}
                value={adminNotes}
                onChange={(e) => setAdminNotes(e.target.value)}
                placeholder="Optional admin verification notes…"
                className="portal-input text-xs"
              />
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyToComplaint}
                  onChange={(e) => setApplyToComplaint(e.target.checked)}
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                />
                Also apply this correction directly to the linked complaint record
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2.5">
              <ActionButton
                variant="danger"
                icon={<XCircle className="w-4 h-4" />}
                loadingText="Rejecting…"
                successText="Rejected"
                onClick={() => submitDecision('rejected')}
              >
                Reject Feedback
              </ActionButton>
              <ActionButton
                variant="success"
                icon={<CheckCircle2 className="w-4 h-4" />}
                loadingText="Verifying…"
                successText="Verified!"
                onClick={() => submitDecision('verified')}
              >
                Verify Ground Truth
              </ActionButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
