import { IncidentFacts, Operations, ProbeStrip } from "./Insights";
import { useTopologyMotion } from "./topology/useTopologyMotion";
import {
  FormEvent,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  api,
  ApiError,
  AUTH_REQUIRED_EVENT,
  downloadBackupFile,
  type BackupInfo,
  hasApiAccessToken,
  type AlertSettings,
  setApiAccessToken,
  type AvailabilitySummary,
  type ComponentRole,
  type Criticality,
  type DiscoveryResult,
  type DiscoveryRun,
  type DiscoveryStatus,
  type DiscoveryObservation,
  type RelationEvidence,
  type ProbeRepairReport,
  type TopologySuggestion,
  type TopologyDiff,
  type TopologySnapshot,
  type ProviderStatus,
  type DemoState,
  type DockerCandidate,
  type EventRecord,
  type HealthStatus,
  type IncidentDetail,
  type IncidentOverview,
  type IncidentRecord,
  type MonitoringState,
  type ServiceInput,
  type ServiceKind,
  type ServiceSnapshot,
  type SemanticTopology,
} from "./api";
import { LivingEdge } from "./LivingEdge";
import { breakable, downloadText, effectiveStatus, formatDate, hasCurrentNetworkProbe, maintenanceEnd, monitoringLabel, statusLabel } from "./appFormat";
import { eventMeta } from "./activityView";
import { ActivityPanel } from "./panels/ActivityPanel";
import { ChangesPanel } from "./panels/ChangesPanel";
import { ConfigPanel } from "./panels/ConfigPanel";
import { SettingsPanel } from "./panels/SettingsPanel";
import { DemoWalkthrough } from "./demo/DemoWalkthrough";
import { ServiceNodeView, type ServiceNode, type ServiceNodeData } from "./topology/ServiceNode";
import {
  applicationEdges,
  applicationName,
  applicationTopologyLayout,
  topologyLayout,
  type LegacyTopologyMode,
} from "./topology/legacyLayout";
export {
  applicationEdges,
  applicationTopologyLayout,
  landscapeGroups,
  topologyLayout,
} from "./topology/legacyLayout";
import {
  matchesStatusFilter,
  semanticTopologyGraph,
  type SemanticView,
} from "./topology/semanticGraph";
import { TopologyCommandBar } from "./topology/TopologyCommandBar";
import { GraphListView, nodeAriaLabel } from "./topology/GraphListView";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { StatusIcon } from "./components/StatusIcon";
import { PANEL_LABELS, PROBE_SOURCE_LABELS, runtimeText, criticalityText, lifecycleText, evidenceProviderText, REACHABILITY_LABELS, CONFIDENCE_LABELS, FRESHNESS_LABELS, formatDateTime, formatMoment, formatNumber, formatTime, providerHealthText, providerText, statusText, incidentStatusText, itemCount } from "./labels";
import { ActionsMenu } from "./components/ActionsMenu";
import { MONITORING_ORDER, STATUS_ORDER, openIncidentText, systemSummary, systemVerdict } from "./systemSummary";
import { useDisplayPreferences } from "./shell/displayPreferences";
import { PageHead } from "./shell/PageHead";
import { SituationRail } from "./shell/SituationRail";
import { StatusDistribution } from "./shell/StatusDistribution";
import {
  Activity,
  Contrast,
  Download,
  FileCode,
  FlaskConical,
  History,
  LayoutDashboard,
  Lock,
  LockOpen,
  Menu,
  Network,
  Plus,
  Radar,
  Server,
  Settings,
  Siren,
  SlidersHorizontal,
  Waves,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { arrangeTopology, NODE_HEIGHT, NODE_WIDTH, topologyStructureKey } from "./topologyLayout";
import {
  createRefreshScheduler,
  type RealtimeEvent,
  type RefreshScheduler,
} from "./realtime/refreshPlan";
import { useRealtimeEvents } from "./realtime/useRealtimeEvents";
import { filterSuggestions } from "./auditViewModel";
import {
  applicationLocation,
  domainLocation,
  isTopologyRoot,
  topologyRoot,
  topologyUp,
  type TopologyLocation,
} from "./topologyNavigation";
import {
  navigationKey,
  parseUrlState,
  serializeUrlState,
  type Panel,
  type UrlState,
} from "./routing/urlState";

type FilterStatus = "all" | "unresolved" | "problems" | HealthStatus;
type TopologyMode = LegacyTopologyMode;
type ServiceForm = Omit<ServiceInput, "tags"> & {
  depends_on: string[];
  tags: string;
};
type MonitoringFilter = "all" | MonitoringState;

const emptyForm = (): ServiceForm => ({
  name: "",
  kind: "http",
  url: "",
  host: "",
  port: undefined,
  depends_on: [],
  tags: "",
  group: "",
  environment: "production",
  application: "",
  domain: "",
  component_role: "unknown",
  application_locked: false,
  domain_locked: false,
  component_role_locked: false,
  criticality: "medium",
  description: "",
  category: "unknown",
  visibility: "visible",
  lifecycle: "active",
  enabled: true,
  monitoring_enabled: true,
  interval_seconds: undefined,
  timeout_seconds: undefined,
  retries: undefined,
  failure_threshold: 1,
  recovery_threshold: 1,
  availability_target: undefined,
  maintenance_enabled: false,
});

/** Shown in the mobile bottom bar; the rest sits behind "More". */
const PRIMARY_PANELS: Panel[] = ["overview", "topology", "incidents", "services"];

const PANEL_ICONS: Record<Panel, LucideIcon> = {
  overview: LayoutDashboard,
  topology: Network,
  incidents: Siren,
  services: Server,
  discovery: Radar,
  changes: History,
  activity: Activity,
  config: FileCode,
  settings: Settings,
};

const nodeTypes = { service: ServiceNodeView };
const edgeTypes = { living: LivingEdge };

export default function App() {
  // The URL is the source of the initial navigation and filter state, so a
  // refresh, Back/Forward and shared links restore the same view.
  const [initialUrl] = useState<UrlState>(() => parseUrlState(window.location.hash));
  const [services, setServices] = useState<ServiceSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialUrl.serviceId);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [incidentSearch, setIncidentSearch] = useState("");
  const [incidentStatusFilter, setIncidentStatusFilter] = useState("active");
  const [suggestionSearch, setSuggestionSearch] = useState("");
  const [suggestionConfidence, setSuggestionConfidence] = useState("actionable");
  const [suggestionType, setSuggestionType] = useState("all");
  const [suggestionLimit, setSuggestionLimit] = useState(30);
  const [changeLimit, setChangeLimit] = useState(30);
  const [reconcileConfirm, setReconcileConfirm] = useState(false);
  const [panel, setPanel] = useState<Panel>(initialUrl.panel);
  useEffect(() => {
    document.title = `${PANEL_LABELS[panel]} | ServiceMap`;
  }, [panel]);
  const [form, setForm] = useState<ServiceForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Management: hidden services, bulk selection, maintenance windows, notes.
  const [showHidden, setShowHidden] = useState(false);
  const showHiddenRef = useRef(showHidden);
  useEffect(() => { showHiddenRef.current = showHidden; }, [showHidden]);
  const [hiddenSnapshots, setHiddenSnapshots] = useState<ServiceSnapshot[]>([]);
  const [bulkSelection, setBulkSelection] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [maintenanceFormOpen, setMaintenanceFormOpen] = useState(false);
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const [maintenanceMinutes, setMaintenanceMinutes] = useState("60");
  const [incidentNote, setIncidentNote] = useState("");
  const [incidentBusy, setIncidentBusy] = useState(false);
  const [activityEvents, setActivityEvents] = useState<EventRecord[]>([]);
  const [activityFamily, setActivityFamily] = useState("");
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityExhausted, setActivityExhausted] = useState(false);
  const [alertSettings, setAlertSettings] = useState<AlertSettings | null>(null);
  const [alertToken, setAlertToken] = useState("");
  const [alertBusy, setAlertBusy] = useState(false);
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  // Admin-token mode: reads are open, changes need the token for this tab.
  const [writeAuth, setWriteAuth] = useState<"none" | "admin_token" | "oidc">("none");
  const [editUnlocked, setEditUnlocked] = useState(() => hasApiAccessToken());
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [navMoreOpen, setNavMoreOpen] = useState(false);
  const [unlockValue, setUnlockValue] = useState("");
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [history, setHistory] = useState<import("./api").ProbeResult[]>([]);
  const [historyServiceId, setHistoryServiceId] = useState<string | null>(null);
  const [availability, setAvailability] = useState<
    Record<number, AvailabilitySummary | null>
  >({ 24: null, 168: null, 720: null });
  const [incident, setIncident] = useState<IncidentOverview | null>(null);
  const [overview, setOverview] = useState<
    import("./api").OverviewSummary | null
  >(null);
  // The map waits for the first topology answer. Drawing the loose services
  // first and replacing them a moment later flashed and dropped keyboard focus.
  const [topologySettled, setTopologySettled] = useState(false);
  const [semanticTopology, setSemanticTopology] =
    useState<SemanticTopology | null>(null);
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [demo, setDemo] = useState<DemoState | null>(null);
  const [demoConfirm, setDemoConfirm] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [demoStep, setDemoStep] = useState(0);
  const [configBusy, setConfigBusy] = useState(false);
  const [configText, setConfigText] = useState("version: 1\nservices: []\n");
  const [configFormat, setConfigFormat] = useState<"yaml" | "json">("yaml");
  const [configMode, setConfigMode] = useState<"merge" | "replace">("merge");
  const [dockerHost, setDockerHost] = useState("");
  const [dockerCandidates, setDockerCandidates] = useState<DockerCandidate[]>(
    [],
  );
  const [dockerBusy, setDockerBusy] = useState(false);
  const [appopsUrl, setAppopsUrl] = useState("");
  const [discoveryRun, setDiscoveryRun] = useState<DiscoveryRun | null>(null);
  const [olderIncidents, setOlderIncidents] = useState<IncidentRecord[]>([]);
  const [olderBusy, setOlderBusy] = useState(false);
  const [discoveryStatus, setDiscoveryStatus] =
    useState<DiscoveryStatus | null>(null);
  const [discoveryItems, setDiscoveryItems] = useState<DiscoveryObservation[]>(
    [],
  );
  const [discoverySuggestions, setDiscoverySuggestions] = useState<
    TopologySuggestion[]
  >([]);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const [probeRepair, setProbeRepair] = useState<ProbeRepairReport | null>(
    null,
  );
  const [editMode, setEditMode] = useState(false);
  const [graphListPreference, setGraphListView] = useState<boolean | null>(null);
  const [compactWidth] = useState(() => window.matchMedia?.("(max-width: 760px)"));
  const [compactViewport, setCompactViewport] = useState(compactWidth?.matches ?? false);
  useEffect(() => {
    const updateWidth = (event: MediaQueryListEvent) => setCompactViewport(event.matches);
    compactWidth?.addEventListener("change", updateWidth);
    return () => compactWidth?.removeEventListener("change", updateWidth);
  }, [compactWidth]);
  // On a phone the graph is too small to read, so the list is the default there.
  const graphListView = graphListPreference ?? compactViewport;
  const [tableFiltersOpen, setTableFiltersOpen] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [edgeEvidence, setEdgeEvidence] = useState<RelationEvidence[]>([]);
  const [providerStatuses, setProviderStatuses] = useState<ProviderStatus[]>([]);
  const [topologySnapshots, setTopologySnapshots] = useState<TopologySnapshot[]>([]);
  const [topologyDiff, setTopologyDiff] = useState<TopologyDiff | null>(null);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(initialUrl.snapshotId);
  const [snapshotCheckedAt, setSnapshotCheckedAt] = useState(0);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(initialUrl.edgeId);
  const [search, setSearch] = useState(initialUrl.filters.search);
  const [statusFilter, setStatusFilter] = useState<FilterStatus>(
    initialUrl.filters.status as FilterStatus,
  );
  const [monitoringFilter, setMonitoringFilter] = useState<MonitoringFilter>(
    initialUrl.filters.monitoring as MonitoringFilter,
  );
  const [groupFilter, setGroupFilter] = useState(initialUrl.filters.group);
  const [environmentFilter, setEnvironmentFilter] = useState(initialUrl.filters.environment);
  const [criticalityFilter, setCriticalityFilter] = useState(initialUrl.filters.criticality);
  const [domainFilter, setDomainFilter] = useState(initialUrl.filters.domain);
  const [serviceApplicationFilter, setServiceApplicationFilter] = useState(
    initialUrl.filters.application,
  );
  const [lifecycleFilter, setLifecycleFilter] = useState(initialUrl.filters.lifecycle);
  const [focusMode, setFocusMode] = useState(false);
  const drillFocus = useRef(false);
  const [topologyMode, setTopologyMode] = useState<TopologyMode>(
    initialUrl.filters.mode as TopologyMode,
  );
  // The impact filter is the Impact lens, not a separate switch: keeping two
  // flags let the lens read "Alles" while services stayed hidden.
  const blastRadius = topologyMode === "impact";
  const setBlastRadius = useCallback(
    (on: boolean) =>
      setTopologyMode((current) => (on ? "impact" : current === "impact" ? "landscape" : current)),
    [],
  );
  /** Zooms the map to the level where a service is drawn and selects it. */
  const revealService = (serviceId: string) => {
    const component = semanticTopology?.components.find((item) => item.service_id === serviceId);
    if (component) {
      setTopologyLocation(applicationLocation(component.domain_id, component.application_id));
      setComponentScope(null);
      drillFocus.current = true;
    }
    setSelectedId(serviceId);
    setSelectedEdgeId(null);
    resetServiceFilters("all");
    setTopologyMode("landscape");
    setBlastRadius(false);
    setInspectorOpen(true);
    setPanel("topology");
  };
  const [applicationFilter, setApplicationFilter] = useState("all");
  const [componentScope, setComponentScope] = useState<{
    label: string;
    memberIds: string[];
  } | null>(null);
  const [topologyLocation, setTopologyLocation] = useState<TopologyLocation>(
    initialUrl.topology,
  );
  // The drawer covers part of the graph: open it for a deep link or an explicit
  // selection, not for the service the app auto-selects on load.
  const [inspectorOpen, setInspectorOpen] = useState(() => Boolean(initialUrl.serviceId || initialUrl.incidentId));
  const [filtersOpen, setFiltersOpen] = useState(false);
  const incidentAutoOpened = useRef(false);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const { motion, presentation, motionMode, setMotionMode, togglePresentation } = useDisplayPreferences();
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedIncident, setSelectedIncident] =
    useState<IncidentRecord | null>(null);
  const [incidentDetail, setIncidentDetail] = useState<IncidentDetail | null>(
    null,
  );
  const flowInstance = useRef<ReactFlowInstance<ServiceNode, Edge> | null>(
    null,
  );
  const sidePanelRef = useRef<HTMLElement | null>(null);
  const serviceDrawerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (panel === "services" && (selectedId || formOpen) && window.matchMedia("(max-width: 1120px)").matches) {
      serviceDrawerRef.current?.focus();
    }
  }, [panel, selectedId, formOpen]);
  const demoFocusApplied = useRef(false);
  const [layoutPositions, setLayoutPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [layoutRoutes, setLayoutRoutes] = useState<
    Record<string, { x: number; y: number }[]>
  >({});

  const [unavailable, setUnavailable] = useState<string[]>([]);
  const report = useCallback((part: string, failed: boolean) => {
    setUnavailable(old => old.includes(part) === failed ? old :
      failed ? [...old, part] : old.filter(key => key !== part));
  }, []);
  const discoveryRunId = useRef(0);
  const refreshDiscovery = useCallback(async () => {
    const id = ++discoveryRunId.current;
    const read = async <T,>(part: string, request: Promise<T>, apply: (data: T) => void) => {
      try {
        const data = await request;
        if (id === discoveryRunId.current) { apply(data); report(part, false); }
      } catch { if (id === discoveryRunId.current) report(part, true); }
    };
    const tasks: Promise<void>[] = [];
    if (panel === "discovery" || panel === "overview") {
      tasks.push(read("Detectie", api.discoveryStatus(), status => {
        setDiscoveryStatus(status);
        setDiscoveryRun(status.current ?? status.last_completed);
      }), read("Voorstellen", api.discoverySuggestions("open"), setDiscoverySuggestions));
    }
    if (panel === "discovery") tasks.push(read("Inventarisdetectie", api.discoveryItems(), setDiscoveryItems));
    if (panel === "topology" || panel === "discovery") {
      tasks.push(read("Bronnen", api.providers(), setProviderStatuses),
        read("Relaties", api.topologyEdges(), setEdgeEvidence));
    }
    if (panel === "changes") tasks.push(read("Momentopnamen", api.topologySnapshots(), snapshots => {
      setTopologySnapshots(snapshots);
      setSnapshotCheckedAt(Date.now());
      if (!snapshots.length) setTopologyDiff(null);
      setSelectedSnapshotId(current => current && snapshots.some(item => item.id === current)
        ? current : snapshots[0]?.id ?? null);
    }));
    await Promise.all(tasks);
  }, [panel, report]);
  useEffect(() => {
    if (!selectedSnapshotId || panel !== "changes") return;
    const index = topologySnapshots.findIndex(item => item.id === selectedSnapshotId);
    if (index < 0) return;
    let active = true;
    void api.topologyDiff(selectedSnapshotId, topologySnapshots[index + 1]?.id)
      .then(diff => { if (active) { setTopologyDiff(diff); report("Verschillen", false); } })
      .catch(() => { if (active) { setTopologyDiff(null); report("Verschillen", true); } });
    return () => { active = false; };
  }, [selectedSnapshotId, topologySnapshots, panel, report]);

  const coreRun = useRef(0);
  const refreshCore = useCallback(async () => {
    try {
      const id = ++coreRun.current;
      const read = async <T,>(part: string, request: Promise<T>, apply: (data: T) => void) => {
        try {
          const data = await request;
          if (id === coreRun.current) { apply(data); report(part, false); }
          return data;
        } catch { if (id === coreRun.current) report(part, true); }
      };
      if (panel === "topology" || panel === "incidents" || panel === "overview") {
        void read("Topologie", api.semanticTopology(), setSemanticTopology).then(value => {
          if (!value && id === coreRun.current) setSemanticTopology(null);
          if (value || id === coreRun.current) setTopologySettled(true);
        });
      }
      if (panel === "overview") void read("Overzicht", api.overview(), setOverview);
      if (panel === "overview" || panel === "activity" || panel === "incidents")
        void read("Activiteit", api.events(30), setEvents);
      const incidentRead = read("Incidenten", api.incidents(), setIncident);
      const demoRead = read("Demo", api.demoState(), setDemo);
      const nextServices = await read("Services", api.listServices(), setServices);
      if (id !== coreRun.current || !nextServices) return;
      setLastUpdatedAt(new Date());
      setError(null);
      const [nextDemo, nextIncident] = await Promise.all([demoRead, incidentRead]);
      if (id !== coreRun.current) return;

      setSelectedId((current) =>
        current && !showHiddenRef.current && !nextServices.some((item) => item.service.id === current)
          ? null
          : current,
      );
      if (!nextDemo) return;
      if (!nextDemo.active) {
        demoFocusApplied.current = false;
      } else if (!demoFocusApplied.current && nextDemo.root_cause_service_id) {
        // A shared workspace, selection or filter takes precedence over the demo landing view.
        if (!window.location.hash || window.location.hash === "#/topology") {
          setSelectedId(nextDemo.root_cause_service_id);
        }
        demoFocusApplied.current = true;
      }
      if (!nextDemo.active && nextIncident?.candidates[0] && window.location.hash === "#/topology") {
        setSelectedId((current) => current ?? nextIncident.candidates[0].service_id);
      }
    } finally {
      setLoading(false);
    }
  }, [panel, report]);

  const refreshProviders = useCallback(async () => {
    try {
      setProviderStatuses(await api.providers());
    } catch {
      // Provider status is enrichment; the next full refresh retries it.
    }
  }, []);

  useEffect(() => {
    let active = true;
    void api
      .meta()
      .then((meta) => {
        if (active) setWriteAuth(meta.write_auth ?? "none");
      })
      .catch(() => undefined);
    const onAuthRequired = () => {
      setEditUnlocked(false);
      setUnlockOpen(true);
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => {
      active = false;
      window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    };
  }, []);

  const unlockEditing = async (event: FormEvent) => {
    event.preventDefault();
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      await api.verifyWriteAccess(unlockValue);
      setApiAccessToken(unlockValue);
      setEditUnlocked(true);
      setUnlockOpen(false);
      setUnlockValue("");
      setError(null);
      setNotice("Bewerken ontgrendeld voor dit tabblad.");
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : "Het token werd niet aanvaard");
    } finally {
      setUnlockBusy(false);
    }
  };
  const lockEditing = () => {
    setApiAccessToken(null);
    setEditUnlocked(false);
    setNotice("Bewerken vergrendeld.");
  };

  /** Full reload: initial load, user mutations and recovery after a gap. */
  const refresh = useCallback(async () => {
    await Promise.all([refreshCore(), refreshDiscovery()]);
  }, [refreshCore, refreshDiscovery]);

  // Bumped when the selected service's probe history may have changed, so the
  // history/availability reads no longer follow every topology refresh.
  const [historyRevision, setHistoryRevision] = useState(0);
  const selectedIdRef = useRef<string | null>(null);
  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const refreshersRef = useRef({ refreshCore, refreshDiscovery, refreshProviders });
  useEffect(() => {
    refreshersRef.current = { refreshCore, refreshDiscovery, refreshProviders };
  }, [refreshCore, refreshDiscovery, refreshProviders]);

  const schedulerRef = useRef<RefreshScheduler | null>(null);
  useEffect(() => {
    const scheduler = createRefreshScheduler(async ({ scopes, serviceIds }) => {
      const { refreshCore: core, refreshDiscovery: discovery, refreshProviders: providers } =
        refreshersRef.current;
      const tasks: Promise<void>[] = [];
      if (scopes.has("core")) tasks.push(core());
      if (scopes.has("discovery")) tasks.push(discovery());
      else if (scopes.has("providers")) tasks.push(providers());
      await Promise.all(tasks);
      const selected = selectedIdRef.current;
      if (scopes.has("history") && selected && serviceIds.has(selected)) {
        setHistoryRevision((value) => value + 1);
      }
    });
    schedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      schedulerRef.current = null;
    };
  }, []);

  const onRealtimeEvent = useCallback(
    (event: RealtimeEvent) => schedulerRef.current?.requestForEvent(event),
    [],
  );
  const onRealtimeResync = useCallback(
    () =>
      schedulerRef.current?.request(["core", "discovery", "history"], selectedIdRef.current),
    [],
  );
  const realtimeStatus = useRealtimeEvents({
    onEvent: onRealtimeEvent,
    onResync: onRealtimeResync,
    onFallback: onRealtimeResync,
  });

  useEffect(() => {
    // This starts async API reads; refresh applies its state only after those reads settle.
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (selectedId || selectedEdgeId)
      sidePanelRef.current?.scrollTo({ top: 0 });
  }, [selectedId, selectedEdgeId, demo?.active]);

  const selectedKnown = Boolean(
    selectedId && services.some((item) => item.service.id === selectedId),
  );

  useEffect(() => {
    if (!selectedId || !selectedKnown || (panel !== "services" && !(panel === "topology" && inspectorOpen))) return;
    let active = true;
    void Promise.all([
      api.history(selectedId, 48),
      api.availability(selectedId, 24),
      api.availability(selectedId, 168),
      api.availability(selectedId, 720),
    ])
      .then(([nextHistory, day, week, month]) => {
        if (!active) return;
        setHistory(nextHistory);
        setAvailability({ 24: day, 168: week, 720: month });
        setHistoryServiceId(selectedId);
      })
      .catch((err) => {
        if (active)
          setError(
            err instanceof Error
              ? err.message
              : "Servicegeschiedenis laden mislukt",
          );
      });
    return () => {
      active = false;
    };
  }, [selectedId, selectedKnown, historyRevision, inspectorOpen, panel]);

  const groups = useMemo(
    () =>
      [
        ...new Set(
          services
            .map((item) => item.service.group)
            .filter(Boolean) as string[],
        ),
      ].sort(),
    [services],
  );
  const applications = useMemo(
    () => [...new Set(services.map(applicationName))].sort(),
    [services],
  );
  const semanticDomainByService = useMemo(() => {
    const names = new Map(
      (semanticTopology?.domains ?? []).map((item) => [item.id, item.name]),
    );
    return new Map(
      (semanticTopology?.components ?? []).map((item) => [
        item.service_id,
        names.get(item.domain_id) ?? null,
      ]),
    );
  }, [semanticTopology]);
  const domains = useMemo(
    () =>
      [
        ...new Set(
          services
            .map(
              (item) =>
                item.service.domain ?? semanticDomainByService.get(item.service.id),
            )
            .filter(Boolean) as string[],
        ),
      ].sort(),
    [semanticDomainByService, services],
  );
  const environments = useMemo(
    () =>
      [
        ...new Set(
          services
            .map((item) => item.service.environment)
            .filter(Boolean) as string[],
        ),
      ].sort(),
    [services],
  );
  // Filters other than search/status, shared by the Services table and the
  // semantic topology (which applies search and status per node itself).
  const matchesAttributeFilters = useCallback(
    (snapshot: ServiceSnapshot) =>
      (monitoringFilter === "all" ||
          snapshot.service.monitoring_state === monitoringFilter) &&
        (groupFilter === "all" || snapshot.service.group === groupFilter) &&
        (environmentFilter === "all" ||
          snapshot.service.environment === environmentFilter) &&
        (criticalityFilter === "all" ||
          snapshot.service.criticality === criticalityFilter) &&
        (domainFilter === "all" ||
          (snapshot.service.domain ?? semanticDomainByService.get(snapshot.service.id)) ===
            domainFilter) &&
        (serviceApplicationFilter === "all" ||
          applicationName(snapshot) === serviceApplicationFilter) &&
        (lifecycleFilter === "all" ||
          snapshot.service.lifecycle === lifecycleFilter),
    [
      monitoringFilter,
      groupFilter,
      environmentFilter,
      criticalityFilter,
      domainFilter,
      serviceApplicationFilter,
      lifecycleFilter,
      semanticDomainByService,
    ],
  );
  const attributeFiltersActive = [
    monitoringFilter,
    groupFilter,
    environmentFilter,
    criticalityFilter,
    domainFilter,
    serviceApplicationFilter,
    lifecycleFilter,
  ].some((value) => value !== "all");
  const filterSnapshots = useCallback(
    (list: ServiceSnapshot[]) => {
      const needle = search.trim().toLowerCase();
      return list.filter((snapshot) => {
        const name =
          `${snapshot.service.name} ${snapshot.service.description ?? ""} ${snapshot.service.tags.join(" ")}`.toLowerCase();
        return (
          (!search || name.includes(needle)) &&
          matchesStatusFilter(statusFilter === "unresolved" ? snapshot.direct_status ?? "unknown" : effectiveStatus(snapshot), statusFilter) &&
          matchesAttributeFilters(snapshot)
        );
      });
    },
    [search, statusFilter, matchesAttributeFilters],
  );
  const filteredServices = useMemo(() => filterSnapshots(services), [services, filterSnapshots]);
  const searchMatches = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return [];
    return services
      .filter((item) => `${item.service.name} ${item.service.description ?? ""} ${item.service.tags.join(" ")}`.toLowerCase().includes(needle))
      .slice(0, 6);
  }, [services, search]);
  // "Show hidden & ignored" lists every service, including the ones the
  // default views exclude, so they can be found and restored.
  const [sort, setSort] = useState("name");
  const [saved, setSaved] = useState<string[]>(() => {
    try {
      const views: unknown = JSON.parse(localStorage.getItem("sm.views") ?? "[]");
      return Array.isArray(views) ? views.filter(x => typeof x === "string" && x.startsWith("#/services")).slice(0,8) : [];
    } catch { return []; }
  });
  const saveViews = (views: string[]) => {
    setSaved(views);
    try { localStorage.setItem("sm.views", JSON.stringify(views)); }
    catch { setNotice("Filters alleen bewaard voor deze sessie."); }
  };
  const tableServices = useMemo(
    () => {
      const rows = showHidden ? filterSnapshots(hiddenSnapshots) : filteredServices;
      const score = (row: ServiceSnapshot) => {
        if (sort === "health") return ["down","degraded","recovering","unknown","unmonitored","maintenance","healthy"].indexOf(effectiveStatus(row));
        if (sort === "latency") return hasCurrentNetworkProbe(row) ? -(row.latest_probe?.latency_ms ?? -Infinity) : Infinity;
        if (sort === "availability") return row.availability_24h?.uptime_percent ?? Infinity;
        return 0;
      };
      return [...rows].sort((a,b) => score(a)-score(b) || a.service.name.localeCompare(b.service.name,"nl-BE"));
    }, [showHidden, hiddenSnapshots, filteredServices, filterSnapshots, sort],
  );
  useEffect(() => {
    if (!showHidden) return;
    let active = true;
    void api
      .listServices(true)
      .then((list) => {
        if (!active) return;
        setHiddenSnapshots(list);
        setSelectedId((current) => current && !list.some((item) => item.service.id === current) ? null : current);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [showHidden, services]);
  const serviceById = useMemo(
    () => new Map(services.map((item) => [item.service.id, item])),
    [services],
  );
  const directDependents = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const snapshot of services)
      for (const dependencyId of snapshot.service.depends_on)
        result.set(dependencyId, [
          ...(result.get(dependencyId) ?? []),
          snapshot.service.id,
        ]);
    return result;
  }, [services]);
  const relatedIds = useMemo(() => {
    if (!selectedId || !focusMode) return null;
    const result = new Set([selectedId]);
    const visit = (id: string, depth: number) => {
      if (depth <= 0) return;
      const service = services.find((item) => item.service.id === id)?.service;
      for (const dependencyId of service?.depends_on ?? []) {
        result.add(dependencyId);
        visit(dependencyId, depth - 1);
      }
      for (const dependentId of directDependents.get(id) ?? []) {
        result.add(dependentId);
        visit(dependentId, depth - 1);
      }
    };
    visit(selectedId, 2);
    return result;
  }, [selectedId, focusMode, services, directDependents]);
  const impactIds = useMemo(
    () =>
      new Set(
        demo?.affected_service_ids ??
          selectedIncident?.affected_service_ids ??
          [],
      ),
    [demo?.affected_service_ids, selectedIncident?.affected_service_ids],
  );
  const graphServices = useMemo(() => {
    const base = filteredServices.filter(
      (item) => !relatedIds || relatedIds.has(item.service.id),
    );
    if (!blastRadius) return base;
    const allowed = new Set(
      [
        demo?.root_cause_service_id ?? selectedIncident?.root_service_id,
        ...impactIds,
      ].filter(Boolean),
    );
    return base.filter((item) => allowed.has(item.service.id));
  }, [
    filteredServices,
    relatedIds,
    blastRadius,
    demo?.root_cause_service_id,
    selectedIncident?.root_service_id,
    impactIds,
  ]);
  const componentServices = useMemo(() => {
    if (topologyLocation.level !== "components") return graphServices;
    if (componentScope) {
      const members = new Set(componentScope.memberIds);
      return graphServices.filter((item) => members.has(item.service.id));
    }
    return applicationFilter !== "all"
      ? graphServices.filter(
          (item) => applicationName(item) === applicationFilter,
        )
      : graphServices;
  }, [topologyLocation.level, applicationFilter, componentScope, graphServices]);
  const activeGraphServices =
    topologyLocation.level === "components" ? componentServices : graphServices;
  const rootCauseId =
    demo?.root_cause_service_id ?? selectedIncident?.root_service_id ?? null;
  const legacyNodes = useMemo(
    () =>
      topologyLocation.level === "components"
        ? topologyLayout(activeGraphServices, rootCauseId, impactIds)
        : applicationTopologyLayout(
            activeGraphServices,
            rootCauseId,
            impactIds,
          ),
    [topologyLocation.level, activeGraphServices, rootCauseId, impactIds],
  );
  const legacyEdges = useMemo<Edge[]>(
    () =>
      topologyLocation.level !== "components"
        ? applicationEdges(
            activeGraphServices,
            topologyMode,
            impactIds,
            rootCauseId,
          )
        : activeGraphServices.flatMap((snapshot) =>
            snapshot.service.depends_on
              .filter((dependencyId) =>
                activeGraphServices.some(
                  (item) => item.service.id === dependencyId,
                ),
              )
              .map((dependencyId) => ({
                id: `${dependencyId}-${snapshot.service.id}`,
                source: dependencyId,
                target: snapshot.service.id,
                animated: effectiveStatus(snapshot) !== "healthy",
                className: `edge-${effectiveStatus(snapshot)}${blastRadius && !impactIds.has(snapshot.service.id) ? " edge-dimmed" : ""}`,
                markerEnd: { type: MarkerType.ArrowClosed },
              })),
          ),
    [
      topologyLocation.level,
      activeGraphServices,
      impactIds,
      blastRadius,
      rootCauseId,
      topologyMode,
    ],
  );
  const semanticView: SemanticView = topologyLocation.level;
  const semanticGraph = useMemo(
    () =>
      semanticTopology
        ? semanticTopologyGraph(
            semanticTopology,
            semanticView,
            semanticView === "components"
              ? topologyLocation.applicationId
              : topologyLocation.domainId,
            topologyMode === "impact" || blastRadius,
            search.trim(),
            statusFilter,
            {
              serviceFacts: (id) => {
                const item = serviceById.get(id);
                return item
                  ? { criticality: item.service.criticality, flapping: item.flapping }
                  : undefined;
              },
              serviceFilter: attributeFiltersActive
                ? (id) => {
                    const item = serviceById.get(id);
                    return item ? matchesAttributeFilters(item) : false;
                  }
                : undefined,
            },
          )
        : null,
    [
      semanticTopology,
      semanticView,
      topologyLocation.domainId,
      topologyLocation.applicationId,
      topologyMode,
      blastRadius,
      search,
      statusFilter,
      serviceById,
      attributeFiltersActive,
      matchesAttributeFilters,
    ],
  );
  const graphNodes = semanticGraph?.nodes ?? legacyNodes;
  const baseEdges = semanticGraph?.edges ?? legacyEdges;
  // Positions while a node is being dragged; cleared once the saved layout
  // comes back from the server.
  const [dragPositions, setDragPositions] = useState<Record<string, { x: number; y: number }>>({});
  // React Flow hides a node without known dimensions until it has measured it.
  // Rebuilding the nodes on every live refresh without passing these on hid the
  // whole map for a frame, and a focused node lost keyboard focus with it.
  const [nodeSizes, setNodeSizes] = useState<Record<string, { width: number; height: number }>>({});
  const onNodesChange = useCallback((changes: NodeChange<ServiceNode>[]) => {
    const moved: Record<string, { x: number; y: number }> = {};
    const sized: Record<string, { width: number; height: number }> = {};
    for (const change of changes) {
      if (change.type === "position" && change.position) moved[change.id] = change.position;
      if (change.type === "dimensions" && change.dimensions) sized[change.id] = change.dimensions;
    }
    setNodeSizes((current) =>
      Object.entries(sized).some(([id, size]) =>
        current[id]?.width !== size.width || current[id]?.height !== size.height)
        ? { ...current, ...sized }
        : current);
    if (Object.keys(moved).length) setDragPositions((current) => ({ ...current, ...moved }));
  }, []);
  // Nodes drawn somewhere other than the automatic layout: their ELK routes
  // point at the old place, so edges touching them use a plain path.
  const movedNodeIds = useMemo(() => {
    const ids = new Set(Object.keys(dragPositions));
    for (const item of services) {
      if (item.service.layout_pinned && item.service.layout_x != null) ids.add(item.service.id);
    }
    return ids;
  }, [dragPositions, services]);
  const incidentNodeIds = useMemo(
    () => new Set(graphNodes.filter((node) => node.data.rootCause || node.data.impacted).map((node) => node.id)),
    [graphNodes],
  );
  const edges = useMemo<Edge[]>(
    () =>
      baseEdges.map((edge) => {
        const touchesSelected = Boolean(
          selectedId && (edge.source === selectedId || edge.target === selectedId),
        );
        const touchesHovered = Boolean(
          hoveredNodeId &&
            (edge.source === hoveredNodeId || edge.target === hoveredNodeId),
        );
        // The incident path: the root cause's own relations, or at domain and
        // application level any relation between two nodes the incident touches.
        const incidentPath = Boolean(
          (rootCauseId &&
            (edge.source === rootCauseId || edge.target === rootCauseId) &&
            (impactIds.has(edge.source) || impactIds.has(edge.target))) ||
            (incidentNodeIds.has(edge.source) && incidentNodeIds.has(edge.target)),
        );
        return {
          ...edge,
          type: "living",
          data: {
            relation: edge.className?.includes("routes")
              ? "routes_to"
              : edge.className?.includes("review") || edge.className?.includes("communicates")
                ? "review"
                : "depends_on",
            selected: edge.id === selectedEdgeId,
            route:
              movedNodeIds.has(edge.source) || movedNodeIds.has(edge.target)
                ? undefined
                : layoutRoutes[edge.id],
            signal:
              edge.id === selectedEdgeId ||
              touchesSelected ||
              touchesHovered ||
              incidentPath,
            // Only the incident path carries the travelling light pulse.
            pulse: incidentPath,
            // Hovering a node fades every relation that does not touch it.
            dimmed: Boolean(hoveredNodeId) && !touchesHovered,
          },
        };
      }),
    [
      baseEdges,
      hoveredNodeId,
      impactIds,
      incidentNodeIds,
      layoutRoutes,
      movedNodeIds,
      rootCauseId,
      selectedEdgeId,
      selectedId,
    ],
  );
  const verticalMap = topologyLocation.level === "domains" && (compactViewport ||
    (inspectorOpen && Boolean(selectedId || selectedEdgeId)));
  const graphLayoutKey = useMemo(
    () => topologyStructureKey(graphNodes, edges),
    [graphNodes, edges],
  );
  // Node IDs alone cannot tell a portrait layout from a landscape layout.
  const [laidOutVertical, setLaidOutVertical] = useState<boolean | null>(null);
  const autoArrangeGraph = async () => {
    const layout = await arrangeTopology(graphNodes, edges, verticalMap);
    setLayoutPositions(layout.positions);
    setLayoutRoutes(layout.routes);
  };
  useEffect(() => {
    if (panel !== "topology" || graphListView || !graphNodes.length) return;
    let active = true;
    void arrangeTopology(graphNodes, edges, verticalMap).then((layout) => {
      if (!active) return;
      setLaidOutVertical(verticalMap);
      setLayoutPositions(layout.positions);
      setLayoutRoutes(layout.routes);
    });
    return () => {
      active = false;
    };
    // Layout work is keyed only by structure; health updates retain positions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphLayoutKey, panel, graphListView, verticalMap]);
  const nodes = useMemo(
    () =>
      graphNodes.map((node, index): ServiceNode => {
        const service = serviceById.get(node.id)?.service;
        // An operator-pinned position wins over the automatic layout.
        const pinned =
          service?.layout_pinned && service.layout_x != null && service.layout_y != null
            ? { x: service.layout_x, y: service.layout_y }
            : undefined;
        return {
          ...node,
          ariaLabel: nodeAriaLabel(node.data),
          data: node.data.memberIds
            ? {
                ...node.data,
                memberStatuses: node.data.memberIds
                  .flatMap((id) => {
                    const member = serviceById.get(id);
                    return member ? [effectiveStatus(member)] : [];
                  })
                  .sort((left, right) => STATUS_ORDER.indexOf(left) - STATUS_ORDER.indexOf(right)),
              }
            : node.data,
          style: { ...node.style, "--i": Math.min(index, 12) } as CSSProperties,
          position: dragPositions[node.id] ?? pinned ?? layoutPositions[node.id] ?? node.position,
        };
      }),
    [graphNodes, layoutPositions, dragPositions, serviceById],
  );
  const graphMotion = useTopologyMotion(nodes, edges, { hoveredNodeId, selectedId: inspectorOpen ? selectedId : null,
    selectedEdgeId: inspectorOpen ? selectedEdgeId : null, animateLayout: motion && !editMode });
  const measuredNodes = useMemo(
    () => graphMotion.nodes.map((node) => (nodeSizes[node.id] ? { ...node, measured: nodeSizes[node.id] } : node)),
    [graphMotion.nodes, nodeSizes],
  );
  function openGraphNode(node: ServiceNode | Node, animated = true) {
    const data = node.data as ServiceNodeData;
    const descends = data.nodeKind === "domain" || data.nodeKind === "application" || node.id.startsWith("app:");
    const instance = flowInstance.current;
    const internal = instance?.getInternalNode(node.id);
    if (descends && animated && motion && instance && internal && !graphListView) {
      // Dive into the node first, then swap the level underneath.
      const width = internal.measured.width ?? NODE_WIDTH;
      const height = internal.measured.height ?? NODE_HEIGHT;
      document.querySelector(".flow-host")?.classList.add("is-drilling");
      void instance.setCenter(
        internal.internals.positionAbsolute.x + width / 2,
        internal.internals.positionAbsolute.y + height / 2,
        { zoom: Math.min(instance.getZoom() * 1.9, 2.4), duration: 260 },
      );
      window.setTimeout(() => openGraphNode(node, false), 240);
      // Never leave the map hidden if the level did not change.
      window.setTimeout(() => document.querySelector(".flow-host")?.classList.remove("is-drilling"), 900);
      return;
    }
    setSelectedEdgeId(null);
    if (descends) drillFocus.current = true;
    if (data.nodeKind === "domain") {
      setTopologyLocation(domainLocation(node.id));
      setComponentScope(null);
      setTopologyMode("landscape");
    } else if (
      data.nodeKind === "application" ||
      node.id.startsWith("app:")
    ) {
      const members = data.memberIds ?? [];
      setComponentScope({ label: data.name, memberIds: members });
      setTopologyLocation(applicationLocation(data.domainId ?? null, node.id));
      setApplicationFilter("all");
      setTopologyMode("landscape");
      const member =
        members.find((id) => id === rootCauseId) ?? members[0];
      if (member) setSelectedId(member);
    } else setSelectedId(node.id);
    setInspectorOpen(true);
    setPanel("topology");
  }

  function onGraphKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    // React Flow focuses node wrappers (Tab) but Enter/Space only toggles
    // its internal selection; open the node like a click does.
    if (event.key !== "Enter" && event.key !== " ") return;
    const target = (event.target as HTMLElement).closest<HTMLElement>(".react-flow__node");
    const node = target?.dataset.id ? nodes.find((item) => item.id === target.dataset.id) : undefined;
    if (!node) return;
    event.preventDefault();
    openGraphNode(node);
  }

  const selected =
    serviceById.get(selectedId ?? "") ??
    (showHidden && panel === "services" ? hiddenSnapshots.find((item) => item.service.id === selectedId) : null) ?? null;
  const hasCurrentHistory = Boolean(
    selectedId && historyServiceId === selectedId,
  );
  const selectedEdge =
    edgeEvidence.find((item) => item.id === selectedEdgeId) ?? null;
  const selectedRoot = incident?.candidates.find(candidate => candidate.service_id === selectedId);
  const componentPath = semanticTopology?.components.find(component => component.service_id === selectedId);
  const selectedIsRootCause = Boolean(
    selected &&
    (selectedRoot || demo?.root_cause_service_id === selected.service.id ||
      selectedIncident?.root_service_id === selected.service.id),
  );
  // Every count in the shell, rail, lenses and overview comes from here.
  const summary = useMemo(
    () => systemSummary(services, incident, Boolean(lastUpdatedAt)),
    [services, incident, lastUpdatedAt],
  );
  const counts = summary.byStatus;
  const unresolvedComponentCount = summary.unresolved;
  const resolvedComponentCount = summary.resolved;
  const coverageCounts = summary.coverage;
  const visibleSuggestions = useMemo(
    () => filterSuggestions(discoverySuggestions, {
      query: suggestionSearch,
      confidence: suggestionConfidence,
      type: suggestionType,
    }),
    [discoverySuggestions, suggestionSearch, suggestionConfidence, suggestionType],
  );
  // The overview holds every active incident and the newest closed ones;
  // older pages are added on request and never replace fresher records.
  const allIncidents = useMemo(() => {
    const current = incident?.incidents ?? [];
    const known = new Set(current.map((item) => item.id));
    return [...current, ...olderIncidents.filter((item) => !known.has(item.id))];
  }, [incident, olderIncidents]);
  const totalIncidents = Math.max(incident?.total_incidents ?? 0, allIncidents.length);
  const loadOlderIncidents = async () => {
    const oldest = allIncidents.filter((item) => item.status === "resolved").at(-1);
    setOlderBusy(true);
    try {
      const page = await api.olderIncidents(oldest?.detected_at ?? new Date().toISOString());
      // Keep what is loaded now: newer incidents push it off the live page later.
      setOlderIncidents([...allIncidents, ...page.incidents]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Oudere incidenten laden is mislukt");
    } finally {
      setOlderBusy(false);
    }
  };
  const openSuggestionCount = Math.max(discoveryStatus?.open_suggestions ?? 0, discoverySuggestions.length);
  const visibleIncidents = useMemo(
    () => allIncidents.filter((item) =>
      (incidentStatusFilter === "all" ||
        (incidentStatusFilter === "active" ? item.status !== "resolved" : item.status === incidentStatusFilter)) &&
      (!incidentSearch.trim() || `${item.title} ${item.root_service_name} ${item.root_cause_reason}`
        .toLowerCase().includes(incidentSearch.trim().toLowerCase())),
    ),
    [allIncidents, incidentSearch, incidentStatusFilter],
  );
  const selectedDomain = semanticTopology?.domains.find(
    (item) => item.id === topologyLocation.domainId,
  );
  const selectedApplication = semanticTopology?.applications.find(
    (item) => item.id === topologyLocation.applicationId,
  );
  const activeTopologyFilters: Array<{
    label: string;
    value: string;
    /** What the chip shows: the value in operator words. */
    text: string;
    clear: () => void;
  }> = [
    {
      label: "Status",
      value: statusFilter,
      text: statusFilter === "problems" ? "problemen" : statusFilter === "unresolved" ? "onopgelost" : statusFilter === "all" ? "alle" : statusText(statusFilter).toLowerCase(),
      clear: () => setStatusFilter("all"),
    },
    { label: "Bewaking", value: monitoringFilter, text: monitoringFilter === "all" ? "alle" : monitoringLabel(monitoringFilter).toLowerCase(), clear: () => setMonitoringFilter("all") },
    { label: "Domein", value: domainFilter, text: domainFilter, clear: () => setDomainFilter("all") },
    { label: "Applicatie", value: serviceApplicationFilter, text: serviceApplicationFilter, clear: () => setServiceApplicationFilter("all") },
    { label: "Omgeving", value: environmentFilter, text: environmentFilter, clear: () => setEnvironmentFilter("all") },
    { label: "Kritiek", value: criticalityFilter, text: criticalityFilter === "all" ? "alle" : criticalityText(criticalityFilter as Criticality).toLowerCase(), clear: () => setCriticalityFilter("all") },
    { label: "Levenscyclus", value: lifecycleFilter, text: lifecycleText(lifecycleFilter), clear: () => setLifecycleFilter("all") },
  ];

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === "Escape" && walkthroughOpen && !target?.closest("dialog")) {
        setWalkthroughOpen(false);
        return;
      }
      if (
        event.key === "Escape" &&
        panel === "topology" &&
        inspectorOpen &&
        target &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !target.closest("dialog, .actions-menu, .filter-popover")
      ) {
        event.preventDefault();
        setInspectorOpen(false);
        return;
      }
      if (
        !target ||
        panel !== "topology" ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
        target.isContentEditable ||
        isTopologyRoot(topologyLocation)
      )
        return;
      if (event.key === "Escape" || event.key === "Backspace") {
        event.preventDefault();
        setTopologyLocation((location) => topologyUp(location));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [panel, topologyLocation, inspectorOpen, walkthroughOpen]);

  // Fit once per view (navigation, mode, demo) after its layout is ready.
  // Health refreshes and services arriving over SSE keep the user's zoom.
  const fittedViewKey = useRef<string | null>(null);
  const viewKey = JSON.stringify([
    panel,
    topologyLocation.level,
    topologyLocation.domainId,
    topologyLocation.applicationId,
    topologyMode,
    focusMode,
    blastRadius,
    graphListView,
    verticalMap,
    presentation,
    Boolean(semanticGraph),
    Boolean(demo?.active),
  ]);
  // Few nodes at the top level: let them grow a little into the space.
  const fitMaxZoom = graphNodes.length <= 4 ? (presentation ? 1.85 : 1.5) : 1.1;
  const layoutReady =
    laidOutVertical === verticalMap && graphNodes.length > 0 && graphNodes.every((node) => layoutPositions[node.id]);
  const fittedLevel = useRef(topologyLocation.level);
  const lastLevelFit = useRef<string | null>(null);
  useEffect(() => {
    if (panel !== "topology" || !layoutReady || !flowInstance.current) return;
    if (fittedViewKey.current === viewKey) return;
    fittedViewKey.current = viewKey;
    lastLevelFit.current = viewKey;
    // Going a level deeper grows the new level out of the node you opened;
    // going up settles it from slightly larger. Other view changes just ease.
    const depth = { domains: 0, applications: 1, components: 2 } as const;
    const direction = Math.sign(depth[topologyLocation.level] - depth[fittedLevel.current]);
    fittedLevel.current = topologyLocation.level;
    const frame = window.requestAnimationFrame(() => {
      const instance = flowInstance.current;
      if (!instance) return;
      document.querySelector(".flow-host")?.classList.remove("is-drilling");
      if (!motion || !direction) {
        void instance.fitView({ padding: 0.1, maxZoom: fitMaxZoom, duration: motion ? 320 : 0 });
        return;
      }
      void instance.fitView({ padding: 0.1, maxZoom: fitMaxZoom, duration: 0 }).then(() => {
        const target = instance.getViewport();
        const width = document.querySelector(".flow-host")?.clientWidth ?? 0;
        const height = document.querySelector(".flow-host")?.clientHeight ?? 0;
        const from = direction > 0 ? 0.72 : 1.3;
        // Scale around the canvas centre, then ease into the fitted view.
        void instance
          .setViewport({
            zoom: target.zoom * from,
            x: width / 2 - (width / 2 - target.x) * from,
            y: height / 2 - (height / 2 - target.y) * from,
          })
          .then(() => instance.setViewport(target, { duration: 420 }));
      });
    });
    return () => window.cancelAnimationFrame(frame);
    // fitMaxZoom and motion are read at fit time; the view key drives it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, layoutReady, panel]);

  // After drilling, keyboard focus moves to the selected node (or the first
  // one) instead of falling back to the page.
  useEffect(() => {
    if (!drillFocus.current || panel !== "topology" || !layoutReady) return;
    // React Flow keeps nodes hidden until measured, so retry for a few frames.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const host = document.querySelector(".flow-host");
      const target =
        host?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(selectedId ?? "")}"]`) ??
        host?.querySelector<HTMLElement>(".react-flow__node");
      target?.focus({ preventScroll: true });
      if ((target && document.activeElement === target) || ++tries > 40) {
        drillFocus.current = false;
        return;
      }
      frame = window.requestAnimationFrame(attempt);
    };
    frame = window.requestAnimationFrame(attempt);
    return () => window.cancelAnimationFrame(frame);
  }, [viewKey, layoutReady, panel, selectedId]);

  // The inspector takes a column from the map; refit so nothing slides out of view.
  const inspectorVisible = inspectorOpen && Boolean(selectedId || selectedEdgeId);
  useEffect(() => {
    if (panel !== "topology" || !layoutReady) return;
    // A level change in the same render already fitted to the new columns.
    if (lastLevelFit.current === viewKey) {
      lastLevelFit.current = null;
      return;
    }
    const timer = window.setTimeout(
      () => flowInstance.current?.fitView({ padding: 0.1, maxZoom: fitMaxZoom, duration: motion ? 320 : 0 }),
      motion ? 220 : 0,
    );
    return () => window.clearTimeout(timer);
    // The effect above takes care of level changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectorVisible, panel, viewKey]);

  const clearMessages = () => {
    setError(null);
    setNotice(null);
  };
  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormOpen(false);
  };
  const payloadFromForm = (): ServiceInput => {
    const common = {
      name: form.name,
      kind: form.kind,
      depends_on: form.depends_on,
      description: form.description,
      tags: form.tags
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
      group: form.group,
      environment: form.environment,
      criticality: form.criticality,
      interval_seconds: form.interval_seconds,
      timeout_seconds: form.timeout_seconds,
      retries: form.retries,
      failure_threshold: form.failure_threshold,
      recovery_threshold: form.recovery_threshold,
      availability_target: form.availability_target,
      enabled: form.enabled,
      monitoring_enabled: form.monitoring_enabled,
      application: form.application || undefined,
      domain: form.domain || undefined,
      component_role: form.component_role,
      application_locked: form.application_locked,
      domain_locked: form.domain_locked,
      component_role_locked: form.component_role_locked,
      source_type: form.source_type,
      source_ref: form.source_ref,
      category: form.category,
      visibility: form.visibility,
      lifecycle: form.lifecycle,
      first_seen_at: form.first_seen_at,
      last_seen_at: form.last_seen_at,
      last_discovery_status: form.last_discovery_status,
      container_image: form.container_image,
      compose_project: form.compose_project,
      layout_x: form.layout_x,
      layout_y: form.layout_y,
      layout_pinned: form.layout_pinned,
      maintenance_enabled: form.maintenance_enabled,
      maintenance_reason: form.maintenance_reason,
    };
    // Endpoint fields of the other kinds are cleared explicitly, so switching
    // kind on an existing service cannot leave a stale URL or port behind.
    if (form.kind === "http")
      return { ...common, kind: "http", url: form.url, host: undefined, port: undefined };
    if (form.kind === "dns")
      return { ...common, kind: "dns", host: form.host, url: undefined, port: undefined };
    const port = Number(form.port);
    return {
      ...common,
      kind: form.kind,
      host: form.host,
      url: undefined,
      // An empty field must not become port 0 (or NaN, serialized as null).
      port: form.port === undefined || !Number.isFinite(port) ? undefined : port,
    };
  };
  const payloadFromService = (
    service: ServiceSnapshot["service"],
    overrides: Partial<ServiceInput> = {},
  ): ServiceInput => ({
    name: service.name,
    kind: service.kind,
    url: service.url ?? undefined,
    host: service.host ?? undefined,
    port: service.port ?? undefined,
    depends_on: [...service.depends_on],
    description: service.description ?? undefined,
    tags: [...service.tags],
    group: service.group ?? undefined,
    environment: service.environment ?? undefined,
    owner: service.owner ?? undefined,
    enabled: service.enabled,
    monitoring_enabled: service.monitoring_enabled,
    application: service.application ?? undefined,
    domain: service.domain ?? undefined,
    component_role: service.component_role,
    application_locked: service.application_locked,
    domain_locked: service.domain_locked,
    component_role_locked: service.component_role_locked,
    criticality: service.criticality,
    category: service.category,
    visibility: service.visibility,
    lifecycle: service.lifecycle,
    source_type: service.source_type ?? undefined,
    source_ref: service.source_ref ?? undefined,
    first_seen_at: service.first_seen_at ?? undefined,
    last_seen_at: service.last_seen_at ?? undefined,
    last_discovery_status: service.last_discovery_status ?? undefined,
    container_image: service.container_image ?? undefined,
    compose_project: service.compose_project ?? undefined,
    layout_x: service.layout_x ?? undefined,
    layout_y: service.layout_y ?? undefined,
    layout_pinned: service.layout_pinned,
    interval_seconds: service.interval_seconds ?? undefined,
    timeout_seconds: service.timeout_seconds ?? undefined,
    retries: service.retries ?? undefined,
    failure_threshold: service.failure_threshold,
    recovery_threshold: service.recovery_threshold,
    expected_status_min: service.expected_status_min ?? undefined,
    expected_status_max: service.expected_status_max ?? undefined,
    availability_target: service.availability_target ?? undefined,
    maintenance_enabled: service.maintenance_enabled,
    maintenance_reason: service.maintenance_reason ?? undefined,
    ...overrides,
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    clearMessages();
    try {
      // Updates replace the whole record. Start from the stored service so
      // fields the form does not show (owner, expected status range, …) are
      // kept instead of silently reset.
      const existing = editingId
        ? services.find((item) => item.service.id === editingId)?.service
        : undefined;
      const payload = existing
        ? payloadFromService(existing, payloadFromForm())
        : payloadFromForm();
      const service = editingId
        ? await api.updateService(editingId, payload)
        : await api.createService(payload);
      setSelectedId(service.id);
      setNotice(editingId ? "Service bijgewerkt." : "Service toegevoegd.");
      resetForm();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Service opslaan mislukt");
    }
  };
  const beginEdit = (snapshot: ServiceSnapshot) => {
    const service = snapshot.service;
    setEditingId(service.id);
    setForm({
      name: service.name,
      kind: service.kind,
      url: service.url ?? "",
      host: service.host ?? "",
      port: service.port ?? undefined,
      depends_on: [...service.depends_on],
      tags: service.tags.join(", "),
      group: service.group ?? "",
      environment: service.environment ?? "",
      application: service.application ?? "",
      domain: service.domain ?? "",
      component_role: service.component_role,
      application_locked: service.application_locked,
      domain_locked: service.domain_locked,
      component_role_locked: service.component_role_locked,
      criticality: service.criticality,
      category: service.category,
      visibility: service.visibility,
      lifecycle: service.lifecycle,
      description: service.description ?? "",
      interval_seconds: service.interval_seconds ?? undefined,
      timeout_seconds: service.timeout_seconds ?? undefined,
      retries: service.retries ?? undefined,
      failure_threshold: service.failure_threshold,
      recovery_threshold: service.recovery_threshold,
      availability_target: service.availability_target ?? undefined,
      enabled: service.enabled,
      monitoring_enabled: service.monitoring_enabled,
      source_type: service.source_type ?? undefined,
      source_ref: service.source_ref ?? undefined,
      first_seen_at: service.first_seen_at ?? undefined,
      last_seen_at: service.last_seen_at ?? undefined,
      last_discovery_status: service.last_discovery_status ?? undefined,
      container_image: service.container_image ?? undefined,
      compose_project: service.compose_project ?? undefined,
      maintenance_enabled: service.maintenance_enabled,
      maintenance_reason: service.maintenance_reason ?? undefined,
      layout_x: service.layout_x ?? undefined,
      layout_y: service.layout_y ?? undefined,
      layout_pinned: service.layout_pinned,
    });
    setFormOpen(true);
    setInspectorOpen(true);
    setPanel("services");
  };
  const probe = async (serviceId: string) => {
    clearMessages();
    setBusyId(serviceId);
    try {
      await api.probeService(serviceId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Controle mislukt");
    } finally {
      setBusyId(null);
    }
  };
  const probeAll = async () => {
    clearMessages();
    setBusyAll(true);
    try {
      const result = await api.probeAll();
      setNotice(`${result.completed}/${result.requested} controles voltooid.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulkcontrole mislukt");
    } finally {
      setBusyAll(false);
    }
  };
  const removeSelected = async () => {
    if (!selected) return;
    const dependents = services
      .filter((item) => item.service.depends_on.includes(selected.service.id))
      .map((item) => item.service.name);
    const impact = dependents.length
      ? `

${dependents.length} service(s) zijn ervan afhankelijk en verliezen die afhankelijkheid: ${dependents.join(", ")}.`
      : "";
    if (
      !window.confirm(
        `${selected.service.name} verwijderen?${impact} De controlegeschiedenis wordt ook verwijderd. Dit kan niet ongedaan worden gemaakt.`,
      )
    )
      return;
    clearMessages();
    try {
      await api.deleteService(selected.service.id);
      setSelectedId(null);
      setNotice(`${selected.service.name} verwijderd.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verwijderen mislukt");
    }
  };
  const focusDemo = (result: DemoState) => {
    setSelectedId(result.root_cause_service_id);
    // The demo story starts at the root cause, so show it in the inspector.
    setInspectorOpen(true);
    setDemoStep(0);
    setTopologyLocation(topologyRoot());
    setTopologyMode("landscape");
    setBlastRadius(false);
    setPanel("topology");
    demoFocusApplied.current = true;
  };
  const startDemo = async () => {
    clearMessages();
    setDemoBusy(true);
    try {
      const result = await api.loadDemo();
      setDemoConfirm(false);
      await refresh();
      focusDemo(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo laden mislukt");
    } finally {
      setDemoBusy(false);
    }
  };
  const loadDemo = async () => {
    clearMessages();
    if (demo?.active) {
      await resetDemo();
      return;
    }
    if (services.length) {
      setDemoConfirm(true);
      return;
    }
    await startDemo();
  };
  const resetDemo = async () => {
    clearMessages();
    setDemoBusy(true);
    try {
      const result = await api.resetDemo();
      await refresh();
      focusDemo(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo opnieuw starten mislukt");
    } finally {
      setDemoBusy(false);
    }
  };
  const exitDemo = async () => {
    clearMessages();
    setDemoBusy(true);
    try {
      const result = await api.exitDemo();
      demoFocusApplied.current = false;
      setDemoStep(0);
      setSelectedId(null);
      setNotice(
        result.restored
          ? "Demo afgesloten. Je vorige topologie is hersteld."
          : "Geen actieve demosessie.",
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo afsluiten mislukt");
    } finally {
      setDemoBusy(false);
    }
  };
  const setDemoWalkthroughStep = (step: number) => {
    setDemoStep(step);
    setPanel("topology");
    setInspectorOpen(true);
    if (step === 0) {
      setTopologyLocation(topologyRoot());
      setTopologyMode("landscape");
      setBlastRadius(false);
      return;
    }
    if (step === 1) {
      const dataDomain = semanticTopology?.domains.find(
        (item) => item.name === "Data",
      );
      if (dataDomain) setTopologyLocation(domainLocation(dataDomain.id));
      setTopologyMode("landscape");
      setBlastRadius(false);
      return;
    }
    if (step === 2) {
      setTopologyLocation(topologyRoot());
      setTopologyMode("impact");
      setBlastRadius(true);
      return;
    }
    setSelectedId(demo?.root_cause_service_id ?? null);
    setTopologyLocation(topologyRoot());
    setTopologyMode("impact");
    setBlastRadius(true);
  };
  const exportConfig = async (format: "yaml" | "json") => {
    clearMessages();
    try {
      const content = await api.exportConfig(format);
      downloadText(
        `servicemap.${format}`,
        content,
        format === "json" ? "application/json" : "application/yaml",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Exporteren mislukt");
    }
  };
  const loadCurrentConfig = async () => {
    clearMessages();
    try {
      setConfigText(await api.exportConfig(configFormat));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Configuratie laden mislukt");
    }
  };
  const importConfig = async () => {
    if (
      configMode === "replace" &&
      !window.confirm(
        `Vervangen verwijdert alle huidige services, samen met elk incident en elke gebeurtenis, ` +
          "en houdt alleen de services uit dit document over. Dit kan niet ongedaan worden gemaakt. Doorgaan?",
      )
    )
      return;
    clearMessages();
    try {
      setConfigBusy(true);
      const result = await api.importConfig(
        configText,
        configFormat,
        configMode,
      );
      setNotice(
        `Configuratie toegepast: ${result.created} aangemaakt, ${result.updated} bijgewerkt.`,
      );
      setSelectedId(null);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Importeren mislukt");
    } finally { setConfigBusy(false); }
  };
  const discoverDocker = async () => {
    clearMessages();
    setDockerBusy(true);
    try {
      const result = await api.discoverDocker(dockerHost || undefined);
      setDockerCandidates(result.candidates);
      setNotice(
        `${result.candidates.length} Docker-containers gevonden om na te kijken.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Docker-detectie mislukt");
    } finally {
      setDockerBusy(false);
    }
  };
  const runProductionDiscovery = async () => {
    clearMessages();
    setDiscoveryBusy(true);
    try {
      const result: DiscoveryResult = await api.runDiscovery(
        dockerHost,
        appopsUrl || undefined,
        false,
      );
      setDiscoveryRun(result.run);
      setDiscoveryItems(result.observations);
      setDiscoverySuggestions(
        result.suggestions.filter((item) => item.status === "open"),
      );
      setDockerCandidates(result.candidates);
      setDiscoveryStatus({
        current: null,
        last_completed: result.run,
        active: false,
      });
      setNotice(
        `Detectie klaar: ${result.run.diff.new} nieuw, ${result.run.diff.changed} gewijzigd, ${result.run.diff.missing} ontbrekend, ${result.run.diff.new_suggestions} nieuwe voorstellen.`,
      );
      await refreshDiscovery();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Productiedetectie mislukt",
      );
    } finally {
      setDiscoveryBusy(false);
    }
  };
  const reconcileProduction = async () => {
    clearMessages();
    setDiscoveryBusy(true);
    try {
      const result = await api.reconcileDiscovery(discoveryRun?.id, true);
      setReconcileConfirm(false);
      setDiscoveryRun(result.run);
      setNotice(
        `Canonieke topologie bijgewerkt: ${result.created} services aangemaakt, ${result.updated} gewijzigd, ${result.accepted_relations} relaties met hoge zekerheid aanvaard.`,
      );
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Detectie verwerken mislukt",
      );
    } finally {
      setDiscoveryBusy(false);
    }
  };
  const repairDiscoveredProbes = async (dryRun: boolean) => {
    clearMessages();
    setDiscoveryBusy(true);
    try {
      const report = await api.repairDiscoveredProbes(dryRun, discoveryRun?.id);
      setProbeRepair(report);
      setNotice(
        dryRun
          ? `Voorbeeld controleveiligheid: ${report.changed} services zouden wijzigen; ${report.disabled_unsafe} onveilige controles zouden worden uitgeschakeld.`
          : `Controleveiligheid toegepast: ${report.changed} services bijgewerkt; ${report.resolved_incidents} valse incidenten opgelost.`,
      );
      if (!dryRun) await refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gevonden controles herstellen mislukt",
      );
    } finally {
      setDiscoveryBusy(false);
    }
  };
  const reviewSuggestion = async (
    suggestionId: string,
    action: "accept" | "reject",
  ) => {
    clearMessages();
    setDiscoveryBusy(true);
    try {
      if (action === "accept") await api.acceptSuggestion(suggestionId);
      else await api.rejectSuggestion(suggestionId);
      await refresh();
      setNotice(
        action === "accept"
          ? "Detectievoorstel aanvaard."
          : "Detectievoorstel afgewezen.",
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Detectievoorstel bijwerken mislukt",
      );
    } finally {
      setDiscoveryBusy(false);
    }
  };
  const prefillDockerCandidate = (
    candidate: DockerCandidate,
    suggestion = candidate.suggestions[0],
  ) => {
    if (!suggestion) return;
    setEditingId(null);
    setForm({
      ...emptyForm(),
      name: suggestion.name,
      kind: suggestion.kind,
      url: suggestion.url ?? "",
      host: suggestion.host ?? "",
      port: suggestion.port ?? undefined,
      group: suggestion.group ?? "",
      category: suggestion.category,
      depends_on: [],
      tags: "docker-discovery",
      source_type: suggestion.source_type ?? "docker",
      source_ref:
        suggestion.stable_source_ref ??
        suggestion.source_ref ??
        `docker:${candidate.container_id}`,
    });
    setFormOpen(true);
    setPanel("services");
    setNotice(
      "Docker-voorstel overgenomen in het serviceformulier. Kijk het na voor je opslaat.",
    );
  };
  const persistNodePosition = async (node: ServiceNode) => {
    const snapshot = services.find((item) => item.service.id === node.id);
    if (!snapshot || !editMode) return;
    try {
      await api.updateService(
        node.id,
        payloadFromService(snapshot.service, {
          layout_x: node.position.x,
          layout_y: node.position.y,
          layout_pinned: true,
        }),
      );
      setNotice(`Positie van ${snapshot.service.name} opgeslagen.`);
      await refresh();
      setDragPositions((current) => {
        const next = { ...current };
        delete next[node.id];
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Positie opslaan mislukt",
      );
    }
  };
  const createManualEdge = async (connection: Connection) => {
    if (
      !editMode ||
      !connection.source ||
      !connection.target ||
      connection.source === connection.target
    )
      return;
    clearMessages();
    try {
      // Edges render dependency -> dependent, so a connection drawn from A to
      // B means "B depends on A": the new arrow appears exactly as drawn.
      const dependency = services.find(
        (item) => item.service.id === connection.source,
      )?.service;
      const dependent = services.find(
        (item) => item.service.id === connection.target,
      )?.service;
      if (!dependent || !dependency) return;
      await api.createEdge({
        source_service_id: dependent.id,
        target_service_id: dependency.id,
        relation_type: "depends_on",
        lock: true,
        explanation: "Handmatige afhankelijkheid aangemaakt in de bewerkmodus van de topologie",
      });
      setNotice(`${dependent.name} is nu afhankelijk van ${dependency.name}.`);
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Afhankelijkheid aanmaken mislukt",
      );
    }
  };
  const handleEdgeAction = async (
    action: "confirm" | "reject" | "lock" | "remove",
  ) => {
    if (!selectedEdgeId) return;
    if (
      (action === "remove" || action === "reject") &&
      !window.confirm(
        action === "remove"
          ? "Deze relatie uit de topologie verwijderen? Gezondheid wordt er dan niet meer langs doorgegeven."
          : "Deze relatie afwijzen? Ze wordt uit de topologie verwijderd en niet opnieuw voorgesteld.",
      )
    )
      return;
    clearMessages();
    try {
      await api.edgeAction(selectedEdgeId, action);
      setSelectedEdgeId(null);
      await refresh();
      const label = {
        confirm: "confirmed",
        reject: "rejected",
        lock: "locked",
        remove: "removed",
      }[action];
      setNotice(`Relatie ${label}.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Relatie bijwerken mislukt",
      );
    }
  };
  const toggleDependency = (dependencyId: string) =>
    setForm((current) => ({
      ...current,
      depends_on: current.depends_on.includes(dependencyId)
        ? current.depends_on.filter((item) => item !== dependencyId)
        : [...current.depends_on, dependencyId],
    }));
  const openIncident = async (item: IncidentRecord) => {
    setIncidentDetail(null);
    setSelectedIncident(item);
    setSelectedId(item.root_service_id);
    setPanel("incidents");
    try {
      setIncidentDetail(await api.incident(item.id));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Incidenttijdlijn laden mislukt",
      );
    }
  };
  // Entering the incidents workspace opens the newest active incident once,
  // so the detail column is never empty while something is burning. Back
  // navigation that clears the selection is respected for the rest of the visit.
  useEffect(() => {
    if (panel !== "incidents") {
      incidentAutoOpened.current = false;
      return;
    }
    if (incidentDetail || selectedIncident || incidentAutoOpened.current) return;
    const first = visibleIncidents.find((item) => item.status !== "resolved");
    if (!first) return;
    // Deferred so the effect only schedules; the click-equivalent runs after render.
    const timer = window.setTimeout(() => {
      incidentAutoOpened.current = true;
      void openIncident(first);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [panel, incidentDetail, selectedIncident, visibleIncidents]);
  // --- URL synchronisation -------------------------------------------------
  const [pendingIncidentId, setPendingIncidentId] = useState<string | null>(
    initialUrl.incidentId,
  );
  const urlState: UrlState = useMemo(
    () => ({
      panel,
      serviceId: selectedId,
      edgeId: selectedEdgeId,
      incidentId: selectedIncident?.id ?? pendingIncidentId,
      // The latest snapshot is selected automatically; it only belongs in a
      // link when the Changes workspace is open.
      snapshotId: panel === "changes" ? selectedSnapshotId : null,
      topology: topologyLocation,
      filters: {
        search,
        status: statusFilter,
        monitoring: monitoringFilter,
        group: groupFilter,
        environment: environmentFilter,
        criticality: criticalityFilter,
        domain: domainFilter,
        application: serviceApplicationFilter,
        lifecycle: lifecycleFilter,
        mode: topologyMode,
      },
    }),
    [
      panel,
      selectedId,
      selectedEdgeId,
      selectedIncident,
      pendingIncidentId,
      selectedSnapshotId,
      topologyLocation,
      search,
      statusFilter,
      monitoringFilter,
      groupFilter,
      environmentFilter,
      criticalityFilter,
      domainFilter,
      serviceApplicationFilter,
      lifecycleFilter,
      topologyMode,
    ],
  );
  const lastNavigationKey = useRef(navigationKey(initialUrl));
  useEffect(() => {
    const hash = serializeUrlState(urlState);
    if (hash === window.location.hash) return;
    const key = navigationKey(urlState);
    if (key !== lastNavigationKey.current) window.history.pushState(null, "", hash);
    else window.history.replaceState(null, "", hash);
    lastNavigationKey.current = key;
  }, [urlState]);
  useEffect(() => {
    const onPopState = () => {
      const next = parseUrlState(window.location.hash);
      lastNavigationKey.current = navigationKey(next);
      setPanel(next.panel);
      setSelectedId(next.serviceId);
      setSelectedEdgeId(next.edgeId);
      setSelectedSnapshotId(next.snapshotId);
      setTopologyLocation(next.topology);
      setSearch(next.filters.search);
      setStatusFilter(next.filters.status as FilterStatus);
      setMonitoringFilter(next.filters.monitoring as MonitoringFilter);
      setGroupFilter(next.filters.group);
      setEnvironmentFilter(next.filters.environment);
      setCriticalityFilter(next.filters.criticality);
      setDomainFilter(next.filters.domain);
      setServiceApplicationFilter(next.filters.application);
      setLifecycleFilter(next.filters.lifecycle);
      setTopologyMode(next.filters.mode as TopologyMode);
      if (!next.incidentId) {
        setSelectedIncident(null);
        setIncidentDetail(null);
      }
      setPendingIncidentId(next.incidentId);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  // An incident named in the URL opens once the incident journal is loaded.
  const resolvePendingIncident = async (record: IncidentRecord | undefined) => {
    setPendingIncidentId(null);
    if (record && selectedIncident?.id !== record.id) await openIncident(record);
  };
  useEffect(() => {
    if (!pendingIncidentId || !incident) return;
    // Hydrating external state (an incident id from the URL) once its data
    // has loaded is exactly what this effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void resolvePendingIncident(incident.incidents.find((item) => item.id === pendingIncidentId));
    // resolvePendingIncident only closes over stable setters and the current selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingIncidentId, incident]);

  const acknowledge = async () => {
    if (!selectedIncident) return;
    try {
      const detail = await api.acknowledgeIncident(selectedIncident.id);
      setNotice("Incident bevestigd.");
      setSelectedIncident(detail.incident);
      setIncidentDetail(detail);
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Incident bevestigen mislukt",
      );
    }
  };
  const toggleMaintenance = async () => {
    if (!selected) return;
    if (!selected.service.maintenance_enabled) {
      setMaintenanceFormOpen(true);
      return;
    }
    try {
      await api.maintenance(selected.service.id, false);
      await refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Onderhoudsstatus wijzigen mislukt",
      );
    }
  };

  const startMaintenance = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected) return;
    const minutes = Number(maintenanceMinutes);
    const until = maintenanceEnd(minutes);
    try {
      await api.maintenance(
        selected.service.id,
        true,
        maintenanceReason.trim() || "Gepland onderhoud",
        until,
      );
      setMaintenanceFormOpen(false);
      setMaintenanceReason("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Onderhoud starten mislukt");
    }
  };

  // ---- bulk actions ---------------------------------------------------------
  const selectedTableServices = tableServices.filter((item) => bulkSelection.includes(item.service.id));
  const toggleBulk = (serviceId: string) =>
    setBulkSelection((current) =>
      current.includes(serviceId)
        ? current.filter((item) => item !== serviceId)
        : [...current, serviceId],
    );
  const runBulk = async (
    label: string,
    action: (snapshot: ServiceSnapshot) => Promise<unknown>,
    confirmText?: string,
  ) => {
    const targets = selectedTableServices;
    if (!targets.length) return;
    if (confirmText && !window.confirm(confirmText.replace("{n}", String(targets.length)))) return;
    clearMessages();
    setBulkBusy(true);
    let failed = 0;
    for (const item of targets) {
      try {
        await action(item);
      } catch {
        failed += 1;
      }
    }
    setBulkBusy(false);
    setBulkSelection([]);
    if (failed) setError(`${label}: ${failed} van ${targets.length} mislukt.`);
    else setNotice(`${label}: ${targets.length} service(s) klaar.`);
    await refresh();
  };

  // ---- incident lifecycle ---------------------------------------------------
  const resolveSelectedIncident = async () => {
    if (!selectedIncident) return;
    if (
      !window.confirm(
        "Dit incident handmatig oplossen? Als de hoofdoorzaak nog steeds uitgevallen is, opent er bij de volgende controle een nieuw incident.",
      )
    )
      return;
    setIncidentBusy(true);
    try {
      const detail = await api.resolveIncident(selectedIncident.id, incidentNote.trim() || undefined);
      setSelectedIncident(detail.incident);
      setIncidentDetail(detail);
      setIncidentNote("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Incident oplossen mislukt");
    } finally {
      setIncidentBusy(false);
    }
  };
  const addNoteToIncident = async () => {
    if (!selectedIncident || !incidentNote.trim()) return;
    setIncidentBusy(true);
    try {
      const detail = await api.addIncidentNote(selectedIncident.id, incidentNote.trim());
      setIncidentDetail(detail);
      setIncidentNote("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Notitie toevoegen mislukt");
    } finally {
      setIncidentBusy(false);
    }
  };

  // ---- activity journal -----------------------------------------------------
  const loadActivity = useCallback(
    async (older: boolean) => {
      setActivityBusy(true);
      try {
        const before = older ? activityEvents[activityEvents.length - 1]?.created_at : undefined;
        const page = await api.events(100, { eventType: activityFamily || undefined, before });
        setActivityEvents((current) => (older ? [...current, ...page] : page));
        setActivityExhausted(page.length < 100);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Activiteit laden mislukt");
      } finally {
        setActivityBusy(false);
      }
    },
    [activityEvents, activityFamily],
  );
  useEffect(() => {
    if (panel !== "activity") return;
    // Loads the journal page for the chosen family when the workspace opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadActivity(false);
    // Only a workspace or filter change reloads; paging appends explicitly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, activityFamily]);

  const loadAlertSettings = useCallback(async () => {
    // Without the token every read here is a 401, which used to pop the unlock
    // form open on its own; the panel offers the unlock button instead.
    if (writeAuth === "admin_token" && !editUnlocked) return;
    try {
      const [settings, backupList] = await Promise.all([api.alertSettings(), api.backups()]);
      setBackups(backupList);
      setAlertSettings(settings);
    } catch (err) {
      // 401 opens the unlock form via AUTH_REQUIRED_EVENT; keep it quiet here.
      if (!(err instanceof ApiError && err.status === 401)) {
        setError(err instanceof Error ? err.message : "Instellingen laden mislukt");
      }
    }
  }, [writeAuth, editUnlocked]);
  useEffect(() => {
    if (panel !== "settings") return;
    // Settings are read when the workspace opens or editing is unlocked.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAlertSettings();
  }, [panel, editUnlocked, loadAlertSettings]);
  const saveAlerts = async (event: FormEvent) => {
    event.preventDefault();
    if (!alertSettings) return;
    setAlertBusy(true);
    setAlertMessage(null);
    try {
      setAlertSettings(await api.saveAlertSettings(alertSettings, alertToken || undefined));
      setAlertToken("");
      setAlertMessage("Meldingsinstellingen opgeslagen.");
    } catch (err) {
      setAlertMessage(err instanceof Error ? err.message : "Opslaan mislukt");
    } finally {
      setAlertBusy(false);
    }
  };
  const sendTestAlert = async () => {
    setAlertBusy(true);
    setAlertMessage(null);
    try {
      const result = await api.testAlert();
      setAlertMessage(result.ok ? `Test verstuurd. ${result.detail}` : `Test mislukt: ${result.detail}`);
    } catch (err) {
      setAlertMessage(err instanceof Error ? err.message : "Test mislukt");
    } finally {
      setAlertBusy(false);
    }
  };
  const backupNow = async () => {
    setBackupBusy(true);
    setBackupMessage(null);
    try {
      const info = await api.createBackup();
      setBackups(await api.backups());
      setBackupMessage(`Back-up ${info.name} geschreven en gecontroleerd.`);
    } catch (err) {
      setBackupMessage(err instanceof Error ? err.message : "Back-up mislukt");
    } finally {
      setBackupBusy(false);
    }
  };
  const downloadBackup = async (name: string) => {
    try {
      const blob = await downloadBackupFile(name);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setBackupMessage(err instanceof Error ? err.message : "Downloaden mislukt");
    }
  };
  const restoreFromBackup = async (info: BackupInfo) => {
    const answer = window.prompt(
      `${info.name} terugzetten? Elke wijziging sinds ${formatDate(info.created_at)} wordt vervangen. ` +
        "Eerst wordt een veiligheidsback-up van de huidige gegevens gemaakt. Typ RESTORE om door te gaan.",
    );
    if (answer !== "RESTORE") return;
    setBackupBusy(true);
    setBackupMessage(null);
    try {
      const safety = await api.restoreBackup(info.name);
      setBackups(await api.backups());
      setBackupMessage(`${info.name} teruggezet. De vorige gegevens zijn bewaard als ${safety.name}.`);
      await refresh();
    } catch (err) {
      setBackupMessage(err instanceof Error ? err.message : "Terugzetten mislukt");
    } finally {
      setBackupBusy(false);
    }
  };
  const updateAlert = <K extends keyof AlertSettings>(key: K, value: AlertSettings[K]) =>
    setAlertSettings((current) => (current ? { ...current, [key]: value } : current));

  const renderSettings = () => (
    <SettingsPanel
      locked={writeAuth === "admin_token" && !editUnlocked}
      onUnlock={() => setUnlockOpen(true)}
      alertSettings={alertSettings}
      updateAlert={updateAlert}
      alertToken={alertToken}
      onAlertTokenChange={setAlertToken}
      onSaveAlerts={(event) => void saveAlerts(event)}
      onTestAlert={() => void sendTestAlert()}
      alertMessage={alertMessage}
      alertBusy={alertBusy}
      backups={backups}
      backupBusy={backupBusy}
      backupMessage={backupMessage}
      onBackupNow={() => void backupNow()}
      onDownloadBackup={(name) => void downloadBackup(name)}
      onRestore={(backup) => void restoreFromBackup(backup)}
    />
  );

  const renderActivity = () => (
    <ActivityPanel
      events={activityEvents}
      family={activityFamily}
      onFamilyChange={setActivityFamily}
      busy={activityBusy}
      exhausted={activityExhausted}
      onLoadMore={() => void loadActivity(true)}
      serviceById={serviceById}
      onOpenService={(serviceId) => {
        setSelectedId(serviceId);
        setPanel("services");
      }}
    />
  );

  const renderEdgeInspector = () => {
    if (!selectedEdge) return null;
    const source = services.find(
      (item) => item.service.id === selectedEdge.source_service_id,
    )?.service;
    const target = selectedEdge.target_service_id
      ? services.find(
          (item) => item.service.id === selectedEdge.target_service_id,
        )?.service
      : null;
    return (
      <section
        className="panel-section edge-inspector"
        aria-label="Relatie-inspector"
      >
        <div className="inspector-title">
          <div>
            <span className="inspector-kind">Relatie</span>
            <h3>
              {source?.name ?? "Onbekend"} →{" "}
              {target?.name ?? selectedEdge.target_ref ?? "Onbekend"}
            </h3>
          </div>
          <span
            className={`health-pill status-${selectedEdge.active ? "healthy" : "unknown"}`}
          >
            {selectedEdge.active ? "actief" : "inactief"}
          </span>
        </div>
        <dl className="detail-grid">
          <div>
            <dt>Richting</dt>
            <dd>
              {source?.name ?? selectedEdge.source_service_id} hangt af van{" "}
              {target?.name ?? selectedEdge.target_ref ?? "unknown"}
            </dd>
          </div>
          <div>
            <dt>Zekerheid</dt>
            <dd>{selectedEdge.confidence}</dd>
          </div>
          <div>
            <dt>Bewijs</dt>
            <dd>{selectedEdge.evidence_type}</dd>
          </div>
          <div>
            <dt>Vergrendeld</dt>
            <dd>{selectedEdge.locked ? "Ja" : "Nee"}</dd>
          </div>
          <div>
            <dt>Eerst gezien</dt>
            <dd>{formatDate(selectedEdge.first_seen_at)}</dd>
          </div>
          <div>
            <dt>Laatst gezien</dt>
            <dd>{formatDate(selectedEdge.last_seen_at)}</dd>
          </div>
        </dl>
        <p className="probe-detail">{selectedEdge.explanation}</p>
        <div className="button-row wrap">
          <button
            onClick={() => void handleEdgeAction("confirm")}
            disabled={!selectedEdge.active}
          >
            Bevestigen
          </button>
          <button
            className="ghost"
            onClick={() => void handleEdgeAction("lock")}
            disabled={!selectedEdge.active || selectedEdge.locked}
          >
            Vergrendelen
          </button>
          <button
            className="ghost"
            onClick={() => void handleEdgeAction("reject")}
            disabled={!selectedEdge.active}
          >
            Afwijzen
          </button>
          <button
            className="danger"
            onClick={() => void handleEdgeAction("remove")}
            disabled={!selectedEdge.active}
          >
            Verwijderen
          </button>
        </div>
      </section>
    );
  };

  /** One sentence on why a service has its current health, in operator words. */
  const healthReasonText = (snapshot: ServiceSnapshot): string => {
    const resolution = snapshot.health_resolution;
    const evidence = snapshot.health_evidence.find((item) => item.id === resolution.selected_evidence_id);
    if (!resolution.selected_provider) {
      return snapshot.service.monitoring_state === "unmonitored"
        ? "Er is geen bewaking ingesteld, dus ServiceMap kan de gezondheid niet vaststellen."
        : "Er is geen actueel signaal dat de gezondheid bevestigt.";
    }
    const source = evidenceProviderText(resolution.selected_provider);
    const when = evidence ? ` om ${formatTime(evidence.observed_at)}` : "";
    const certainty = evidence && evidence.confidence < 1 ? ` (zekerheid ${formatNumber(evidence.confidence * 100)}%)` : "";
    const inherited = snapshot.direct_status !== effectiveStatus(snapshot)
      ? ` Zelf is de service ${statusLabel(snapshot.direct_status).toLowerCase()}; de status komt van een afhankelijkheid.`
      : "";
    return `${source} meldde ${statusLabel(snapshot.direct_status).toLowerCase()}${when}${certainty}.${inherited}`;
  };
  const renderInspector = () => (
    <section className="panel-section inspector-section">
      <div className="inspector-title">
        <div>
          {selected && (
            <span className="inspector-kind">
              {[selected.service.application ?? selected.service.group, selected.service.kind.toUpperCase()].filter(Boolean).join(", ")}
            </span>
          )}
          <h3>{selected?.service.name ?? "Selecteer een service"}</h3>
        </div>
        {selected && (
          <span className={`health-pill status-${effectiveStatus(selected)}`}>
            <StatusIcon status={effectiveStatus(selected)} />{" "}
            {statusLabel(effectiveStatus(selected))}
          </span>
        )}
      </div>
      {!selected ? (
        <p className="muted compact">
          Selecteer een node om gezondheid, geschiedenis, afhankelijkheden en incidentcontext te bekijken.
        </p>
      ) : (
        <>
          <div className="inspector-callout current-evidence-callout" title={selected.health_resolution.explanation || undefined}>
            <strong>Waarom {statusLabel(effectiveStatus(selected)).toLowerCase()}?</strong>
            <span>{healthReasonText(selected)}</span>
          </div>
          {panel === "topology" && !nodes.some((node) => node.id === selected.service.id) && (
            <p className="muted compact inspector-offmap">
              {componentPath ? <>
                <button className="text-button" onClick={()=>setTopologyLocation(topologyRoot())}>Infrastructuur</button> ›
                <button className="text-button" onClick={()=>setTopologyLocation(domainLocation(componentPath.domain_id))}>
                  {semanticTopology?.domains.find(d=>d.id===componentPath.domain_id)?.name ?? "Domein"}
                </button> ›
                <button className="text-button" onClick={()=>setTopologyLocation(applicationLocation(componentPath.domain_id,componentPath.application_id))}>
                  {semanticTopology?.applications.find(a=>a.id===componentPath.application_id)?.name ?? "Applicatie"}
                </button> › {selected.service.name}
              </> : "Deze service staat op een dieper niveau van de kaart."}{" "}
              <button className="text-button" onClick={() => revealService(selected.service.id)}>Op de kaart tonen</button>
            </p>
          )}
          {selectedIsRootCause && (
            <div className="inspector-callout root-cause-callout">
              <strong>Waarschijnlijke hoofdoorzaak</strong>
              <span>
                {selectedRoot?.affected_service_ids.length ?? demo?.affected_count ??
                  selectedIncident?.affected_service_ids.length ??
                  0}{" "}
                afhankelijke services worden geraakt.
              </span>
              <small>
                {(
                  selectedRoot?.affected_service_names ?? demo?.affected_service_names ??
                  selectedIncident?.affected_service_names ??
                  []
                ).join(" · ")}
              </small>
            </div>
          )}
          {!selectedIsRootCause && impactIds.has(selected.service.id) && (
            <div className="inspector-callout impacted-callout">
              <strong>Impact via afhankelijkheid</strong>
              <span>
                Deze service wordt geraakt via de huidige hoofdoorzaak.
              </span>
            </div>
          )}
          {!hasCurrentNetworkProbe(selected) && (
            <div className="inspector-callout observation-callout">
              <strong>{monitoringLabel(selected.service.monitoring_state)}</strong>
              <span>
                {selected.service.monitoring_state === "docker_health"
                  ? "Docker levert het huidige gezondheidssignaal; er is geen netwerkcontrole ingesteld."
                  : selected.service.monitoring_state === "appops_observation"
                    ? "AppOps levert een alleen-lezen gezondheidswaarneming van de applicatie; er is geen netwerkcontrole ingesteld."
                    : selected.service.monitoring_state === "observed"
                      ? "De Docker-runtime wordt waargenomen, maar er is geen gecontroleerd extern bereikbaar endpoint gevonden."
                      : "Voor deze service is geen actueel bewakingssignaal ingesteld."}
              </span>
              {selected.service.probe_reachability === "internal_only" && (
                <small>
                  Bewijs van interne Docker-endpoints wordt bewaard voor detectie en nooit als actieve controle gebruikt.
                </small>
              )}
            </div>
          )}
          {hasCurrentHistory && !!history.length && (
            <ProbeStrip items={history} />
          )}
          {/* The answer first: the facts an operator acts on. */}
          <dl className="detail-grid">
            {selected.direct_status !== effectiveStatus(selected) && (
              <div>
                <dt>Eigen gezondheid</dt>
                <dd>
                  <StatusIcon status={selected.direct_status} /> {statusLabel(selected.direct_status)}
                </dd>
              </div>
            )}
            <div>
              <dt>Bewaking</dt>
              <dd>{monitoringLabel(selected.service.monitoring_state)}</dd>
            </div>
            <div>
              <dt>Doel</dt>
              <dd className="detail-mono">
                {breakable(
                  selected.service.url ??
                    `${selected.service.host ?? "—"}${selected.service.port ? `:${selected.service.port}` : ""}`,
                )}
              </dd>
            </div>
            <div>
              <dt>{hasCurrentNetworkProbe(selected) ? "Laatste controle" : "Controlegeschiedenis"}</dt>
              <dd>
                {selected.latest_probe
                  ? `${formatMoment(selected.latest_probe.checked_at)}${hasCurrentNetworkProbe(selected) ? (selected.latest_probe.latency_ms != null ? ` · ${selected.latest_probe.latency_ms} ms` : "") : " · historisch"}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt>Beschikbaarheid 24u</dt>
              <dd>
                {hasCurrentNetworkProbe(selected) && hasCurrentHistory && availability[24]?.uptime_percent != null
                  ? `${formatNumber(availability[24].uptime_percent, 1)}%`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt title="Hoeveel services deze nodig heeft, en hoeveel ervan afhangen">Afhankelijk van / door</dt>
              <dd>{selected.service.depends_on.length} / {directDependents.get(selected.service.id)?.length ?? 0}</dd>
            </div>
          </dl>
          <div className="button-row wrap inspector-actions">
            <button
              onClick={() => void probe(selected.service.id)}
              disabled={
                busyId === selected.service.id ||
                Boolean(demo?.active) ||
                !hasCurrentNetworkProbe(selected)
              }
              title={demo?.active ? "In de demo zijn controles synthetisch" : undefined}
            >
              {busyId === selected.service.id
                ? "Controleren…"
                : hasCurrentNetworkProbe(selected)
                  ? "Nu controleren"
                  : "Geen actieve controle"}
            </button>
            {!hasCurrentNetworkProbe(selected) && (
              <button className="ghost" onClick={() => beginEdit(selected)}>
                Endpoint instellen
              </button>
            )}
            <button className="ghost" onClick={() => beginEdit(selected)}>
              Bewerken
            </button>
            <button className="ghost" onClick={() => void toggleMaintenance()}>
              {selected.service.maintenance_enabled
                ? "Onderhoud beëindigen"
                : "Onderhoud"}
            </button>
            <button className="danger" onClick={() => void removeSelected()}>
              Verwijderen
            </button>
          </div>
          <details className="inspector-more">
            <summary>Meer gegevens</summary>
            <dl className="detail-grid">
              <div>
                <dt>Bereikbaarheid</dt>
                <dd>
                  {REACHABILITY_LABELS[selected.service.probe_reachability] ?? selected.service.probe_reachability} ·{" "}
                  {CONFIDENCE_LABELS[selected.service.probe_confidence] ?? selected.service.probe_confidence}
                </dd>
              </div>
              <div>
                <dt>Endpoint</dt>
                <dd>{selected.service.kind.toUpperCase()} · {PROBE_SOURCE_LABELS[selected.service.probe_source] ?? selected.service.probe_source}</dd>
              </div>
              <div>
                <dt>Runtime</dt>
                <dd>
                  {selected.service.runtime_state ? runtimeText(selected.service.runtime_state) : "—"}
                  {selected.service.runtime_health
                    ? ` · ${selected.service.monitoring_state === "appops_observation" ? "AppOps" : "Docker"} ${runtimeText(selected.service.runtime_health)}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>Applicatie</dt>
                <dd>{selected.service.application ?? selected.service.group ?? "—"}</dd>
              </div>
              <div>
                <dt>Volgende controle</dt>
                <dd>{hasCurrentNetworkProbe(selected) ? formatDate(selected.next_probe_at) : "Geen actieve controle"}</dd>
              </div>
              <div>
                <dt>7 / 30 dagen</dt>
                <dd>
                  {hasCurrentNetworkProbe(selected) && hasCurrentHistory
                    ? [168, 720].map((hours) => {
                        const uptime = availability[hours]?.uptime_percent;
                        return uptime == null ? "—" : `${formatNumber(uptime, 1)}%`;
                      }).join(" / ")
                    : "Niet actueel"}
                </dd>
              </div>
              <div>
                <dt>Storingen / herstel</dt>
                <dd>{selected.service.failure_streak} / {selected.service.recovery_streak}</dd>
              </div>
              <div>
                <dt>Groep / omgeving</dt>
                <dd>{selected.service.group ?? "—"} / {selected.service.environment ?? "—"}</dd>
              </div>
              <div>
                <dt>Kriticiteit / levenscyclus</dt>
                <dd>{criticalityText(selected.service.criticality)} / {lifecycleText(selected.service.lifecycle)}</dd>
              </div>
              <div>
                <dt>Detectiebron</dt>
                <dd>
                  {selected.service.source_type
                    ? `${selected.service.source_type} · ${selected.service.source_ref ?? "—"}`
                    : "Handmatig"}
                </dd>
              </div>
              <div>
                <dt>Laatst gezien</dt>
                <dd>{formatDate(selected.service.last_seen_at)}</dd>
              </div>
            </dl>
            {hasCurrentNetworkProbe(selected) && selected.latest_probe && <p className="probe-detail">{selected.latest_probe.detail}</p>}
          </details>
          <details className="inspector-more evidence-list health-evidence-list">
            <summary>Gezondheidsbewijs</summary>
            <small>
              {selected.health_resolution.selected_provider
                ? `${evidenceProviderText(selected.health_resolution.selected_provider)} gekozen${selected.health_resolution.conflict ? " · tegenstrijdige signalen bewaard" : ""}`
                : "Geen actueel componentsignaal gekozen"}
            </small>
            {selected.health_evidence.slice(0, 8).map((item) => (
              <small key={item.id}>
                {evidenceProviderText(item.provider)} · {statusLabel(item.status)} · {FRESHNESS_LABELS[item.freshness] ?? item.freshness} · zekerheid {formatNumber(item.confidence * 100)}% · {formatDate(item.observed_at)}
              </small>
            ))}
            {!!selected.sources.length && (
              <>
                <strong>Bronnen</strong>
                {selected.sources.map((source) => (
                  <small key={source.id}>
                    {source.source_type}: {source.source_name ?? source.source_id} · {lifecycleText(source.lifecycle)}
                  </small>
                ))}
              </>
            )}
            {!!selected.evidence.length && (
              <>
                <strong>Bewijs voor relaties</strong>
                {selected.evidence
                  .filter((item) => item.active)
                  .map((item) => (
                    <small key={item.id}>
                      {CONFIDENCE_LABELS[item.confidence] ?? item.confidence} · {item.explanation}
                    </small>
                  ))}
              </>
            )}
          </details>
          {selected.service.maintenance_enabled && selected.maintenance_until && (
            <p className="muted compact">
              Onderhoud stopt automatisch om {formatDate(selected.maintenance_until)}.
            </p>
          )}
          {maintenanceFormOpen && !selected.service.maintenance_enabled && (
            <form className="inline-form" onSubmit={(event) => void startMaintenance(event)}>
              <label>
                Reden
                <input
                  value={maintenanceReason}
                  maxLength={240}
                  placeholder="Gepland onderhoud"
                  onChange={(event) => setMaintenanceReason(event.target.value)}
                />
              </label>
              <label>
                Duur
                <select value={maintenanceMinutes} onChange={(event) => setMaintenanceMinutes(event.target.value)}>
                  <option value="30">30 minuten</option>
                  <option value="60">1 uur</option>
                  <option value="240">4 uur</option>
                  <option value="1440">24 uur</option>
                  <option value="0">Tot ik het beëindig</option>
                </select>
              </label>
              <div className="button-row">
                <button className="primary" type="submit">Onderhoud starten</button>
                <button type="button" className="ghost" onClick={() => setMaintenanceFormOpen(false)}>
                  Annuleren
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );

  const renderServiceForm = () => (
    <details
      className="panel-section form-section"
      open={formOpen}
      onToggle={(event) => setFormOpen((event.target as HTMLDetailsElement).open)}
    >
      <summary className="panel-heading">
        <h3>{editingId ? "Service bewerken" : "Service toevoegen"}</h3>
      </summary>
      <form className="service-form" onSubmit={(event) => void submit(event)}>
        <label>
          Naam
          <input
            required
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
          />
        </label>
        <div className="field-row">
          <label>
            Controletype
            <select
              value={form.kind}
              onChange={(event) =>
                setForm({ ...form, kind: event.target.value as ServiceKind })
              }
            >
              <option value="http">HTTP(S)</option>
              <option value="tcp">TCP</option>
              <option value="dns">DNS</option>
              <option value="tls">TLS-certificaat</option>
            </select>
          </label>
          <label>
            Kritiek
            <select
              value={form.criticality}
              onChange={(event) =>
                setForm({
                  ...form,
                  criticality: event.target.value as Criticality,
                })
              }
            >
              <option value="low">Laag</option>
              <option value="medium">Gemiddeld</option>
              <option value="high">Hoog</option>
              <option value="critical">Kritiek</option>
            </select>
          </label>
        </div>
        {form.kind === "http" ? (
          <label>
            URL
            <input
              required
              value={form.url}
              onChange={(event) =>
                setForm({ ...form, url: event.target.value })
              }
              placeholder="https://service.local/health"
            />
          </label>
        ) : (
          <div className="field-row">
            <label>
              {form.kind === "dns" ? "Hostnaam" : "Host"}
              <input
                required
                value={form.host}
                onChange={(event) =>
                  setForm({ ...form, host: event.target.value })
                }
              />
            </label>
            {form.kind !== "dns" && (
              <label>
                Port
                <input
                  required
                  type="number"
                  min="1"
                  max="65535"
                  value={form.port ?? ""}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      port: event.target.value === "" ? undefined : Number(event.target.value),
                    })
                  }
                />
              </label>
            )}
          </div>
        )}
        <div className="field-row">
          <label>
            Groep
            <input
              value={form.group}
              onChange={(event) =>
                setForm({ ...form, group: event.target.value })
              }
              placeholder="Applicaties"
            />
          </label>
          <label>
            Omgeving
            <input
              value={form.environment}
              onChange={(event) =>
                setForm({ ...form, environment: event.target.value })
              }
            />
          </label>
        </div>
        <fieldset className="semantic-fields">
          <legend>Topologie-identiteit</legend>
          <div className="field-row">
            <label>
              Applicatie
              <input
                value={form.application ?? ""}
                onChange={(event) =>
                  setForm({
                    ...form,
                    application: event.target.value,
                    application_locked: Boolean(event.target.value),
                  })
                }
                placeholder="Afgeleid indien leeg"
              />
            </label>
            <label>
              Domein
              <input
                value={form.domain ?? ""}
                onChange={(event) =>
                  setForm({
                    ...form,
                    domain: event.target.value,
                    domain_locked: Boolean(event.target.value),
                  })
                }
                placeholder="Afgeleid indien leeg"
              />
            </label>
          </div>
          <div className="field-row">
            <label>
              Componentrol
              <select
                value={form.component_role ?? "unknown"}
                onChange={(event) =>
                  setForm({
                    ...form,
                    component_role: event.target.value as ComponentRole,
                    component_role_locked: event.target.value !== "unknown",
                  })
                }
              >
                {(
                  [
                    "unknown",
                    "frontend",
                    "api",
                    "database",
                    "cache",
                    "proxy",
                    "worker",
                    "storage",
                    "monitoring",
                    "agent",
                    "scheduler",
                    "auxiliary",
                  ] as ComponentRole[]
                ).map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            <p className="muted compact">
              Vul een waarde in om de handmatige keuze vast te zetten; laat leeg/onbekend voor de metadata uit detectie.
            </p>
          </div>
        </fieldset>
        <div className="field-row">
          <label>
            Categorie
            <select
              value={form.category ?? "unknown"}
              onChange={(event) =>
                setForm({
                  ...form,
                  category: event.target.value as ServiceInput["category"],
                })
              }
            >
              {[
                "application",
                "database",
                "cache",
                "proxy",
                "monitoring",
                "development",
                "storage",
                "infrastructure",
                "background_worker",
                "system",
                "unknown",
              ].map((item) => (
                <option key={item} value={item}>
                  {item.replace("_", " ")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Zichtbaarheid
            <select
              value={form.visibility ?? "visible"}
              onChange={(event) =>
                setForm({
                  ...form,
                  visibility: event.target.value as ServiceInput["visibility"],
                })
              }
            >
              <option value="visible">Zichtbaar</option>
              <option value="hidden">Verborgen</option>
              <option value="ignored">Genegeerd</option>
            </select>
          </label>
        </div>
        <label>
          Beschrijving
          <input
            value={form.description}
            onChange={(event) =>
              setForm({ ...form, description: event.target.value })
            }
          />
        </label>
        <label>
          Tags
          <input
            value={form.tags}
            onChange={(event) => setForm({ ...form, tags: event.target.value })}
            placeholder="api, customer-facing"
          />
        </label>
        <div className="field-row">
          <label>
            Interval (s)
            <input
              type="number"
              min="1"
              value={form.interval_seconds ?? ""}
              onChange={(event) =>
                setForm({
                  ...form,
                  interval_seconds: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                })
              }
            />
          </label>
          <label>
            Time-out (s)
            <input
              type="number"
              min="0.1"
              step="0.1"
              value={form.timeout_seconds ?? ""}
              onChange={(event) =>
                setForm({
                  ...form,
                  timeout_seconds: event.target.value
                    ? Number(event.target.value)
                    : undefined,
                })
              }
            />
          </label>
        </div>
        <div className="field-row">
          <label>
            Storingsdrempel
            <input
              type="number"
              min="1"
              value={form.failure_threshold ?? 1}
              onChange={(event) =>
                setForm({
                  ...form,
                  failure_threshold: Number(event.target.value),
                })
              }
            />
          </label>
          <label>
            Hersteldrempel
            <input
              type="number"
              min="1"
              value={form.recovery_threshold ?? 1}
              onChange={(event) =>
                setForm({
                  ...form,
                  recovery_threshold: Number(event.target.value),
                })
              }
            />
          </label>
        </div>
        <fieldset className="dependency-fieldset">
          <legend>Afhankelijkheden</legend>
          {services
            .filter((item) => item.service.id !== editingId)
            .map((item) => (
              <label className="check-row" key={item.service.id}>
                <input
                  type="checkbox"
                  checked={form.depends_on.includes(item.service.id)}
                  onChange={() => toggleDependency(item.service.id)}
                />
                {item.service.name}
              </label>
            ))}
          {!services.length && (
            <span className="muted compact">Nog geen services.</span>
          )}
        </fieldset>
        <div className="button-row">
          <button className="primary" type="submit">
            {editingId ? "Wijzigingen opslaan" : "Service toevoegen"}
          </button>
          {editingId && (
            <button type="button" className="ghost" onClick={resetForm}>
              Annuleren
            </button>
          )}
        </div>
      </form>
    </details>
  );

  const resetServiceFilters = (status: FilterStatus) => {
    for (const filter of activeTopologyFilters) filter.clear();
    setStatusFilter(status);
    setSearch("");
    setGroupFilter("all");
    setShowHidden(false);
    setBulkSelection([]);
  };
  const openOverviewServices = (status: FilterStatus) => {
    resetServiceFilters(status);
    setSelectedId(null);
    resetForm();
    setPanel("services");
  };
  const renderOverview = () => (
    <>
    <PageHead
      title={demo?.active ? "Northstar-incident in één oogopslag" : "Operationeel overzicht"}
      summary={demo?.active
        ? "Synthetische gegevens tonen hoe één onbeschikbare afhankelijkheid zich door een productietopologie verspreidt."
        : "Gezondheid, bewakingsdekking en actieve incidenten van je infrastructuur."}
    />
    <div className="overview-grid">
      <section className="panel-section overview-lead">
        <h3>Gezondheid van je services</h3>
        {summary.total === 0 ? (
          <div className="overview-empty">
            <p className="muted">Er staan nog geen services in de inventaris. Voeg er een toe of laat detectie je omgeving lezen.</p>
            <div className="button-row wrap">
              <button className="primary" onClick={openNewService}>
                <Plus size={16} aria-hidden="true" /> Service toevoegen
              </button>
              <button className="ghost" onClick={() => setPanel("discovery")}>Detectie openen</button>
            </div>
          </div>
        ) : (
        <div className="summary-cards">
          <button onClick={() => openOverviewServices("all")}>
            <strong>{services.length}</strong>
            <span>zichtbare services</span>
          </button>
          <button className={counts.healthy ? "status-healthy" : "is-zero"} onClick={() => openOverviewServices("healthy")}>
            <strong>{counts.healthy ?? 0}</strong>
            <span><StatusIcon status="healthy" size={15} /> gezond</span>
          </button>
          <button className={counts.degraded ? "status-degraded" : "is-zero"} onClick={() => openOverviewServices("degraded")}>
            <strong>{counts.degraded ?? 0}</strong>
            <span><StatusIcon status="degraded" size={15} /> verminderd</span>
          </button>
          <button className={counts.down ? "status-down" : "is-zero"} onClick={() => openOverviewServices("down")}>
            <strong>{counts.down ?? 0}</strong>
            <span><StatusIcon status="down" size={15} /> uitgevallen</span>
          </button>
        </div>
        )}
        {summary.total > 0 && <StatusDistribution summary={summary} className="overview-distribution" />}
        {(overview?.total_services ?? services.length) > services.length && (
          <p className="muted compact">{(overview?.total_services ?? services.length) - services.length} verborgen services zijn uitgesloten van dit operationele overzicht.</p>
        )}
        {providerStatuses.some((provider) => provider.status !== "healthy") && (
          <div className="provider-statuses" aria-label="Bronnen van gezondheidsgegevens">
            {providerStatuses.filter((provider) => provider.status !== "healthy").map((provider) => (
              <small key={provider.provider} className={`status-${provider.status}`}>
                {providerText(provider.provider)}: {providerHealthText(provider.status)}
              </small>
            ))}
          </div>
        )}
      </section>
      <section className="panel-section overview-incident">
        <h3>
          {incident?.active
            ? `${incident.candidates.length} waarschijnlijke ${incident.candidates.length === 1 ? "hoofdoorzaak" : "hoofdoorzaken"}`
            : openIncidentText(summary)}
        </h3>
        {incident?.candidates.length ? (
          <div className="candidate-list overview-root-list">
            {incident.candidates.map((candidate) => (
              <button key={candidate.service_id} className="candidate" title={candidate.reason} onClick={() => {
                const record = incident.incidents.find((item) =>
                  item.root_service_id === candidate.service_id && item.status !== "resolved");
                if (record) void openIncident(record);
                else { setSelectedId(candidate.service_id); setPanel("topology"); }
              }}>
                <strong><StatusIcon status={serviceById.get(candidate.service_id)?.effective_status ?? "down"} size={16} /> {candidate.service_name}</strong>
                <small>Raakt {candidate.affected_service_ids.length} afhankelijke {candidate.affected_service_ids.length === 1 ? "service" : "services"}</small>
                {candidate.affected_service_names.length > 0 && (
                  <span className="affected-names">
                    {candidate.affected_service_names.slice(0, 6).map((name) => <i key={name}>{name}</i>)}
                    {candidate.affected_service_names.length > 6 && <i>+{candidate.affected_service_names.length - 6}</i>}
                  </span>
                )}
              </button>
            ))}
          </div>
        ) : (
          <p className="muted compact">
            Er is momenteel geen hoofdoorzaak vastgesteld.
          </p>
        )}
      </section>
      {summary.total > 0 && (
      <section className="panel-section coverage-overview">
        <div className="panel-heading">
          <div>
            <h3>
              {services.length
                ? `${resolvedComponentCount}/${services.length} met actueel gezondheidsbewijs`
                : "Nog geen services"}
            </h3>
          </div>
          {unresolvedComponentCount > 0 && (
            <button className="ghost" onClick={() => openOverviewServices("unresolved")}>
              Onopgeloste services bekijken
            </button>
          )}
        </div>
        {services.length > 0 && (
          <progress className="coverage-meter" value={resolvedComponentCount} max={services.length}
            aria-label="Services met actueel gezondheidsbewijs" />
        )}
        {MONITORING_ORDER.filter((state) => (coverageCounts[state] ?? 0) > 0).length > 1 && (
        <div className="coverage-breakdown">
          {(
            [
              "active_probe",
              "docker_health",
              "appops_observation",
              "observed",
              "unmonitored",
            ] as MonitoringState[]
          ).filter((state) => (coverageCounts[state] ?? 0) > 0).map((state) => (
            <div key={state}>
              <strong>{coverageCounts[state] ?? 0}</strong>
              <span>{monitoringLabel(state)}</span>
            </div>
          ))}
        </div>
        )}
        {unresolvedComponentCount === 0 && services.length > 0 && (
          <p className="muted compact">Elke service heeft een actueel signaal over zijn gezondheid.</p>
        )}
        {unresolvedComponentCount > 0 && (
          <p className="muted compact">
            {unresolvedComponentCount} services hebben nog geen actueel gezondheidsbewijs. Runtimewaarneming bevestigt alleen dat iets draait, niet dat het gezond is.
          </p>
        )}
      </section>
      )}
      <section className="panel-section discovery-overview">
        <h3>
          {openSuggestionCount
            ? `${openSuggestionCount} open detectiebevindingen`
            : discoveryRun
              ? "Detectie is bijgewerkt"
              : "Nog geen detectierun"}
        </h3>
        {!discoveryRun && (
          <p className="muted compact">Detectie leest je containers uit en stelt services en relaties voor.</p>
        )}
        {discoveryRun && (
          <p className="muted compact">
            Meest recente run {formatMoment(discoveryRun.completed_at ?? discoveryRun.started_at)}: {discoveryRun.diff.new} nieuw, {discoveryRun.diff.changed} gewijzigd, {discoveryRun.diff.missing} ontbrekend.
          </p>
        )}
        <div className="button-row wrap">
          <button onClick={() => setPanel("discovery")}>Detectie openen</button>
          {!demo?.active && (
            <button
              className="ghost"
              onClick={() => void runProductionDiscovery()}
              disabled={discoveryBusy}
            >
              Nu uitvoeren
            </button>
          )}
        </div>
      </section>
      <Operations events={events} services={services} records={incident?.incidents ?? []} open={revealService} />
      <section className="panel-section event-panel">
        <div className="panel-heading">
          <h3>Recente gebeurtenissen</h3>
          <button className="text-button" onClick={() => setPanel("activity")}>
            Logboek openen
          </button>
        </div>
        <div className="event-list">
          {(overview?.recent_events ?? events.slice(0, 8)).map((item) => (
            <div className="event-row" key={item.id}>
              <span className={`event-dot tone-${eventMeta(item.event_type).tone}`} />
              <strong>{item.message}</strong>
              <time dateTime={item.created_at} title={formatDate(item.created_at)}>{formatMoment(item.created_at)}</time>
            </div>
          ))}
          {!(overview?.recent_events.length || events.length) && (
            <div className="empty-inline">Nog geen gebeurtenissen.</div>
          )}
        </div>
      </section>
    </div>
    </>
  );

  const renderIncidents = () => (
    <>
    <PageHead
      title="Incidenten"
      summary={summary.activeIncidents
        ? `${summary.activeIncidents} ${summary.activeIncidents === 1 ? "actief incident" : "actieve incidenten"}. Begin bij de hoofdoorzaak; de geraakte services volgen vanzelf.`
        : "Geen actief incident. Eerdere incidenten blijven hier bewaard."}
    />
    <div className="incident-workspace">
      <section className="panel-section incident-list-panel">
        <div className="panel-heading">
          <div>
            <h3>
              {summary.activeIncidents
                ? "Actieve en eerdere incidenten"
                : "Incidentgeschiedenis"}
            </h3>
          </div>
          <span className="count-label">{itemCount(totalIncidents)}</span>
        </div>
        {(incident?.incidents.length ?? 0) > 0 && (
        <div className="review-filters">
          <label>Incidenten zoeken<input value={incidentSearch} onChange={(event) => setIncidentSearch(event.target.value)} placeholder="Service of oorzaak" /></label>
          <label>Status<select value={incidentStatusFilter} onChange={(event) => setIncidentStatusFilter(event.target.value)}>
            <option value="active">Actief</option><option value="all">Alle</option><option value="open">Open</option><option value="acknowledged">Bevestigd</option><option value="resolved">Opgelost</option>
          </select></label>
        </div>
        )}
        {visibleIncidents.length < totalIncidents && (
          <p className="muted compact">Toont {visibleIncidents.length} van {itemCount(totalIncidents)}.</p>
        )}
        <div className="candidate-list">
          {visibleIncidents.map((item) => (
            <button
              className={`candidate incident-card ${item.status}`}
              key={item.id}
              aria-current={incidentDetail?.incident.id === item.id || undefined}
              onClick={() => void openIncident(item)}
            >
              <div className="incident-card-top">
                <span
                  className={`health-pill status-${item.status === "resolved" ? (item.resolution === "no_evidence" || item.resolution === "not_monitored" ? "unknown" : "healthy") : item.status === "acknowledged" ? "degraded" : "down"}`}
                >
                  {incidentStatusText(item.status, item.resolution)}
                </span>
                <span className="severity">{criticalityText(item.severity)}</span>
              </div>
              <strong>{item.title}</strong>
              {!item.title.includes(item.root_service_name) && (
                <small>Hoofdoorzaak · {item.root_service_name}</small>
              )}
              <small>
                {item.affected_service_ids.length} afhankelijke {item.affected_service_ids.length === 1 ? "service" : "services"} geraakt · {formatMoment(item.started_at)}
              </small>
            </button>
          ))}
          {!visibleIncidents.length && (
            <div className="empty-inline">
              {incident?.incidents.length
                ? "Geen incidenten voor deze filters."
                : "Nog geen incidenten geregistreerd. Een incident opent zodra een service uitvalt."}
            </div>
          )}
        </div>
        {(incidentStatusFilter === "all" || incidentStatusFilter === "resolved") && allIncidents.length < totalIncidents && (
          <button className="ghost" disabled={olderBusy} onClick={() => void loadOlderIncidents()}>
            {olderBusy ? "Laden…" : "Oudere incidenten laden"}
          </button>
        )}
      </section>
      <section className="panel-section incident-detail-panel">
        {incidentDetail ? (
          <>
            <div className="incident-head">
              <h3>{incidentDetail.incident.title}</h3>
              <span
                className={`health-pill status-${incidentDetail.incident.status === "resolved" ? (incidentDetail.incident.resolution === "no_evidence" || incidentDetail.incident.resolution === "not_monitored" ? "unknown" : "healthy") : incidentDetail.incident.status === "acknowledged" ? "degraded" : "down"}`}
              >
                {incidentStatusText(incidentDetail.incident.status, incidentDetail.incident.resolution)}
              </span>
            </div>
            <p className="muted compact">
              {incidentDetail.incident.root_cause_reason}
            </p>
            <div className="button-row wrap incident-actions">
              {incidentDetail.incident.status === "open" && (
                <button className="primary" onClick={() => void acknowledge()}>
                  Incident bevestigen
                </button>
              )}
              {incidentDetail.incident.status !== "resolved" && (
                <button className="ghost" disabled={incidentBusy} onClick={() => void resolveSelectedIncident()}>
                  Oplossen
                </button>
              )}
              <button
                className="ghost"
                onClick={() => {
                  resetServiceFilters("all");
                  setSelectedId(incidentDetail.incident.root_service_id);
                  setSelectedEdgeId(null);
                  setTopologyLocation(topologyRoot());
                  setInspectorOpen(true);
                  setPanel("topology");
                  setTopologyMode("impact");
                  setBlastRadius(true);
                }}
              >
                Impact tonen
              </button>
            </div>
            <IncidentFacts record={incidentDetail.incident} events={events} services={serviceById} open={revealService} />
            <details className="note-disclosure" open={Boolean(incidentNote)}>
              <summary>Notitie toevoegen</summary>
              <div className="inline-form">
                <label>
                  Notitie
                  <textarea
                    rows={3}
                    maxLength={2000}
                    value={incidentNote}
                    placeholder="Wat heb je gevonden of gewijzigd?"
                    onChange={(event) => setIncidentNote(event.target.value)}
                  />
                </label>
                <button
                  className="ghost"
                  disabled={incidentBusy || !incidentNote.trim()}
                  onClick={() => void addNoteToIncident()}
                >
                  Notitie opslaan
                </button>
              </div>
            </details>
            <h4>Tijdlijn</h4>
            <div className="timeline">
              {incidentDetail.timeline.map((item) => (
                <div className="timeline-row" key={item.id}>
                  <span className="timeline-line" />
                  <div>
                    <strong>{item.message}</strong>
                    <small title={formatDate(item.created_at)}>{formatMoment(item.created_at)}</small>
                  </div>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="empty-inline">
            {incident?.incidents.length
              ? "Selecteer een incident om de hoofdoorzaak, bevestiging, tijdlijn en impact te bekijken."
              : "Hier verschijnen de tijdlijn, hoofdoorzaak en impact van een incident."}
          </p>
        )}
      </section>
    </div>
    </>
  );

  // Latency and 24h columns only earn their space when some service has a
  // current network probe; otherwise every cell would read "—".
  const tableHasMetrics = tableServices.some((item) => hasCurrentNetworkProbe(item) || item.latest_probe);
  // A column that is empty for every row is noise; it returns as soon as one service has runtime evidence.
  const tableHasRuntime = tableServices.some((item) => item.service.runtime_state || item.service.runtime_health);
  const secondaryFilterCount = [groupFilter, environmentFilter, criticalityFilter].filter((value) => value !== "all").length;
  const openNewService = () => {
    resetForm();
    setSelectedId(null);
    setFormOpen(true);
    setPanel("services");
  };
  const tableFilterCount = activeTopologyFilters.filter((filter) => filter.value !== "all").length
    + Number(groupFilter !== "all") + Number(showHidden);
  const renderServicesTable = () => (
    <>
    <PageHead
      title="Services"
      summary={`${tableServices.length === services.length ? "" : `${tableServices.length} van `}${services.length} ${services.length === 1 ? "service" : "services"}${summary.problems ? `, ${summary.problems} met een probleem` : summary.total && !summary.unresolved ? ", allemaal gezond" : ""}`}
    >
      <button className="primary" type="button" onClick={openNewService}>
        <Plus size={16} aria-hidden="true" />
        Service toevoegen
      </button>
    </PageHead>
    <div className="services-workspace">
      <section className="panel-section table-panel">
        <div className={`table-toolbar${tableFiltersOpen ? " filters-expanded" : ""}`}>
          <label className="search-field">
            Zoeken
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Naam, tag of beschrijving"
            />
          </label>
          <label>
            Status
            <select
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value as FilterStatus)
              }
            >
              <option value="all">Alle statussen</option>
              <option value="problems">Problemen (uitgevallen, verminderd, herstellend)</option>
              <option value="unresolved">Onopgeloste gezondheid</option>
              {(
                [
                  "healthy",
                  "degraded",
                  "down",
                  "recovering",
                  "unknown",
                  "unmonitored",
                  "maintenance",
                ] as HealthStatus[]
              ).map((item) => (
                <option key={item} value={item}>
                  {statusLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bewaking
            <select
              value={monitoringFilter}
              onChange={(event) =>
                setMonitoringFilter(event.target.value as MonitoringFilter)
              }
            >
              <option value="all">Elke bron</option>
              {(
                [
                  "active_probe",
                  "docker_health",
                  "appops_observation",
                  "observed",
                  "unmonitored",
                ] as MonitoringState[]
              ).map((item) => (
                <option key={item} value={item}>
                  {monitoringLabel(item)}
                </option>
              ))}
            </select>
          </label>
          <button className="ghost table-filter-toggle" type="button" aria-expanded={tableFiltersOpen}
            onClick={() => setTableFiltersOpen(!tableFiltersOpen)}>
            <SlidersHorizontal size={15} aria-hidden="true" /> Meer filters
            {secondaryFilterCount > 0 && ` (${secondaryFilterCount})`}
          </button>
          <label className="secondary-filter">
            Groep
            <select
              value={groupFilter}
              onChange={(event) => setGroupFilter(event.target.value)}
            >
              <option value="all">Alle groepen</option>
              {groups.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="secondary-filter">
            Omgeving
            <select
              value={environmentFilter}
              onChange={(event) => setEnvironmentFilter(event.target.value)}
            >
              <option value="all">Alle omgevingen</option>
              {environments.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <label className="secondary-filter">
            Kritiek
            <select
              value={criticalityFilter}
              onChange={(event) => setCriticalityFilter(event.target.value)}
            >
              <option value="all">Alle kritiekniveaus</option>
              {(["low", "medium", "high", "critical"] as Criticality[]).map(
                (item) => (
                  <option key={item} value={item}>
                    {criticalityText(item)}
                  </option>
                ),
              )}
            </select>
          </label>
          {tableFilterCount > 0 && (
            <button className="ghost clear-table-filters" type="button" onClick={() => resetServiceFilters("all")}>
              Filters wissen
            </button>
          )}
        </div>
        {selectedTableServices.length > 0 && (
          <div className="bulk-bar" role="region" aria-label="Bulkacties">
            <strong>{selectedTableServices.length} geselecteerd</strong>
            <button
              className="ghost compact-button"
              disabled={bulkBusy}
              onClick={() =>
                void runBulk("Onderhoud gestart", (item) =>
                  api.maintenance(item.service.id, true, "Bulkonderhoud"),
                )
              }
            >
              Onderhoud starten
            </button>
            <button
              className="ghost compact-button"
              disabled={bulkBusy}
              onClick={() => void runBulk("Onderhoud beëindigd", (item) => api.maintenance(item.service.id, false))}
            >
              Onderhoud beëindigen
            </button>
            <button
              className="ghost compact-button"
              disabled={bulkBusy}
              onClick={() => void runBulk("Gecontroleerd", (item) => api.probeService(item.service.id))}
            >
              Nu controleren
            </button>
            <button
              className="ghost compact-button"
              disabled={bulkBusy}
              onClick={() =>
                void runBulk("Verborgen", (item) =>
                  api.updateService(item.service.id, payloadFromService(item.service, { visibility: "hidden" })),
                )
              }
            >
              Verbergen
            </button>
            <button
              className="ghost compact-button"
              disabled={bulkBusy}
              onClick={() =>
                void runBulk("Getoond", (item) =>
                  api.updateService(
                    item.service.id,
                    payloadFromService(item.service, { visibility: "visible", lifecycle: "active" }),
                  ),
                )
              }
            >
              Tonen
            </button>
            <button
              className="danger compact-button"
              disabled={bulkBusy}
              onClick={() =>
                void runBulk(
                  "Verwijderd",
                  (item) => api.deleteService(item.service.id),
                  "{n} services en hun controlegeschiedenis verwijderen? Afhankelijke services verliezen deze afhankelijkheden. Dit kan niet ongedaan worden gemaakt.",
                )
              }
            >
              Verwijderen
            </button>
            <button className="ghost compact-button" onClick={() => setBulkSelection([])}>
              Wissen
            </button>
          </div>
        )}
        <div className="inventory-tools">
          <select aria-label="Sortering" value={sort} onChange={e=>setSort(e.target.value)}>
            <option value="name">Naam A–Z</option><option value="health">Problemen eerst</option>
            <option value="latency">Hoogste latentie</option><option value="availability">Laagste beschikbaarheid</option>
          </select>
          <button aria-pressed={statusFilter === "problems"} onClick={()=>setStatusFilter(statusFilter === "problems" ? "all" : "problems")}>Problemen</button>
          <button onClick={()=>{const hash = serializeUrlState({...urlState, serviceId:null, edgeId:null, incidentId:null}); saveViews([hash,...saved.filter(x=>x!==hash)].slice(0,8));}}>Filters bewaren</button>
          {!!saved.length && <>
            <select aria-label="Bewaarde filters" value="" onChange={e=>{ if(e.target.value.startsWith("#/services")) window.location.hash=e.target.value; }}>
              <option value="">Bewaarde filters</option>
              {saved.map(hash=><option key={hash} value={hash}>{hash.split("?")[1] || "Alle services"}</option>)}
            </select>
            <button onClick={()=>saveViews([])}>Bewaarde filters wissen</button>
          </>}
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={showHidden}
              onChange={(event) => {
                setShowHidden(event.target.checked);
                if (!event.target.checked && selectedId && !serviceById.has(selectedId)) setSelectedId(null);
                setBulkSelection([]);
              }}
            />
            Verborgen en genegeerde tonen
          </label>
        </div>
        <div className={`service-table${tableHasMetrics ? "" : " no-metrics"}${tableHasRuntime ? "" : " no-runtime"}`}>
          <div className="service-row-wrap">
          <input
            type="checkbox"
            id="select-all-services"
            aria-label="Alle getoonde services selecteren"
            checked={tableServices.length > 0 && tableServices.every((item) => bulkSelection.includes(item.service.id))}
            onChange={(event) =>
              setBulkSelection(event.target.checked ? tableServices.map((item) => item.service.id) : [])
            }
          />
          <label htmlFor="select-all-services" className="mobile-selection-label">Alle getoonde services selecteren</label>
          <div className="service-table-head">
            <span>Service</span>
            <span>Applicatie</span>
            <span>Runtime</span>
            <span>Bewaking</span>
            <span>Gezondheid</span>
            <span>Latentie</span>
            <span title="Beschikbaarheid over 24 uur">24 uur</span>
          </div>
          </div>
          {tableServices.map((item) => (
            <div className="service-row-wrap" key={item.service.id}>
            <input
              type="checkbox"
              aria-label={`${item.service.name} selecteren`}
              checked={bulkSelection.includes(item.service.id)}
              onChange={() => toggleBulk(item.service.id)}
            />
            <button
              className="service-table-row"
              key={item.service.id}
              aria-pressed={selectedId === item.service.id}
              onClick={() => setSelectedId(item.service.id)}
            >
              <span>
                <strong>{item.service.name}</strong>
                <small className={`crit-${item.service.criticality}`} title={`${item.service.group ?? "Zonder groep"} · ${item.service.environment ?? "geen omgeving"}`}>
                  {criticalityText(item.service.criticality)}
                  {item.service.visibility !== "visible" ? ` · ${item.service.visibility}` : ""}
                  {item.service.lifecycle !== "active" ? ` · ${item.service.lifecycle}` : ""}
                </small>
              </span>
              <span>
                <span className="mobile-cell-label">Applicatie</span>
                {item.service.application ?? item.service.group ?? "—"}
              </span>
              <span>
                <span className="mobile-cell-label">Runtime</span>
                {item.service.runtime_state ? runtimeText(item.service.runtime_state) : "—"}
                {item.service.runtime_health
                  ? ` · ${runtimeText(item.service.runtime_health)}`
                  : ""}
              </span>
              <span
                className="monitoring-cell"
                title={PROBE_SOURCE_LABELS[item.service.probe_source] ?? item.service.probe_source}
              >
                <span className="mobile-cell-label">Bewaking</span>
                {monitoringLabel(item.service.monitoring_state)}
              </span>
              <span className={`status-${effectiveStatus(item)}`}>
                <span className="mobile-cell-label">Gezondheid</span>
                <StatusIcon status={effectiveStatus(item)} />{" "}
                {statusLabel(effectiveStatus(item))}
              </span>
              <span>
                <span className="mobile-cell-label">Latentie</span>
                {hasCurrentNetworkProbe(item) && item.latest_probe?.latency_ms != null
                  ? `${item.latest_probe.latency_ms} ms`
                  : "—"}
              </span>
              <span>
                <span className="mobile-cell-label">Beschikbaarheid (24u)</span>
                {hasCurrentNetworkProbe(item) && item.availability_24h?.uptime_percent != null
                  ? `${formatNumber(item.availability_24h.uptime_percent, 1)}%`
                  : item.latest_probe
                    ? "Historisch"
                    : "—"}
              </span>
            </button>
            </div>
          ))}
          {loading && !services.length ? (
            <div className="table-skeleton" role="status">
              {Array.from({ length: 6 }, (_, index) => (
                <span key={index} className="skeleton-row" aria-hidden="true" />
              ))}
              <span className="sr-only">Services laden…</span>
            </div>
          ) : (
            !tableServices.length && (
              <div className="empty-inline">
                {services.length || showHidden ? "Geen services voor de huidige filters." : "Nog geen services. Voeg je eerste service toe of importeer een configuratie."}
              </div>
            )
          )}
        </div>
      </section>
      {(selected || formOpen) && (
        <aside ref={serviceDrawerRef} className="service-drawer" aria-label="Servicedetails" tabIndex={-1}>
          <div className="drawer-header">
            <strong>Servicedetails</strong>
            <button
              className="ghost"
              onClick={() => {
                setSelectedId(null);
                resetForm();
              }}
            >
              Sluiten
            </button>
          </div>
          {selected && renderInspector()}
          {formOpen && renderServiceForm()}
        </aside>
      )}
    </div>
    </>
  );

  const renderDiscovery = () => {
    const diff = discoveryRun?.diff;
    const currentRun = discoveryStatus?.current;
    return (
      <>
      <PageHead
        title="Detectie"
        summary="Detectie leest containergegevens uit Docker en vult ze aan met AppOps als dit is ingesteld. Jij kiest welke services en relaties je overneemt."
      />
      <div className="discovery-workspace">
        <section className="panel-section discovery-panel">
          <h3>Omgeving uitlezen</h3>
          <div className="field-row">
            <label>
              Docker-host
              <input
                value={dockerHost}
                onChange={(event) => setDockerHost(event.target.value)}
                placeholder="Ingestelde Docker-bron"
              />
            </label>
            <label>
              AppOps-URL
              <input
                value={appopsUrl}
                onChange={(event) => setAppopsUrl(event.target.value)}
                placeholder="optionele alleen-lezen-URL"
              />
            </label>
          </div>
          <div className="button-row wrap">
            <button className="primary"
              onClick={() => void runProductionDiscovery()}
              disabled={discoveryBusy}
            >
              {discoveryBusy ? "Detecteren…" : "Detectie uitvoeren"}
            </button>
            <button
              className="ghost"
              onClick={() => void refreshDiscovery()}
              disabled={discoveryBusy}
            >
              Status vernieuwen
            </button>
            <button
              className="ghost"
              onClick={() => void discoverDocker()}
              disabled={dockerBusy}
            >
              Voorbeeld Docker-kandidaten
            </button>
          </div>
          {currentRun && (
            <p className="notice-inline">
              Detectie is momenteel {currentRun.status}.
            </p>
          )}
          {discoveryRun && (
            <div className="discovery-summary">
              <div>
                <strong>{{ idle: "Gereed", discovering: "Zoeken", reconciling: "Verwerken", completed: "Voltooid", failed: "Mislukt" }[discoveryRun.status]}</strong>
                <span title={formatDate(discoveryRun.completed_at ?? discoveryRun.started_at)}>laatste run · {formatMoment(discoveryRun.completed_at ?? discoveryRun.started_at)}</span>
              </div>
              <div>
                <strong>{diff?.new ?? 0}</strong>
                <span>nieuw</span>
              </div>
              <div>
                <strong>{diff?.changed ?? 0}</strong>
                <span>gewijzigd</span>
              </div>
              <div>
                <strong>{diff?.missing ?? 0}</strong>
                <span>ontbrekend</span>
              </div>
              <div>
                <strong>{diff?.new_suggestions ?? 0}</strong>
                <span>nieuwe voorstellen</span>
              </div>
            </div>
          )}
          <div className="discovery-callout">
            <strong>Wijzigingen beoordelen</strong>
            <span>
              Services en relaties met hoge zekerheid importeer je expliciet. Netwerkhints met lage zekerheid blijven alleen ter controle en beïnvloeden de gezondheid nooit.
            </span>
          </div>
          <div className="probe-safety-callout">
            <strong>Bewakingsdekking herstellen</strong>
            <span>
              ServiceMap test gepubliceerde endpoints voordat de bewaking start.
              Bij waarnemingen uit Docker en AppOps zie je steeds de oorspronkelijke bron.
            </span>
            <div className="button-row wrap">
              <button
                className="ghost"
                onClick={() => void repairDiscoveredProbes(true)}
                disabled={discoveryBusy || !discoveryRun}
              >
                Voorbeeld dekkingsherstel
              </button>
              <button
                onClick={() => void repairDiscoveredProbes(false)}
                disabled={
                  discoveryBusy || !probeRepair || probeRepair.dry_run === false || probeRepair.changed === 0
                }
              >
                Gecontroleerde wijzigingen toepassen
              </button>
            </div>
            {probeRepair && (
              <small>
                {probeRepair.dry_run ? "Voorbeeld" : "Toegepast"} ·{" "}
                {probeRepair.changed} gewijzigd · {probeRepair.disabled_unsafe}{" "}
                onveilig uitgeschakeld · {probeRepair.enabled_published} gepubliceerde endpoints gecontroleerd · {probeRepair.docker_health_observed} Docker-gezondheid · {probeRepair.appops_observed} AppOps ·{" "}
                {probeRepair.runtime_observed} runtime waargenomen ·{" "}
                {probeRepair.unmonitored} niet bewaakt
              </small>
            )}
            {!!probeRepair?.changes.length && (
              <div className="coverage-change-list">
                {probeRepair.changes.slice(0, 12).map((change) => (
                  <div key={change.service_id}>
                    <strong>{change.service_name}</strong>
                    <small>
                      {monitoringLabel(change.next_monitoring_state)} ·{" "}
                      {change.next_probe_source
                        ? PROBE_SOURCE_LABELS[change.next_probe_source] ?? change.next_probe_source
                        : "geen bron"}
                      {change.next_endpoint ? ` · ${change.next_endpoint}` : ""}
                      {change.next_probe_confidence
                        ? ` · ${change.next_probe_confidence}`
                        : ""}
                    </small>
                    <small>{change.reason}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="button-row wrap">
            <button
              onClick={() => setReconcileConfirm(true)}
              disabled={
                discoveryBusy ||
                !discoveryRun ||
                discoveryRun.status !== "completed"
              }
            >
              Import nakijken
            </button>
            <span className="muted compact">
              {openSuggestionCount} open voorstellen ·{" "}
              {discoveryItems.length} waarnemingen
            </span>
          </div>
          <ConfirmDialog
            open={reconcileConfirm}
            title="Detectiebevindingen importeren?"
            confirmLabel="Import toepassen"
            onConfirm={() => void reconcileProduction()}
            onCancel={() => setReconcileConfirm(false)}
            busy={discoveryBusy}
          >
              <p>Laatste run: {formatDate(discoveryRun?.completed_at ?? discoveryRun?.started_at)}. {discoveryRun?.diff.new ?? 0} nieuw en {discoveryRun?.diff.changed ?? 0} gewijzigde kandidaten; {discoverySuggestions.filter((item) => ["high", "confirmed"].includes(item.confidence)).length} open voorstellen met hoge zekerheid. Verwerken kan ook de levenscyclus bijwerken en ontbrekende services uitfaseren. Kijk de kandidaten na voor je toepast.</p>
          </ConfirmDialog>
        </section>
        <section className="panel-section suggestion-panel">
          <div className="panel-heading">
            <div>
              <h3>Open detectievoorstellen</h3>
            </div>
            <span className="count-label">{openSuggestionCount} open</span>
          </div>
          <p className="muted compact">
            Aanvaard een bevinding pas nadat je het bewijs hebt nagekeken. Afgewezen bevindingen worden bewaard en komen niet bij elke scan terug.
          </p>
          <div className="review-filters">
            <label>Bevindingen zoeken<input value={suggestionSearch} onChange={(event) => { setSuggestionSearch(event.target.value); setSuggestionLimit(30); }} placeholder="Service, bron of bewijs" /></label>
            <label>Zekerheid<select value={suggestionConfidence} onChange={(event) => { setSuggestionConfidence(event.target.value); setSuggestionLimit(30); }}><option value="actionable">Hoog + bevestigd</option><option value="all">Alle</option><option value="confirmed">Bevestigd</option><option value="high">Hoog</option><option value="medium">Gemiddeld</option><option value="low">Laag</option></select></label>
            <label>Type<select value={suggestionType} onChange={(event) => { setSuggestionType(event.target.value); setSuggestionLimit(30); }}><option value="all">Alle</option><option value="service">Service</option><option value="relation">Relatie</option></select></label>
          </div>
          {visibleSuggestions.length > 0 && (
            <p className="muted compact">Toont {Math.min(suggestionLimit, visibleSuggestions.length)} van {visibleSuggestions.length} overeenkomende bevindingen ({openSuggestionCount} open{openSuggestionCount > discoverySuggestions.length ? `, waarvan de nieuwste ${discoverySuggestions.length} geladen` : ""}).</p>
          )}
          <div className="suggestion-list">
            {visibleSuggestions.slice(0, suggestionLimit).map((suggestion) => {
              const source = services.find(
                (item) => item.service.id === suggestion.source_service_id,
              )?.service;
              const target = services.find(
                (item) => item.service.id === suggestion.target_service_id,
              )?.service;
              return (
                <article className="suggestion-card" key={suggestion.id}>
                  <div className="suggestion-card-heading">
                    <div>
                      <span className="inspector-kind">
                        {suggestion.suggestion_type === "relation" ? "Relatie" : "Service"}
                      </span>
                      <strong>
                        {source?.name ??
                          suggestion.proposed_name ??
                          suggestion.source_ref ??
                          "Gevonden item"}
                        {suggestion.suggestion_type === "relation" && (
                          <>
                            {" "}
                            <span aria-hidden="true">→</span>{" "}
                            {target?.name ?? suggestion.target_ref ?? "target"}
                          </>
                        )}
                      </strong>
                    </div>
                    <span
                      className={`health-pill status-${suggestion.confidence === "low" ? "unknown" : suggestion.confidence === "medium" ? "degraded" : "healthy"}`}
                    >
                      {CONFIDENCE_LABELS[suggestion.confidence] ?? suggestion.confidence}
                    </span>
                  </div>
                  {suggestion.suggestion_type === "service" && (
                    <small>
                      {suggestion.proposed_category.replace("_", " ")} ·{" "}
                      {suggestion.proposed_url ??
                        `${suggestion.proposed_host ?? "geen endpoint"}${suggestion.proposed_port ? `:${suggestion.proposed_port}` : ""}`}
                    </small>
                  )}
                  {suggestion.suggestion_type === "relation" && (
                    <small>
                      {suggestion.relation_type ?? "relationship"} · pas na aanvaarding een canonieke gezondheidsrelatie
                    </small>
                  )}
                  <div className="evidence-list">
                    <strong>Bewijs</strong>
                    {suggestion.evidence.map((item) => (
                      <small key={item}>{item}</small>
                    ))}
                  </div>
                  <div className="button-row wrap">
                    <button className="primary"
                      onClick={() =>
                        void reviewSuggestion(suggestion.id, "accept")
                      }
                      disabled={discoveryBusy}
                    >
                      Aanvaarden
                    </button>
                    <button
                      className="ghost"
                      onClick={() =>
                        void reviewSuggestion(suggestion.id, "reject")
                      }
                      disabled={discoveryBusy}
                    >
                      Afwijzen
                    </button>
                    {suggestion.suggestion_type === "service" && (
                      <button
                        className="ghost"
                        onClick={() => {
                          const candidate = dockerCandidates.find(
                            (item) =>
                              item.stable_source_ref === suggestion.source_ref,
                          );
                          if (candidate) prefillDockerCandidate(candidate);
                        }}
                      >
                        Controle bekijken
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            {!visibleSuggestions.length && (
              <div className="empty-inline">
                {discoverySuggestions.length ? "Geen bevindingen voor deze filters." : "Nog geen open detectievoorstellen."}
              </div>
            )}
          </div>
          {visibleSuggestions.length > suggestionLimit && <button className="ghost show-more" onClick={() => setSuggestionLimit((current) => current + 30)}>30 bevindingen meer tonen</button>}
        </section>
        <section className="panel-section discovery-observations">
          <div className="panel-heading">
            <div>
              <h3>Laatste bronwaarnemingen</h3>
            </div>
            <span className="count-label">{dockerCandidates.length} Docker-kandidaten</span>
          </div>
          <div className="observation-list">
            {discoveryItems.slice(0, 24).map((item) => (
              <div className="observation-row" key={item.id}>
                <strong>{item.source_name}</strong>
                <span>{item.change_type}</span>
                <small>
                  {item.lifecycle} · {formatDate(item.observed_at)}
                </small>
              </div>
            ))}
            {!discoveryItems.length && (
              <div className="empty-inline">
                Nog geen afgeronde detectierun.
              </div>
            )}
          </div>
          <details className="candidate-details">
            <summary>
              Kandidatenlijst tonen ({dockerCandidates.length})
            </summary>
            <div className="docker-list compact-list">
              {dockerCandidates.slice(0, 80).map((candidate) => (
                <article
                  className="docker-card"
                  key={`${candidate.container_id}-${candidate.stable_source_ref}`}
                >
                  <div>
                    <strong>{candidate.name}</strong>
                    <span>
                      {candidate.category.replace("_", " ")} · {candidate.state}
                      {candidate.health ? ` · ${candidate.health}` : ""}
                    </span>
                  </div>
                  <small>
                    {candidate.image} · {candidate.import_state}
                  </small>
                  <small>
                    {candidate.stable_source_ref ?? "geen stabiele identiteit"}
                    {candidate.compose_project
                      ? ` · compose ${candidate.compose_project}`
                      : ""}
                  </small>
                  {candidate.proxy_route_evidence.map((item) => (
                    <small key={item}>{item}</small>
                  ))}
                  {candidate.probe_candidates.map((probe) => (
                    <small key={`${probe.source}-${probe.url ?? probe.host ?? "none"}-${probe.port ?? ""}`}>
                      {probe.source.replace("_", " ")} · {probe.reachability}
                      {probe.url ??
                        (probe.host
                          ? ` · ${probe.host}${probe.port ? `:${probe.port}` : ""}`
                          : "")}
                      {probe.preflight_detail ? ` · ${probe.preflight_detail}` : ""}
                    </small>
                  ))}
                </article>
              ))}
            </div>
          </details>
        </section>
      </div>
      </>
    );
  };

  const renderChanges = () => (
    <ChangesPanel
      demoActive={Boolean(demo?.active)}
      snapshots={topologySnapshots}
      selectedSnapshotId={selectedSnapshotId}
      onSelectSnapshot={(snapshotId) => {
        setSelectedSnapshotId(snapshotId);
        setTopologyDiff(null);
        setChangeLimit(30);
      }}
      diff={topologyDiff}
      limit={changeLimit}
      setLimit={setChangeLimit}
      checkedAt={snapshotCheckedAt}
      onInspect={(entityId, after) => {
        const serviceId = services.some((item) => item.service.id === entityId)
          ? entityId
          : typeof after?.source_service_id === "string"
            ? after.source_service_id
            : null;
        if (!serviceId) return;
        setSelectedId(serviceId);
        setPanel("topology");
        setInspectorOpen(true);
      }}
      onOpenDiscovery={() => setPanel("discovery")}
    />
  );

  const renderConfig = () => (
    <ConfigPanel
      demoActive={Boolean(demo?.active)}
      format={configFormat}
      onFormatChange={setConfigFormat}
      mode={configMode}
      onModeChange={setConfigMode}
      key={String(Boolean(demo?.active))}
      importing={configBusy}
      text={configText}
      onTextChange={setConfigText}
      onImport={() => void importConfig()}
      onExport={(format) => void exportConfig(format)}
      onLoadCurrent={() => void loadCurrentConfig()}
    />
  );

  const navPanels: Panel[] = [
    "topology",
    "overview",
    "incidents",
    "services",
    "discovery",
    "changes",
    "activity",
    "config",
    "settings",
  ];
  const [follow, setFollow] = useState(false);
  const lastRoot = useRef<string | null>(null);
  useEffect(() => {
    const id = incident?.candidates[0]?.service_id ?? null;
    if (presentation && follow && id && id !== lastRoot.current && panel === "topology" && !editMode) {
      // Only move the map in an explicitly opted-in display session.
      const frame = requestAnimationFrame(() => { lastRoot.current = id; revealService(id); });
      return () => cancelAnimationFrame(frame);
    }
    lastRoot.current = id;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incident, presentation, follow, panel, editMode]);
  useEffect(() => {
    if (!presentation) return;
    const shell = document.querySelector(".shell");
    let timer: number;
    const wake = () => {
      window.clearTimeout(timer);
      shell?.classList.remove("idle");
      timer = window.setTimeout(() => shell?.classList.add("idle"), 12000);
    };
    wake();
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      shell?.classList.remove("idle");
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [presentation]);
  const closeDetails = () => {
    const drawer = sidePanelRef.current;
    if (!motion || !drawer) return setInspectorOpen(false);
    drawer.classList.add("leaving");
    window.setTimeout(() => { if (drawer === sidePanelRef.current) setInspectorOpen(false); }, 160);
  };
  const offline = Boolean(lastUpdatedAt) && (realtimeStatus === "offline" || unavailable.includes("Services"));
  const issues = unavailable.filter(part => {
    if (part === "Activiteit") return ["activity","overview","incidents"].includes(panel);
    if (part === "Overzicht") return panel === "overview";
    if (part === "Verschillen" || part === "Momentopnamen") return panel === "changes";
    if (part === "Inventarisdetectie") return panel === "discovery";
    if (part === "Detectie" || part === "Voorstellen") return panel === "discovery" || panel === "overview";
    if (part === "Bronnen" || part === "Relaties") return panel === "discovery" || panel === "topology";
    return true;
  });
  return (
    <div
      className={[
        "shell",
        `tone-${offline ? "offline" : summary.tone}`,
        demo?.active ? "demo-mode" : "",
        motion ? "motion-on" : "motion-off",
        presentation ? "presentation" : "",
      ].filter(Boolean).join(" ")}
    >
      {(configBusy || busyId || busyAll || incidentBusy || discoveryBusy || backupBusy || demoBusy || bulkBusy || alertBusy) &&
        <span className="task-progress" role="status">Bezig…</span>}
      <div className="ambient" aria-hidden="true" />
      <a className="skip-link" href="#main-content" onClick={(event) => { event.preventDefault(); mainRef.current?.focus(); }}>
        Naar inhoud springen
      </a>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <img src="/brand/servicemap-mark.svg" alt="" />
            <h1>ServiceMap</h1>
          </div>
          <div className="system-verdict">
            <span className="tone-dot" aria-hidden="true" />
            <strong>{!lastUpdatedAt && !loading ? "Geen verbinding" : offline ? "Laatste bekende status" : systemVerdict(summary)}</strong>
          </div>
          {lastUpdatedAt && summary.total > 0 && <StatusDistribution summary={summary} className="header-distribution" />}
          <div className="topbar-status">
            {lastUpdatedAt && realtimeStatus !== "live" && (
              <span
                className="freshness is-stale"
                title={`Laatst volledig bijgewerkt: ${formatDateTime(lastUpdatedAt)}`}
              >
                bijgewerkt {formatTime(lastUpdatedAt)}
              </span>
            )}
            <span
              className={`live-status live-status-${realtimeStatus}`}
              title={lastUpdatedAt ? `Laatst volledig bijgewerkt: ${formatDateTime(lastUpdatedAt)}` : undefined}
              role="status"
              aria-live="polite"
            >
              <span className="live-dot" aria-hidden="true" />
              {!lastUpdatedAt && !loading || unavailable.includes("Services") ? "Gegevens niet beschikbaar" :
                realtimeStatus === "live"
                ? "Live"
                : realtimeStatus === "connecting"
                  ? "Verbinden…"
                  : "Updates gepauzeerd"}
            </span>
          </div>
          <div className="toolbar">
            {!demo?.active && lastUpdatedAt && summary.total > 0 && (
              <button className="primary" onClick={() => void probeAll()} disabled={busyAll}>
                <Zap size={16} aria-hidden="true" />
                <span className="toolbar-label">{busyAll ? "Alles controleren…" : "Alles controleren"}</span>
              </button>
            )}
            <ActionsMenu label="Meer acties" footer={<small>ServiceMap v1.6.6</small>}>
              {(close) => (
                <>
                  {writeAuth === "admin_token" &&
                    (editUnlocked ? (
                      <button className="ghost" onClick={() => { close(); lockEditing(); }}>
                        <Lock size={16} aria-hidden="true" />
                        Bewerken vergrendelen
                      </button>
                    ) : (
                      <button className="ghost" onClick={() => { close(); setUnlockOpen(true); }}>
                        <LockOpen size={16} aria-hidden="true" />
                        Bewerken ontgrendelen
                      </button>
                    ))}
                  {demo?.enabled && (
                    <button
                      className="ghost"
                      onClick={() => { close(); void loadDemo(); }}
                      disabled={demoBusy || loading}
                    >
                      <FlaskConical size={16} aria-hidden="true" />
                      {demo.active ? "Demo opnieuw starten" : "Demo verkennen"}
                    </button>
                  )}
                  <label className="menu-toggle motion-preference"><Waves size={16} aria-hidden="true" /> Animaties
                    <select aria-label="Animaties" value={motionMode} onChange={event => setMotionMode(event.currentTarget.value as typeof motionMode)}>
                      <option value="system">Systeem ({motion ? "aan" : "uit"})</option>
                      <option value="on">Aan</option><option value="off">Uit</option>
                    </select>
                  </label>
                  <label className="menu-toggle"><input type="checkbox" checked={follow} onChange={e => setFollow(e.target.checked)} />Nieuwe incidenten volgen in presentatie</label>
                  <button className="ghost menu-toggle" aria-pressed={presentation} onClick={togglePresentation}>
                    <Contrast size={16} aria-hidden="true" />
                    Presentatiemodus
                    <span className="menu-state">{presentation ? "aan" : "uit"}</span>
                  </button>
                  <button className="ghost" onClick={() => { close(); void exportConfig("yaml"); }}>
                    <Download size={16} aria-hidden="true" />
                    YAML exporteren
                  </button>
                </>
              )}
            </ActionsMenu>
          </div>
        </div>
        {unlockOpen && (
          <form
            className="unlock-panel unlock-popover"
            aria-label="Bewerken ontgrendelen"
            onSubmit={(event) => void unlockEditing(event)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setUnlockOpen(false);
                setUnlockError(null);
                setUnlockValue("");
              }
            }}
          >
            <label>
              Beheerderstoken
              <input
                type="password"
                autoComplete="off"
                autoFocus
                required
                value={unlockValue}
                onChange={(event) => setUnlockValue(event.target.value)}
              />
            </label>
            <small>
              Lees je beheerderstoken op de host. Voor standaard Compose gebruik je{" "}
              <code>docker compose exec backend cat /data/admin-token</code>. Voor de Unraid-container gebruik je{" "}
              <code>docker exec servicemap cat /data/admin-token</code>. Bij een lokale installatie lees je{" "}
              <code>admin-token</code> naast de database. Het token blijft in dit tabblad.
            </small>
            {unlockError && (
              <span className="unlock-error" role="alert">
                {unlockError}
              </span>
            )}
            <div className="unlock-actions">
              <button className="primary" type="submit" disabled={unlockBusy || !unlockValue.trim()}>
                {unlockBusy ? "Controleren…" : "Ontgrendelen"}
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setUnlockOpen(false);
                  setUnlockError(null);
                  setUnlockValue("");
                }}
              >
                Annuleren
              </button>
            </div>
          </form>
        )}
      </header>
      <nav className={`rail panel-tabs ${navMoreOpen ? "nav-more-open" : ""}`} aria-label="ServiceMap-werkruimtes">
        {navPanels.map((item, index) => {
          const TabIcon = PANEL_ICONS[item];
          return (
            <button
              key={item}
              className={`${panel === item ? "active" : ""} ${PRIMARY_PANELS.includes(item) ? "" : "nav-secondary"} ${index === 4 ? "rail-group-start" : ""}`}
              aria-current={panel === item ? "page" : undefined}
              title={PANEL_LABELS[item]}
              onClick={() => { setPanel(item); setNotice(null); setReconcileConfirm(false); setNavMoreOpen(false); }}
            >
              <TabIcon size={16} aria-hidden="true" />
              <span className="rail-label">{PANEL_LABELS[item]}</span>
              {item === "incidents" && summary.activeIncidents > 0 && (
                <span className="rail-badge">
                  <span aria-hidden="true">{summary.activeIncidents}</span>
                  <span className="sr-only"> (actief incident)</span>
                </span>
              )}
            </button>
          );
        })}
        <button
          className={`nav-more ${PRIMARY_PANELS.includes(panel) ? "" : "active"}`}
          aria-expanded={navMoreOpen}
          onClick={() => setNavMoreOpen(!navMoreOpen)}
        >
          <Menu size={16} aria-hidden="true" />
          <span className="rail-label">Meer</span>
        </button>
      </nav>
      <div className="stage">
      <div className="system-strip" aria-label="Systeemstrook" role="region">
        {!lastUpdatedAt ? (
          <span className={`strip-segment ${loading ? "strip-quiet" : "strip-offline"}`}>
            {loading ? <span className="strip-text">Toestand laden…</span> : <strong>Inventaris niet beschikbaar</strong>}
          </span>
        ) : (
          <>
            {offline && (
              <span className="strip-segment strip-offline">
                <strong>Laatst bekende toestand</strong>
                <span className="strip-text">Cijfers kunnen verouderd zijn</span>
              </span>
            )}
            {incident?.active ? (
              <span className="strip-segment strip-incident">
                <strong>Actief incident</strong>
                {panel !== "incidents" ? (
                  <button
                    className="text-button strip-link"
                    title="Incident openen"
                    onClick={() => setPanel("incidents")}
                  >
                    {summary.rootCauses.map((root) => root.name).join(", ") || `${summary.byStatus.down} uitgevallen`}
                  </button>
                ) : (
                  <span className="strip-text">
                    {summary.rootCauses.map((root) => root.name).join(", ") || `${summary.byStatus.down} uitgevallen`}
                  </span>
                )}
              </span>
            ) : !offline && (
              <span className="strip-segment strip-quiet">
                <span className="strip-text">
                  {summary.total ? openIncidentText(summary) : "Nog geen services in de inventaris"}
                </span>
              </span>
            )}
          </>
        )}
        {demo?.active && (
          <section
            className="strip-segment strip-demo"
            role="status"
            aria-label="Demoscenario verkennen"
            aria-live="polite"
            aria-busy={demoBusy}
          >
            <span className="strip-tag">Demoscenario</span>
            <span className="strip-actions">
              <button
                className={`compact-button ${walkthroughOpen ? "" : "ghost"}`}
                aria-expanded={walkthroughOpen}
                onClick={() => setWalkthroughOpen(!walkthroughOpen)}
              >
                Rondleiding {demoStep + 1}/4
              </button>
              <button className="ghost compact-button" onClick={() => void exitDemo()} disabled={demoBusy}>
                Demo afsluiten
              </button>
            </span>
          </section>
        )}
      </div>
      {demo?.active && walkthroughOpen && (
        <div className="strip-drawer">
          <DemoWalkthrough
            step={demoStep}
            affectedCount={demo.affected_count}
            busy={demoBusy}
            onStepChange={setDemoWalkthroughStep}
            onClose={() => setWalkthroughOpen(false)}
          />
        </div>
      )}
      {lastUpdatedAt && issues.length > 0 && (
        <div className="partial-warning" role="alert">
          Tijdelijk niet bijgewerkt — {issues.join(", ")}. Laatste inventaris om {formatTime(lastUpdatedAt)}. Eerdere gegevens kunnen zichtbaar blijven.
          <button onClick={() => void refresh()}>Opnieuw proberen</button>
        </div>
      )}
      {error && lastUpdatedAt && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="notice-banner" role="status">
          <span aria-hidden="true">✓</span><span>{notice}</span><button className="text-button" aria-label="Melding sluiten" onClick={() => setNotice(null)}>Sluiten</button>
        </div>
      )}
      <ConfirmDialog
        open={demoConfirm}
        title="De demo vervangt deze topologie tijdelijk."
        confirmLabel="Snapshot maken en verkennen"
        onConfirm={() => void startDemo()}
        onCancel={() => setDemoConfirm(false)}
        busy={demoBusy}
      >
        <p>
          Je huidige services, controles, incidenten en gebeurtenissen worden vastgelegd en teruggezet zodra je Demo afsluiten kiest.
        </p>
      </ConfirmDialog>
      <main id="main-content" ref={mainRef} tabIndex={-1} aria-label={`Werkruimte ${PANEL_LABELS[panel]}`}>
      {!lastUpdatedAt ? (
        <section className="panel-section initial-load" aria-busy={loading}>
          <h2>{loading ? "Servicegegevens laden…" : "Servicegegevens niet beschikbaar"}</h2>
          {loading ? <p className="muted" role="status">De actuele toestand wordt opgehaald.</p> : (
            <>
              <p className="muted" role="alert">
                De inventaris kon niet worden geladen. Probeer opnieuw.
              </p>
              {error && <small className="muted">Technische melding: {error}</small>}
              <button className="primary" onClick={() => {
                setLoading(true);
                void refresh();
              }}>Opnieuw proberen</button>
            </>
          )}
        </section>
      ) : <>
      {panel === "overview" && renderOverview()}
      {panel === "incidents" && renderIncidents()}
      {panel === "services" && renderServicesTable()}
      {panel === "discovery" && renderDiscovery()}
      {panel === "changes" && renderChanges()}
      {panel === "activity" && renderActivity()}
      {panel === "settings" && renderSettings()}
      {panel === "config" && renderConfig()}
      {panel === "topology" && (
        <>
          {summary.total > 0 && (
          <TopologyCommandBar
            location={topologyLocation}
            setLocation={setTopologyLocation}
            selectedDomain={selectedDomain ?? null}
            selectedApplication={selectedApplication ?? null}
            mode={topologyMode}
            setMode={setTopologyMode}
            setImpact={setBlastRadius}
            search={search}
            setSearch={setSearch}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            monitoringFilter={monitoringFilter}
            setMonitoringFilter={setMonitoringFilter}
            groupFilter={groupFilter}
            environmentFilter={environmentFilter}
            setEnvironmentFilter={setEnvironmentFilter}
            criticalityFilter={criticalityFilter}
            setCriticalityFilter={setCriticalityFilter}
            domainFilter={domainFilter}
            setDomainFilter={setDomainFilter}
            applicationFilter={serviceApplicationFilter}
            setApplicationFilter={setServiceApplicationFilter}
            lifecycleFilter={lifecycleFilter}
            setLifecycleFilter={setLifecycleFilter}
            filtersOpen={filtersOpen}
            setFiltersOpen={setFiltersOpen}
            domains={domains}
            applications={applications}
            environments={environments}
            activeFilters={activeTopologyFilters}
            lensCounts={{ problems: summary.problems, unresolved: summary.unresolved, impact: summary.impactIds.size }}
          />
          )}
        <section
          className={`workspace topology-workspace ${inspectorOpen && (selected || selectedEdge) ? "has-inspector" : ""} ${summary.total > 0 ? "" : "no-situation"}`}
        >
          {summary.total > 0 && (
          <SituationRail
            summary={summary}
            providers={providerStatuses}
            activeStatus={statusFilter}
            onStatus={(status) => {
              if (topologyMode === "impact") {
                setTopologyMode("landscape");
                setBlastRadius(false);
              }
              setStatusFilter(statusFilter === status ? "all" : status);
            }}
            onRootCause={revealService}
            onUnresolved={() => {
              if (topologyMode === "impact") {
                setTopologyMode("landscape");
                setBlastRadius(false);
              }
              setStatusFilter("unresolved");
            }}
          />
          )}
          <div className="canvas-card">
            {(loading && !services.length) || (services.length > 0 && !topologySettled) ? (
            <div className="graph-skeleton" role="status">
                {Array.from({ length: 8 }, (_, index) => (
                  <span key={index} className="skeleton-card" aria-hidden="true" />
                ))}
                <span className="sr-only">Topologie laden…</span>
              </div>
            ) : services.length ? (
              <>
              {(
                <div className={`canvas-toolbar ${graphListView ? "is-pinned" : ""}`}>
                  <button
                    className={graphListView ? "compact-button" : "ghost compact-button"}
                    aria-pressed={graphListView}
                    onClick={() => setGraphListView(!graphListView)}
                  >
                    {graphListView ? "Grafiek tonen" : "Als lijst tonen"}
                  </button>
                  {(semanticGraph?.hiddenEdgeCount ?? 0) > 0 && (
                    <span className="canvas-note">
                      Toont de sterkste {edges.length} van{" "}
                      {edges.length + (semanticGraph?.hiddenEdgeCount ?? 0)} relaties op dit niveau
                    </span>
                  )}
                  {!graphListView && (
                    <button
                      className={showMiniMap ? "compact-button" : "ghost compact-button"}
                      aria-pressed={showMiniMap}
                      onClick={() => setShowMiniMap(!showMiniMap)}
                    >
                      Minikaart
                    </button>
                  )}
                  {!graphListView && (
                    <button className="ghost compact-button" onClick={() => void autoArrangeGraph()}>
                      Schikken
                    </button>
                  )}
                  {(selected || selectedEdge) && (
                    <button
                      className={inspectorOpen ? "compact-button" : "ghost compact-button"}
                      aria-pressed={inspectorOpen}
                      onClick={() => inspectorOpen ? closeDetails() : setInspectorOpen(true)}
                    >
                      Details
                    </button>
                  )}
                  {topologyLocation.level === "components" && !semanticTopology && (
                    <>
                      <button
                        className={focusMode ? "compact-button" : "ghost compact-button"}
                        aria-pressed={focusMode}
                        onClick={() => setFocusMode(!focusMode)}
                        disabled={!selectedId}
                      >
                        Focus op selectie
                      </button>
                      <select
                        className="compact-select"
                        aria-label="Applicatiecomponenten"
                        value={applicationFilter}
                        onChange={(event) => {
                          setComponentScope(null);
                          setApplicationFilter(event.target.value);
                        }}
                      >
                        <option value="all">Alle applicaties</option>
                        {applications.map((item) => (
                          <option key={item}>{item}</option>
                        ))}
                      </select>
                    </>
                  )}
                  {topologyLocation.level === "components" && (
                    <>
                      {editMode && (
                        <span className="canvas-note">
                          Sleep nodes om ze vast te zetten. Trek een lijn van een afhankelijkheid naar de service die ze gebruikt.
                        </span>
                      )}
                      <button
                        className={editMode ? "compact-button" : "ghost compact-button"}
                        aria-pressed={editMode}
                        onClick={() => setEditMode(!editMode)}
                      >
                        {editMode ? "Klaar met bewerken" : "Indeling bewerken"}
                      </button>
                    </>
                  )}
                </div>
              )}
              {nodes.length === 0 ? (
                <div className="empty-state">
                  <Network size={36} strokeWidth={1.5} aria-hidden="true" />
                  {search.trim() && tableFilterCount === 0 ? (
                    <>
                      <strong>Geen resultaat voor “{search.trim()}” op dit niveau</strong>
                      {searchMatches.length ? (
                        <>
                          <span>Elders op de kaart:</span>
                          <span className="empty-matches">
                            {searchMatches.map((item) => (
                              <button key={item.service.id} className="ghost compact-button" onClick={() => revealService(item.service.id)}>
                                {item.service.name}
                              </button>
                            ))}
                          </span>
                        </>
                      ) : (
                        <span>Geen enkele service heeft die naam, beschrijving of tag.</span>
                      )}
                      <button className="text-button" onClick={() => setSearch("")}>Zoekterm wissen</button>
                    </>
                  ) : (
                    <>
                      <strong>Geen services in deze weergave</strong>
                      <span>
                        {activeTopologyFilters.filter((filter) => filter.value !== "all").map((filter) => `${filter.label}: ${filter.text}`).join(" · ") || "De huidige lens"}{" "}
                        laat hier niets over.
                      </span>
                      <button className="ghost" onClick={() => {
                        resetServiceFilters("all");
                        setSearch("");
                        setBlastRadius(false);
                        setTopologyLocation(topologyRoot());
                      }}>Landschap zonder filters tonen</button>
                    </>
                  )}
                </div>
              ) : graphListView ? (
                <GraphListView nodes={nodes} edges={edges} onOpen={openGraphNode} />
              ) : (
              <div className="flow-host" onFocusCapture={graphMotion.onFocusCapture} onBlurCapture={graphMotion.onBlurCapture} onKeyDown={onGraphKeyDown}>
              <ReactFlow
                nodes={measuredNodes}
                edges={graphMotion.edges}
                onNodesChange={onNodesChange}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                minZoom={0.2}
                nodesDraggable={editMode && topologyLocation.level === "components"}
                nodesConnectable={editMode && topologyLocation.level === "components"}
                onInit={(instance) => {
                  flowInstance.current = instance;
                  instance.fitView({ padding: 0.1, maxZoom: 1 });
                }}
                onNodeClick={(_, node) => openGraphNode(node)}
                onNodeMouseEnter={(_, node) => setHoveredNodeId(node.id)}
                onNodeMouseLeave={() => setHoveredNodeId(null)}
                onPaneClick={() => setSelectedEdgeId(null)}
                onEdgeClick={(_, edge) => {
                  const evidence = edgeEvidence.find(
                    (item) =>
                      item.source_service_id === edge.target &&
                      item.target_service_id === edge.source,
                  );
                  setSelectedEdgeId(evidence?.id ?? null);
                  setInspectorOpen(true);
                }}
                onConnect={(connection) => void createManualEdge(connection)}
                onNodeDragStop={(_, node) =>
                  void persistNodePosition(node as ServiceNode)
                }
              >
                <Background color="#36404c" gap={24} size={1.4} />
                <Controls showInteractive={false} />
                {showMiniMap && <MiniMap pannable zoomable />}
              </ReactFlow>
              </div>
              )}
              </>
            ) : (
              <div className="empty-state">
                <Network size={36} strokeWidth={1.5} aria-hidden="true" />
                <strong>Nog geen services</strong>
                <span>
                  Voeg je eerste service toe om de gezondheid en afhankelijkheden op de kaart te volgen.
                </span>
                <div className="button-row wrap">
                  <button className="primary" onClick={openNewService}>
                    <Plus size={16} aria-hidden="true" /> Service toevoegen
                  </button>
                  <button className="ghost" onClick={() => setPanel("config")}>Configuratie importeren</button>
                </div>
              </div>
            )}
          </div>
          {inspectorOpen && (selected || selectedEdge) && (
          <aside ref={sidePanelRef} className="side-panel topology-drawer" aria-label="Inspector">
            <button
              className="ghost icon-button drawer-close"
              aria-label="Inspector sluiten"
              onClick={closeDetails}
            >
              <X size={18} aria-hidden="true" />
            </button>
            {selectedEdge ? renderEdgeInspector() : renderInspector()}
            {formOpen && renderServiceForm()}
          </aside>
          )}
        </section>
        </>
      )}
      </>}
      </main>
      </div>
    </div>
  );
}
