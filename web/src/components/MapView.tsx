import { useEffect, useMemo, type ReactNode } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { Crosshair } from 'lucide-react';
import { Button, cx } from './ui';
import { t } from '../lib/i18n';

export const KIGALI: [number, number] = [-1.9441, 30.0619];
const TILE_URL = import.meta.env.VITE_MAP_TILE_URL ?? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = import.meta.env.VITE_MAP_ATTRIBUTION ?? '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Distinct, colour-blind-friendly palette for groups / routes. */
export const ROUTE_COLORS = ['#0b6bcb', '#e8591a', '#16a34a', '#9333ea', '#d97706', '#0891b2', '#db2777', '#4d7c0f', '#7c3aed', '#b91c1c'];

export interface MapMarker {
  id: string | number;
  lat: number;
  lng: number;
  label?: string | number;
  color?: string;
  tooltip?: ReactNode;
  popup?: ReactNode;
  onClick?: () => void;
  faded?: boolean;
  ring?: boolean;
}

const pinIcon = (color: string, label?: string | number, faded?: boolean, ring?: boolean) =>
  L.divIcon({
    className: '',
    html: `<div class="map-pin" style="background:${color};opacity:${faded ? 0.45 : 1};${ring ? 'box-shadow:0 0 0 4px rgba(232,89,26,.45),0 2px 6px rgba(0,0,0,.3);' : ''}"><span>${label ?? ''}</span></div>`,
    iconSize: [28, 28],
    iconAnchor: [4, 26],
    popupAnchor: [10, -24],
  });
const depotIcon = L.divIcon({
  className: '',
  html: `<div class="map-depot"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/></svg></div>`,
  iconSize: [30, 30],
  iconAnchor: [15, 15],
});
const truckIcon = (stale: boolean) =>
  L.divIcon({
    className: '',
    html: `<div class="map-truck" style="${stale ? 'background:#9ca3af;box-shadow:none' : ''}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 18V6H2v12h2"/><path d="M14 9h4l4 4v5h-2"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/></svg></div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });

function FitBounds({ points, padding = 40, deps }: { points: [number, number][]; padding?: number; deps: string }) {
  const map = useMap();
  useEffect(() => {
    if (!points.length) return;
    if (points.length === 1) map.setView(points[0], 14);
    else map.fitBounds(L.latLngBounds(points), { padding: [padding, padding], maxZoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps]);
  return null;
}

function InvalidateOnResize() {
  const map = useMap();
  useEffect(() => {
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(map.getContainer());
    return () => ro.disconnect();
  }, [map]);
  return null;
}

export interface MapViewProps {
  markers?: MapMarker[];
  depot?: { lat: number; lng: number; name?: string } | null;
  routes?: { id: string | number; points: [number, number][]; color: string; dashed?: boolean }[];
  vehicles?: { id: string | number; lat: number; lng: number; label: string; stale?: boolean; at?: string }[];
  className?: string;
  fitKey?: string;
  children?: ReactNode;
}

export function MapView({ markers = [], depot, routes = [], vehicles = [], className, fitKey, children }: MapViewProps) {
  const pts = useMemo(() => {
    const p: [number, number][] = markers.map((m) => [m.lat, m.lng]);
    if (depot) p.push([depot.lat, depot.lng]);
    vehicles.forEach((v) => p.push([v.lat, v.lng]));
    return p;
  }, [markers, depot, vehicles]);
  const key = fitKey ?? pts.map((p) => p.join(',')).join('|');
  return (
    <div className={cx(!/\babsolute\b/.test(className ?? '') && 'relative', 'z-0 overflow-hidden', className)}>
      <MapContainer center={KIGALI} zoom={12} className="h-full w-full" scrollWheelZoom>
        <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
        <InvalidateOnResize />
        <FitBounds points={pts} deps={key} />
        {routes.map((r) => (
          <Polyline key={r.id} positions={r.points} pathOptions={{ color: r.color, weight: 4, opacity: 0.8, dashArray: r.dashed ? '6 8' : undefined }} />
        ))}
        {depot && (
          <Marker position={[depot.lat, depot.lng]} icon={depotIcon}>
            <Tooltip direction="top" offset={[0, -12]}>
              {depot.name ?? t('Depot')}
            </Tooltip>
          </Marker>
        )}
        {markers.map((m) => (
          <Marker key={m.id} position={[m.lat, m.lng]} icon={pinIcon(m.color ?? '#0b3b5c', m.label, m.faded, m.ring)} eventHandlers={m.onClick ? { click: m.onClick } : undefined}>
            {m.tooltip && <Tooltip direction="top" offset={[10, -22]}>{m.tooltip}</Tooltip>}
            {m.popup && <Popup>{m.popup}</Popup>}
          </Marker>
        ))}
        {vehicles.map((v) => (
          <Marker key={`v-${v.id}`} position={[v.lat, v.lng]} icon={truckIcon(!!v.stale)}>
            <Tooltip direction="top" offset={[0, -12]}>
              {v.label}
              {v.at ? ` · ${t('location shared {when}', { when: v.at })}` : ''}
              {v.stale ? ` (${t('not updated recently')})` : ''}
            </Tooltip>
          </Marker>
        ))}
        {children}
      </MapContainer>
    </div>
  );
}

function ClickToPin({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function Recenter({ value }: { value: { lat: number; lng: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (value) map.setView([value.lat, value.lng], Math.max(map.getZoom(), 15));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng]);
  return null;
}

/** Tap / drag to pin a delivery location. Offers "use my current location" via the browser. */
export function LocationPicker({ value, onChange, className }: { value: { lat: number; lng: number } | null; onChange: (v: { lat: number; lng: number }) => void; className?: string }) {
  const locate = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => onChange({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
      () => alert('We could not read your location. Please tap the map to place the pin.'),
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };
  return (
    <div className={cx('relative z-0 overflow-hidden rounded-lg border border-ink-200', className)}>
      <MapContainer center={value ? [value.lat, value.lng] : KIGALI} zoom={value ? 15 : 12} className="h-full w-full">
        <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} />
        <InvalidateOnResize />
        <ClickToPin onPick={(lat, lng) => onChange({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) })} />
        <Recenter value={value} />
        {value && (
          <Marker
            position={[value.lat, value.lng]}
            draggable
            icon={pinIcon('#e8591a')}
            eventHandlers={{
              dragend: (e) => {
                const ll = (e.target as L.Marker).getLatLng();
                onChange({ lat: Number(ll.lat.toFixed(6)), lng: Number(ll.lng.toFixed(6)) });
              },
            }}
          />
        )}
      </MapContainer>
      <div className="absolute top-2 right-2 z-[500]">
        <Button size="sm" variant="secondary" icon={Crosshair} onClick={locate}>{t('Use my location')}</Button>
      </div>
      {!value && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-[500] mx-auto w-fit rounded-md bg-ink-900/80 px-2.5 py-1 text-xs text-white">{t('Tap the map to drop a pin at the delivery point')}</div>
      )}
    </div>
  );
}
