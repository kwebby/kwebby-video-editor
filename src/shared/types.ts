/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
/**
 * Shared types used by the main process, the preload bridge and the renderer.
 * Time is always in seconds (float). Positions are snapped to the sequence frame grid by the editor.
 */

export type Seconds = number;

/* ------------------------------------------------------------------ media */

export type MediaKind = 'video' | 'audio' | 'image';

export interface ProbeStream {
  index: number;
  type: 'video' | 'audio' | 'subtitle' | 'data' | 'attachment' | 'unknown';
  codec: string;
  codecLong?: string;
  profile?: string;
  width?: number;
  height?: number;
  fps?: number;
  pixFmt?: string;
  rotation?: number;
  bitRate?: number;
  sampleRate?: number;
  channels?: number;
  channelLayout?: string;
  language?: string;
}

export interface ProbeResult {
  path: string;
  name: string;
  size: number;
  formatName: string;
  formatLong?: string;
  duration: Seconds;
  bitRate?: number;
  streams: ProbeStream[];
  /** Convenience fields derived from the first video / audio stream. */
  kind: MediaKind;
  width?: number;
  height?: number;
  fps?: number;
  videoCodec?: string;
  audioCodec?: string;
  hasVideo: boolean;
  hasAudio: boolean;
  /** True when Chromium can most likely decode this file directly in a <video>/<audio> element. */
  previewable: boolean;
}

export interface MediaItem {
  id: string;
  path: string;
  name: string;
  kind: MediaKind;
  duration: Seconds;
  width?: number;
  height?: number;
  fps?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  videoCodec?: string;
  audioCodec?: string;
  size?: number;
  /** data: URL of a poster frame. */
  thumbnail?: string;
  /** Normalised peaks 0..1, `waveformRate` values per second. */
  waveform?: number[];
  waveformRate?: number;
  previewable: boolean;
  /** Path of a generated preview proxy (H.264) when the original is not previewable. */
  proxyPath?: string;
  /** Paths relative to the project file (written on save), used to relink when a project folder is moved. */
  relPath?: string;
  proxyRelPath?: string;
  /** Source monitor state remembered per item (like Premiere's monitor.zoom.in/out.time). */
  markIn?: Seconds;
  markOut?: Seconds;
  lastTime?: Seconds;
  missing?: boolean;
}

/* --------------------------------------------------------------- sequence */

export type TrackKind = 'video' | 'audio';

export interface Track {
  id: string;
  kind: TrackKind;
  name: string; // V1, V2, A1 …
  locked: boolean;
  /** Video: eye toggle. Audio: unused. */
  hidden: boolean;
  /** Audio: M button. */
  muted: boolean;
  /** Audio: S button. */
  solo: boolean;
  height: number;
  /** Source patching target (blue pill) for insert / overwrite. */
  targeted: boolean;
}

/** Motion + opacity, applied to every visual clip. x/y are pixels offset from the frame centre. */
export interface Transform {
  x: number;
  y: number;
  scale: number; // 1 = 100 %
  rotation: number; // degrees
  opacity: number; // 0..1
}

export type ClipType = 'media' | 'text' | 'shape';

interface ClipBase {
  id: string;
  type: ClipType;
  trackId: string;
  /** Position on the timeline. */
  start: Seconds;
  duration: Seconds;
  /** Clips with the same linkId move/trim/delete together (linked A/V). */
  linkId?: string;
  name: string;
  /** Opacity / volume fades at the head and tail of the clip. */
  fadeIn: Seconds;
  fadeOut: Seconds;
  disabled?: boolean;
}

export interface MediaClip extends ClipBase {
  type: 'media';
  mediaId: string;
  /** Source in-point inside the media. Out-point = in + duration * speed. */
  in: Seconds;
  speed: number;
  /** Linear gain, 1 = 0 dB. Only used for clips on audio tracks. */
  volume: number;
  transform: Transform;
  /** Fit the media into the sequence frame when sizes differ. */
  fit: 'fit' | 'fill' | 'none';
}

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // px at sequence resolution
  fontWeight: 400 | 500 | 600 | 700 | 800 | 900;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
  strokeColor: string;
  strokeWidth: number;
  /** Background box behind the text; null = none. */
  background: string | null;
  backgroundPadding: number;
  shadow: boolean;
}

export interface TextClip extends ClipBase {
  type: 'text';
  text: string;
  style: TextStyle;
  transform: Transform;
}

export type ShapeKind = 'rect' | 'ellipse';

export interface ShapeClip extends ClipBase {
  type: 'shape';
  shape: ShapeKind;
  width: number;
  height: number;
  fill: string | null;
  strokeColor: string;
  strokeWidth: number;
  cornerRadius: number;
  transform: Transform;
}

export type Clip = MediaClip | TextClip | ShapeClip;
export type VisualClip = Clip; // every clip type can live on a video track

export type TransitionType =
  | 'dissolve'
  | 'dipBlack'
  | 'dipWhite'
  | 'wipeLeft'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'slideLeft'
  | 'slideRight'
  | 'pushLeft'
  | 'pushRight'
  | 'circleOpen'
  | 'circleClose'
  | 'zoomIn'
  | 'audioCrossfade';

/**
 * A transition sits on the cut between two adjacent clips on the same track (clipA ends where clipB starts).
 * It is always centred on the cut: it uses `duration / 2` of media beyond A's out-point and before B's in-point.
 * When a clip has no handle, the edge frame is held (frame freeze), like Premiere's "repeat frames" warning.
 */
export interface Transition {
  id: string;
  trackId: string;
  clipAId: string;
  clipBId: string;
  type: TransitionType;
  duration: Seconds;
}

export interface Marker {
  id: string;
  time: Seconds;
  name: string;
  color: string;
}

export interface SequenceSettings {
  width: number;
  height: number;
  fps: number;
  sampleRate: number;
  background: string;
}

export interface Sequence {
  id: string;
  name: string;
  settings: SequenceSettings;
  tracks: Track[]; // video tracks first (V1 = bottom), then audio tracks
  clips: Clip[];
  transitions: Transition[];
  markers: Marker[];
  markIn?: Seconds;
  markOut?: Seconds;
  playhead: Seconds;
}

export interface AutosaveSettings {
  enabled: boolean;
  /** Minutes between auto-saves (only while there are unsaved changes). */
  intervalMinutes: number;
  /** Auto-save versions kept per project in the Auto-Save folder. */
  keepVersions: number;
  /** Also write the project file itself (when it has been saved once). */
  saveProjectFile: boolean;
}

export interface ProjectSettings {
  autosave: AutosaveSettings;
  /** Settings used for File › New Sequence. */
  defaultSequence: SequenceSettings;
  notes: string;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  media: MediaItem[];
  sequences: Sequence[];
  activeSequenceId: string;
  /** Optional for projects saved before project settings existed; read through `projectSettings()`. */
  settings?: ProjectSettings;
}

/* ----------------------------------------------------------------- jobs */

export type JobKind = 'convert' | 'encode' | 'export' | 'proxy' | 'thumbnail';
export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'canceled';

export interface JobSpec {
  kind: JobKind;
  label: string;
  /** Full argument list for ffmpeg, without the binary. Progress flags are added by the main process. */
  args: string[];
  /** Expected output duration in seconds, used to compute the percentage. */
  duration: Seconds;
  output: string;
  /** Optional input path shown in the queue UI. */
  input?: string;
  /**
   * Optional -filter_complex graph. The main process inserts it right after the last `-i <input>` pair, inline when
   * short, or via a script file (`-/filter_complex <file>` on ffmpeg >= 7.1, `-filter_complex_script` before) when the
   * graph is long (Windows command lines are limited to 32 767 chars).
   */
  filterComplex?: string;
  /** Temp files to delete when the job finishes (e.g. rendered text PNGs for an export). */
  cleanup?: string[];
}

export interface JobState extends JobSpec {
  id: string;
  status: JobStatus;
  progress: number; // 0..1
  fps?: number;
  speed?: number;
  etaSeconds?: number;
  outTime?: Seconds;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  outputSize?: number;
  logTail?: string;
}

/* ------------------------------------------------------------- projects */

export interface RecentProject {
  path: string;
  name: string;
  updatedAt: number;
  thumbnail?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
}

export interface OpenProjectResult {
  path: string;
  project: Project;
  /** Set when the project came from an exported package that was unpacked into a folder. */
  unpackedFrom?: string;
  /** An auto-saved version newer than the project file (offer to open it instead). */
  newerAutosave?: { path: string; savedAt: number };
}

export interface ExportPackageOptions {
  /** Include media that is not used in any sequence. */
  includeUnused: boolean;
  /** Include generated preview proxies. */
  includeProxies: boolean;
}

export interface PackageProgress {
  phase: 'export' | 'import';
  done: number; // bytes
  total: number; // bytes
  file?: string;
  finished?: boolean;
  error?: string;
}

export interface AutosaveResult {
  autosavePath: string;
  /** True when the project file itself was written too. */
  savedProject: boolean;
}

export interface RecoveryItem {
  path: string;
  projectId: string;
  name: string;
  savedAt: number;
}

export interface FfmpegInfo {
  ffmpegPath: string;
  ffprobePath: string;
  version: string;
  source: 'bundled' | 'system';
  encoders: string[];
  /** Hardware encoders that passed a real 1-frame test encode on this machine. */
  hwEncoders: string[];
}

export interface LicenceLink {
  label: string;
  url: string;
  /** Extra text from the same line, e.g. the exact git revision. */
  note?: string;
}

/** What Help › Open-Source Licences shows. */
export interface LicenceInfo {
  appName: string;
  appVersion: string;
  electronVersion: string;
  chromeVersion: string;
  ffmpeg: {
    source: 'bundled' | 'system' | 'missing';
    path: string | null;
    version: string | null;
    /** LICENSE.txt / README.txt shipped next to a bundled FFmpeg (null for a system FFmpeg). */
    licenseText: string | null;
    readme: string | null;
    /** Build and corresponding-source links parsed from README.txt. */
    links: LicenceLink[];
  };
  /** Chromium's third-party notices file that ships with Electron, when present. */
  chromiumLicensesPath: string | null;
}

export interface FileFilter {
  name: string;
  extensions: string[];
}

/** Surface exposed by the preload script on `window.api`. */
export interface DesktopApi {
  platform: 'darwin' | 'win32' | 'linux';
  /* dialogs & files */
  openFiles(options?: { title?: string; multi?: boolean; filters?: FileFilter[] }): Promise<string[]>;
  saveFile(options?: { title?: string; defaultPath?: string; filters?: FileFilter[] }): Promise<string | null>;
  chooseDirectory(options?: { title?: string; defaultPath?: string }): Promise<string | null>;
  pathForFile(file: File): string;
  revealInFolder(path: string): Promise<void>;
  openPath(path: string): Promise<void>;
  fileExists(path: string): Promise<boolean>;
  defaultOutputDir(): Promise<string>;
  /** Write bytes (or a data: URL) to a new file in the app temp folder; returns its absolute path. */
  writeTempFile(name: string, data: Uint8Array | string): Promise<string>;
  /** URL the renderer can put in <video src>, served with HTTP Range support. */
  mediaUrl(path: string): string;
  /* media analysis */
  probe(path: string): Promise<ProbeResult>;
  thumbnail(path: string, atSeconds: Seconds, width?: number): Promise<string>;
  thumbnailStrip(path: string, count: number, height?: number): Promise<string[]>;
  waveform(path: string, peaksPerSecond?: number): Promise<number[]>;
  ffmpegInfo(): Promise<FfmpegInfo>;
  /** Versions and licence texts for Help › Open-Source Licences. */
  licenceInfo(): Promise<LicenceInfo>;
  /* job queue */
  startJob(spec: JobSpec): Promise<string>;
  cancelJob(id: string): Promise<void>;
  clearFinishedJobs(): Promise<void>;
  listJobs(): Promise<JobState[]>;
  onJobUpdate(callback: (job: JobState) => void): () => void;
  /* projects */
  recentProjects(): Promise<RecentProject[]>;
  removeRecent(path: string): Promise<void>;
  /** Open a .veproj (plain project or exported package; packages are unpacked into a folder first). */
  openProject(path?: string): Promise<OpenProjectResult | null>;
  saveProject(project: Project, path?: string | null, saveAs?: boolean): Promise<string | null>;
  /** Read a project (or package) to merge into the current one; doesn't touch the recent list. */
  readProjectForImport(path?: string): Promise<OpenProjectResult | null>;
  /** Write a self-contained .veproj package (project + media files). Returns the package path. */
  exportProjectPackage(project: Project, options: ExportPackageOptions): Promise<string | null>;
  onPackageProgress(callback: (p: PackageProgress) => void): () => void;
  /** Write an auto-save version (and optionally the project file). */
  autosave(project: Project, projectPath: string | null, settings: AutosaveSettings): Promise<AutosaveResult>;
  /** Auto-saves of never-saved projects left by a previous session (crash / force quit). */
  listRecoveries(): Promise<RecoveryItem[]>;
  discardRecovery(projectId: string): Promise<void>;
  /** Tell the main process about unsaved changes (window close prompt). */
  setDirty(dirty: boolean, projectId: string, hasPath: boolean): void;
  /** Called after "Save" in the close prompt finished: closes the window. */
  confirmClose(): void;
  /* menu */
  onMenu(callback: (command: string) => void): () => void;
  /** Show the app menu at a point in the window (Windows and Linux have no visible menu bar). */
  showMenu(x: number, y: number): void;
  setTitle(title: string): void;
  /* project opened from Explorer or Finder */
  /** The project file waiting to be opened, if any. Returned once. */
  takeOpenedFile(): Promise<string | null>;
  /** Called when another project file is waiting. */
  onOpenedFile(callback: () => void): () => void;
}
