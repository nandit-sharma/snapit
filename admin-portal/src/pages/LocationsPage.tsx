import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Building2,
  Plus,
  QrCode,
  Trash2,
  Pencil,
  Download,
  MapPin,
  AlertTriangle,
  Search,
  Printer,
} from 'lucide-react';
import { apiFetch } from '../services/api';
import { CampusBlock, DepartmentStats, LocationItem } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { Modal } from '../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../components/ui/StateViews';
import { useToast } from '../context/ToastContext';

interface LocationsResponse {
  locations: LocationItem[];
  blocks: CampusBlock[];
  blocks_table_available: boolean;
  extended_location_columns_available: boolean;
  migration_required_for_blocks: boolean;
}

export function LocationsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<'locations' | 'blocks'>('locations');
  const [data, setData] = useState<LocationsResponse | null>(null);
  const [departments, setDepartments] = useState<DepartmentStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Location modal state
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState<LocationItem | null>(null);
  const [locForm, setLocForm] = useState({
    building: '',
    floor: '',
    room: '',
    latitude: '',
    longitude: '',
    description: '',
    department_id: '',
    block_id: '',
    location_type: 'room' as 'block' | 'floor' | 'room' | 'zone',
    qr_code_slug: '',
  });

  // Block modal state
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [editingBlock, setEditingBlock] = useState<CampusBlock | null>(null);
  const [blockForm, setBlockForm] = useState({
    name: '',
    code: '',
    description: '',
    default_department_id: '',
    center_lat: '',
    center_lng: '',
    boundary_geojson: '',
  });

  // QR modal state
  const [qrTarget, setQrTarget] = useState<LocationItem | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [qrPayloadText, setQrPayloadText] = useState('');

  const load = useCallback(async () => {
    setError(null);
    try {
      const [locRes, deptRes] = await Promise.all([
        apiFetch<LocationsResponse>('/admin/portal/locations'),
        apiFetch<{ departments: DepartmentStats[] }>('/admin/portal/departments'),
      ]);
      setData(locRes);
      setDepartments(deptRes.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading campus locations');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  const openNewLocation = () => {
    setEditingLoc(null);
    setLocForm({
      building: '',
      floor: '',
      room: '',
      latitude: '',
      longitude: '',
      description: '',
      department_id: '',
      block_id: '',
      location_type: 'room',
      qr_code_slug: '',
    });
    setLocModalOpen(true);
  };

  const openEditLocation = (l: LocationItem) => {
    setEditingLoc(l);
    setLocForm({
      building: l.building || '',
      floor: l.floor || '',
      room: l.room || '',
      latitude: l.latitude != null ? String(l.latitude) : '',
      longitude: l.longitude != null ? String(l.longitude) : '',
      description: l.description || '',
      department_id: l.department_id || '',
      block_id: l.block_id || '',
      location_type: l.location_type || 'room',
      qr_code_slug: l.qr_code_slug || '',
    });
    setLocModalOpen(true);
  };

  const saveLocation = async () => {
    if (!locForm.building.trim()) {
      toast.warning('Building / Block name is required');
      throw new Error('Validation error');
    }
    const payload = {
      building: locForm.building.trim(),
      floor: locForm.floor.trim() || null,
      room: locForm.room.trim() || null,
      latitude: locForm.latitude ? Number(locForm.latitude) : null,
      longitude: locForm.longitude ? Number(locForm.longitude) : null,
      description: locForm.description.trim() || null,
      department_id: locForm.department_id || null,
      block_id: locForm.block_id || null,
      location_type: locForm.location_type,
      qr_code_slug:
        locForm.qr_code_slug.trim() ||
        `snapit-${locForm.building}-${locForm.floor || 'g'}-${locForm.room || 'zone'}`
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-'),
    };
    const res = editingLoc
      ? await apiFetch<{ notice?: string }>(`/admin/portal/locations/${editingLoc.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        })
      : await apiFetch<{ notice?: string }>('/admin/portal/locations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    if (res.notice) {
      toast.info('Core location saved', res.notice);
    } else {
      toast.success(editingLoc ? 'Location updated' : 'Location created');
    }
    setLocModalOpen(false);
    await load();
  };

  const deleteLocation = async (id: string) => {
    if (!window.confirm('Delete this campus location? Existing complaints linked to it will remain intact.')) return;
    await apiFetch(`/admin/portal/locations/${id}`, { method: 'DELETE' });
    toast.success('Location deleted');
    await load();
  };

  const openQrModal = async (l: LocationItem) => {
    const slug = l.qr_code_slug || `loc:${l.id}`;
    const qrPayload = JSON.stringify({
      type: 'snapit_location',
      location_id: l.id,
      slug,
      building: l.building,
      floor: l.floor || undefined,
      room: l.room || undefined,
      lat: l.latitude ?? undefined,
      lng: l.longitude ?? undefined,
    });
    const url = await QRCode.toDataURL(qrPayload, {
      width: 340,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    });
    setQrTarget(l);
    setQrDataUrl(url);
    setQrPayloadText(qrPayload);
  };

  const downloadQrPng = () => {
    if (!qrDataUrl || !qrTarget) return;
    const a = document.createElement('a');
    a.href = qrDataUrl;
    const safeName = `${qrTarget.building}_${qrTarget.floor || ''}_${qrTarget.room || 'qr'}`
      .replace(/[^a-zA-Z0-9_-]+/g, '_');
    a.download = `snapit_qr_${safeName}.png`;
    a.click();
  };

  const openNewBlock = () => {
    setEditingBlock(null);
    setBlockForm({
      name: '',
      code: '',
      description: '',
      default_department_id: '',
      center_lat: '',
      center_lng: '',
      boundary_geojson: '',
    });
    setBlockModalOpen(true);
  };

  const openEditBlock = (b: CampusBlock) => {
    setEditingBlock(b);
    setBlockForm({
      name: b.name,
      code: b.code,
      description: b.description || '',
      default_department_id: b.default_department_id || '',
      center_lat: b.center_lat != null ? String(b.center_lat) : '',
      center_lng: b.center_lng != null ? String(b.center_lng) : '',
      boundary_geojson: b.boundary_geojson ? JSON.stringify(b.boundary_geojson, null, 2) : '',
    });
    setBlockModalOpen(true);
  };

  const saveBlock = async () => {
    if (!blockForm.name.trim() || !blockForm.code.trim()) {
      toast.warning('Block name and code are required');
      throw new Error('Validation error');
    }
    let parsedGeo: Record<string, unknown> | null = null;
    if (blockForm.boundary_geojson.trim()) {
      try {
        parsedGeo = JSON.parse(blockForm.boundary_geojson);
      } catch {
        toast.error('Invalid GeoJSON', 'Provide valid JSON Polygon geometry for boundaries.');
        throw new Error('Invalid GeoJSON');
      }
    }
    const payload = {
      name: blockForm.name.trim(),
      code: blockForm.code.trim().toUpperCase(),
      description: blockForm.description.trim() || null,
      default_department_id: blockForm.default_department_id || null,
      center_lat: blockForm.center_lat ? Number(blockForm.center_lat) : null,
      center_lng: blockForm.center_lng ? Number(blockForm.center_lng) : null,
      boundary_geojson: parsedGeo,
    };
    if (editingBlock) {
      await apiFetch(`/admin/portal/blocks/${editingBlock.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      toast.success('Block updated');
    } else {
      await apiFetch('/admin/portal/blocks', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast.success('Block created');
    }
    setBlockModalOpen(false);
    await load();
  };

  const deleteBlock = async (id: string) => {
    if (!window.confirm('Delete this campus block?')) return;
    await apiFetch(`/admin/portal/blocks/${id}`, { method: 'DELETE' });
    toast.success('Block deleted');
    await load();
  };

  if (loading && !data) return <LoadingState label="Loading campus locations & blocks…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const q = search.trim().toLowerCase();
  const filteredLocations = data.locations.filter(
    (l) =>
      !q ||
      (l.building || '').toLowerCase().includes(q) ||
      (l.floor || '').toLowerCase().includes(q) ||
      (l.room || '').toLowerCase().includes(q) ||
      (l.department_name || '').toLowerCase().includes(q)
  );

  return (
    <div className="space-y-5">
      {/* Migration notice if optional table missing */}
      {data.migration_required_for_blocks && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/40 p-4 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Optional SQL migration recommended for full campus block boundaries</p>
            <p className="opacity-90 mt-0.5">
              Core building, floor, room, coordinate, and QR code management work immediately on the existing{' '}
              <code>locations</code> table. Run{' '}
              <code>backend/migrations/001_admin_portal_schema.sql</code> in Supabase SQL Editor to persist GeoJSON
              block boundaries, default department mappings, and QR slugs.
            </p>
          </div>
        </div>
      )}

      {/* Tabs + Action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-surface-darkCard p-1">
          <button
            onClick={() => setTab('locations')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'locations'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Floors &amp; Rooms ({data.locations.length})
          </button>
          <button
            onClick={() => setTab('blocks')}
            className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
              tab === 'blocks'
                ? 'bg-brand-600 text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            Blocks &amp; Boundaries ({data.blocks.length})
          </button>
        </div>

        <div className="flex items-center gap-2.5">
          {tab === 'locations' ? (
            <ActionButton
              size="sm"
              icon={<Plus className="w-4 h-4" />}
              onClick={openNewLocation}
              burstOnClick={false}
            >
              Add Location
            </ActionButton>
          ) : (
            <ActionButton
              size="sm"
              icon={<Plus className="w-4 h-4" />}
              onClick={openNewBlock}
              burstOnClick={false}
              disabled={!data.blocks_table_available}
            >
              Add Campus Block
            </ActionButton>
          )}
        </div>
      </div>

      {tab === 'locations' ? (
        <>
          <div className="portal-card p-3.5">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search buildings, floors, rooms, departments…"
                className="portal-input pl-10"
              />
            </div>
          </div>

          {filteredLocations.length === 0 ? (
            <EmptyState
              icon={<Building2 className="w-6 h-6" />}
              title="No campus locations configured yet"
              description="Add real buildings, floors, and rooms from your campus to map issues accurately and generate printable room-specific QR codes."
              action={
                <ActionButton icon={<Plus className="w-4 h-4" />} onClick={openNewLocation}>
                  Create First Location
                </ActionButton>
              }
            />
          ) : (
            <div className="portal-card overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">Building / Block</th>
                      <th className="py-3 px-4">Floor</th>
                      <th className="py-3 px-4">Room / Zone</th>
                      <th className="py-3 px-4">Mapped Dept</th>
                      <th className="py-3 px-4">Coordinates</th>
                      <th className="py-3 px-4">Issues</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                    {filteredLocations.map((l) => (
                      <tr key={l.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{l.building}</td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{l.floor || '—'}</td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{l.room || '—'}</td>
                        <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {l.department_name || '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-500">
                          {l.latitude != null && l.longitude != null ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-sky-500" />
                              {l.latitude.toFixed(5)}, {l.longitude.toFixed(5)}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                          {l.complaint_count || 0}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => openQrModal(l)}
                              title="Generate QR Code"
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-brand-600 dark:text-sky-400 hover:bg-brand-50 dark:hover:bg-slate-800 transition"
                            >
                              <QrCode className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => openEditLocation(l)}
                              title="Edit"
                              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => deleteLocation(l.id)}
                              title="Delete"
                              className="p-2 rounded-lg border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      ) : !data.blocks_table_available ? (
        <EmptyState
          icon={<AlertTriangle className="w-6 h-6 text-amber-500" />}
          title="campus_blocks table not migrated yet"
          description="Execute backend/migrations/001_admin_portal_schema.sql in your Supabase SQL Editor to enable persistent campus block boundaries and department mappings."
        />
      ) : data.blocks.length === 0 ? (
        <EmptyState
          icon={<Building2 className="w-6 h-6" />}
          title="No campus blocks registered"
          description="Create blocks with codes, default maintenance departments, and optional GeoJSON polygon boundaries for the Campus Map."
          action={
            <ActionButton icon={<Plus className="w-4 h-4" />} onClick={openNewBlock}>
              Add Campus Block
            </ActionButton>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.blocks.map((b) => (
            <div key={b.id} className="portal-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="px-2 py-0.5 rounded-md bg-brand-50 dark:bg-brand-950/60 text-brand-700 dark:text-sky-300 text-[10px] font-bold uppercase">
                    {b.code}
                  </span>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mt-1.5">{b.name}</h3>
                </div>
                <div className="flex gap-1">
                  <button
                    onClick={() => openEditBlock(b)}
                    className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => deleteBlock(b.id)}
                    className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-500"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {b.description && <p className="text-xs text-slate-500 dark:text-slate-400">{b.description}</p>}
              <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">
                  Dept: <strong className="text-slate-700 dark:text-slate-200">{b.default_department_name || 'Unassigned'}</strong>
                </span>
                <span className="font-semibold text-brand-600 dark:text-sky-400">
                  {b.location_count || 0} rooms
                </span>
              </div>
              <p className="text-[11px] font-mono text-slate-400">
                Boundary: {b.boundary_geojson ? 'GeoJSON Polygon configured' : 'Not set'}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Location Create/Edit Modal */}
      <Modal
        open={locModalOpen}
        onClose={() => setLocModalOpen(false)}
        title={editingLoc ? 'Edit Campus Location' : 'Add Campus Location'}
        subtitle="Configure building, floor, room, GPS coordinates, and department routing"
      >
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Building / Block *</label>
              <input
                value={locForm.building}
                onChange={(e) => setLocForm({ ...locForm, building: e.target.value })}
                placeholder="e.g., Block A"
                className="portal-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Floor</label>
              <input
                value={locForm.floor}
                onChange={(e) => setLocForm({ ...locForm, floor: e.target.value })}
                placeholder="e.g., 2nd Floor"
                className="portal-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Room / Area</label>
              <input
                value={locForm.room}
                onChange={(e) => setLocForm({ ...locForm, room: e.target.value })}
                placeholder="e.g., Lab 204"
                className="portal-input"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Latitude</label>
              <input
                type="number"
                step="any"
                value={locForm.latitude}
                onChange={(e) => setLocForm({ ...locForm, latitude: e.target.value })}
                placeholder="32.7123"
                className="portal-input font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Longitude</label>
              <input
                type="number"
                step="any"
                value={locForm.longitude}
                onChange={(e) => setLocForm({ ...locForm, longitude: e.target.value })}
                placeholder="74.8639"
                className="portal-input font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Default Department</label>
              <select
                value={locForm.department_id}
                onChange={(e) => setLocForm({ ...locForm, department_id: e.target.value })}
                className="portal-select w-full"
              >
                <option value="">None / Auto-route via AI</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Location Type</label>
              <select
                value={locForm.location_type}
                onChange={(e) =>
                  setLocForm({ ...locForm, location_type: e.target.value as 'block' | 'floor' | 'room' | 'zone' })
                }
                className="portal-select w-full"
              >
                <option value="room">Room</option>
                <option value="floor">Floor</option>
                <option value="block">Block / Building</option>
                <option value="zone">Outdoor Zone</option>
              </select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Description / Landmark</label>
            <textarea
              rows={2}
              value={locForm.description}
              onChange={(e) => setLocForm({ ...locForm, description: e.target.value })}
              placeholder="Optional notes for maintenance teams"
              className="portal-input"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <ActionButton variant="secondary" burstOnClick={false} onClick={() => setLocModalOpen(false)}>
              Cancel
            </ActionButton>
            <ActionButton loadingText="Saving location…" successText="Saved!" onClick={saveLocation}>
              {editingLoc ? 'Save Changes' : 'Create Location'}
            </ActionButton>
          </div>
        </div>
      </Modal>

      {/* Block Modal */}
      <Modal
        open={blockModalOpen}
        onClose={() => setBlockModalOpen(false)}
        title={editingBlock ? 'Edit Campus Block' : 'Add Campus Block'}
        subtitle="Define block code, department ownership, and GeoJSON polygon boundaries"
      >
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2 space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Block Name *</label>
              <input
                value={blockForm.name}
                onChange={(e) => setBlockForm({ ...blockForm, name: e.target.value })}
                placeholder="e.g., Academic Block A"
                className="portal-input"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Code *</label>
              <input
                value={blockForm.code}
                onChange={(e) => setBlockForm({ ...blockForm, code: e.target.value })}
                placeholder="BLK-A"
                className="portal-input uppercase"
              />
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">Default Department</label>
            <select
              value={blockForm.default_department_id}
              onChange={(e) => setBlockForm({ ...blockForm, default_department_id: e.target.value })}
              className="portal-select w-full"
            >
              <option value="">None</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              Boundary GeoJSON (optional Polygon)
            </label>
            <textarea
              rows={4}
              value={blockForm.boundary_geojson}
              onChange={(e) => setBlockForm({ ...blockForm, boundary_geojson: e.target.value })}
              placeholder='{"type":"Polygon","coordinates":[[[74.863,32.712],[74.864,32.712],[74.864,32.713],[74.863,32.713],[74.863,32.712]]]}'
              className="portal-input font-mono text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <ActionButton variant="secondary" burstOnClick={false} onClick={() => setBlockModalOpen(false)}>
              Cancel
            </ActionButton>
            <ActionButton loadingText="Saving block…" successText="Saved!" onClick={saveBlock}>
              {editingBlock ? 'Update Block' : 'Create Block'}
            </ActionButton>
          </div>
        </div>
      </Modal>

      {/* QR Code Modal */}
      <Modal
        open={Boolean(qrTarget)}
        onClose={() => setQrTarget(null)}
        size="md"
        title="Room-Specific QR Code"
        subtitle={
          qrTarget
            ? [qrTarget.building, qrTarget.floor, qrTarget.room].filter(Boolean).join(' · ')
            : ''
        }
      >
        {qrTarget && (
          <div className="flex flex-col items-center text-center gap-4">
            <div className="p-4 rounded-2xl bg-white border-2 border-slate-200 shadow-sm">
              {qrDataUrl && <img src={qrDataUrl} alt="Location QR Code" className="w-60 h-60" />}
              <p className="text-sm font-bold text-slate-900 mt-2">{qrTarget.building}</p>
              <p className="text-xs text-slate-600">
                {[qrTarget.floor, qrTarget.room].filter(Boolean).join(' · ') || 'General Area'}
              </p>
            </div>
            <pre className="w-full text-left text-[10px] font-mono bg-slate-100 dark:bg-slate-900 rounded-xl p-3 overflow-x-auto text-slate-600 dark:text-slate-300">
              {qrPayloadText}
            </pre>
            <div className="flex items-center gap-2.5">
              <ActionButton
                variant="secondary"
                icon={<Printer className="w-4 h-4" />}
                onClick={() => window.print()}
                burstOnClick={false}
              >
                Print Label
              </ActionButton>
              <ActionButton icon={<Download className="w-4 h-4" />} onClick={downloadQrPng}>
                Download PNG
              </ActionButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
