'use client';

import { evidenceCoverage, observationsFromIncidents } from '@vighnaway/engine';
import { useEffect, useMemo, useState } from 'react';
import { boundsOf, type Insets } from '@/lib/projection';
import { recommendedRoute } from '@/lib/demoTrip';
import { buildScene } from '@/lib/scene';
import { GRAPH_FILE, isLiveScenario } from '@/lib/scenario';
import { useActiveScenario, useScenarioStore } from '@/stores/scenario';
import { displayIncidents, useLiveStore } from '@/stores/live';
import { useOperator } from '@/stores/operator';
import { useTripStore } from '@/stores/trip';
import { useLiveSync, useScenarioList } from '@/hooks/useLiveSync';
import { useFeedStatus } from '@/hooks/useFeedStatus';
import { tripEnv, useDemoTripController } from '@/hooks/useDemoTrip';
import { useRouteChangeMotion, type RouteMotion } from '@/hooks/useRouteChangeMotion';
import { useSpokenChanges } from '@/hooks/useSpeech';
import { replayTrip } from '@/lib/replay';
import { useReplay } from '@/stores/replay';
import { presenterKey, usePrefs } from '@/stores/prefs';
import { MapListView } from '@/components/map/MapListView';
import { ReplayPill } from '@/components/console/ReplayPill';
import { Header, StatusBanners } from '@/components/console/Header';
import { IncidentQueue } from '@/components/console/IncidentQueue';
import {
  ChangeBanner,
  changeBannerVisible,
  DemoTripPanel,
} from '@/components/console/DemoTripPanel';
import { QrCard } from '@/components/console/QrCard';
import { CloseRoadCard } from '@/components/console/CloseRoadCard';
import { HospitalLoadCard } from '@/components/console/HospitalLoadCard';
import { OffMapCard } from '@/components/console/OffMapCard';
import { RelayScanner } from '@/components/console/RelayScanner';
import { PanelToggle } from '@/components/console/PanelToggle';
import { Timeline } from '@/components/console/Timeline';
import { AudienceCard } from '@/components/console/AudienceCard';
import { OperatorTokenDialog } from '@/components/console/OperatorTokenDialog';
import { MapPanel } from '@/components/map/MapPanel';
import { t } from '@/i18n';
import { cn } from '@/lib/cn';

/**
 * The map stage sits between the docked columns, so the camera only needs a little air at its
 * edges, plus room for the notice row while a banner or the replay pill shows.
 */
const MAP_INSETS: Insets = { top: 40, right: 48, bottom: 72, left: 48 };
/** While the route-change banner shows, the camera re-fits below it (about 96 px tall). */
const BANNER_SPACE = 104;
/** The replay pill is a single line. */
const REPLAY_SPACE = 56;
/** The banner retires itself after this long; the timeline and the decision's "What changed" remain. */
const BANNER_MS = 15_000;
/** Scale of the decision column in presenter mode (projector readability). */
const PRESENTER_ZOOM = 1.2;

/** /console: 1920 x 1080 projector layout (DESIGN.md 11.4, UX_FLOWS section 9). */
export function ConsoleScreen() {
  useEffect(() => {
    useOperator.getState().hydrate();
    useScenarioStore.getState().hydrate();
  }, []);
  useScenarioList();
  useLiveSync();
  useDemoTripController();
  const scenario = useActiveScenario();
  const live = isLiveScenario(scenario);
  const feed = useFeedStatus(scenario.id, live);

  const liveTrip = useTripStore((s) => s.trip);
  const liveMotion = useRouteChangeMotion(liveTrip?.change ?? null);
  const presenter = usePrefs((s) => s.presenter);
  const listView = usePrefs((s) => s.listView);
  const queueHidden = usePrefs((s) => s.queueHidden);
  const tripHidden = usePrefs((s) => s.tripHidden);
  const showQueue = !presenter && !queueHidden;

  // P toggles presenter mode; Escape leaves it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const next = presenterKey(e, usePrefs.getState().presenter);
      if (next !== null) {
        e.preventDefault();
        usePrefs.getState().set('presenter', next);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Decision replay: rebuild the trip at the scrubbed moment from the run's history.
  const replayAtS = useReplay((s) => s.atS);
  const replayEntries = useReplay((s) => s.entries);
  const replay = useMemo(
    () =>
      replayAtS !== null && replayEntries
        ? replayTrip(tripEnv(scenario.id), replayEntries, replayAtS)
        : null,
    [replayAtS, replayEntries, scenario.id],
  );
  useEffect(() => useReplay.getState().exit(), [scenario.id]);
  const trip = replay?.trip ?? liveTrip;
  // A replayed moment is shown settled: no flash, no draw-in.
  const motion = useMemo<RouteMotion>(
    () => (replay ? { phase: 'settled', flashOn: false, change: replay.trip.change } : liveMotion),
    [replay, liveMotion],
  );
  useSpokenChanges(replay ? null : liveTrip);
  const sync = useLiveStore((s) => s.sync);
  const optimistic = useLiveStore((s) => s.optimistic);
  const confirmed = useLiveStore((s) => s.confirmed);
  const pulses = useLiveStore((s) => s.pulses);
  const liveNowS = useLiveStore((s) => s.simTimeS);
  const nowS = replay?.atS ?? liveNowS;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dismissedChange, setDismissedChange] = useState<number | null>(null);
  const bannerUp = !replay && changeBannerVisible(trip, motion, dismissedChange);
  const changeId = trip?.change?.id ?? null;
  useEffect(() => {
    if (changeId === null) return;
    const timer = setTimeout(() => setDismissedChange(changeId), BANNER_MS);
    return () => clearTimeout(timer);
  }, [changeId]);
  const insets = useMemo<Insets>(
    () =>
      bannerUp || replay
        ? { ...MAP_INSETS, top: MAP_INSETS.top + (bannerUp ? BANNER_SPACE : REPLAY_SPACE) }
        : MAP_INSETS,
    [bannerUp, replay],
  );

  const liveIncidents = useMemo(
    () => displayIncidents({ sync, optimistic, confirmed }),
    [sync, optimistic, confirmed],
  );
  const incidents = replay?.incidents ?? liveIncidents;
  // Walking concerns (P2-8) can be hidden from the map; the queue and the decision always see the full list.
  const walkingOn = usePrefs((s) => s.walking);
  const mapIncidents = useMemo(() => (walkingOn ? incidents : incidents.filter((i) => i.type !== 'walking_concern')), [walkingOn, incidents]);
  // Coverage layer (View menu): latest report per flood-prone road. A replayed moment has no server observations.
  const coverageOn = usePrefs((s) => s.coverage);
  const serverObservations = useLiveStore((s) => s.observations);
  const coverage = useMemo(
    () =>
      coverageOn
        ? evidenceCoverage(
            tripEnv(scenario.id).graph,
            [...observationsFromIncidents(incidents), ...(replay ? [] : serverObservations)],
            nowS,
          )
        : null,
    [coverageOn, scenario.id, incidents, serverObservations, replay, nowS],
  );
  const scene = useMemo(
    () => buildScene(tripEnv(scenario.id), GRAPH_FILE, trip, motion, incidents, coverage),
    [scenario.id, trip, motion, incidents, coverage],
  );
  // Camera: the trip's places and every candidate route, with a little air around them.
  const fit = useMemo(() => {
    const pts = [scene.origin, scene.destination, ...scene.otherPlaces]
      .filter((p) => p !== null)
      .map((p) => p.point);
    for (const l of scene.lines)
      if (
        l.kind !== 'floodProne' &&
        l.kind !== 'coverage' &&
        l.kind !== 'old' &&
        l.kind !== 'blocking'
      )
        for (const [lng, lat] of l.coords) pts.push({ lat, lng });
    return boundsOf(pts, 0.03);
  }, [scene]);
  const noViable = !!trip && trip.plan.noViableRoute && !recommendedRoute(trip.plan);
  const toggle = (id: string) => setSelectedId((cur) => (cur === id ? null : id));

  return (
    <div className="vw-canvas flex h-dvh min-h-[calc(var(--spacing)*200)] w-full min-w-[calc(var(--spacing)*320)] flex-col overflow-hidden text-base text-ink-on-shell">
      <Header replayAtS={replay?.atS ?? null} />
      <div className="flex min-h-0 flex-1 gap-4 p-4">
        {showQueue && (
          <aside
            id="console-queue"
            aria-label={t.queue.title}
            className="panel-card flex w-80 shrink-0 flex-col overflow-hidden min-[1440px]:w-100"
          >
            <IncidentQueue
              selectedId={selectedId}
              onSelect={toggle}
              incidents={incidents}
              nowS={nowS}
              readOnly={!!replay}
              trip={trip}
            />
            {/* The operator tools share one row so the incident queue keeps its room. */}
            {!replay && (
              <div className="flex gap-2 border-t border-shell-hairline px-4 py-3">
                <CloseRoadCard />
                <HospitalLoadCard />
                <RelayScanner />
              </div>
            )}
            {!replay && live && <OffMapCard />}
            <QrCard />
          </aside>
        )}

        <main className="flex min-w-0 flex-1 flex-col gap-4">
          <div className="panel-card relative min-h-0 flex-1 overflow-hidden">
            <section
              className="absolute inset-0"
              aria-label={t.map.region}
              aria-hidden={listView || undefined}
            >
              <MapPanel
                scene={scene}
                incidents={mapIncidents}
                nowS={nowS}
                pulses={pulses}
                selectedId={selectedId}
                onSelectIncident={toggle}
                insets={insets}
                fit={fit}
                dimmed={noViable}
                extraAttribution={live ? (feed.data?.attribution ?? null) : null}
              />
            </section>
            {presenter && !replay && (
              <div className="pointer-events-none absolute bottom-4 left-4 z-30">
                <AudienceCard />
              </div>
            )}
            {listView && (
              <MapListView
                trip={trip}
                incidents={incidents}
                nowS={nowS}
                style={bannerUp || replay ? { paddingTop: bannerUp ? 168 : 96 } : undefined}
              />
            )}
            {/* Notices, replay state and the route-change banner, over the top of the map stage. */}
            <div className="pointer-events-none absolute inset-x-0 top-4 z-30 flex flex-col items-center gap-2 px-6">
              <StatusBanners />
              {replay && <ReplayPill atS={replay.atS} />}
              {!replay && (
                <ChangeBanner
                  trip={trip}
                  motion={motion}
                  dismissedId={dismissedChange}
                  onDismiss={setDismissedChange}
                />
              )}
            </div>
            {!presenter && (
              <PanelToggle
                side="left"
                hidden={queueHidden}
                onToggle={() => usePrefs.getState().toggle('queueHidden')}
                label={queueHidden ? t.map.showQueue : t.map.hideQueue}
                controls="console-queue"
              />
            )}
            <PanelToggle
              side="right"
              hidden={tripHidden}
              onToggle={() => usePrefs.getState().toggle('tripHidden')}
              label={tripHidden ? t.map.showTrip : t.map.hideTrip}
              controls="console-trip"
            />
          </div>
          <Timeline replayAtS={replay?.atS ?? null} />
        </main>

        {!tripHidden && (
          <aside
            id="console-trip"
            aria-label={t.trip.title}
            className={cn(
              'panel-card shrink-0 overflow-hidden',
              presenter ? 'w-150' : 'w-96 min-[1440px]:w-115',
            )}
          >
            {/* Presenter mode enlarges the whole decision for the room. */}
            <div className="h-full" style={presenter ? { zoom: PRESENTER_ZOOM } : undefined}>
              <DemoTripPanel trip={trip} motion={motion} incidents={incidents} nowS={nowS} />
            </div>
          </aside>
        )}
      </div>
      <OperatorTokenDialog />
    </div>
  );
}
