import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Search,
  RefreshCw,
  Image as ImageIcon,
  MapPin,
  Sparkles,
  Upload,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ExternalLink,
  History,
  User,
} from 'lucide-react';
import { apiFetch } from '../services/api';
import {
  AIFeedbackRow,
  Complaint,
  ComplaintHistoryItem,
  ComplaintSeverity,
  ComplaintStatus,
  DepartmentStats,
} from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { SeverityBadge, StatusBadge } from '../components/ui/Badges';
import { Modal } from '../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatDateTime, formatHours, formatMs, statusLabel } from '../utils/format';

const STATUS_OPTIONS: ComplaintStatus[] = [
  'submitted',
  'under_review',
  'assigned',
  'in_progress',
  'resolved',
  'rejected',
];

const SEVERITY_OPTIONS: ComplaintSeverity[] = ['low', 'medium', 'high', 'critical'];

interface DetailPayload {
  complaint: Complaint;
  history: ComplaintHistoryItem[];
  ai_feedback: AIFeedbackRow | null;
  resolution_feedback: { rating: number; issue_resolved: boolean; comment?: string; created_at: string } | null;
}

export function ComplaintsPage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [departments, setDepartments] = useState<DepartmentStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'all');
  const [severityFilter, setSeverityFilter] = useState(searchParams.get('severity') || 'all');
  const [deptFilter, setDeptFilter] = useState(searchParams.get('department') || 'all');
  const [overdueOnly, setOverdueOnly] = useState(searchParams.get('overdue') === 'true');

  // Selected Complaint Detail Modal
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('selected'));
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Edit Form inside modal
  const [editStatus, setEditStatus] = useState<ComplaintStatus>('submitted');
  const [statusComment, setStatusComment] = useState('');
  const [editSeverity, setEditSeverity] = useState<ComplaintSeverity>('medium');
  const [editDeptId, setEditDeptId] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [evidenceNote, setEvidenceNote] = useState('');
  const [markResolvedOnEvidence, setMarkResolvedOnEvidence] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadList = useCallback(async () => {
    setError(null);
    const params = new URLSearchParams();
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (severityFilter !== 'all') params.set('severity', severityFilter);
    if (deptFilter !== 'all') params.set('department_id', deptFilter);
    if (overdueOnly) params.set('overdue_only', 'true');
    if (search.trim()) params.set('search', search.trim());

    try {
      const [cRes, dRes] = await Promise.all([
        apiFetch<{ complaints: Complaint[] }>(`/admin/portal/complaints?${params.toString()}`),
        apiFetch<{ departments: DepartmentStats[] }>('/admin/portal/departments'),
      ]);
      setComplaints(cRes.complaints);
      setDepartments(dRes.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading complaints');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [statusFilter, severityFilter, deptFilter, overdueOnly, search]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadList().catch(() => {});
    }, 180);
    return () => window.clearTimeout(t);
  }, [loadList]);

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await apiFetch<DetailPayload>(`/admin/portal/complaints/${id}`);
      setDetail(res);
      setEditStatus(res.complaint.status);
      setEditSeverity(res.complaint.severity);
      setEditDeptId(res.complaint.department_id);
      setStatusComment('');
      setEvidenceFile(null);
      setEvidenceNote('');
    } catch (err) {
      toast.error('Could not load complaint details', err instanceof Error ? err.message : undefined);
    } finally {
      setDetailLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (selectedId) {
      loadDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, loadDetail]);

  const closeModal = () => {
    setSelectedId(null);
    const next = new URLSearchParams(searchParams);
    next.delete('selected');
    setSearchParams(next, { replace: true });
  };

  const handleUpdateStatus = async () => {
    if (!detail) return;
    await apiFetch(`/admin/complaints/${detail.complaint.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: editStatus,
        comment: statusComment.trim() || null,
      }),
    });
    toast.success('Status updated', `Moved to ${statusLabel(editStatus)}`);
    await Promise.all([loadDetail(detail.complaint.id), loadList()]);
  };

  const handleUpdatePriority = async () => {
    if (!detail) return;
    await apiFetch(`/admin/complaints/${detail.complaint.id}/priority`, {
      method: 'PATCH',
      body: JSON.stringify({ severity: editSeverity }),
    });
    toast.success('Severity updated', `Priority set to ${editSeverity}`);
    await Promise.all([loadDetail(detail.complaint.id), loadList()]);
  };

  const handleUpdateDepartment = async () => {
    if (!detail) return;
    await apiFetch(`/admin/complaints/${detail.complaint.id}/department`, {
      method: 'PATCH',
      body: JSON.stringify({ department_id: editDeptId }),
    });
    const dName = departments.find((d) => d.id === editDeptId)?.name || 'department';
    toast.success('Department reassigned', `Routed to ${dName}`);
    await Promise.all([loadDetail(detail.complaint.id), loadList()]);
  };

  const handleUploadEvidence = async () => {
    if (!detail || !evidenceFile) {
      toast.warning('Select a proof photograph first');
      throw new Error('No file selected');
    }
    const fd = new FormData();
    fd.append('file', evidenceFile);
    fd.append('note', evidenceNote);
    fd.append('mark_resolved', String(markResolvedOnEvidence));
    await apiFetch(`/admin/portal/complaints/${detail.complaint.id}/evidence`, {
      method: 'POST',
      body: fd,
    });
    toast.success('Resolution evidence uploaded', 'Saved to Supabase Storage & audit trail');
    setEvidenceFile(null);
    setEvidenceNote('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    await Promise.all([loadDetail(detail.complaint.id), loadList()]);
  };

  const overdueCount = useMemo(() => complaints.filter((c) => c.is_overdue).length, [complaints]);

  return (
    <div className="space-y-5">
      {/* Filter Toolbar */}
      <div className="portal-card p-4 flex flex-col lg:flex-row lg:items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search issue, description, reporter, department, room…"
            className="portal-input pl-10"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="portal-select">
            <option value="all">All Statuses</option>
            <option value="pending">Pending (Open)</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{statusLabel(s)}</option>
            ))}
          </select>

          <select value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="portal-select">
            <option value="all">All Severities</option>
            {SEVERITY_OPTIONS.map((s) => (
              <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
            ))}
          </select>

          <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="portal-select max-w-[200px]">
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>

          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer select-none">
            <input
              type="checkbox"
              checked={overdueOnly}
              onChange={(e) => setOverdueOnly(e.target.checked)}
              className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
            />
            Overdue only
          </label>

          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Syncing…"
            successText="Fresh"
            onClick={loadList}
          >
            Refresh
          </ActionButton>
        </div>
      </div>

      {/* Results summary strip */}
      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
        <span>
          Showing <strong className="text-slate-900 dark:text-white">{complaints.length}</strong> complaints
          {overdueCount > 0 && (
            <span className="ml-2 text-rose-600 dark:text-rose-400 font-semibold">
              · {overdueCount} overdue SLA
            </span>
          )}
        </span>
      </div>

      {/* Table */}
      {loading && complaints.length === 0 ? (
        <LoadingState label="Loading campus complaints…" />
      ) : error ? (
        <ErrorState message={error} onRetry={loadList} />
      ) : complaints.length === 0 ? (
        <EmptyState
          title="No matching complaints"
          description="Try clearing your search or status filters to view more campus issues."
          action={
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => {
                setSearch('');
                setStatusFilter('all');
                setSeverityFilter('all');
                setDeptFilter('all');
                setOverdueOnly(false);
              }}
            >
              Reset filters
            </ActionButton>
          }
        />
      ) : (
        <div className="portal-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-3.5 px-4">Complaint</th>
                  <th className="py-3.5 px-4">Department</th>
                  <th className="py-3.5 px-4">Severity</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Location</th>
                  <th className="py-3.5 px-4">Reporter</th>
                  <th className="py-3.5 px-4">Reported</th>
                  <th className="py-3.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {complaints.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => setSelectedId(c.id)}
                    className="group cursor-pointer hover:bg-brand-50/40 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-3 min-w-[230px]">
                        {c.image_url ? (
                          <img
                            src={c.image_url}
                            alt={c.issue_type}
                            className="w-11 h-11 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-400 shrink-0">
                            <ImageIcon className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="font-semibold text-slate-900 dark:text-white truncate max-w-[210px]">
                              {c.issue_type}
                            </p>
                            {c.is_overdue && (
                              <span title="SLA overdue" className="text-rose-500 shrink-0">
                                <AlertTriangle className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                            {c.description}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {c.department_name}
                    </td>
                    <td className="py-3.5 px-4">
                      <SeverityBadge severity={c.severity} />
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusBadge status={c.status} />
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {c.location_label ? (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-brand-500" />
                          {c.location_label}
                        </span>
                      ) : c.latitude != null && c.longitude != null ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          <MapPin className="w-3.5 h-3.5 text-sky-500" />
                          {c.latitude.toFixed(4)}, {c.longitude.toFixed(4)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {c.userName || c.userEmail || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      <div>{formatDateTime(c.created_at)}</div>
                      {c.hours_open != null && c.status !== 'resolved' && c.status !== 'rejected' && (
                        <div className={`text-[11px] font-medium ${c.is_overdue ? 'text-rose-500' : 'text-slate-400'}`}>
                          {formatHours(c.hours_open)} open
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        burstOnClick={false}
                        onClick={() => setSelectedId(c.id)}
                      >
                        Inspect
                      </ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      <Modal
        open={Boolean(selectedId)}
        onClose={closeModal}
        size="2xl"
        title={detail?.complaint.issue_type || 'Complaint Details'}
        subtitle={detail ? `ID: ${detail.complaint.id}` : 'Loading…'}
      >
        {detailLoading || !detail ? (
          <LoadingState label="Fetching complaint record, AI predictions & audit trail…" />
        ) : (
          <div className="space-y-6">
            {/* Top grid: Photo + Key Info */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 aspect-video">
                  {detail.complaint.image_url ? (
                    <img
                      src={detail.complaint.image_url}
                      alt={detail.complaint.issue_type}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="flex items-center justify-center h-full text-slate-400">
                      No image attached
                    </div>
                  )}
                  {detail.complaint.image_url && (
                    <a
                      href={detail.complaint.image_url}
                      target="_blank"
                      rel="noreferrer"
                      className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-950/75 text-white backdrop-blur-md hover:bg-slate-950"
                    >
                      Open full photo <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {/* Location card */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-900/40 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
                    <MapPin className="w-4 h-4 text-brand-600 dark:text-sky-400" />
                    Location Details
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {detail.complaint.location_label || 'No structured room/building linked yet'}
                  </p>
                  {detail.complaint.latitude != null && detail.complaint.longitude != null && (
                    <p className="font-mono text-[11px] text-slate-500">
                      GPS: {detail.complaint.latitude.toFixed(6)}, {detail.complaint.longitude.toFixed(6)}
                    </p>
                  )}
                </div>

                {/* Reporter & SLA */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-900/40 text-xs space-y-1.5">
                  <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-100">
                    <User className="w-4 h-4 text-slate-500" />
                    Reporter &amp; SLA
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    {detail.complaint.userName || 'Unknown'} ({detail.complaint.userEmail || '—'})
                  </p>
                  <p className="text-slate-500">
                    Created {formatDateTime(detail.complaint.created_at)} · SLA target {detail.complaint.sla_hours}h
                    {detail.complaint.is_overdue && (
                      <span className="ml-2 text-rose-600 dark:text-rose-400 font-bold">OVERDUE</span>
                    )}
                  </p>
                </div>
              </div>

              {/* Right Column: Description + AI Prediction + Controls */}
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={detail.complaint.status} />
                  <SeverityBadge severity={detail.complaint.severity} />
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                    {detail.complaint.department_name}
                  </span>
                </div>

                <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                  {detail.complaint.description}
                </p>

                {/* AI Prediction Panel */}
                {detail.complaint.ai_analysis && (
                  <div className="rounded-2xl border border-violet-200 dark:border-violet-800/70 bg-violet-50/60 dark:bg-violet-950/30 p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-violet-700 dark:text-violet-300">
                        <Sparkles className="w-4 h-4" /> AI Vision Prediction
                      </span>
                      {detail.complaint.inference_time_ms != null && (
                        <span className="text-[11px] font-mono text-violet-600 dark:text-violet-400">
                          {formatMs(detail.complaint.inference_time_ms)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-slate-500">Issue: </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {detail.complaint.ai_analysis.issue || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Category: </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {detail.complaint.ai_analysis.category || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Severity: </span>
                        <span className="font-semibold capitalize text-slate-800 dark:text-slate-100">
                          {detail.complaint.ai_analysis.severity || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Confidence: </span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {detail.complaint.ai_analysis.confidence != null
                            ? `${Math.round(Number(detail.complaint.ai_analysis.confidence) * (Number(detail.complaint.ai_analysis.confidence) <= 1 ? 100 : 1))}%`
                            : '—'}
                        </span>
                      </div>
                    </div>
                    {detail.complaint.ai_analysis.agent_decisions?.routing_reason && (
                      <p className="text-[11px] text-violet-800/80 dark:text-violet-200/80 border-t border-violet-200/60 dark:border-violet-800/50 pt-2">
                        {detail.complaint.ai_analysis.agent_decisions.routing_reason}
                      </p>
                    )}
                    {detail.complaint.model_name && (
                      <p className="text-[10px] font-mono text-violet-500">
                        Model: {detail.complaint.model_name}
                      </p>
                    )}
                  </div>
                )}

                {/* Department reallocation */}
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Department Allocation
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={editDeptId}
                      onChange={(e) => setEditDeptId(e.target.value)}
                      className="portal-select flex-1"
                    >
                      {departments.map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                    <ActionButton
                      size="sm"
                      variant="secondary"
                      loadingText="Routing…"
                      successText="Routed"
                      onClick={handleUpdateDepartment}
                    >
                      Reassign
                    </ActionButton>
                  </div>
                </div>

                {/* Severity modification */}
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Severity Modification
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={editSeverity}
                      onChange={(e) => setEditSeverity(e.target.value as ComplaintSeverity)}
                      className="portal-select flex-1"
                    >
                      {SEVERITY_OPTIONS.map((s) => (
                        <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
                      ))}
                    </select>
                    <ActionButton
                      size="sm"
                      variant="secondary"
                      loadingText="Saving…"
                      successText="Updated"
                      onClick={handleUpdatePriority}
                    >
                      Save Priority
                    </ActionButton>
                  </div>
                </div>

                {/* Status Update */}
                <div className="space-y-2 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                    Update Status
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ComplaintStatus)}
                    className="portal-select w-full"
                  >
                    {STATUS_OPTIONS.map((s) => (
                      <option key={s} value={s}>{statusLabel(s)}</option>
                    ))}
                  </select>
                  <textarea
                    rows={2}
                    value={statusComment}
                    onChange={(e) => setStatusComment(e.target.value)}
                    placeholder="Add audit note or resolution comment…"
                    className="portal-input text-xs"
                  />
                  <ActionButton
                    fullWidth
                    size="sm"
                    loadingText="Updating status…"
                    successText="Status saved!"
                    onClick={handleUpdateStatus}
                  >
                    Apply Status Update
                  </ActionButton>
                </div>
              </div>
            </div>

            {/* Resolution Evidence */}
            <div className="rounded-2xl border border-emerald-200/80 dark:border-emerald-900/70 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                Resolution Evidence
              </div>
              {detail.complaint.resolution_evidence_url && (
                <div className="flex flex-col sm:flex-row gap-3 items-start rounded-xl bg-white dark:bg-slate-900/70 border border-emerald-200 dark:border-emerald-900 p-3">
                  <img
                    src={detail.complaint.resolution_evidence_url}
                    alt="Resolution evidence"
                    className="w-28 h-20 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
                  />
                  <div className="text-xs space-y-1 flex-1">
                    <p className="font-semibold text-slate-800 dark:text-slate-100">Uploaded proof photograph</p>
                    {detail.complaint.resolution_evidence_note && (
                      <p className="text-slate-600 dark:text-slate-300">{detail.complaint.resolution_evidence_note}</p>
                    )}
                    <a
                      href={detail.complaint.resolution_evidence_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold hover:underline"
                    >
                      View full image <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-3 items-end">
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Upload completion photo (JPEG/PNG/WebP)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                    className="portal-input text-xs py-2"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Evidence note
                  </label>
                  <input
                    value={evidenceNote}
                    onChange={(e) => setEvidenceNote(e.target.value)}
                    placeholder="e.g., Replaced faulty breaker & tested"
                    className="portal-input text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={markResolvedOnEvidence}
                    onChange={(e) => setMarkResolvedOnEvidence(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Automatically mark complaint as Resolved
                </label>
                <ActionButton
                  variant="success"
                  size="sm"
                  icon={<Upload className="w-3.5 h-3.5" />}
                  loadingText="Uploading proof…"
                  successText="Evidence saved!"
                  onClick={handleUploadEvidence}
                >
                  Upload Evidence
                </ActionButton>
              </div>
            </div>

            {/* Complaint History Timeline */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                <History className="w-4 h-4 text-brand-600 dark:text-sky-400" />
                Audit History ({detail.history.length})
              </div>
              {detail.history.length === 0 ? (
                <p className="text-xs text-slate-500 italic">No status changes recorded yet.</p>
              ) : (
                <div className="relative pl-5 space-y-3 before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-px before:bg-slate-200 dark:before:bg-slate-800">
                  {detail.history.map((h) => (
                    <div key={h.id} className="relative">
                      <span className="absolute -left-[20px] top-1.5 w-3.5 h-3.5 rounded-full bg-brand-600 dark:bg-sky-500 ring-4 ring-white dark:ring-surface-darkCard" />
                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 bg-slate-50/60 dark:bg-slate-900/40 text-xs space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <StatusBadge status={h.new_status || h.status} />
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {h.actor_name || 'System'}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" /> {formatDateTime(h.created_at)}
                          </span>
                        </div>
                        {h.comment && (
                          <p className="text-slate-600 dark:text-slate-300 break-words">{h.comment}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
