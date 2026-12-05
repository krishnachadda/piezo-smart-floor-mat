import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  ChevronDown,
  CircleHelp,
  Cpu,
  Download,
  Footprints,
  Gauge,
  LayoutDashboard,
  Map,
  Menu,
  MoreHorizontal,
  Radio,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wifi,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  applyBinaryMatrix,
  createFootprintPattern,
  findContactClusters,
  footPatterns,
  type ContactCluster,
  type FootPattern,
  type Sensor,
} from "./sensorModel";
import {
  firebaseConfigured,
  firebaseConfigurationError,
  subscribeToLiveMat,
} from "./firebase";

const MatScene = lazy(() => import("./MatScene"));
const RoomScene = lazy(() =>
  import("./MatScene").then((module) => ({ default: module.RoomScene })),
);

type PageKey =
  | "overview"
  | "live-mat"
  | "analytics"
  | "sensors"
  | "room"
  | "alerts"
  | "devices"
  | "settings";

type ActivityEvent = {
  id: number;
  message: string;
  detail: string;
  time: string;
  tone: "cyan" | "green" | "amber";
};

type ConnectionState = "simulation" | "connecting" | "live" | "error";

type NavigationItem = {
  key: PageKey;
  label: string;
  icon: LucideIcon;
};

const navigation: NavigationItem[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "live-mat", label: "Live mat", icon: Gauge },
  { key: "analytics", label: "Analytics", icon: Activity },
  { key: "sensors", label: "Sensors", icon: Radio },
  { key: "room", label: "Room map", icon: Map },
  { key: "alerts", label: "Alerts & events", icon: Bell },
  { key: "devices", label: "Devices", icon: Cpu },
  { key: "settings", label: "Settings", icon: Settings },
];

const pageCopy: Record<PageKey, { title: string; subtitle: string }> = {
  overview: {
    title: "Room overview",
    subtitle: "A live snapshot of activity across your smart mat.",
  },
  "live-mat": {
    title: "Live mat monitoring",
    subtitle: "Inspect each zone and sensor position in real time.",
  },
  analytics: {
    title: "Room analytics",
    subtitle: "Explore sensor activity and occupancy patterns.",
  },
  sensors: {
    title: "Sensor monitoring",
    subtitle: "Inspect readings and state for every sensor position.",
  },
  room: {
    title: "Room visualization",
    subtitle: "See where each monitored zone sits in the room.",
  },
  alerts: {
    title: "Alerts & events",
    subtitle: "A chronological view of activity and system notices.",
  },
  devices: {
    title: "Device management",
    subtitle: "Connection and controller information for your installation.",
  },
  settings: {
    title: "Settings",
    subtitle: "Configure the demo workspace and monitoring preferences.",
  },
};

const zoneNames = ["Entry", "North", "Center", "Exit"];
function isFootPattern(value: string): value is FootPattern {
  return footPatterns.some((pattern) => pattern.value === value);
}

function formatUptime(milliseconds: number) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

const initialSensors: Sensor[] = Array.from({ length: 60 }, (_, index) => {
  const zone = Math.floor(index / 15) + 1;
  const number = (index % 15) + 1;
  const localRow = Math.floor((number - 1) / 5);
  const localColumn = (number - 1) % 5;
  return {
    id: `Z${String(zone).padStart(2, "0")}-S${String(number).padStart(2, "0")}`,
    zone,
    number,
    gridRow: (zone > 2 ? 3 : 0) + localRow,
    gridColumn: (zone % 2 === 0 ? 5 : 0) + localColumn,
    pressed: false,
    rawValue: 0,
    calibratedValue: 0,
    pressureIntensity: 0,
    lastChanged: null,
  };
});

function timeNow() {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function addActivity(
  setEvents: React.Dispatch<React.SetStateAction<ActivityEvent[]>>,
  message: string,
  detail: string,
  tone: ActivityEvent["tone"] = "cyan",
) {
  setEvents((current) =>
    [
      { id: Date.now() + Math.random(), message, detail, time: timeNow(), tone },
      ...current,
    ].slice(0, 12),
  );
}

function exportEvents(events: ActivityEvent[]) {
  const rows = [
    ["Time", "Event", "Details"],
    ...events.map((event) => [event.time, event.message, event.detail]),
  ];
  const csv = rows
    .map((row) => row.map((value) => `"${value.replace(/"/g, '""')}"`).join(","))
    .join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "sentra-events.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

function App() {
  const [page, setPage] = useState<PageKey>("overview");
  const [sensors, setSensors] = useState(initialSensors);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    firebaseConfigurationError ? "error" : firebaseConfigured ? "connecting" : "simulation",
  );
  const [connectionError, setConnectionError] = useState<string | null>(
    firebaseConfigurationError,
  );
  const [hasLiveReading, setHasLiveReading] = useState(false);
  const [uptimeMs, setUptimeMs] = useState<number | null>(null);
  const [heatmap, setHeatmap] = useState(false);
  const [footPattern, setFootPattern] = useState<FootPattern>("single");
  const [selectedSensor, setSelectedSensor] = useState<Sensor | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [range, setRange] = useState("Live");
  const [threshold, setThreshold] = useState(24);
  const simulationEnabled = connectionState === "simulation";

  const activeSensors = sensors.filter((sensor) => sensor.pressed).length;
  const activeZones = new Set(
    sensors.filter((sensor) => sensor.pressed).map((sensor) => sensor.zone),
  ).size;
  const contactClusters = useMemo(() => findContactClusters(sensors), [sensors]);
  const zoneSummaries = useMemo(
    () =>
      zoneNames.map((name, index) => {
        const zoneSensors = sensors.filter((sensor) => sensor.zone === index + 1);
        const pressed = zoneSensors.filter((sensor) => sensor.pressed);
        return {
          id: index + 1,
          name,
          sensors: zoneSensors,
          active: pressed.length > 0,
          pressed: pressed.length,
          peak: Math.max(0, ...pressed.map((sensor) => sensor.calibratedValue)),
        };
      }),
    [sensors],
  );

  useEffect(() => {
    if (!firebaseConfigured) return;

    setConnectionState("connecting");
    try {
      const unsubscribe = subscribeToLiveMat(
        (reading) => {
          setSensors((current) => applyBinaryMatrix(current, reading.matrix, timeNow()));
          setHasLiveReading(true);
          setUptimeMs(reading.uptime_ms);
          setConnectionError(null);
          setConnectionState("live");
          setSimulationRunning(false);
        },
        (error) => {
          console.error("Firebase live mat subscription failed:", error);
          setConnectionError(error.message);
          setConnectionState("error");
        },
      );
      return unsubscribe;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("Firebase live mat setup failed:", error);
      setConnectionError(message);
      setConnectionState("error");
    }
  }, []);

  useEffect(() => {
    if (!simulationEnabled || !simulationRunning) return;
    const timer = window.setInterval(() => {
      const nextPattern = footPatterns[Math.floor(Math.random() * footPatterns.length)];
      setSensors((current) => {
        return createFootprintPattern(current, nextPattern.value, timeNow());
      });
      addActivity(
        setEvents,
        "Virtual pressure pattern updated",
        `${nextPattern.label} · possible contact region(s), simulation only`,
        "green",
      );
    }, 2200);
    return () => window.clearInterval(timer);
  }, [simulationEnabled, simulationRunning]);

  function runDemoPattern() {
    if (!simulationEnabled) return;
    setSimulationRunning(false);
    setSensors((current) => createFootprintPattern(current, footPattern, timeNow()));
    const label = footPatterns.find((item) => item.value === footPattern)?.label ?? "Foot";
    addActivity(
      setEvents,
      "Virtual pressure pattern placed",
      `${label} · illustrative sensor cluster, not a validated foot count`,
      "green",
    );
  }

  function clearMat() {
    if (!simulationEnabled) return;
    setSimulationRunning(false);
    setSensors((current) =>
      current.map((sensor) => ({
        ...sensor,
        pressed: false,
        rawValue: 120,
        calibratedValue: 0,
        pressureIntensity: 0,
        lastChanged: timeNow(),
      })),
    );
    addActivity(setEvents, "Mat cleared", "All virtual sensors returned to idle");
  }

  function selectPage(nextPage: PageKey) {
    setPage(nextPage);
    setMobileMenuOpen(false);
    setSelectedSensor(null);
  }

  const pageInfo = pageCopy[page];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenuOpen ? "sidebar-open" : ""}`}>
        <a
          className="brand"
          href="#overview"
          onClick={(event) => {
            event.preventDefault();
            selectPage("overview");
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
          <span className="brand-wordmark">
            <strong>SENTRA</strong>
            <small>SMART SPACE INTELLIGENCE</small>
          </span>
        </a>

        <div className="sidebar-label">WORKSPACE</div>
        <nav className="navigation" aria-label="Main navigation">
          {navigation.map(({ key, label, icon: Icon }) => (
            <button
              className={`nav-item ${page === key ? "active" : ""}`}
              key={key}
              onClick={() => selectPage(key)}
              type="button"
            >
              <Icon size={17} strokeWidth={1.8} />
              <span>{label}</span>
              {key === "alerts" && events.length > 0 && (
                <span className="nav-count">{events.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="sidebar-device">
            <span className="device-icon"><Cpu size={16} /></span>
            <span className="device-copy">
              <small>CONTROLLER</small>
              <strong>{connectionState === "live" ? "Connected" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Connection error" : "Simulation"}</strong>
            </span>
            <span className={`status-dot ${connectionState === "live" ? "online" : connectionState === "connecting" ? "connecting" : "offline"}`} />
          </div>
          <div className="sidebar-foot">
            <span>BUILD 0.1.0</span>
            <span className="foot-link"><CircleHelp size={13} /> Help</span>
          </div>
        </div>
      </aside>

      {mobileMenuOpen && (
        <button
          aria-label="Close navigation"
          className="sidebar-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          type="button"
        />
      )}

      <main className="main-content">
        <header className="topbar">
          <button
            aria-label="Open navigation"
            className="icon-button mobile-menu-button"
            onClick={() => setMobileMenuOpen(true)}
            type="button"
          >
            <Menu size={19} />
          </button>
          <div className="breadcrumb">
            <span>Workspace</span><span className="breadcrumb-slash">/</span>
            <strong>{pageInfo.title}</strong>
          </div>
          <div className="topbar-right">
            <div className={`simulation-chip connection-chip connection-${connectionState}`}>
              <span />{connectionState === "live" ? "FIREBASE LIVE" : connectionState === "connecting" ? "CONNECTING" : connectionState === "error" ? "DATA ERROR" : "SIMULATION"}
            </div>
            <span className="topbar-separator" />
            <span className="topbar-time">Updated just now</span>
            <button className="icon-button notification-button" onClick={() => selectPage("alerts")} type="button" aria-label="Notifications">
              <Bell size={17} />
              {events.length > 0 && <span className="notification-dot" />}
            </button>
            <div className="user-avatar" aria-label="User: Krishna">K</div>
          </div>
        </header>

        <div className="page-wrap">
          <div className="page-heading">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> SENTRA / ROOM 01</div>
              <h1>{pageInfo.title}</h1>
              <p>{pageInfo.subtitle}</p>
            </div>
            <div className="heading-actions">
              <button
                className={`button ${simulationRunning ? "button-active" : "button-secondary"}`}
                onClick={() => setSimulationRunning((running) => !running)}
                disabled={!simulationEnabled}
                type="button"
              >
                {simulationRunning ? <Activity size={15} /> : <Sparkles size={15} />}
                {simulationRunning ? "Pause simulation" : "Run simulation"}
              </button>
              <button className="button button-primary" onClick={runDemoPattern} disabled={!simulationEnabled} type="button">
                <Footprints size={15} /> Place foot
              </button>
              <button className="button button-quiet" onClick={clearMat} disabled={!simulationEnabled} type="button" title="Clear all sensors">
                <RotateCcw size={15} />
              </button>
            </div>
          </div>

          <div className={`simulation-notice data-notice-${connectionState}`}>
            <span className="notice-icon">{connectionState === "simulation" ? <Sparkles size={15} /> : <Radio size={15} />}</span>
            <span>
              <strong>{connectionState === "live" ? "Live Firebase data" : connectionState === "connecting" ? "Connecting to Firebase" : connectionState === "error" ? "Firebase data unavailable" : "Simulation mode"}</strong>
              {" — "}
              {connectionState === "live"
                ? `${activeSensors} active positions · ESP32 uptime ${formatUptime(uptimeMs ?? 0)}`
                : connectionState === "connecting"
                  ? "Waiting for the first reading from occupancy_mat/live."
                  : connectionState === "error"
                    ? `${connectionError ?? "Unable to read occupancy_mat/live."} ${hasLiveReading ? "Showing the last valid matrix." : "No live reading has been received yet."}`
                    : "Values are virtual; configure Firebase environment variables to use live readings."}
            </span>
            {connectionState === "simulation" && <button className="notice-link" onClick={() => selectPage("devices")} type="button">Device setup <ArrowRight size={13} /></button>}
          </div>

          {page === "overview" && (
            <OverviewPage
              activeSensors={activeSensors}
              activeZones={activeZones}
              contactClusters={contactClusters}
              zoneSummaries={zoneSummaries}
              events={events}
              heatmap={heatmap}
              footPattern={footPattern}
              onFootPatternChange={setFootPattern}
              onPlaceFoot={runDemoPattern}
              onHeatmapChange={setHeatmap}
              onSensorSelect={setSelectedSensor}
              onViewMat={() => selectPage("live-mat")}
              connectionState={connectionState}
              simulationEnabled={simulationEnabled}
            />
          )}
          {page === "live-mat" && (
            <LiveMatPage
              zoneSummaries={zoneSummaries}
              contactClusters={contactClusters}
              heatmap={heatmap}
              footPattern={footPattern}
              onFootPatternChange={setFootPattern}
              onPlaceFoot={runDemoPattern}
              onHeatmapChange={setHeatmap}
              onSensorSelect={setSelectedSensor}
              connectionState={connectionState}
              simulationEnabled={simulationEnabled}
            />
          )}
          {page === "analytics" && (
            <AnalyticsPage
              activeSensors={activeSensors}
              activeZones={activeZones}
              zoneSummaries={zoneSummaries}
              events={events}
              range={range}
              onRangeChange={setRange}
              connectionState={connectionState}
            />
          )}
          {page === "sensors" && (
            <SensorsPage
              sensors={sensors}
              onSensorClick={setSelectedSensor}
              liveData={connectionState !== "simulation"}
            />
          )}
          {page === "room" && (
            <RoomPage
              zoneSummaries={zoneSummaries}
              sensors={sensors}
              clusters={contactClusters}
              pattern={footPattern}
              onSensorSelect={setSelectedSensor}
              connectionState={connectionState}
            />
          )}
          {page === "alerts" && <AlertsPage events={events} onExport={() => exportEvents(events)} connectionState={connectionState} />}
          {page === "devices" && <DevicesPage connectionState={connectionState} uptimeMs={uptimeMs} />}
          {page === "settings" && (
            <SettingsPage
              threshold={threshold}
              onThresholdChange={setThreshold}
              connectionState={connectionState}
            />
          )}
        </div>
        <footer className="app-footer">
          <span>SENTRA · SMART SPACE INTELLIGENCE</span>
          <span>Designed for real-time occupancy monitoring</span>
        </footer>
      </main>

      {selectedSensor && (
        <div className="drawer-backdrop" onClick={() => setSelectedSensor(null)}>
          <aside
            aria-label={`Sensor details for ${selectedSensor.id}`}
            aria-modal="true"
            className="sensor-drawer"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="drawer-heading">
              <div>
                <div className="eyebrow"><span className="eyebrow-line" /> SENSOR DETAILS</div>
                <h2>{selectedSensor.id}</h2>
              </div>
              <button
                aria-label="Close sensor details"
                className="icon-button"
                onClick={() => setSelectedSensor(null)}
                type="button"
              ><X size={18} /></button>
            </div>
            <div className={`drawer-state ${selectedSensor.pressed ? "is-active" : ""}`}>
              <span className="state-pulse" />
              {connectionState === "simulation"
                ? selectedSensor.pressed ? "Pressure detected" : "No pressure detected"
                : selectedSensor.pressed ? "Active position" : "Inactive position"}
            </div>
            <div className="drawer-detail-grid">
              <Detail label="Zone" value={`Zone ${String(selectedSensor.zone).padStart(2, "0")} · ${zoneNames[selectedSensor.zone - 1]}`} />
              <Detail label="Position" value={`Sensor ${String(selectedSensor.number).padStart(2, "0")} / 15`} />
              <Detail label="Grid position" value={`Row ${selectedSensor.gridRow + 1} · Column ${selectedSensor.gridColumn + 1}`} />
              <Detail label={connectionState === "simulation" ? "Raw reading" : "Binary state"} value={connectionState === "simulation" ? `${selectedSensor.rawValue} ADC` : String(selectedSensor.rawValue)} />
              <Detail label="Calibrated value" value={connectionState === "simulation" ? `${selectedSensor.calibratedValue} a.u.` : "Not provided"} />
              <Detail label={connectionState === "simulation" ? "Pressure intensity" : "Sensor state"} value={connectionState === "simulation" ? `${Math.round(selectedSensor.pressureIntensity * 100)}%` : selectedSensor.pressed ? "Active (1)" : "Inactive (0)"} />
              <Detail label="Last state change" value={selectedSensor.lastChanged ?? "No activity"} />
              <Detail label="Data source" value={connectionState === "simulation" ? "Simulation" : "Firebase RTDB"} />
            </div>
            <div className="drawer-note">
              <CircleHelp size={15} />
              <span>{connectionState === "simulation" ? "Analog readings are illustrative in simulation mode." : "This RTDB feed provides binary 0/1 sensor states; analog pressure and calibrated values are not included."}</span>
            </div>
            {connectionState === "simulation" && <div className="drawer-note drawer-simulation-note">
              <Footprints size={15} />
              <span>Use the foot-placement simulator to generate connected pressure patterns. A sensor selection alone does not represent a foot contact.</span>
            </div>}
          </aside>
        </div>
      )}
    </div>
  );
}

function MetricCard({
  label,
  value,
  suffix,
  note,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string | number;
  suffix?: string;
  note: string;
  icon: LucideIcon;
  tone: string;
}) {
  return (
    <article className={`metric-card metric-${tone}`}>
      <div className="metric-top">
        <span>{label}</span>
        <span className="metric-icon"><Icon size={16} /></span>
      </div>
      <div className="metric-value">{value}<small>{suffix}</small></div>
      <div className="metric-note"><span className="metric-note-dot" />{note}</div>
    </article>
  );
}

function MatPanel({
  zoneSummaries,
  contactClusters,
  heatmap,
  onHeatmapChange,
  footPattern,
  onFootPatternChange,
  onPlaceFoot,
  onSensorSelect,
  simulationEnabled,
  large = false,
  onViewMat,
}: {
  zoneSummaries: ZoneSummary[];
  contactClusters: ContactCluster[];
  heatmap: boolean;
  onHeatmapChange: (enabled: boolean) => void;
  footPattern: FootPattern;
  onFootPatternChange: (pattern: FootPattern) => void;
  onPlaceFoot: () => void;
  onSensorSelect: (sensor: Sensor) => void;
  simulationEnabled: boolean;
  large?: boolean;
  onViewMat?: () => void;
}) {
  const sensors = zoneSummaries.flatMap((zone) => zone.sensors);

  return (
    <section className={`panel mat-panel ${large ? "mat-panel-large" : ""}`}>
      <div className="panel-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> CONTINUOUS PRESSURE SURFACE</div>
          <h2>{large ? "Isometric mat view" : "3D pressure mat"}</h2>
          <p className="panel-subtitle">One mat section <span>·</span> 60 points <span>·</span> 4 logical zones</p>
        </div>
        <div className="panel-tools">
          <select
            aria-label="Foot placement pattern"
            className="pattern-select"
            disabled={!simulationEnabled}
            onChange={(event) => {
              const nextPattern = event.target.value;
              if (isFootPattern(nextPattern)) onFootPatternChange(nextPattern);
            }}
            value={footPattern}
          >
            {footPatterns.map((pattern) => (
              <option key={pattern.value} value={pattern.value}>{pattern.label}</option>
            ))}
          </select>
          <button className="place-foot-button" onClick={onPlaceFoot} disabled={!simulationEnabled} type="button">
            <Footprints size={12} /> Place
          </button>
          <button
            className={`segmented-option ${heatmap ? "" : "selected"}`}
            onClick={() => onHeatmapChange(false)}
            type="button"
          >Points</button>
          <button
            className={`segmented-option ${heatmap ? "selected" : ""}`}
            onClick={() => onHeatmapChange(true)}
            type="button"
          >Heatmap</button>
          {onViewMat && (
            <button className="icon-button view-mat-button" onClick={onViewMat} type="button" aria-label="Open live mat">
              <ArrowRight size={17} />
            </button>
          )}
        </div>
      </div>
      <div className={`mat-stage ${large ? "mat-stage-large" : ""}`}>
        <Suspense fallback={<div className="mat-scene-loading">Loading 3D mat…</div>}>
          <MatScene
            clusters={contactClusters}
            heatmap={heatmap}
            large={large}
            onSensorSelect={onSensorSelect}
            pattern={footPattern}
            sensors={sensors}
          />
        </Suspense>
      </div>
      <div className="mat-legend">
        <span><i className="legend-swatch idle-swatch" /> No pressure</span>
        <span><i className="legend-swatch active-swatch" /> Active sensor</span>
        <span><i className="legend-swatch heat-swatch" /> Possible contact region</span>
        <span className="legend-interaction"><span className="legend-click">↗</span> Drag to orbit · select a point for details</span>
      </div>
    </section>
  );
}

type ZoneSummary = {
  id: number;
  name: string;
  sensors: Sensor[];
  active: boolean;
  pressed: number;
  peak: number;
};

function OverviewPage({
  activeSensors,
  activeZones,
  contactClusters,
  zoneSummaries,
  events,
  heatmap,
  footPattern,
  onFootPatternChange,
  onPlaceFoot,
  onHeatmapChange,
  onSensorSelect,
  onViewMat,
  connectionState,
  simulationEnabled,
}: {
  activeSensors: number;
  activeZones: number;
  contactClusters: ContactCluster[];
  zoneSummaries: ZoneSummary[];
  events: ActivityEvent[];
  heatmap: boolean;
  footPattern: FootPattern;
  onFootPatternChange: (pattern: FootPattern) => void;
  onPlaceFoot: () => void;
  onHeatmapChange: (enabled: boolean) => void;
  onSensorSelect: (sensor: Sensor) => void;
  onViewMat: () => void;
  connectionState: ConnectionState;
  simulationEnabled: boolean;
}) {
  return (
    <>
      <section className="metrics-grid" aria-label="Live occupancy statistics">
        <MetricCard label="Active sensors" value={String(activeSensors).padStart(2, "0")} suffix="/ 60" note={activeSensors ? "Pressure detected" : "No pressure detected"} icon={Radio} tone="cyan" />
        <MetricCard label="Active zones" value={String(activeZones).padStart(2, "0")} suffix="/ 04" note={activeZones ? `${activeZones} zones reporting activity` : "All zones are empty"} icon={Map} tone="violet" />
        <MetricCard label="Possible contacts" value={String(contactClusters.length).padStart(2, "0")} note="Pressure clusters · not a foot count" icon={Footprints} tone="blue" />
        <MetricCard
          label="Controller"
          value={connectionState === "live" ? "Online" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Error" : "Virtual"}
          note={connectionState === "live" ? "Firebase RTDB connected" : connectionState === "error" ? "Firebase read failed" : connectionState === "simulation" ? "Simulation mode" : "Waiting for Firebase"}
          icon={Cpu}
          tone="amber"
        />
      </section>

      <div className="dashboard-grid">
        <MatPanel
          zoneSummaries={zoneSummaries}
          contactClusters={contactClusters}
          heatmap={heatmap}
          footPattern={footPattern}
          onFootPatternChange={onFootPatternChange}
          onPlaceFoot={onPlaceFoot}
          onHeatmapChange={onHeatmapChange}
          onSensorSelect={onSensorSelect}
          onViewMat={onViewMat}
          simulationEnabled={simulationEnabled}
        />
        <div className="overview-aside">
          <ActivityChart activeSensors={activeSensors} activeZones={activeZones} compact />
          <DeviceHealthCard connectionState={connectionState} />
          <EventsCard events={events.slice(0, 4)} />
        </div>
      </div>

      <section className="zone-summary-grid" aria-label="Zone activity summaries">
        {zoneSummaries.map((zone) => (
          <article className="zone-summary-card" key={zone.id}>
            <div className="zone-summary-top">
              <span className="zone-summary-id">ZONE 0{zone.id}</span>
              <span className={`mini-status ${zone.active ? "mini-status-active" : ""}`}><i />{zone.active ? "ACTIVE" : "EMPTY"}</span>
            </div>
            <strong>{zone.name}</strong>
            <div className="zone-summary-stats">
              <span><b>{String(zone.pressed).padStart(2, "0")}</b> / 15 sensors</span>
              <span><Zap size={11} /> {connectionState === "simulation" ? `${zone.peak || "—"} peak` : "binary states"}</span>
            </div>
            <div className="mini-sensor-track">
              {zone.sensors.map((sensor) => <i className={sensor.pressed ? "track-active" : ""} key={sensor.id} />)}
            </div>
          </article>
        ))}
      </section>
    </>
  );
}

function LiveMatPage({
  zoneSummaries,
  contactClusters,
  heatmap,
  footPattern,
  onFootPatternChange,
  onPlaceFoot,
  onHeatmapChange,
  onSensorSelect,
  connectionState,
  simulationEnabled,
}: {
  zoneSummaries: ZoneSummary[];
  contactClusters: ContactCluster[];
  heatmap: boolean;
  footPattern: FootPattern;
  onFootPatternChange: (pattern: FootPattern) => void;
  onPlaceFoot: () => void;
  onHeatmapChange: (enabled: boolean) => void;
  onSensorSelect: (sensor: Sensor) => void;
  connectionState: ConnectionState;
  simulationEnabled: boolean;
}) {
  const active = zoneSummaries.reduce((total, zone) => total + zone.pressed, 0);
  return (
    <>
      <div className="live-toolbar">
        <div className="live-summary"><span className="live-ring"><span /></span><div><strong>{active} sensor positions active</strong><small>{contactClusters.length} connected sensor clusters · {connectionState === "live" ? "Firebase RTDB" : "simulation"}</small></div></div>
        <div className="live-toolbar-meta"><span><span className={`status-dot ${connectionState === "live" ? "online" : connectionState === "connecting" ? "connecting" : "offline"}`} /> {connectionState === "live" ? "Firebase connected" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Firebase error" : "Simulation mode"}</span><span className="toolbar-divider" />One mat section · 60 points</div>
      </div>
      <MatPanel
        zoneSummaries={zoneSummaries}
        contactClusters={contactClusters}
        heatmap={heatmap}
        footPattern={footPattern}
        onFootPatternChange={onFootPatternChange}
        onPlaceFoot={onPlaceFoot}
        onHeatmapChange={onHeatmapChange}
        onSensorSelect={onSensorSelect}
        simulationEnabled={simulationEnabled}
        large
      />
      {simulationEnabled && <div className="tip-card"><Sparkles size={16} /><span><strong>Try the simulator:</strong> choose a foot pattern and place it on the mat. Click a glowing point to inspect demo values. Clusters are illustrative, not validated foot detections.</span></div>}
    </>
  );
}

function ActivityChart({
  activeSensors,
  activeZones,
  compact = false,
  range,
  onRangeChange,
}: {
  activeSensors: number;
  activeZones: number;
  compact?: boolean;
  range?: string;
  onRangeChange?: (range: string) => void;
}) {
  const base = compact ? [0, 0, 0, 0, 0, 0, 0, 0] : [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const points = base.map((value, index) => {
    const currentPoint = index === base.length - 1;
    const valueY = currentPoint ? Math.max(10, activeSensors * 5 + 12) : value * 7;
    return `${(index / (base.length - 1)) * 100},${86 - valueY}`;
  });
  const line = points.join(" ");
  return (
    <section className={`panel chart-panel ${compact ? "chart-panel-compact" : ""}`}>
      <div className="panel-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> SENSOR ACTIVITY</div>
          <h2>{compact ? "Live activity" : "Activity over time"}</h2>
          {!compact && <p className="panel-subtitle">Active sensor positions, not estimated people count</p>}
        </div>
        {compact ? <span className="chart-live"><i />LIVE</span> : (
          <select aria-label="Activity time range" className="select-control" value={range} onChange={(event) => onRangeChange?.(event.target.value)}>
            {["Live", "1 Hour", "6 Hours", "24 Hours", "7 Days"].map((item) => <option key={item}>{item}</option>)}
          </select>
        )}
      </div>
      <div className="chart-values">
        <div><i className="chart-dot cyan-dot" /><strong>{activeSensors}</strong><small>active sensors</small></div>
        <div><i className="chart-dot violet-dot" /><strong>{activeZones}</strong><small>active zones</small></div>
      </div>
      <div className="activity-chart-wrap">
        <svg aria-label="Sensor activity chart" className="activity-chart" preserveAspectRatio="none" role="img" viewBox="0 0 100 100">
          {[18, 38, 58, 78].map((y) => <line key={y} x1="0" x2="100" y1={y} y2={y} />)}
          <defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#00d9ff" stopOpacity=".22" /><stop offset="100%" stopColor="#00d9ff" stopOpacity="0" /></linearGradient></defs>
          <polygon fill="url(#chartFill)" points={`0,100 ${line} 100,100`} />
          <polyline className="chart-line" points={line} />
          <circle className="chart-current" cx="100" cy={86 - Math.max(10, activeSensors * 5 + 12)} r="2.1" />
        </svg>
      </div>
      <div className="chart-x-axis"><span>{compact ? "− 30 min" : "Start"}</span><span>{compact ? "− 20 min" : "− 75%"}</span><span>{compact ? "− 10 min" : "− 50%"}</span><span>{compact ? "Now" : "Now"}</span></div>
    </section>
  );
}

function DeviceHealthCard({ connectionState }: { connectionState: ConnectionState }) {
  const items = [
    {
      label: "Firebase RTDB",
      value: connectionState === "live" ? "Connected" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Error" : "Not configured",
      icon: Cpu,
      tone: connectionState === "live" ? "good" : "warning",
    },
    { label: "Wi-Fi signal", value: connectionState === "live" ? "Connected" : "Not reported", icon: Wifi, tone: "muted" },
    { label: "MQTT connection", value: "Not configured", icon: Radio, tone: "muted" },
  ];
  return (
    <section className="panel health-panel">
      <div className="panel-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> DEVICE HEALTH</div><h2>Controller status</h2></div><MoreHorizontal size={17} className="muted-icon" /></div>
      <div className="health-items">
        {items.map(({ label, value, icon: Icon, tone }) => (
          <div className="health-item" key={label}>
            <span className="health-icon"><Icon size={15} /></span>
            <span className="health-label">{label}</span>
            <span className={`health-value health-${tone}`}><i />{value}</span>
          </div>
        ))}
      </div>
      <div className="health-foot"><span>{connectionState === "live" ? "Receiving live sensor matrix" : connectionState === "simulation" ? "Simulation mode active" : connectionState === "connecting" ? "Waiting for first reading" : "Check Firebase configuration and database rules"}</span><ArrowRight size={13} /></div>
    </section>
  );
}

function EventsCard({ events }: { events: ActivityEvent[] }) {
  return (
    <section className="panel events-panel">
      <div className="panel-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> EVENT STREAM</div><h2>Recent activity</h2></div><span className="event-count">{String(events.length).padStart(2, "0")}</span></div>
      {events.length ? (
        <div className="event-list">
          {events.map((event) => <EventRow event={event} key={event.id} />)}
        </div>
      ) : (
        <div className="empty-events"><span className="empty-events-icon"><Activity size={17} /></span><strong>Nothing to report yet</strong><span>Sensor activity will appear here.</span></div>
      )}
    </section>
  );
}

function EventRow({ event }: { event: ActivityEvent }) {
  return (
    <div className="event-row">
      <span className={`event-marker event-${event.tone}`}><i /></span>
      <div className="event-copy"><strong>{event.message}</strong><small>{event.detail}</small></div>
      <time>{event.time}</time>
    </div>
  );
}

function SensorsPage({
  sensors,
  onSensorClick,
  liveData,
}: {
  sensors: Sensor[];
  onSensorClick: (sensor: Sensor) => void;
  liveData: boolean;
}) {
  const [filter, setFilter] = useState("All sensors");
  const shown = sensors.filter((sensor) =>
    filter === "Active only" ? sensor.pressed : true,
  );
  return (
    <section className="panel table-panel">
      <div className="panel-heading table-heading">
        <div><div className="eyebrow"><span className="eyebrow-line" /> SENSOR INVENTORY</div><h2>All sensor positions <span className="heading-count">60</span></h2></div>
        <div className="table-actions">
          <div className="search-box"><Search size={14} /><input aria-label="Search sensors" placeholder="Search sensor ID" onChange={(event) => {
            const value = event.target.value.toLowerCase();
            setFilter(value ? `search:${value}` : "All sensors");
          }} /></div>
          <button className={`filter-button ${filter === "Active only" ? "filter-active" : ""}`} onClick={() => setFilter(filter === "Active only" ? "All sensors" : "Active only")} type="button"><SlidersHorizontal size={14} /> Filter</button>
        </div>
      </div>
      <div className="sensor-table-wrap">
        <table className="sensor-table">
          <thead><tr><th>Sensor ID</th><th>Zone</th><th>Grid position</th><th>State</th><th>{liveData ? "Binary" : "Raw"}</th><th>Calibrated</th><th>{liveData ? "Activity" : "Intensity"}</th><th>Last update</th><th /></tr></thead>
          <tbody>
            {shown.filter((sensor) => !filter.startsWith("search:") || sensor.id.toLowerCase().includes(filter.slice(7))).map((sensor) => (
              <tr key={sensor.id} onClick={() => onSensorClick(sensor)}>
                <td><span className="table-sensor-icon"><Radio size={13} /></span><strong>{sensor.id}</strong></td>
                <td>Zone 0{sensor.zone} <span className="table-muted">· {zoneNames[sensor.zone - 1]}</span></td>
                <td>R{sensor.gridRow + 1} · C{sensor.gridColumn + 1}</td>
                <td><span className={`table-state ${sensor.pressed ? "table-state-active" : ""}`}><i />{liveData ? sensor.pressed ? "Active" : "Inactive" : sensor.pressed ? "Pressed" : "Released"}</span></td>
                <td className="reading-cell">{liveData ? sensor.rawValue : `${sensor.rawValue} ADC`}</td>
                <td className="reading-cell">{liveData ? "—" : `${sensor.calibratedValue} a.u.`}</td>
                <td className="reading-cell">{liveData ? sensor.pressed ? "Active" : "Inactive" : `${Math.round(sensor.pressureIntensity * 100)}%`}</td>
                <td className="table-muted">{sensor.lastChanged ?? "No activity"}</td>
                <td><ArrowRight size={14} className="table-arrow" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-footer">Showing {shown.filter((sensor) => !filter.startsWith("search:") || sensor.id.toLowerCase().includes(filter.slice(7))).length} of 60 sensors <span>· Select a row to inspect sensor details</span></div>
    </section>
  );
}

function RoomPage({
  zoneSummaries,
  sensors,
  clusters,
  pattern,
  onSensorSelect,
  connectionState,
}: {
  zoneSummaries: ZoneSummary[];
  sensors: Sensor[];
  clusters: ContactCluster[];
  pattern: FootPattern;
  onSensorSelect: (sensor: Sensor) => void;
  connectionState: ConnectionState;
}) {
  return (
    <div className="room-page-grid">
      <section className="panel room-map-panel">
        <div className="panel-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> SPATIAL OVERVIEW</div><h2>Room 01 · mat section</h2><p className="panel-subtitle">Schematic room model · actual dimensions are not configured</p></div><span className="simulation-chip"><span /> {connectionState === "live" ? "LIVE DATA" : connectionState === "connecting" ? "CONNECTING" : connectionState === "error" ? "DATA ERROR" : "SIMULATION"}</span></div>
        <div className="room-scene-wrap">
          <div className="room-scene-label">ROOM 01 <span>·</span> SMART MAT SECTION</div>
          <Suspense fallback={<div className="mat-scene-loading">Loading 3D room…</div>}>
            <RoomScene
              clusters={clusters}
              onSensorSelect={onSensorSelect}
              pattern={pattern}
              sensors={sensors}
            />
          </Suspense>
          <span className="room-scene-dimension">ROOM DIMENSIONS NOT CONFIGURED</span>
        </div>
        <div className="room-legend"><span><i className="room-legend-active" /> Pressure cluster</span><span><i className="room-legend-idle" /> No activity</span><span>Placement is illustrative, not surveyed</span></div>
      </section>
      <section className="panel mapping-panel">
        <div className="eyebrow"><span className="eyebrow-line" /> ZONE MAPPING</div><h2>Coverage summary</h2>
        <div className="mapping-list">{zoneSummaries.map((zone) => <div className="mapping-row" key={zone.id}><span className={`mapping-indicator ${zone.active ? "mapping-on" : ""}`} /><span><strong>Zone 0{zone.id}</strong><small>{zone.name} · 15 positions</small></span><span className="mapping-reading">{zone.pressed} active</span><ChevronDown size={14} /></div>)}</div>
        <div className="mapping-note"><Map size={15} /><span>Use Settings to update zone labels and threshold preferences.</span></div>
      </section>
    </div>
  );
}

function AnalyticsPage({
  activeSensors,
  activeZones,
  zoneSummaries,
  events,
  range,
  onRangeChange,
  connectionState,
}: {
  activeSensors: number;
  activeZones: number;
  zoneSummaries: ZoneSummary[];
  events: ActivityEvent[];
  range: string;
  onRangeChange: (range: string) => void;
  connectionState: ConnectionState;
}) {
  return (
    <>
      <div className="metrics-grid analytics-metrics">
        <MetricCard label="Activity events" value={events.length} note="During this session" icon={Activity} tone="cyan" />
        <MetricCard label="Active sensors" value={activeSensors} note="Current matrix state" icon={Gauge} tone="violet" />
        <MetricCard label="Zones with activity" value={`${activeZones} / 4`} note="Current matrix state" icon={Map} tone="blue" />
        <MetricCard
          label="Data source"
          value={connectionState === "live" ? "Firebase" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Error" : "Virtual"}
          note={connectionState === "live" ? "Realtime Database" : connectionState === "simulation" ? "Local simulation" : "Live data unavailable"}
          icon={connectionState === "live" ? Radio : Sparkles}
          tone="amber"
        />
      </div>
      <ActivityChart activeSensors={activeSensors} activeZones={activeZones} range={range} onRangeChange={onRangeChange} />
      <div className="analytics-bottom-grid">
        <section className="panel analytics-info-card"><div className="eyebrow"><span className="eyebrow-line" /> ZONE COMPARISON</div><h2>Activity by zone</h2><p className="panel-subtitle">Active sensor positions in the current matrix</p>
          {zoneNames.map((name, index) => {
            const count = zoneSummaries[index].pressed;
            return <div className="bar-row" key={name}><span>Zone 0{index + 1}</span><div className="bar-track"><i style={{ width: `${(count / 15) * 100}%` }} /></div><strong>{count}</strong></div>;
          })}
        </section>
        <section className="panel analytics-info-card"><div className="eyebrow"><span className="eyebrow-line" /> HOW TO READ THIS</div><h2>Pressure events ≠ people</h2><p className="analytics-note">A pressed sensor indicates pressure at a mat position. It does not directly identify or count people. One person may activate several sensors, and one zone may register multiple positions.</p><div className="note-source"><ShieldCheck size={14} /> Estimates require a validated sensor model.</div></section>
      </div>
    </>
  );
}

function AlertsPage({
  events,
  onExport,
  connectionState,
}: {
  events: ActivityEvent[];
  onExport: () => void;
  connectionState: ConnectionState;
}) {
  return (
    <section className="panel alerts-panel">
      <div className="panel-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> ACTIVITY LOG</div><h2>Recent events <span className="heading-count">{events.length}</span></h2><p className="panel-subtitle">{connectionState === "simulation" ? "Events generated by this local simulation." : "Session events; the live feed provides sensor states, not alert records."}</p></div><button className="filter-button" onClick={onExport} type="button"><Download size={14} /> Export</button></div>
      {events.length ? <div className="event-list alerts-list">{events.map((event) => <EventRow event={event} key={event.id} />)}</div> : (
        <div className="empty-state"><span className="empty-state-icon"><Bell size={19} /></span><h3>No events yet</h3><p>{connectionState === "simulation" ? "Press a sensor tile or start the simulation to see activity here." : "The current Firebase feed does not include event history."}</p></div>
      )}
      <div className="alert-info"><AlertTriangle size={15} /><span>The occupancy_mat/live path does not include alert records.</span></div>
    </section>
  );
}

function DevicesPage({
  connectionState,
  uptimeMs,
}: {
  connectionState: ConnectionState;
  uptimeMs: number | null;
}) {
  const live = connectionState === "live";
  return (
    <div className="device-page-grid">
      <section className="panel controller-panel">
        <div className="controller-illustration"><Cpu size={30} /><span className="controller-ring ring-one" /><span className="controller-ring ring-two" /></div>
        <div className="eyebrow"><span className="eyebrow-line" /> DEVICE STATUS</div>
        <h2>{live ? "Live mat connection" : connectionState === "connecting" ? "Connecting to live mat" : connectionState === "error" ? "Firebase connection error" : "Waiting for live data"}</h2>
        <p>{live ? "The dashboard is receiving the 6 × 10 binary sensor matrix from Firebase Realtime Database." : connectionState === "simulation" ? "Configure the Firebase environment variables to receive live mat readings. Simulation remains available until then." : connectionState === "connecting" ? "Waiting for the first reading from occupancy_mat/live." : "Check the Firebase configuration, database URL, and Realtime Database read rules."}</p>
        <div className="device-state-badge"><span className={`status-dot ${live ? "online" : connectionState === "connecting" ? "connecting" : "offline"}`} /> {live ? "CONNECTED" : connectionState === "connecting" ? "CONNECTING" : connectionState === "error" ? "ERROR" : "SIMULATION"}</div>
        <details className="connection-guide">
          <summary><CircleHelp size={15} /> Connection guide <ArrowRight size={14} /></summary>
          <p>Live readings are subscribed from the Firebase path <code>occupancy_mat/live</code>. The matrix must contain 6 rows by 10 columns of binary values.</p>
        </details>
      </section>
      <section className="panel device-details-panel">
        <div className="eyebrow"><span className="eyebrow-line" /> CONTROLLER DETAILS</div><h2>ESP32 · MAT-01</h2>
        <div className="device-details">
          <Detail label="Connection" value={live ? "Connected" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Error" : "Not configured"} />
          <Detail label="Last data received" value={live ? "Live updates" : "No live reading"} />
          <Detail label="Network" value={live ? "Firebase RTDB" : "Not configured"} />
          <Detail label="ESP32 uptime" value={uptimeMs === null ? "Not available" : formatUptime(uptimeMs)} />
          <Detail label="MQTT status" value="Not configured" />
          <Detail label="Sensor positions" value="60 planned" />
        </div>
        <div className="device-next-step"><span className="step-number">01</span><span><strong>Live matrix format</strong><small>6 rows × 10 columns · binary values · active_count and uptime are validated.</small></span><Check size={16} /></div>
      </section>
    </div>
  );
}

function SettingsPage({
  threshold,
  onThresholdChange,
  connectionState,
}: {
  threshold: number;
  onThresholdChange: (value: number) => void;
  connectionState: ConnectionState;
}) {
  const [saved, setSaved] = useState(false);
  const simulationEnabled = connectionState === "simulation";
  return (
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="eyebrow"><span className="eyebrow-line" /> MONITORING</div><h2>Detection preferences</h2><p className="panel-subtitle">Demo preferences are stored for this page session only.</p>
        <label className="setting-row"><span><strong>Pressure threshold</strong><small>Illustrative threshold for simulated sensor values.</small></span><span className="threshold-control"><input aria-label="Pressure threshold" max="100" min="1" onChange={(event) => { setSaved(false); onThresholdChange(Number(event.target.value)); }} type="range" value={threshold} /><b>{threshold}%</b></span></label>
        <label className="setting-row"><span><strong>Simulation fallback</strong><small>Available only when Firebase is not configured.</small></span><span className={`setting-value-off ${simulationEnabled ? "" : "setting-value-on"}`}>{simulationEnabled ? "Available" : "Disabled"}</span></label>
        <label className="setting-row"><span><strong>Firebase RTDB</strong><small>Connection state for occupancy_mat/live.</small></span><span className="setting-value-off">{connectionState === "live" ? "Connected" : connectionState === "connecting" ? "Connecting" : connectionState === "error" ? "Error" : "Not configured"}</span></label>
        <button className="button button-primary settings-save" onClick={() => setSaved(true)} type="button">{saved ? <Check size={15} /> : <Settings size={15} />}{saved ? "Preferences saved" : "Save preferences"}</button>
      </section>
      <section className="panel settings-panel">
        <div className="eyebrow"><span className="eyebrow-line" /> ZONE CONFIGURATION</div><h2>Zone labels</h2><p className="panel-subtitle">Four zones · 15 sensor positions each.</p>
        <div className="zone-settings">{zoneNames.map((name, index) => <div className="zone-setting" key={name}><span className="zone-setting-number">0{index + 1}</span><span><strong>{name}</strong><small>15 sensors · Z0{index + 1}-S01 to S15</small></span><span className="settings-locked">Default</span></div>)}</div>
        <div className="dimension-settings">
          <div><small>MAT DIMENSIONS</small><strong>Not configured</strong></div>
          <div><small>SENSOR SPACING</small><strong>Not configured</strong></div>
        </div>
        <div className="settings-disclaimer"><CircleHelp size={14} /> Set physical measurements before calibrating pressure or interpreting contact regions.</div>
      </section>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="detail-item"><span>{label}</span><strong>{value}</strong></div>;
}

export default App;
