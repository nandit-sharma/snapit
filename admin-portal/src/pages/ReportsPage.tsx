import { useCallback, useEffect, useState } from 'react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FileBarChart2, Download, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';
import { apiDownloadCsv, apiFetch } from '../services/api';
import { DepartmentStats } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';
import { formatDateTime } from '../utils/format';

type ReportType = 'complaints' | 'departments' | 'ai_performance';

interface ReportPayload {
  report_type: ReportType;
  title: string;
  generated_at: string;
  summary: Record<string, string | number>;
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

export function ReportsPage() {
  const toast = useToast();
  const [reportType, setReportType] = useState<ReportType>('complaints');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [deptId, setDeptId] = useState('all');
  const [departments, setDepartments] = useState<DepartmentStats[]>([]);

  const [report, setReport] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const buildQuery = useCallback(() => {
    const p = new URLSearchParams({ report_type: reportType });
    if (dateFrom) p.set('date_from', dateFrom);
    if (dateTo) p.set('date_to', dateTo);
    if (deptId !== 'all') p.set('department_id', deptId);
    return p.toString();
  }, [reportType, dateFrom, dateTo, deptId]);

  const load = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const [rep, dRes] = await Promise.all([
        apiFetch<ReportPayload>(`/admin/portal/reports/data?${buildQuery()}`),
        apiFetch<{ departments: DepartmentStats[] }>('/admin/portal/departments'),
      ]);
      setReport(rep);
      setDepartments(dRes.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed generating report');
      throw err;
    } finally {
      setLoading(false);
    }
  }, [buildQuery]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const formatRowCells = (row: Record<string, unknown>): string[] => {
    if (reportType === 'complaints') {
      return [
        String(row.id || '').slice(0, 8),
        String(row.issue_type || ''),
        String(row.department || ''),
        String(row.severity || ''),
        String(row.status || ''),
        String(row.reporter || ''),
        String(row.overdue || ''),
        formatDateTime(String(row.created_at || '')),
      ];
    }
    if (reportType === 'departments') {
      return [
        String(row.name || ''),
        String(row.total_complaints ?? 0),
        String(row.pending ?? 0),
        String(row.in_progress ?? 0),
        String(row.resolved ?? 0),
        String(row.overdue ?? 0),
        `${row.resolution_rate_pct ?? 0}%`,
        row.avg_resolution_hours != null ? `${row.avg_resolution_hours}` : 'N/A',
        row.ai_routing_accuracy_pct != null ? `${row.ai_routing_accuracy_pct}%` : 'Insufficient',
      ];
    }
    return [
      String(row.metric || ''),
      String(row.value || ''),
      String(row.correct ?? ''),
      String(row.sample ?? 0),
      String(row.status || ''),
    ];
  };

  const handleExportCsv = async () => {
    const filename = `snapit_${reportType}_report_${new Date().toISOString().slice(0, 10)}.csv`;
    await apiDownloadCsv(`/admin/portal/reports/export.csv?${buildQuery()}`, filename);
    toast.success('CSV downloaded', filename);
  };

  const handleExportPdf = async () => {
    if (!report) return;
    const doc = new jsPDF({ orientation: reportType === 'ai_performance' ? 'portrait' : 'landscape' });
    doc.setFontSize(16);
    doc.setTextColor(30, 58, 138);
    doc.text(`SnapIT Admin Portal — ${report.title}`, 14, 18);
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated: ${formatDateTime(report.generated_at)}`, 14, 24);

    const summaryText = Object.entries(report.summary)
      .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`)
      .join('   |   ');
    doc.setTextColor(30, 41, 59);
    doc.text(summaryText, 14, 31);

    autoTable(doc, {
      startY: 36,
      head: [report.columns],
      body: report.rows.map(formatRowCells),
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [30, 58, 138], textColor: 255 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    const filename = `snapit_${reportType}_report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(filename);
    toast.success('PDF exported', filename);
  };

  return (
    <div className="space-y-5">
      {/* Selector & Filters */}
      <div className="portal-card p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[
            { id: 'complaints' as ReportType, label: 'Complaint Report', desc: 'Full ticket log, SLA & status', icon: FileText },
            { id: 'departments' as ReportType, label: 'Department Report', desc: 'Workload, overdue & resolution', icon: FileBarChart2 },
            { id: 'ai_performance' as ReportType, label: 'AI Performance Report', desc: 'Verified accuracy & latency', icon: Download },
          ].map((opt) => {
            const Icon = opt.icon;
            const active = reportType === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => setReportType(opt.id)}
                className={`p-4 rounded-2xl border text-left transition-all ${
                  active
                    ? 'border-brand-500 bg-brand-50/70 dark:bg-brand-950/50 shadow-sm'
                    : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                  <Icon className={`w-4 h-4 ${active ? 'text-brand-600 dark:text-sky-400' : 'text-slate-400'}`} />
                  {opt.label}
                </div>
                <p className="text-xs text-slate-500 mt-1">{opt.desc}</p>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500">From Date</label>
              <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="portal-input py-2" />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-500">To Date</label>
              <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="portal-input py-2" />
            </div>
            {reportType !== 'ai_performance' && (
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-500">Department</label>
                <select value={deptId} onChange={(e) => setDeptId(e.target.value)} className="portal-select block">
                  <option value="all">All Departments</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
            )}
            <ActionButton
              variant="secondary"
              size="sm"
              icon={<RefreshCw className="w-3.5 h-3.5" />}
              loadingText="Generating…"
              onClick={load}
            >
              Generate
            </ActionButton>
          </div>

          <div className="flex items-center gap-2.5">
            <ActionButton
              variant="secondary"
              size="sm"
              icon={<FileSpreadsheet className="w-4 h-4 text-emerald-600" />}
              loadingText="Exporting CSV…"
              successText="CSV Ready!"
              onClick={handleExportCsv}
              disabled={!report}
            >
              Export CSV
            </ActionButton>
            <ActionButton
              size="sm"
              icon={<Download className="w-4 h-4" />}
              loadingText="Building PDF…"
              successText="PDF Ready!"
              onClick={handleExportPdf}
              disabled={!report}
            >
              Export PDF
            </ActionButton>
          </div>
        </div>
      </div>

      {/* Preview */}
      {loading && !report ? (
        <LoadingState label="Generating report preview…" />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : report ? (
        <div className="portal-card overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">{report.title}</h2>
              <p className="text-xs text-slate-500">
                Generated {formatDateTime(report.generated_at)} · {report.rows.length} row(s)
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {Object.entries(report.summary).map(([k, v]) => (
                <span
                  key={k}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 capitalize"
                >
                  {k.replace(/_/g, ' ')}: <strong>{v}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500 border-b border-slate-200/80 dark:border-slate-800">
                  {report.columns.map((c) => (
                    <th key={c} className="py-3 px-4 whitespace-nowrap">{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={report.columns.length} className="py-10 text-center text-slate-500">
                      No records matched your report filters.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, i) => (
                    <tr key={i} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/40">
                      {formatRowCells(row).map((cell, ci) => (
                        <td key={ci} className="py-3 px-4 whitespace-nowrap text-slate-700 dark:text-slate-200">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
