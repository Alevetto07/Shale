import { invoke } from "./platform/invoke";

export interface Status {
  resources_ok: boolean;
  resources_message: string;
  engine_path: string;
  engine_lib_dir: string;
  engine_ok: boolean;
  engine_message: string;
  engine_backend: string;
  printer_count: number;
  demo_model?: string | null;
  demo?: string | null;
  /** The profile library is still being read; the window is usable meanwhile. */
  catalog_loading?: boolean;
  /** The full Cura resource tree has finished loading (not just the fast pass). */
  catalog_full?: boolean;
  /** Background CuraEngine probe finished; until then `engine_ok` stays false. */
  engine_checked?: boolean;
  version: string;
}

export interface LiveLayer {
  index: number;
  z: number;
  paths: PreviewPath[];
}

export interface PrinterInfo {
  id: string;
  name: string;
  manufacturer: string;
  preferred_quality_type: string;
  preferred_variant: string;
  preferred_material: string;
  /** `cura` for the UltiMaker resource tree, `bambu` for Bambu Studio's own. */
  source: string;
}

export interface VariantInfo {
  name: string;
  nozzle_size: number | null;
}

export interface QualityInfo {
  quality_type: string;
  name: string;
}

export interface MaterialInfo {
  id: string;
  label: string;
  color: string;
  diameter: number;
  /// Grams per cubic centimetre, when the profile says: Bambu's filaments carry
  /// a density, Cura's materials do not.
  density?: number;
}

export interface Transform {
  translation: [number, number, number];
  rotation_deg: [number, number, number];
  scale: [number, number, number];
}

export type Positions = Float32Array | number[];

export type ModelLibrary = "makerworld" | "thingiverse";

export interface ModelCard {
  library: ModelLibrary;
  id: string;
  title: string;
  creator: string;
  creator_url: string | null;
  licence: string;
  thumbnail_url: string | null;
  page_url: string;
  likes: number | null;
  downloads: number | null;
  nsfw: boolean;
}

export interface ModelSearchPage {
  total: number;
  hits: ModelCard[];
}

export interface PrintProfile {
  id: string;
  name: string;
  printer: string | null;
}

export interface LibraryFile {
  id: string;
  name: string;
  kind: string;
  bytes: number | null;
}

export interface ModelListing {
  card: ModelCard;
  summary: string;
  profiles: PrintProfile[];
  files: LibraryFile[];
  remote_model_id: string;
}

export interface SavedModel {
  path: string;
  file_name: string;
  title: string;
  creator: string;
  licence: string;
  page_url: string;
  library: ModelLibrary;
}

export interface TokenStatus {
  configured: boolean;
}

export interface ModelView {
  id: number;
  name: string;
  positions: Positions;
  transform: Transform;
  triangles: number;
  max_deviation_mm: number | null;
  max_turning_deg: number | null;
  import_ms: number;
  source: string;
  /// Per-part overrides; empty means the part follows the plate settings.
  settings: Record<string, string>;
  /// Which AMS spool prints this part. `null` is the machine's own extruder.
  slot: number | null;
}

export interface PlateView {
  index: number;
  name: string;
  models: number;
  active: boolean;
  /** True once this plate has a G-code file of its own. */
  sliced?: boolean;
}

export interface SuggestionFix {
  settings: Record<string, string>;
  object_settings: Record<string, Record<string, string>>;
  rotations_deg: Record<string, [number, number, number]>;
  slots: Record<string, number>;
  plates: Record<string, number>;
  nonplanar_mode: string | null;
  label: string;
}

export interface Suggestion {
  id: string;
  rule_id: string;
  severity: "tip" | "warning";
  title: string;
  reason: string;
  objects: string[];
  fix: SuggestionFix | null;
  dismissible: boolean;
  score: number;
  once: boolean;
}

export interface SuggestionSlot {
  index: number;
  material_id: string;
  filament_type: string;
  colour?: string;
}

export interface SuggestionQuery {
  printer_id: string;
  variant_name?: string | null;
  quality_type?: string | null;
  material_id?: string | null;
  settings: Record<string, string>;
  slots: SuggestionSlot[];
  device_slots?: SuggestionSlot[] | null;
  humidity_percent?: number | null;
  hours_since_dry?: number | null;
  tags: string[];
  dismissed: string[];
  global_dismissed: string[];
  shown_once: string[];
  nonplanar_mode: string;
}

export interface FitWarning {
  plate_index: number;
  plate_name: string;
  x: number;
  y: number;
  z: number;
}

export interface ImportedSetting {
  key: string;
  label: string;
  value: string;
  detail: string;
}

export interface ProjectSettingsImport {
  applied: ImportedSetting[];
  ignored: number;
  note: string;
}

export interface PlateSwitch {
  plates: PlateView[];
  models: ModelView[];
}

export interface CalibrationBand {
  index: number;
  z_mm: number;
  /** °C, percent of flow, or K of pressure advance, depending on `kind`. */
  value: number;
}

export interface TowerBuilt {
  model: ModelView;
  bands: CalibrationBand[];
  band_height_mm: number;
  /** `temperature-tower`, `flow-coupon` or `pressure-tower`. */
  kind: string;
  /** `C`, `%` or `K`. */
  unit: string;
}

export interface CalibrationStep {
  band: number;
  layer: number;
  z_mm: number;
  value: number;
}

export interface CalibrationApplied {
  path: string;
  bytes: number;
  bands: CalibrationBand[];
  injections: CalibrationStep[];
}

/** A contiguous patch of underside: what one brush stroke would reach. */
export interface OverhangPatch {
  triangles: number[];
  area_mm2: number;
  min: [number, number, number];
  max: [number, number, number];
}

/** What is painted on a part: faces that grow support, and faces that keep it out. */
export interface PaintView {
  painted: number;
  blocked: number;
}

/** A box on the plate that becomes a support modifier. */
export interface SupportBoxView {
  min: [number, number, number];
  max: [number, number, number];
  block: boolean;
}

/** A measured distance: the line, and how much of it lies on each axis. */
export interface MeasureSpan {
  distance_mm: number;
  delta_mm: [number, number, number];
}

export interface Bed {
  width: number;
  depth: number;
  height: number;
  center_is_zero: boolean;
  layer_height: number;
  infill_sparse_density: number;
  support_enable: boolean;
  nozzle_temperature: number;
  bed_temperature: number;
  nozzle_size: number;
  line_width: number;
  adhesion_type: string;
  speed_print: number;
  material_diameter: number;
  warning_count: number;
}

/// What the printer link last heard. Empty defaults mean "no link".
export interface HostStatus {
  connected: boolean;
  /// `IDLE`, `PREPARE`, `RUNNING`, `PAUSE`, `FINISH`, `FAILED`.
  state: string;
  percent: number;
  remainingMin: number;
  layer: number;
  layers: number;
  nozzle: number;
  nozzleTarget: number;
  bed: number;
  bedTarget: number;
  file: string;
  error: number;
  note: string;
  reports: number;
  updatedAt: number;
  /** HMS alerts from the latest report that included them. */
  hms?: HmsAlert[];
}

/** One Bambu HMS alert, already turned into a sentence. */
export interface HmsAlert {
  /** `0300-0100-0001-0007` */
  code: string;
  /** The wiki page Bambu Studio opens for this code. */
  wiki: string;
  /** `error`, `warning`, `notice`, or `alert`. */
  severity: string;
  message: string;
  runout: boolean;
}

/** A file on the printer's storage. */
export interface RemoteFile {
  path: string;
  name: string;
  bytes: number;
  /** `gcode`, `model`, `timelapse`, or `file`. */
  kind: string;
  printable: boolean;
}

export interface HostConfig {
  host: string;
  serial: string;
  code: string;
  bedType: string;
  remoteDir: string;
}

/** The printer's access code is a password, so it lives in the OS keyring rather
 * than the WebView profile — which is a plain file anything running as this user
 * can read, and which is backed up with the profile. */
export const secretSet = (key: string, value: string) =>
  invoke<void>("secret_set", { key, value });

export const secretGet = (key: string) => invoke<string | null>("secret_get", { key });

// Bambu's cloud. The pane signs in, reads the account's printers and sends the
// plate that was sliced last; the tokens never come back out here, they stay in
// the Windows Credential Manager on the other side of the IPC.
export const cloudState = () => invoke<CloudSession>("cloud_state");
export const cloudLogin = (email: string, password: string) =>
  invoke<CloudLoginStep>("cloud_login", { email, password });
export const cloudLoginWeb = () => invoke<CloudSession>("cloud_login_web");
export const cloudVerify = (email: string, tfaKey: string, code: string, kind?: string) =>
  invoke<void>("cloud_verify", { email, tfaKey, code, kind });
export const cloudSignOut = () => invoke<void>("cloud_sign_out");
export const cloudSetRegion = (region: string) =>
  invoke<CloudSession>("cloud_set_region", { region });
export const cloudDevices = () => invoke<CloudDeviceRow[]>("cloud_devices");
export interface PrintOptions {
  timelapse: boolean;
  bedLevelling: boolean;
  flowCali: boolean;
  flowAvailable: boolean;
  vibrationCali: boolean;
  vibrationAvailable: boolean;
  useAms: boolean;
  automaticBed: boolean;
  automaticFlow: boolean;
}

/** Studio's starting send choices for the printer on screen. */
export const printDefaults = () => invoke<PrintOptions>("print_option_defaults");

export const cloudSend = (
  devId: string,
  taskName: string,
  options?: {
    amsMapping?: number[];
    timelapse?: boolean;
    bedLevelling?: boolean;
    flowCali?: boolean;
    vibrationCali?: boolean;
    useAms?: boolean;
    material?: string;
    colour?: string;
    nozzle?: string;
  },
) =>
  invoke<string>("cloud_send", {
    devId,
    taskName,
    amsMapping: options?.amsMapping,
    timelapse: options?.timelapse,
    bedLevelling: options?.bedLevelling,
    flowCali: options?.flowCali,
    vibrationCali: options?.vibrationCali,
    useAms: options?.useAms,
    material: options?.material,
    colour: options?.colour,
    nozzle: options?.nozzle,
  });

export const secretClear = (key: string) => invoke<void>("secret_clear", { key });

export const hostDefaults = () =>
  invoke<{ host: string; serial: string; code: string; bedType: string }>("host_defaults");

export const hostConnect = (config: HostConfig) => invoke<HostStatus>("host_connect", { config });

export const hostDisconnect = () => invoke<void>("host_disconnect");

/// Forget the machine: drop the link and delete what the vault holds for it —
/// the certificate pin and the access code. The address and serial are the
/// window's own (localStorage), so the window clears them.
export const hostForget = (serial: string, address: string) =>
  invoke<void>("host_forget", { serial, address });

export const hostStatus = () => invoke<HostStatus>("host_status");

export const hostFiles = () => invoke<RemoteFile[]>("host_files");

export const hostDownload = (remote: string, destination: string) =>
  invoke<number>("host_download", { remote, destination });

export const hostDelete = (remote: string) => invoke<void>("host_delete", { remote });

/** Print a file that is already on the printer. Nothing is uploaded. */
export const hostReprint = (remote: string, bedType: string) =>
  invoke<void>("host_reprint", { remote, bedType });

/** A Windows toast, via Tauri. Other desktops get the platform's own notification. */
export const desktopNotify = (title: string, body: string) =>
  invoke<void>("desktop_notify", { title, body });

export const hostSend = (
  bedType: string,
  amsMapping: number[] = [],
  scope: "plate" | "all" = "plate",
  plateIndex?: number,
  options?: {
    timelapse?: boolean;
    bedLevelling?: boolean;
    flowCali?: boolean;
    vibrationCali?: boolean;
    useAms?: boolean;
    material?: string;
    colour?: string;
    nozzle?: string;
  },
) =>
  invoke<{ remote: string; bytes: number; queued?: number }>("host_send", {
    bedType,
    amsMapping,
    scope,
    plateIndex,
    timelapse: options?.timelapse,
    bedLevelling: options?.bedLevelling,
    flowCali: options?.flowCali,
    vibrationCali: options?.vibrationCali,
    useAms: options?.useAms,
    material: options?.material,
    colour: options?.colour,
    nozzle: options?.nozzle,
  });

/// Time and filament for one feature kind in the sliced file.
export interface FeatureUse {
  kind: string;
  seconds: number;
  metres: number;
}

export const featureBreakdown = () => invoke<FeatureUse[]>("feature_breakdown");

export interface HistoryRow {
  at_ms: number;
  name: string;
  source: string;
  status: string;
  detail: string;
}

export const printHistory = () =>
  invoke<{ rows: HistoryRow[]; cloud_note: string | null }>("print_history");

/// What the sliced file needs: which tools it selects, how often, and how much
/// filament each one takes, in metres.
export interface SliceTools {
  tools: number[];
  changes: number;
  file: string | null;
  usage: { tool: number; metres: number }[];
}

export const sliceTools = () => invoke<SliceTools>("slice_tools");

/** A job waiting for the machine. `running` marks the one it is on now. */
export interface QueueJob {
  id: number;
  name: string;
  bytes: number;
  running: boolean;
}

export const queueAdd = (name?: string) => invoke<QueueJob[]>("queue_add", { name });
export const queueList = () => invoke<QueueJob[]>("queue_list");
export const queueRemove = (id: number) => invoke<QueueJob[]>("queue_remove", { id });
export const queueClear = () => invoke<QueueJob[]>("queue_clear");
export const queueRelease = () => invoke<QueueJob[]>("queue_release");
export const queueStartNext = (bedType: string) =>
  invoke<{ name: string; remaining: number; queue: QueueJob[] }>("queue_start_next", { bedType });
/* The run's rules live in shale-core and are enforced in Rust: the pane can ask
   to start as often as it likes, and a refusal is the answer when nobody has
   cleared the plate. */
export type QueueRun = { state: string; note: string | null };
export const queueArm = () => invoke<QueueRun>("queue_arm");
export const queueObserve = (machine: string) => invoke<QueueRun>("queue_observe", { machine });
export const queuePlateCleared = () => invoke<QueueRun>("queue_plate_cleared");
export const queueStop = (why?: string) => invoke<QueueRun>("queue_stop", { why: why ?? null });
export const queueRunState = () => invoke<QueueRun>("queue_run_state");

export const hostControl = (command: "pause" | "resume" | "stop") =>
  invoke<void>("host_control", { command });

/** Forget this printer's certificate pin. The "trust the new certificate"
 *  action: the next connection accepts and records what it is offered. */
export const hostForgetPin = () => invoke<void>("host_forget_pin");

/** The pin this printer is held to, or null when the next connection is a
 *  first sighting. */
export const hostPin = () => invoke<string | null>("host_pin");

export interface SliceSummary {
  layer_count: number;
  layers: { index: number; z: number }[];
  print_time_seconds: number | null;
  filament_metres: number | null;
  warning_count: number;
  gcode_path: string;
  /**
   * The parts this slice was made from. A slice describes the plate it was
   * taken from, so a summary whose parts are not the parts on the plate is a
   * description of some other plate: the shell must not show its numbers.
   */
  model_ids: number[];
  /**
   * The slice was started by the machine's own sequence, not by Cura's generic
   * Marlin start. A Bambu machine refuses anything else.
   */
  machine_gcode: boolean;
  /** Set when the slice asked for curved layers. */
  nonplanar?: NonplanarReportView | null;
}

export interface PreviewPath {
  kind: string;
  points: [number, number, number][];
  /** The feedrate the moves asked for, in mm/s; absent on a travel-less path. */
  feed?: number;
  /** Which layer the polyline belongs to; the preview scrubs by draw range. */
  layer: number;
  /** Degrees above horizontal for each segment. Omitted for travel and for a live layer. */
  slopes?: number[];
}

export type CustomInstruction =
  | {
      kind: "pause";
      layer?: number | null;
      height_mm?: number | null;
      filament_change?: boolean;
      message?: string | null;
    }
  | {
      kind: "temperature";
      layer: number;
      nozzle_c?: number | null;
      bed_c?: number | null;
      wait?: boolean;
    }
  | { kind: "fan"; height_mm: number; percent: number }
  | { kind: "beep"; layer: number }
  | { kind: "message"; layer: number; text: string }
  | {
      kind: "park_and_wait";
      layer: number;
      x?: number | null;
      y?: number | null;
      message?: string | null;
    };

export interface StoredInstruction {
  id: number;
  summary: string;
  instruction: CustomInstruction;
}

export interface SupportRegion {
  id: number;
  kind: string;
  role: "enforce" | "block";
  enabled: boolean;
  summary: string;
  volume_mm3: number;
  contact_area_mm2: number;
}

export interface SupportComparison {
  proposed_volume_mm3: number;
  proposed_contact_mm2: number;
  proposed_time_seconds: number;
  everywhere_volume_mm3: number;
  everywhere_contact_mm2: number;
  everywhere_time_seconds: number;
  times_from_engine: boolean;
  proposed_support_metres: number | null;
  everywhere_support_metres: number | null;
}

export interface SupportPlan {
  regions: SupportRegion[];
  comparison: SupportComparison;
}

export interface SupportOverlay {
  id: number;
  role: string;
  positions: number[];
}

export interface SupportView {
  plan: SupportPlan;
  overlays: SupportOverlay[];
}

export type NonplanarModeName = "off" | "curved-tops" | "auto";

/** Job settings for curved layers. Default is off; the angle cap matches the CLI. */
export interface NonplanarSettings {
  mode: NonplanarModeName;
  max_angle_deg: number;
  strict: boolean;
  underside_bands: boolean;
}

export const DEFAULT_NONPLANAR: NonplanarSettings = {
  mode: "off",
  max_angle_deg: 10,
  strict: false,
  underside_bands: false,
};

export interface NonplanarSurfaceView {
  id: number;
  kind: string;
  enabled: boolean;
  reason: string;
  tilt_deg: number;
}

/** Plain-language result of a curved slice. `null` when the job was planar. */
export interface NonplanarReportView {
  mode: string;
  max_angle_deg: number;
  strict: boolean;
  underside_bands: boolean;
  outcome: "curved" | "planar";
  fallback_to_planar: boolean;
  fallback_reasons: string[];
  curved_move_count: number;
  worst_slope_deg: number | null;
  surfaces: NonplanarSurfaceView[];
  envelope_note: string;
}

export interface SliceSettings {
  layer_height?: number;
  infill_sparse_density?: number;
  support_enable?: boolean;
  material_print_temperature?: number;
  material_bed_temperature?: number;
  extra: [string, string][];
  nonplanar?: NonplanarSettings;
}

export const api = {
  secretSet,
  secretGet,
  secretClear,

  status: () => invoke<Status>("app_status"),
  retryCatalogLoad: () => invoke<void>("retry_catalog_load"),
  startupOpen: () => invoke<string | null>("startup_open"),
  takePendingOpen: () => invoke<string | null>("take_pending_open"),
  costSettings: () => invoke<CostSettings>("cost_settings"),
  setCostSettings: (settings: CostSettings) =>
    invoke<CostSettings>("set_cost_settings", { settings }),
  costEstimate: (metres: number, seconds: number | null, diameter: number, density: number) =>
    invoke<CostEstimate>("cost_estimate", { metres, seconds, diameter, density }),
  presetList: () => invoke<Preset[]>("preset_list"),
  presetSave: (name: string, values: Record<string, string>, replace: boolean) =>
    invoke<Preset>("preset_save", { name, values, replace }),
  presetDelete: (name: string) => invoke<void>("preset_delete", { name }),
  presetRename: (from: string, to: string) => invoke<Preset>("preset_rename", { from, to }),
  presetExport: (name: string, destination: string) =>
    invoke<void>("preset_export", { name, destination }),
  presetImport: (source: string) => invoke<Preset>("preset_import", { source }),
  setEngine: (path: string, libDir: string, backend: string) =>
    invoke<boolean>("set_engine", { path, libDir: libDir || null, backend }),
  cancelImport: () => invoke<void>("cancel_import"),
  printers: () => invoke<PrinterInfo[]>("list_printers"),
  variants: (printerId: string) => invoke<VariantInfo[]>("list_variants", { printerId }),
  qualities: (printerId: string, variantName?: string | null) =>
    invoke<QualityInfo[]>("list_qualities", { printerId, variantName: variantName ?? null }),
  materials: (printerId: string) => invoke<MaterialInfo[]>("list_materials", { printerId }),
  bed: (printerId: string, variantName: string | null, qualityType: string | null, materialId: string | null) =>
    invoke<Bed>("printer_bed", { printerId, variantName, qualityType, materialId }),
  // The profile's own numbers, so an untouched field in the sheet reads what the
  // printer would actually use instead of showing nothing.
  profileSettings: (
    printerId: string,
    variantName: string | null,
    qualityType: string | null,
    materialId: string | null
  ) => invoke<Record<string, string>>("profile_settings", { printerId, variantName, qualityType, materialId }),
  // The definition's own sentence for a setting, so the sheet can say what a
  // row means instead of leaving the label to carry it.
  settingsHelp: (printerId: string, keys: string[]) =>
    invoke<{ key: string; label: string | null; description: string | null }[]>("settings_help", {
      printerId,
      keys,
    }),
  importModel: (
    path: string,
    printerId: string | null,
    variantName: string | null,
    qualityType: string | null,
    chordalMm: number,
    angularDeg: number,
  ) =>
    invoke<ModelView[]>("import_model", {
      path,
      printerId,
      variantName,
      qualityType,
      chordalMm,
      angularDeg,
    }),
  updateTransform: (id: number, transform: Transform) => invoke<void>("update_transform", { id, transform }),
  autoOrient: (id: number) => invoke<Transform>("auto_orient", { id }),
  autoOrientAll: () => invoke<ModelView[]>("auto_orient_all"),
  /// Rest the chosen face on the plate. The normal is in world space.
  /** What the part is now: triangles, material, and whether it closes. */
  meshHealth: (id: number) =>
    invoke<{ triangles: number; openEdges: number; volumeMm3: number }>("mesh_health", { id }),
  placeOnFace: (id: number, normal: [number, number, number]) =>
    invoke<Transform>("place_on_face", { id, normal }),
  cut: (
    id: number,
    axis: number,
    offset: number,
    keep: string,
    pins = 0,
    pinRadius = 2,
    pinHeight = 5,
    dovetail = 0,
    faceDown = true,
  ) =>
    invoke<{ views: ModelView[]; joint: string | null }>("cut_model", {
      id,
      axis,
      offset,
      keep,
      pins,
      pinRadius,
      pinHeight,
      dovetail,
      faceDown,
    }),
  /* One part against the others: subtract keeps what the others do not cover,
     union and common are the other two answers to the same question. */
  boolean: (id: number, mode: "subtract" | "union" | "common") =>
    invoke<{ views: ModelView[]; consumed: number }>("boolean_model", { id, mode }),
  listPlates: () => invoke<PlateView[]>("list_plates"),
  addPlate: () => invoke<PlateSwitch>("add_plate"),
  switchPlate: (index: number) => invoke<PlateSwitch>("switch_plate", { index }),
  deletePlate: (index: number) => invoke<PlateView[]>("delete_plate", { index }),
  renamePlate: (index: number, name: string) => invoke<PlateView[]>("rename_plate", { index, name }),
  calibrationTower: (printerId: string | null, bands = 5, startC = 230, stepC = 5) =>
    invoke<TowerBuilt>("calibration_tower", { printerId, bands, startC, stepC }),
  flowCoupon: (printerId: string | null, bands = 5, startPct = 105, stepPct = 2.5) =>
    invoke<TowerBuilt>("flow_coupon", { printerId, bands, startPct, stepPct }),
  pressureTower: (printerId: string | null, bands = 5, startK = 0, stepK = 0.01) =>
    invoke<TowerBuilt>("pressure_tower", { printerId, bands, startK, stepK }),
  calibrateSlice: (bands: CalibrationBand[], kind: string | null = null) =>
    invoke<CalibrationApplied>("calibrate_slice", { bands, kind }),
  snapMeasure: (id: number, point: [number, number, number]) =>
    invoke<[number, number, number] | null>("snap_measure", { id, point }),
  measureSpan: (a: [number, number, number], b: [number, number, number]) =>
    invoke<MeasureSpan>("measure_span", { a, b }),
  dropModel: (id: number) => invoke<Transform>("drop_model", { id }),
  duplicateModel: (id: number) => invoke<ModelView>("duplicate_model", { id }),
  splitModel: (id: number) => invoke<ModelView[]>("split_model", { id }),
  /// Copies of one part, stepped across the bed until the plate runs out.
  fillPlate: (id: number, bed: { width: number; depth: number; centerIsZero: boolean }) =>
    invoke<ModelView[]>("fill_plate", {
      id,
      bedWidth: bed.width,
      bedDepth: bed.depth,
      centerIsZero: bed.centerIsZero,
    }),
  /// A solid with no file behind it. `size` is the footprint across x and y in
  /// millimetres (the diameter for a cylinder, cone or sphere).
  addPrimitive: (
    kind: "cube" | "cylinder" | "cone" | "sphere",
    size: number,
    height: number,
    bed: { width: number; depth: number; centerIsZero: boolean },
  ) =>
    invoke<ModelView>("add_primitive", {
      kind,
      size,
      height,
      bedWidth: bed.width,
      bedDepth: bed.depth,
      centerIsZero: bed.centerIsZero,
    }),
  setModelSettings: (id: number, settings: Record<string, string>) =>
    invoke<ModelView>("set_model_settings", { id, settings }),
  /// Which AMS spool prints a part. `null` is the machine's own extruder.
  setModelSlot: (id: number, slot: number | null) =>
    invoke<ModelView>("set_model_slot", { id, slot }),
  removeModel: (id: number) => invoke<void>("remove_model", { id }),
  restoreModels: (models: { id: number; transform: Transform }[]) =>
    invoke<ModelView[]>("restore_models", { models }),
  arrange: (printerId: string | null, variant: string | null, quality: string | null) =>
    invoke<ModelView[]>("arrange_models", {
      printerId,
      variantName: variant,
      qualityType: quality,
    }),
  slice: (
    printerId: string,
    variantName: string | null,
    qualityType: string | null,
    materialId: string | null,
    ams: string[],
    settings: SliceSettings,
    ignoreProjectSettings = false,
  ) =>
    invoke<SliceSummary>("slice_model", {
      printerId,
      variantName,
      qualityType,
      materialId,
      ams,
      settings,
      ignoreProjectSettings,
    }),
  slicePlates: (
    indexes: number[],
    atOnce: number,
    printerId: string,
    variantName: string | null,
    qualityType: string | null,
    materialId: string | null,
    ams: string[],
    settings: SliceSettings,
    ignoreProjectSettings = false,
  ) =>
    invoke<{ plates: { index: number; name: string; layer_count: number; layers: { index: number; z: number }[]; print_time_seconds: number | null; filament_metres: number | null; active: boolean }[] }>(
      "slice_plates",
      {
        indexes,
        atOnce,
        printerId,
        variantName,
        qualityType,
        materialId,
        ams,
        settings,
        ignoreProjectSettings,
      },
    ),
  cancelSlice: () => invoke<void>("cancel_slice"),
  plateFit: (printerId: string | null) => invoke<FitWarning>("plate_fit", { printerId }),
  suggestions: (args: SuggestionQuery) => invoke<Suggestion[]>("suggestions", { args }),
  moveModelToPlate: (id: number, plate: number) =>
    invoke<PlateSwitch>("move_model_to_plate", { id, plate }),
  importedSettings: () => invoke<ProjectSettingsImport | null>("imported_settings"),
  supportPlan: () => invoke<SupportView | null>("current_support"),
  overhangPatches: (modelId: number) => invoke<OverhangPatch[]>("overhang_patches", { modelId }),
  /** `block` paints the faces as needing no support; the default holds them up. */
  paintBrush: (
    modelId: number,
    points: Array<[number, number, number]>,
    radius: number,
    block = false,
  ) => invoke<PaintView>("paint_brush", { modelId, points, radiusMm: radius, block }),
  paintSupport: (modelId: number, triangles: number[], block = false) =>
    invoke<PaintView>("paint_support", { modelId, triangles, block }),
  clearPaint: (modelId: number) => invoke<PaintView>("clear_paint", { modelId }),
  // Paint is its own small history: a stroke is triangle indices, so taking one
  // back costs nothing and a brush that cannot be undone is a trap.
  undoPaint: () => invoke<PaintView>("undo_paint"),
  redoPaint: () => invoke<PaintView>("redo_paint"),
  supportBoxes: () => invoke<SupportBoxView[]>("support_boxes"),
  addSupportBox: (min: [number, number, number], max: [number, number, number], block: boolean) =>
    invoke<SupportBoxView[]>("add_support_box", { min, max, block }),
  undoSupportBox: () => invoke<SupportBoxView[]>("undo_support_box"),
  clearSupportBoxes: () => invoke<SupportBoxView[]>("clear_support_boxes"),
  proposeSupports: (id: number, overhangAngleDeg: number, maxBridgeMm: number) =>
    invoke<SupportView>("propose_supports", {
      id,
      overhangAngleDeg,
      maxBridgeMm,
    }),
  applySupports: (ids: number[]) => invoke<SupportView>("apply_supports", { ids }),
  compareSupports: (
    printerId: string,
    variantName: string | null,
    qualityType: string | null,
    materialId: string | null,
    settings: SliceSettings,
  ) =>
    invoke<SupportComparison>("compare_supports", {
      printerId,
      variantName,
      qualityType,
      materialId,
      settings,
    }),
  instructions: () => invoke<StoredInstruction[]>("list_instructions"),
  addInstruction: (instruction: CustomInstruction) =>
    invoke<StoredInstruction>("add_instruction", { instruction }),
  removeInstruction: (id: number) => invoke<StoredInstruction[]>("remove_instruction", { id }),
  previewUntil: (layer: number) => invoke<PreviewPath[]>("preview_until", { layer }),
  previewAll: () => invoke<PreviewPath[]>("preview_all"),
  featureBreakdown,
  /** True when the printer ships a head envelope the curved pass can check. */
  nonplanarSupported: (printerId: string) => invoke<boolean>("nonplanar_supported", { printerId }),
  exportPlate: (destination: string, format: "stl" | "3mf") =>
    invoke<number>("export_plate", { destination, format }),
  exportGcode: (destination: string) => invoke<string>("export_gcode", { destination }),
  loadedModels: () => invoke<ModelView[]>("loaded_models"),
  existingSlice: () => invoke<SliceSummary | null>("existing_slice"),
  saveProject: (project: SaveProject) => invoke<RecentProject[]>("save_project", { project }),
  /** Where an unsaved tab can be put away without a dialog. */
  scratchPath: (name: string) => invoke<string>("scratch_path", { name }),
  geometry: async (id: number, maxTriangles?: number): Promise<Float32Array> => {
    const raw = await invoke<ArrayBuffer | Uint8Array>("model_geometry", {
      id,
      maxTriangles: maxTriangles ?? null,
    });
    // A 4-byte little-endian count precedes the floats so the view can be a
    // window on the same buffer instead of another copy.
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      0,
      true,
    );
    return new Float32Array(bytes.buffer, bytes.byteOffset + 4, length);
  },
  openProject: (path: string) => invoke<OpenedProject>("open_project", { path }),
  clearJob: () => invoke<void>("clear_job"),
  recents: () => invoke<RecentProject[]>("list_recents"),
  forgetRecent: (path: string) => invoke<RecentProject[]>("forget_recent_project", { path }),

  searchModels: (text: string, library: ModelLibrary, page: number, sort: string) =>
    invoke<ModelSearchPage>("search_models", { text, library, page, sort }),
  modelDetail: (library: ModelLibrary, id: string) => invoke<ModelListing>("model_detail", { library, id }),
  downloadModel: (library: ModelLibrary, id: string, profileId: string | null, fileId: string | null) =>
    invoke<SavedModel>("download_model", { library, id, profileId, fileId }),
  importModelUrl: (url: string) => invoke<SavedModel>("import_model_url", { url, profileId: null, fileId: null }),
  thingiverseTokenStatus: () => invoke<TokenStatus>("thingiverse_token_status"),
  thingiverseTokenSet: (token: string) => invoke<TokenStatus>("thingiverse_token_set", { token }),
  thingiverseTokenClear: () => invoke<TokenStatus>("thingiverse_token_clear"),
  openModelLink: (url: string) => invoke<void>("open_model_link", { url }),

  // ---------------------------------------------------------- Bambu cloud

  cloudState,
  cloudLogin,
  cloudLoginWeb,
  cloudVerify,
  cloudSignOut,
  cloudSetRegion,
  cloudDevices,
  cloudSend,
};

export interface RecentProject {
  path: string;
  name: string;
  saved_at_ms: number;
  printer: string;
  missing: boolean;
}

export interface SaveProject {
  path: string;
  name: string;
  printer_id: string;
  printer_label: string;
  variant_name: string | null;
  quality_type: string | null;
  material_id: string | null;
  /// The spools in the AMS beyond the plate's own material, in slot order.
  ams: string[];
  settings: SliceSettings;
  chord_mm: number;
  turn_deg: number;
  thumbnail: number[];
  /// Write the file without putting it in the recent list: a draft parked
  /// behind another tab is not a project the person chose to open.
  quiet?: boolean;
  dismissed_suggestions?: string[];
  suggestions_shown?: string[];
  /// Tool index to AMS tray. `-1` is the external spool.
  ams_mapping?: number[];
}

export interface OpenedProject {
  path: string;
  name: string;
  printer_id: string;
  printer_label: string;
  variant_name: string | null;
  quality_type: string | null;
  material_id: string | null;
  ams: string[];
  settings: SliceSettings;
  chord_mm: number;
  turn_deg: number;
  models: ModelView[];
  instructions: StoredInstruction[];
  support: SupportView | null;
  warnings: string[];
  dismissed_suggestions?: string[];
  suggestions_shown?: string[];
  ams_mapping?: number[];
}

/** The editable half of the cost estimate: price, power, tariff, currency. */
export interface CostSettings {
  currency: string;
  price_per_kg: number;
  watts: number;
  electricity_per_kwh: number;
}

export interface SpoolCost {
  slot: number;
  metres: number;
  grams: number;
  cost: number;
}

/** What the slice on screen costs, computed in the core and shown on the card. */
export interface CostEstimate {
  spools: SpoolCost[];
  grams: number;
  filament_cost: number;
  kwh: number;
  energy_cost: number;
  total: number;
  currency: string;
}

/** A named set of the Slice settings panel's fields, as strings. */
export interface Preset {
  name: string;
  values: Record<string, string>;
}

/// Who is signed in to Bambu's cloud, if anyone.
export interface CloudSession {
  signedIn: boolean;
  account: string | null;
  host: string;
}

/// The answer to a sign-in: either tokens, or a request for a code.
export interface CloudLoginStep {
  needsCode: boolean;
  tfaKey: string | null;
  /** `email` when Bambu sent a code, `authenticator` for an app code. */
  kind?: "email" | "authenticator" | null;
}

/// One printer in the account, as the cloud describes it.
export interface CloudDeviceRow {
  devId: string;
  label: string;
  model: string;
  state: string;
  mayPrint: boolean;
}
