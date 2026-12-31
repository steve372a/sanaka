export type DisplayFrontend = 'sanaka' | 'spice' | 'vnc';
export type DisplayBackendHint = 'spice' | 'vnc';

export type SnapshotOperation = 'list' | 'save' | 'load' | 'delete';
export interface VmSnapshot { tag: string; time: number; compatible: boolean }
export interface SnapshotRequest { machineId: string; operation: SnapshotOperation; tag?: string }
export type SnapshotResult = { ok: true; items: VmSnapshot[] } | { ok: false; error: 'disk' | 'busy' | 'offline' | 'changed' | 'space' | 'failed' };

export interface OpenedSakaFile {
  path: string;
  configPath: string;
  previewPath?: string;
  content: string;
  legacySingleFile?: boolean;
  resources?: WebExternalResource[];
}

export interface WebExternalResource {
  id: string;
  field: string;
  name: string;
  kind: 'external';
  mutable: false;
}

export interface WebFileEntry {
  name: string;
  path: string;
  kind: 'file' | 'directory';
  size: number;
  modifiedAt: string | null;
  exists?: boolean;
}

export interface WebFileListing {
  machineRef: string;
  directory: string;
  entries: WebFileEntry[];
}

export interface SanakaWebApi {
  onDisplayViewers?: (port: number, callback: (count: number) => void) => () => void;
  isWebMode: true;
  files: {
    list: (machineRef: string, directory?: string) => Promise<WebFileListing>;
    upload: (
      machineRef: string,
      directory: string,
      file: File,
      onProgress?: (percent: number) => void
    ) => Promise<{ path: string; name: string; size: number }>;
    downloadUrl: (machineRef: string, relativePath: string) => string;
  };
}

export interface PickedPath {
  path: string;
}

export type DiskImageFormat = 'qcow2' | 'qed' | 'qcow' | 'vmdk' | 'vpc' | 'vdi' | 'raw';
export type DiskSizeUnit = 'MB' | 'GB';
export type DiskStorageMode = 'managed' | 'external';
export type SharedFolderMode = 'readonly' | 'readwrite';
export type ClipboardBridgeMode = 'text';

export interface DiskImageInfo {
  path: string;
  format: DiskImageFormat;
  virtualSize: number;
  actualSize: number;
  backingFile?: string;
}

export interface CreateDiskImageRequest {
  path?: string;
  name?: string;
  directory?: string;
  size: number;
  unit: DiskSizeUnit;
  format: DiskImageFormat;
  options?: {
    preallocate?: boolean;
    backingFile?: string;
    backingFormat?: DiskImageFormat;
  };
}

export interface PrepareManagedDiskRequest {
  bundlePath: string;
  diskId: string;
  name: string;
  size: number;
  unit: DiskSizeUnit;
  format: DiskImageFormat;
  options?: {
    preallocate?: boolean;
  };
}

export interface PrepareManagedDiskResult extends DiskImageMutationResult {
  relativePath?: string;
}

export interface ResizeDiskImageRequest {
  path: string;
  newSize: number;
  unit: DiskSizeUnit;
  shrink?: boolean;
}

export interface ConvertDiskImageRequest {
  sourcePath: string;
  sourceFormat?: DiskImageFormat;
  targetFormat: DiskImageFormat;
  targetPath?: string;
  options?: {
    compression?: boolean;
    sparse?: boolean;
    preallocate?: boolean;
    backingFile?: string;
    backingFormat?: DiskImageFormat;
  };
}

export interface DiskImageMutationResult {
  ok: boolean;
  path?: string;
  info?: DiskImageInfo;
  error?: string;
}

export interface ReclaimDiskSpaceResult extends DiskImageMutationResult {
  reclaimedBytes?: number;
}

export interface AppMetadata {
  logicalProcessors?: number;
  memoryMiB?: number;
  name: string;
  version: string;
  platform: string;
  arch: string;
  userDataPath: string;
  documentsPath: string;
  defaultMachineDirectory: string;
}

export interface WebModeState {
  active: boolean;
  url: string | null;
  localUrl: string | null;
  networkUrl: string | null;
  host: string;
  port: number | null;
  startedAt: string | null;
  localOnly: boolean;
}

export interface ExternalVncSession {
  id: string;
  type: 'external-vnc';
  host: string;
  port: number;
  displayAddress: string;
  status: 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error' | 'closed';
  createdAt: string;
  updatedAt: string;
  lastError: string | null;
  hasPassword: boolean;
  historyId?: string | null;
  activeConnections: number;
  websocketPath?: string;
  websocketUrl?: string | null;
  localWebsocketUrl?: string | null;
  networkWebsocketUrl?: string | null;
}

export interface CreateExternalVncSessionRequest {
  address?: string;
  host?: string;
  port?: number;
  historyId?: string;
  password?: string;
}

export interface ExternalVncHistoryEntry {
  id: string;
  host: string;
  port: number;
  displayAddress: string;
  lastConnectedAt: string;
  hasRememberedPassword: boolean;
  passwordStorageAvailable: boolean;
}

export interface ExternalVncCredentialResult {
  ok: boolean;
  password?: string | null;
  remembered?: boolean;
  passwordStorageAvailable?: boolean;
  error?: string;
}

export interface WelcomeVideoResult {
  available: boolean;
  url: string | null;
  source: string | null;
  version: string;
}

export interface SharedFolderConfig {
  enabled: boolean;
  hostPath: string;
  mode: SharedFolderMode;
  shareName: string;
}

export interface ClipboardBridgeConfig {
  enabled: boolean;
  mode: ClipboardBridgeMode;
  autoConnect: boolean;
}

export interface QemuBinaryAvailability {
  whpx?: boolean;
  name: string;
  found: boolean;
  path: string | null;
  version: string | null;
}

export interface SharedFolderEnvironment {
  available: boolean;
  backend: 'smb';
  smbdPath?: string | null;
  version?: string | null;
  installHint?: string;
  reason?: string | null;
}

export interface QemuEnvironment {
  verifiedAccelerator?: 'whpx' | 'hvf' | 'kvm';
  checkedAt: string;
  platform: string;
  arch: string;
  available: boolean;
  source?: 'bundled' | 'auto-detected' | 'external-configured';
  configuredExternalDir?: string;
  effectiveRoot?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  availableSystemTargets: string[];
  accelerators: string[];
  installHint: string;
  searchRoots?: string[];
  sharedFolders?: {
    smb: SharedFolderEnvironment;
  };
  binaries: {
    x86_64: QemuBinaryAvailability;
    aarch64: QemuBinaryAvailability;
    i386: QemuBinaryAvailability;
    arm: QemuBinaryAvailability;
    riscv64: QemuBinaryAvailability;
    ppc: QemuBinaryAvailability;
    ppc64: QemuBinaryAvailability;
    qemuImg: QemuBinaryAvailability;
    [key: string]: QemuBinaryAvailability;
  };
}

export interface QemuDirectoryCandidate {
  path: string;
  binaryPath: string | null;
  version: string | null;
  targets: string[];
  source: 'system-scan' | 'manual';
}

export interface QemuDirectoryScanResult {
  candidates: QemuDirectoryCandidate[];
  roots: string[];
  scannedDirectories: number;
  skippedDirectories: number;
  elapsedMs: number;
  cancelled: boolean;
  truncated: boolean;
}

export interface QemuDirectoryValidationResult {
  ok: boolean;
  candidate?: QemuDirectoryCandidate;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface RuntimeSharedFolderState {
  enabled: boolean;
  active: boolean;
  backend: 'smb';
  hostPath?: string;
  guestAddress?: string;
  guestPath?: string;
  guestUrl?: string;
  mode?: SharedFolderMode;
  pendingRestart?: boolean;
  warning?: string | null;
  installHint?: string | null;
}

export interface RuntimeClipboardBridgeState {
  enabled: boolean;
  active: boolean;
  connected: boolean;
  status: 'idle' | 'waiting' | 'connected' | 'error';
  textOnly: true;
  listenPort?: number;
  bootstrapPort?: number;
  sessionId?: string | null;
  machineMac?: string | null;
  pendingGuestConnection?: boolean;
  guestToolInstalledKnown?: boolean;
  hostAddress?: string;
  lastError?: string | null;
  configPath?: string | null;
}

export interface RuntimeMachineState {
  biosMenu?: boolean;
  bootFailure?: string;
  machineId: string;
  bundlePath: string;
  configPath: string;
  pid: number;
  status: 'starting' | 'running' | 'stopping' | 'stopped' | 'resetting' | 'paused';
  startedAt: string;
  arch: string;
  displayFrontend: DisplayFrontend;
  displayBackend: 'vnc' | 'spice';
  displayPort: number;
  displayWebSocketPort?: number;
  qmpSocketPath: string | null;
  qmpTcpPort?: number | null;
  logPath: string;
  exitCode: number | null;
  lastError: string | null;
  machineMac?: string;
  sharedFolder?: RuntimeSharedFolderState;
  clipboardBridge?: RuntimeClipboardBridgeState;
}

export type QemuArgSource = 'controlled' | 'custom';

export type ControlledQemuBindingKey =
  | 'machine.title'
  | 'system.machine_type'
  | 'system.memory_mib'
  | 'system.cpu_cores'
  | 'system.cpu_model'
  | 'system.accelerator'
  | 'system.boot_order'
  | 'system.sound_card'
  | 'display.gpu'
  | 'network.mode'
  | 'network.card'
  | 'peripherals.usb_tablet';

export interface QemuArgItem {
  id: string;
  raw: string;
  source: QemuArgSource;
  bindingKey?: ControlledQemuBindingKey;
  editable: boolean;
}

export interface FullQemuCommandArgItem {
  id: string;
  raw: string;
  isCustom: boolean;
  editable: boolean;
  removable?: boolean;
  bindingKey?: ControlledQemuBindingKey;
  editPrefix?: string;
  customIndex?: number;
}

export interface RuntimeWebAudioState {
  enabled: boolean;
  captureFilePath: string;
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
}

export interface RuntimeCommandPreview {
  machineId: string;
  bundlePath: string;
  configPath: string;
  binaryPath: string;
  args: string[];
  commandLine: string;
  accelerator: string;
  display: {
    frontend: DisplayFrontend;
    backend: 'vnc' | 'spice';
    port: number;
    websocketPort?: number;
  };
  qmp: {
    transport: 'unix' | 'tcp';
    path: string | null;
    host: string | null;
    port: number | null;
  };
  environment: QemuEnvironment;
}

export interface RuntimeEvent {
  type:
    | 'machine-starting'
    | 'machine-running'
    | 'machine-updated'
    | 'machine-resetting'
    | 'machine-stopping'
    | 'machine-stopped'
    | 'machine-error'
    | 'environment-updated'
    | 'qemu-directory-scan-candidate';
  at: string;
  machineId?: string;
  state?: RuntimeMachineState | null;
  bios?: { boot_order: 'none' | 'floppy' | 'disk' | 'cdrom'; bios_hold: 2 | 5 | 8; bios_speed: 0 | 1 | 2 };
  error?: string | null;
  environment?: QemuEnvironment;
  candidate?: QemuDirectoryCandidate;
}

export interface StartMachineResult {
  ok: boolean;
  alreadyRunning?: boolean;
  error?: string;
  state?: RuntimeMachineState | null;
}

export interface StopMachineResult {
  ok: boolean;
  error?: string;
  state?: RuntimeMachineState | null;
}

export interface ChangeMediaRequest {
  op?: 'list'|'add'|'mount'|'eject'|'remove'|'add-tools';
  slot?: string;
  machineId: string;
  isoPath: string;
  drive?: 'cdrom' | 'floppy';
}

export interface ResetMachineRequest {
  bootMenu?: 'f2' | 'f12';
  machineId: string;
  mode?: 'hard' | 'soft';
}

export interface CreateMachineBundlePayload {
  machineName: string;
  fallbackName: string;
  content: string;
}

export interface SavedMachineBundle {
  path: string;
  configPath: string;
  machineName?: string;
}

export interface TrashMachineBundleResult {
  ok: true;
}

export interface ExportMachineOptions {
  sourcePath: string;
  targetDir: string;
  name: string;
  author?: string;
  includeIso: boolean;
  selectedDisks: string[];
  packAsZip: boolean;
}

export interface ExportProgress {
  taskId: string;
  percent: number;
  phase:
    | 'preparing'
    | 'copying_config'
    | 'copying_iso'
    | 'copying_disks'
    | 'updating_metadata'
    | 'packing'
    | 'completed'
    | 'failed';
  detail?: string;
  estimatedSeconds?: number;
  error?: string;
}

export interface UpdateSharedFolderResult {
  ok: boolean;
  config?: SharedFolderConfig;
  pendingRestart?: boolean;
  state?: RuntimeMachineState | null;
  error?: string;
}

export interface ElectronApi {
  files: {
    openMachineBundle: () => Promise<OpenedSakaFile | null>;
    openSaka: () => Promise<OpenedSakaFile | null>;
    createMachineBundle: (payload: CreateMachineBundlePayload) => Promise<SavedMachineBundle>;
    readSaka: (filePath: string) => Promise<OpenedSakaFile | null>;
    saveSaka: (path: string, content: string) => Promise<SavedMachineBundle>;
    saveSakaAs: (defaultName: string, content: string) => Promise<SavedMachineBundle | null>;
    trashMachineBundle: (path: string) => Promise<TrashMachineBundleResult>;
    renamePath: (oldPath: string, newPath: string) => Promise<{ ok: true }>;
    copyPath: (srcPath: string, destPath: string) => Promise<{ ok: true }>;
    openPath: (path: string) => Promise<{ ok: true }>;
    pathExists: (path: string) => Promise<boolean>;
    openFolder: (path: string) => Promise<{ ok: true }>;
  };
  dialogs: {
    selectFolder: () => Promise<PickedPath | null>;
    pickDisk: () => Promise<PickedPath | null>;
    pickIso: () => Promise<PickedPath | null>;
    pickFirmwareCode: () => Promise<PickedPath | null>;
    pickFirmwareVars: () => Promise<PickedPath | null>;
  };
  disks: {
    getInfo: (imagePath: string) => Promise<DiskImageInfo>;
    create: (request: CreateDiskImageRequest) => Promise<DiskImageMutationResult>;
    prepareManaged: (request: PrepareManagedDiskRequest) => Promise<PrepareManagedDiskResult>;
    draftFolder?: (id: string) => Promise<string>;
    workspace?: (options: {file: string; request: Record<string,unknown>}) => Promise<import('../components/PartitionManager').DiskResponse>;
    closeWorkspace?: () => Promise<void>;
    onDiskProgress?: (receive:(event:{stage:string;percent:number})=>void) => () => void;
    resize: (request: ResizeDiskImageRequest) => Promise<DiskImageMutationResult>;
    convert: (request: ConvertDiskImageRequest) => Promise<DiskImageMutationResult>;
    reclaimSpace: (imagePath: string) => Promise<ReclaimDiskSpaceResult>;
    listLocalImages: (bundlePath: string) => Promise<{
      images: Array<{
        path: string;
        name: string;
        format: string;
        size: number;
        unit: string;
      }>;
    }>;
  };
  settings: {
    load: () => Promise<unknown>;
    save: (settings: unknown) => Promise<unknown>;
  };
  recents: {
    list: () => Promise<unknown>;
    push: (entry: unknown) => Promise<unknown>;
    remove: (path: string) => Promise<unknown>;
    reorder: (paths: string[]) => Promise<unknown>;
  };
  webWorkspace?: {
    renameMachine: (payload: { machineRef: string; machineId: string; name: string }) => Promise<{
      ok: true;
      path: string;
      title: string;
      recents: unknown;
    }>;
    duplicateMachine: (payload: { machineRef: string; name: string }) => Promise<{
      ok: true;
      path: string;
      machineId: string;
      recents: unknown;
    }>;
  };
  runtime: {
    sealVnc?: (id: string, config: {port: number; lan: boolean}, password: string) => Promise<string>;
    detectQemu: () => Promise<QemuEnvironment>;
    scanQemuDirectories: () => Promise<QemuDirectoryScanResult>;
    cancelQemuDirectoryScan: () => Promise<{ ok: true; cancelled: boolean }>;
    validateQemuDirectory: (path: string) => Promise<QemuDirectoryValidationResult>;
    getRuntimeEnvironment: (probe?: 'x86_64' | 'i386' | 'aarch64' | 'vmvga') => Promise<QemuEnvironment>;
    getSharedFolderEnvironment?: () => Promise<SharedFolderEnvironment>;
    buildQemuArgList?: (machine: import('../domain/schemas').SakaMachine) => Promise<{ args: QemuArgItem[] }>;
    getFullQemuCommand?: (machine: import('../domain/schemas').SakaMachine) => Promise<{ args: FullQemuCommandArgItem[] }>;
    applyControlledQemuArgEdit?: (payload: {
      machine: import('../domain/schemas').SakaMachine;
      bindingKey: ControlledQemuBindingKey;
      raw: string;
    }) => Promise<{ ok: boolean; machine?: import('../domain/schemas').SakaMachine; args?: QemuArgItem[]; error?: string }>;
    removeControlledQemuArg?: (payload: {
      machine: import('../domain/schemas').SakaMachine;
      bindingKey: ControlledQemuBindingKey;
    }) => Promise<{ ok: boolean; machine?: import('../domain/schemas').SakaMachine; args?: QemuArgItem[]; error?: string }>;
    normalizeCustomQemuArgs?: (payload: {
      machine: import('../domain/schemas').SakaMachine;
      customArgs: string[];
    }) => Promise<{ ok: boolean; machine: import('../domain/schemas').SakaMachine; args: QemuArgItem[] }>;
    previewMachineCommand: (bundlePath: string) => Promise<RuntimeCommandPreview>;
    startMachine: (bundlePath: string) => Promise<StartMachineResult>;
    stopMachine: (machineId: string) => Promise<StopMachineResult>;
    forceStopMachine: (machineId: string) => Promise<StopMachineResult>;
    snapshot?: (payload: SnapshotRequest) => Promise<SnapshotResult>;
    resetMachine: (payload: ResetMachineRequest) => Promise<StopMachineResult>;
    changeMedia: (payload: ChangeMediaRequest) => Promise<StopMachineResult & {drives?:Array<{slot:string;name:string}>}>;
    mountBundledTestNetIso?: (machineId: string) => Promise<StopMachineResult>;
    mountSanakaToolsIso?: (machineId: string) => Promise<StopMachineResult>;
    mountSanakaToolsLinuxIso?: (machineId: string) => Promise<StopMachineResult>;
    getMachineState: (machineId: string) => Promise<RuntimeMachineState | null>;
    getWebAudioState?: (machineId: string) => Promise<RuntimeWebAudioState | null>;
    listRunningMachines: () => Promise<RuntimeMachineState[]>;
    onRuntimeEvent: (handler: (payload: RuntimeEvent) => void) => () => void;
  };
  machine: {
    updateSharedFolder?: (machinePath: string, config: SharedFolderConfig) => Promise<UpdateSharedFolderResult>;
    updateClipboardBridge?: (machinePath: string, config: ClipboardBridgeConfig) => Promise<{
      ok: boolean;
      config?: ClipboardBridgeConfig;
      state?: RuntimeMachineState | null;
      error?: string;
    }>;
    exportMachine: (options: ExportMachineOptions) => Promise<string>;
    cancelExport: (taskId: string) => Promise<boolean>;
    onExportProgress: (handler: (payload: ExportProgress) => void) => () => void;
  };
  updater: {
    getCurrentInfo: () => Promise<UpdateCurrentInfo>;
    checkForUpdates: (options?: { silent?: boolean }) => Promise<UpdateCheckResult>;
    downloadLatest?: (options?: { force?: boolean }) => Promise<UpdateDownloadResult>;
    skipVersion: (version: string) => Promise<{ ok: true; skippedVersion: string }>;
    openUpdatePage: (url: string) => Promise<{ ok: true }>;
    onUpdateAvailable: (handler: (payload: UpdateAvailableEvent) => void) => () => void;
    onDownloadProgress?: (handler: (payload: UpdateDownloadProgress) => void) => () => void;
  };
  viewer?: {
    createExternalVncSession?: (request: CreateExternalVncSessionRequest) => Promise<ExternalVncSession>;
    listExternalVncHistory?: () => Promise<ExternalVncHistoryEntry[]>;
    removeExternalVncHistory?: (historyId: string) => Promise<{ ok: boolean; error?: string }>;
    getExternalVncCredential?: (sessionId: string) => Promise<ExternalVncCredentialResult>;
    setExternalVncCredential?: (request: { sessionId: string; password: string; rememberPassword: boolean }) => Promise<{ ok: boolean; hasPassword?: boolean; rememberPassword?: boolean; error?: string }>;
    clearExternalVncCredential?: (request: { sessionId: string; forgetRemembered?: boolean }) => Promise<{ ok: boolean; error?: string }>;
    recordExternalVncConnection?: (sessionId: string) => Promise<{ ok: boolean; entry?: ExternalVncHistoryEntry; error?: string }>;
    getExternalVncSession?: (sessionId: string) => Promise<ExternalVncSession | null>;
    listExternalVncSessions?: () => Promise<ExternalVncSession[]>;
    closeExternalVncSession?: (sessionId: string) => Promise<{ ok: boolean; session?: ExternalVncSession; error?: string }>;
  };
  app: {
    getMetadata: () => Promise<AppMetadata>;
    getWelcomeVideo?: () => Promise<WelcomeVideoResult>;
    openWebMode: () => Promise<WebModeState>;
    getWebModeState: () => Promise<WebModeState>;
    stopWebMode: () => Promise<{ ok: true }>;
    consumePendingSakaPaths: () => Promise<string[]>;
    openExternal: (url: string) => Promise<{ ok: true }>;
    onOpenSaka: (handler: (payload: { path: string }) => void) => () => void;
    onOpenAbout: (handler: () => void) => () => void;
    onOpenSettings: (handler: () => void) => () => void;
  };
}

declare global {
  interface Window {
    electronAPI: ElectronApi;
    sanakaWebAPI?: SanakaWebApi;
  }
}

export interface UpdateCurrentInfo {
  currentVersion: string;
  currentChannel: 'release' | 'beta';
  skippedVersion?: string;
}

export interface UpdateManifest {
  version: string;
  channel: 'release' | 'beta';
  mandatory: boolean;
  pubDate?: string;
  url: string;
  title?: string;
  notes: string;
  assets?: UpdateAsset[];
}

export interface UpdateAsset {
  platform: string;
  arch: string;
  url: string;
  fileName: string;
  sha256: string;
  size?: number;
}

export interface UpdateDownloadProgress {
  status: 'downloading' | 'completed' | 'failed';
  version: string;
  fileName: string;
  receivedBytes: number;
  totalBytes: number;
  percent: number;
  path?: string;
  error?: string;
}

export interface UpdateDownloadResult {
  ok: boolean;
  code?: 'NO_UPDATE' | 'MANIFEST_UNAVAILABLE' | 'ASSET_UNAVAILABLE' | 'DOWNLOAD_DIRECTORY_UNAVAILABLE' | 'DOWNLOAD_FAILED' | 'CANCELLED';
  version?: string;
  fileName?: string;
  path?: string;
  receivedBytes?: number;
  error?: string;
}

export interface UpdateCheckResult extends UpdateCurrentInfo {
  latest?: UpdateManifest;
  hasUpdate: boolean;
  error?: string;
}

export interface UpdateAvailableEvent extends UpdateCurrentInfo {
  source: 'automatic' | 'manual';
  manifest: UpdateManifest;
}
