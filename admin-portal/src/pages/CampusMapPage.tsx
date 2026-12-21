import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import { RefreshCw, Flame, Layers, MapPin, AlertCircle, Building2 } from 'lucide-react';
import { apiFetch } from '../services/api';
import { MapData } from '../types';
import { ActionButton } from '../components/ui/ActionButton';
import { SeverityBadge } from '../components/ui/Badges';
import { ErrorState, LoadingState } from '../components/ui/StateViews';
import { severityHex, statusLabel } from '../utils/format';

export function CampusMapPage() {
  const navigate = useNavigate();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const [data, setData] = useState<MapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] = useState('all');
  const [showHotspots, setShowHotspots] = useState(true);
  const [showBlocks, setShowBlocks] = useState(true);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<MapData>('/admin/portal/map');
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading campus map data');
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  // Initialize Leaflet map once container exists
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      zoomControl: true,
      scrollWheelZoom: true,
    }).setView([32.7123, 74.8639], 16);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 20,
    }).addTo(map);

    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, [loading]);

  // Re-render markers, hotspots & block polygons whenever data or filters change
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group || !data) return;

    group.clearLayers();
    const boundsPoints: L.LatLngExpression[] = [];

    // 1. Campus Block GeoJSON boundaries
    if (showBlocks && data.blocks.length > 0) {
      data.blocks.forEach((b) => {
        if (b.boundary_geojson) {
          try {
            const poly = L.geoJSON(b.boundary_geojson as unknown as GeoJSON.GeoJsonObject, {
              style: {
                color: '#1d4ed8',
                weight: 2,
                fillColor: '#3b82f6',
                fillOpacity: 0.12,
              },
            }).bindTooltip(`${b.name} (${b.code})`, { sticky: true });
            poly.addTo(group);
            const pb = poly.getBounds();
            if (pb.isValid()) {
              boundsPoints.push(pb.getNorthEast(), pb.getSouthWest());
            }
          } catch {
            // Skip malformed GeoJSON
          }
        }
      });
    }

    // 2. Complaint markers & hotspot circles
    const filteredMarkers =
      severityFilter === 'all'
        ? data.markers
        : data.markers.filter((m) => m.severity === severityFilter);

    if (showHotspots) {
      filteredMarkers.forEach((m) => {
        const radius =
          m.severity === 'critical' ? 65 : m.severity === 'high' ? 48 : m.severity === 'medium' ? 35 : 24;
        L.circle([m.latitude, m.longitude], {
          radius,
          color: 'transparent',
          fillColor: severityHex(m.severity),
          fillOpacity: 0.16,
          interactive: false,
        }).addTo(group);
      });
    }

    filteredMarkers.forEach((m) => {
      const color = severityHex(m.severity);
      const isCrit = m.severity === 'critical';
      const icon = L.divIcon({
        className: 'snapit-map-pin',
        html: `<div style="position:relative;width:${isCrit ? 22 : 18}px;height:${isCrit ? 22 : 18}px;display:flex;align-items:center;justify-content:center;">
          ${isCrit ? `<span style="position:absolute;inset:-6px;border-radius:9999px;background:${color};opacity:0.35;animation:pulse-ring 1.6s ease-out infinite;"></span>` : ''}
          <span style="width:100%;height:100%;border-radius:9999px;background:${color};border:2.5px solid #fff;box-shadow:0 3px 10px rgba(0,0,0,0.35);display:block;"></span>
        </div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      const marker = L.marker([m.latitude, m.longitude], { icon });
      const popupHtml = `
        <div style="min-width:210px;font-family:'Plus Jakarta Sans',sans-serif;">
          ${m.image_url ? `<img src="${m.image_url}" style="width:100%;height:100px;object-fit:cover;border-radius:8px;margin-bottom:8px;" />` : ''}
          <div style="font-weight:700;font-size:13px;margin-bottom:4px;">${escapeHtml(m.issue_type)}</div>
          <div style="font-size:11px;opacity:0.8;margin-bottom:4px;">${escapeHtml(m.department_name)} · ${escapeHtml(statusLabel(m.status))}</div>
          <div style="font-size:11px;font-weight:600;color:${color};text-transform:uppercase;margin-bottom:6px;">${escapeHtml(m.severity)}${m.is_overdue ? ' · OVERDUE' : ''}</div>
          ${m.location_label ? `<div style="font-size:11px;margin-bottom:6px;">📍 ${escapeHtml(m.location_label)}</div>` : ''}
          <button data-complaint-id="${m.id}" style="width:100%;padding:6px 10px;border-radius:8px;background:#1d4ed8;color:#fff;border:none;font-size:11px;font-weight:600;cursor:pointer;">Inspect Complaint →</button>
        </div>
      `;
      marker.bindPopup(popupHtml);
      marker.on('popupopen', (e) => {
        const el = e.popup.getElement();
        const btn = el?.querySelector<HTMLButtonElement>('[data-complaint-id]');
        if (btn) {
          btn.onclick = () => navigate(`/complaints?selected=${m.id}`);
        }
      });
      marker.addTo(group);
      boundsPoints.push([m.latitude, m.longitude]);
    });

    if (boundsPoints.length > 0) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [45, 45], maxZoom: 18 });
    } else if (data.center) {
      map.setView([data.center.lat, data.center.lng], 16);
    }
  }, [data, severityFilter, showHotspots, showBlocks, navigate]);

  if (loading && !data) return <LoadingState label="Plotting live campus coordinates…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="space-y-5">
      {/* Controls bar */}
      <div className="portal-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {['all', 'critical', 'high', 'medium', 'low'].map((sev) => (
            <button
              key={sev}
              onClick={() => setSeverityFilter(sev)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all capitalize ${
                severityFilter === sev
                  ? 'bg-brand-600 text-white border-brand-600'
                  : 'bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              {sev === 'all' ? 'All Severities' : sev}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowHotspots((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
              showHotspots
                ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Flame className="w-3.5 h-3.5" /> Hotspots
          </button>
          <button
            onClick={() => setShowBlocks((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
              showBlocks
                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700'
            }`}
          >
            <Layers className="w-3.5 h-3.5" /> Block Boundaries
          </button>
          <ActionButton
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="w-3.5 h-3.5" />}
            loadingText="Updating…"
            successText="Live"
            onClick={load}
          >
            Refresh
          </ActionButton>
        </div>
      </div>

      {/* Main Map + Sidebar */}
      <div className="grid grid-cols-1 xl:grid-cols-4 gap-5">
        <div className="portal-card overflow-hidden xl:col-span-3 relative">
          <div ref={mapContainerRef} className="w-full h-[540px]" />
          {data.geolocated_count === 0 && (
            <div className="absolute inset-0 bg-slate-950/40 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
              <div className="portal-card p-6 max-w-sm text-center space-y-2 pointer-events-auto">
                <MapPin className="w-7 h-7 text-brand-500 mx-auto" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">No geolocated complaints yet</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real coordinates will appear automatically once complaints include GPS data or linked campus locations.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Summary Sidebar */}
        <div className="space-y-4">
          <div className="portal-card p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Map Coverage</h3>
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-3">
                <p className="text-xl font-bold font-display text-brand-600 dark:text-sky-400">
                  {data.geolocated_count}
                </p>
                <p className="text-[11px] text-slate-500">Plotted Pins</p>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-3">
                <p className="text-xl font-bold font-display text-slate-700 dark:text-slate-200">
                  {data.missing_coordinates_count}
                </p>
                <p className="text-[11px] text-slate-500">Missing GPS</p>
              </div>
            </div>
            {data.missing_coordinates_count > 0 && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                {data.missing_coordinates_count} complaint(s) have no GPS coordinates or linked location coordinates.
              </p>
            )}
          </div>

          <div className="portal-card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-brand-500" />
                Block-Wise Issues
              </h3>
              <button
                onClick={() => navigate('/locations')}
                className="text-[11px] font-semibold text-brand-600 dark:text-sky-400 hover:underline"
              >
                Manage
              </button>
            </div>
            <div className="space-y-2.5 max-h-[300px] overflow-y-auto pr-1">
              {data.block_issue_summary.map((b) => (
                <div
                  key={b.label}
                  className="rounded-xl border border-slate-200/70 dark:border-slate-800 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {b.label}
                    </span>
                    <span className="font-bold tabular-nums text-slate-900 dark:text-white">
                      {b.total}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{b.open} open</span>
                    <span>·</span>
                    <span className="text-emerald-600 dark:text-emerald-400">{b.resolved} resolved</span>
                    {b.critical > 0 && (
                      <>
                        <span>·</span>
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">{b.critical} critical</span>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="portal-card p-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Severity Legend</h3>
            <div className="flex flex-wrap gap-1.5">
              <SeverityBadge severity="critical" />
              <SeverityBadge severity="high" />
              <SeverityBadge severity="medium" />
              <SeverityBadge severity="low" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
