"use client";

import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import { Loader2, MapPinOff, RefreshCw, SearchX, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  PROSPECT_STATUSES,
  STATUS_LABEL,
  buildProspectMapQuery,
  fetchProspectMap,
  type ProspectFilters,
  type ProspectMapResponse,
} from "@/lib/admin/prospects-client";
import { MAP_STATUS_COLOR, buildMapPopup, mapSummary } from "./prospect-map-popup";
import { btnSecondary } from "./prospect-styles";

/** Cadrage mémorisé : filtres pour lesquels il a été établi, centre et zoom. */
export type ProspectMapViewport = { query: string; center: [number, number]; zoom: number };

const MOROCCO: { center: [number, number]; zoom: number } = { center: [31.8, -7.1], zoom: 5 };
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/**
 * Coutures entre tuiles sous html { zoom: 0.8 } :
 * - zoom 1,25 annule celui de la page sur le conteneur Leaflet (tuiles à leur taille réelle ; le parent fixe la hauteur) ;
 * - le conteneur pouvant tomber sur une fraction de pixel, les tuiles se chevauchent d'un pixel, sans le mélange
 *   additif de Leaflet qui éclaircirait le recouvrement.
 */
const MAP_CONTAINER =
  "h-full w-full bg-slate-100 !font-sans [zoom:1.25] [&_img.leaflet-tile]:!h-[257px] [&_img.leaflet-tile]:!w-[257px] [&_img.leaflet-tile]:!mix-blend-normal";
const ATTRIBUTION =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';

type MapHandle = { L: typeof Leaflet; map: Leaflet.Map; layer: Leaflet.LayerGroup };
type Loaded = { query: string; response: ProspectMapResponse };

const nf = new Intl.NumberFormat("fr-FR");

function Overlay({ children }: { children: ReactNode }) {
  // Au-dessus des couches Leaflet (z-index ≤ 1000), à l'intérieur du contexte d'empilement isolé.
  return (
    <div className="pointer-events-none absolute inset-0 z-[1100] flex items-center justify-center p-4">
      <div className="pointer-events-auto flex max-w-sm flex-col items-center gap-3 rounded-2xl bg-white/95 p-4 text-center text-sm text-slate-700 shadow-lg ring-1 ring-slate-200">
        {children}
      </div>
    </div>
  );
}

/**
 * Carte de tous les prospects correspondant aux filtres (Leaflet, tuiles OpenStreetMap).
 * Leaflet n'est chargé que dans le navigateur ; les points sont dessinés sur canvas et ne sont donc pas
 * atteignables au clavier : la vue Liste reste l'équivalent accessible.
 */
export function ProspectsMap({
  filters,
  reloadKey,
  viewportRef,
  onReset,
}: {
  filters: ProspectFilters;
  /** Change après un ajout ou un import : recharge les points sans recadrer. */
  reloadKey: number;
  viewportRef: MutableRefObject<ProspectMapViewport | null>;
  onReset: () => void;
}) {
  const query = buildProspectMapQuery(filters);
  const containerRef = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<MapHandle | null>(null);
  const [mapError, setMapError] = useState(false);
  const [mapAttempt, setMapAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  /** Filtres du dernier cadrage : on ne recadre que lorsqu'ils changent. */
  const fittedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let map: Leaflet.Map | null = null;
    let observer: ResizeObserver | null = null;
    setMapError(false);
    import("leaflet")
      .then((module) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        const L = (module as unknown as { default?: typeof Leaflet }).default ?? module;
        const saved = viewportRef.current;
        const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        map = L.map(container, {
          preferCanvas: true,
          zoomControl: false,
          zoomAnimation: animate,
          fadeAnimation: animate,
          markerZoomAnimation: animate,
        });
        map.setView(saved?.center ?? MOROCCO.center, saved?.zoom ?? MOROCCO.zoom, { animate: false });
        fittedRef.current = saved?.query ?? null;
        L.control.zoom({ zoomInTitle: "Zoom avant", zoomOutTitle: "Zoom arrière" }).addTo(map);
        L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
        map.on("popupopen", (event) => {
          event.popup.getElement()?.querySelector(".leaflet-popup-close-button")?.setAttribute("aria-label", "Fermer");
        });
        // La largeur change aussi sans redimensionner la fenêtre (barre latérale repliée).
        const instance = map;
        observer = new ResizeObserver(() => instance.invalidateSize());
        observer.observe(container);
        setHandle({ L, map, layer: L.layerGroup().addTo(map) });
      })
      .catch(() => {
        if (!cancelled) setMapError(true);
      });
    return () => {
      cancelled = true;
      observer?.disconnect();
      if (map && fittedRef.current !== null) {
        const center = map.getCenter();
        viewportRef.current = { query: fittedRef.current, center: [center.lat, center.lng], zoom: map.getZoom() };
      }
      map?.remove();
      setHandle(null);
    };
  }, [mapAttempt, viewportRef]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetchProspectMap(query, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setLoaded({ query, response });
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        // Des points d'anciens filtres seraient trompeurs.
        setLoaded(null);
        setError(e instanceof Error ? e.message : "Chargement impossible.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [query, reloadKey, retry]);

  useEffect(() => {
    if (!handle) return;
    const { L, map, layer } = handle;
    layer.clearLayers();
    if (!loaded) return;
    const positions: [number, number][] = [];
    for (const point of loaded.response.points) {
      const position: [number, number] = [point.latitude, point.longitude];
      positions.push(position);
      L.circleMarker(position, {
        radius: 7,
        color: "#ffffff",
        weight: 1.5,
        fillColor: MAP_STATUS_COLOR[point.status] ?? MAP_STATUS_COLOR.TO_CONTACT,
        fillOpacity: 0.95,
      })
        // Étroite et décalée à gauche : sur téléphone, la fiche ne passe pas sous les boutons de zoom.
        .bindPopup(() => buildMapPopup(point), {
          maxWidth: 240,
          autoPanPaddingTopLeft: [60, 16],
          autoPanPaddingBottomRight: [12, 24],
        })
        .addTo(layer);
    }
    if (fittedRef.current === loaded.query) return;
    if (positions.length > 0) map.fitBounds(positions, { padding: [32, 32], maxZoom: 15, animate: false });
    else map.setView(MOROCCO.center, MOROCCO.zoom, { animate: false });
    fittedRef.current = loaded.query;
  }, [handle, loaded]);

  const data = loaded?.response ?? null;
  const counts = new Map<string, number>();
  for (const point of data?.points ?? []) counts.set(point.status, (counts.get(point.status) ?? 0) + 1);
  const busy = loading || (!handle && !mapError);

  return (
    <section aria-label="Carte des prospects" className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-100">
      <div className="space-y-2 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="text-sm font-semibold text-slate-900" role="status">
            {data ? mapSummary(data) : busy ? "Chargement des points…" : "Points indisponibles"}
          </p>
          <ul aria-label="Légende des statuts" className="flex flex-wrap gap-x-4 gap-y-1">
            {PROSPECT_STATUSES.map((status) => (
              <li key={status} className="flex items-center gap-1.5 text-xs text-slate-600">
                <span aria-hidden className="h-3 w-3 rounded-full" style={{ backgroundColor: MAP_STATUS_COLOR[status] }} />
                {STATUS_LABEL[status]}
                {data ? <span className="font-semibold tabular-nums text-slate-900">{nf.format(counts.get(status) ?? 0)}</span> : null}
              </li>
            ))}
          </ul>
        </div>
        {data?.truncated ? (
          <p role="status" className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            Tous les résultats ne sont pas affichés : seuls {nf.format(data.points.length)} points sont sur la carte. Précisez les
            filtres (ville, catégorie, statut).
          </p>
        ) : null}
        <p className="text-xs text-slate-500">
          Touchez ou cliquez un point pour voir la fiche. Au clavier, utilisez la vue Liste.
        </p>
      </div>

      {/* isolate : les z-index de Leaflet (jusqu'à 1000) restent sous les panneaux, dialogues et menus. */}
      <div className="relative isolate z-0 h-[480px] lg:h-[680px]" aria-busy={busy || undefined}>
        {/* className constante : Leaflet ajoute ses propres classes au conteneur. */}
        <div
          ref={containerRef}
          role="region"
          aria-label="Carte interactive des prospects"
          className={MAP_CONTAINER}
        />
        {mapError ? (
          <Overlay>
            <span role="alert">La carte n&apos;a pas pu être chargée. Vérifiez le réseau.</span>
            <button type="button" className={btnSecondary} onClick={() => setMapAttempt((n) => n + 1)}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Recharger la carte
            </button>
          </Overlay>
        ) : error && !loading ? (
          <Overlay>
            <span role="alert">{error}</span>
            <button type="button" className={btnSecondary} onClick={() => setRetry((n) => n + 1)}>
              <RefreshCw className="h-4 w-4" aria-hidden />
              Réessayer
            </button>
          </Overlay>
        ) : busy ? (
          <Overlay>
            <span className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />
              Chargement de la carte…
            </span>
          </Overlay>
        ) : data && data.points.length === 0 ? (
          <Overlay>
            {data.total === 0 ? <SearchX className="h-6 w-6 text-slate-400" aria-hidden /> : <MapPinOff className="h-6 w-6 text-slate-400" aria-hidden />}
            <span className="font-semibold text-slate-900">
              {data.total === 0 ? "Aucun prospect ne correspond" : "Aucune position à afficher"}
            </span>
            <span>
              {data.total === 0
                ? "Modifiez la recherche ou les filtres."
                : "Les fiches correspondantes n'ont pas de coordonnées. Retrouvez-les dans la vue Liste."}
            </span>
            {data.total === 0 ? (
              <button type="button" className={btnSecondary} onClick={onReset}>
                Réinitialiser les filtres
              </button>
            ) : null}
          </Overlay>
        ) : null}
      </div>
    </section>
  );
}
