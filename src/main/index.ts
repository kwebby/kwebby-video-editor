/*
 * Video Editor and Encoder by Kwebby · Ramanpal Singh · https://kwebby.com/
 * © 2026 Kwebby · Ramanpal Singh. All rights reserved.
 */
import { BrowserWindow, Menu, app, dialog, ipcMain, screen, shell, type MenuItemConstructorOptions } from 'electron';
import { join } from 'node:path';
import { APP_FULL_NAME, AUTHOR, COMPANY, COMPANY_URL, COPYRIGHT, HIRE_URL, WATERMARK } from '../shared/brand';
import { IPC } from '../shared/ipc';
import { discardRecovery } from './autosave';
import { handleMediaProtocol, registerMediaScheme } from './media-protocol';
import { registerIpc } from './ipc';
import { projectFileIn } from './open-file';

export const APP_NAME = APP_FULL_NAME;
const isMac = process.platform === 'darwin';
/** App icon for the window (Windows/Linux), the About box and the dev Dock; packaged Macs use the bundle's icon.icns. */
const appIconPath = join(app.getAppPath(), 'resources', 'icon.png');

registerMediaScheme();

let mainWindow: BrowserWindow | null = null;

/** Unsaved-changes state reported by the renderer (for the close prompt). */
const docState = { dirty: false, projectId: '', hasPath: false };
let allowClose = false;
/** Cmd+Q / Quit: finish quitting after the close prompt is answered with Save or Don't Save. */
let quitRequested = false;

/** A project opened from Explorer or Finder, kept until the window asks for it. */
let openedFile = projectFileIn(process.argv.slice(1), process.cwd());

export function getMainWindow(): BrowserWindow | null {
  return mainWindow;
}

function createWindow(): void {
  allowClose = false;
  // Electron fits the starting size to the screen, but not the minimum. A 1080p laptop at 150% scaling has only about
  // 1280 × 672 without the taskbar.
  const space = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 960,
    minWidth: Math.min(1100, space.width),
    minHeight: Math.min(700, space.height),
    show: false,
    title: APP_NAME,
    backgroundColor: '#121214',
    icon: isMac ? undefined : appIconPath,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 14, y: 14 },
    titleBarOverlay: isMac ? undefined : { color: '#16161a', symbolColor: '#c9c9cf', height: 40 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Prevent dropping files from navigating the window away.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url !== mainWindow?.webContents.getURL()) e.preventDefault();
  });

  // "Save changes before closing?" — like every document app.
  mainWindow.on('close', (e) => {
    if (allowClose || !docState.dirty || !mainWindow) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      message: 'Do you want to save the changes to this project?',
      detail: "Your changes will be lost if you don't save them.",
    });
    if (choice === 0) {
      mainWindow.webContents.send(IPC.menu, 'project:saveAndClose');
    } else if (choice === 1) {
      allowClose = true;
      if (!docState.hasPath && docState.projectId) void discardRecovery(docState.projectId).catch(() => undefined);
      mainWindow.close();
      if (quitRequested) app.quit();
    } else {
      quitRequested = false;
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/** Bring the window forward and, when there is a file, tell it to open that project. */
function openFromSystem(file: string | null): void {
  if (file) openedFile = file;
  if (!app.isReady()) return; // the first window asks for the file when it loads
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (file) mainWindow.webContents.send(IPC.openedFile);
}

function send(command: string) {
  mainWindow?.webContents.send(IPC.menu, command);
}

function buildMenu(): void {
  const item = (label: string, command: string, accelerator?: string): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => send(command),
  });
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: 'about' as const },
              item('Open-Source Licences…', 'app:licences'),
              { label: `Made by ${COMPANY} — Hire us`, click: () => void shell.openExternal(HIRE_URL) },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        item('New Project…', 'project:new', 'CmdOrCtrl+Alt+N'),
        item('New Sequence…', 'sequence:new', 'CmdOrCtrl+N'),
        item('Open Project…', 'project:open', 'CmdOrCtrl+O'),
        { type: 'separator' },
        item('Save', 'project:save', 'CmdOrCtrl+S'),
        item('Save As…', 'project:saveAs', 'CmdOrCtrl+Shift+S'),
        item('Export Project Package (.veproj with media)…', 'project:exportPackage', 'CmdOrCtrl+Alt+E'),
        item('Import Project…', 'project:import', 'CmdOrCtrl+Alt+I'),
        { type: 'separator' },
        item('Import Media…', 'media:import', 'CmdOrCtrl+I'),
        item('Export Sequence…', 'sequence:export', 'CmdOrCtrl+M'),
        { type: 'separator' },
        item('Project Settings…', 'project:settings', 'CmdOrCtrl+Alt+P'),
        item('Sequence Settings…', 'sequence:settings'),
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        item('Undo', 'edit:undo', 'CmdOrCtrl+Z'),
        item('Redo', 'edit:redo', 'CmdOrCtrl+Shift+Z'),
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Home', 'view:home', 'CmdOrCtrl+1'),
        item('Convert', 'view:convert', 'CmdOrCtrl+2'),
        item('Encode', 'view:encode', 'CmdOrCtrl+3'),
        item('Edit', 'view:edit', 'CmdOrCtrl+4'),
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [
        { label: `Made by ${COMPANY} — Hire us`, click: () => void shell.openExternal(HIRE_URL) },
        { label: `Visit ${WATERMARK}`, click: () => void shell.openExternal(COMPANY_URL) },
        { type: 'separator' },
        item('Open-Source Licences…', 'app:licences'),
        ...(isMac ? [] : [{ role: 'about' as const }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.setName(APP_NAME);
// Same id as the installer's shortcuts, so a copy started from a project file shares their taskbar button.
if (process.platform === 'win32') app.setAppUserModelId('com.kwebby.videoeditor');
app.setAboutPanelOptions({
  applicationName: APP_NAME,
  copyright: `${COPYRIGHT}\n${COMPANY_URL}`,
  website: COMPANY_URL,
  authors: [AUTHOR],
  credits: `Made by ${AUTHOR}, ${COMPANY}.\n` + 'Includes FFmpeg (GNU GPL v3) and other open-source software. See Help › Open-Source Licences.',
  iconPath: appIconPath,
});

// macOS sends opened files as events, sometimes before the app is ready.
app.on('open-file', (e, path) => {
  e.preventDefault();
  openFromSystem(projectFileIn([path], '/'));
});

// Windows and Linux start the app again instead: that second copy passes its file to the first one and quits.
const firstCopy = isMac || app.requestSingleInstanceLock({ file: openedFile });
if (firstCopy) {
  app.on('second-instance', (_e, _argv, cwd, data) => {
    openFromSystem(projectFileIn([(data as { file?: unknown } | null)?.file], cwd));
  });
  void app.whenReady().then(start);
} else {
  app.quit();
}

function start(): void {
  if (isMac && !app.isPackaged) app.dock?.setIcon(appIconPath);
  handleMediaProtocol();
  registerIpc(getMainWindow);
  ipcMain.on(IPC.setTitle, (_e, title: string) => mainWindow?.setTitle(title));
  // Electron hides the menu bar when the title bar is hidden (Windows, Linux), so the top bar has a Menu button.
  ipcMain.on(IPC.showMenu, (_e, x: unknown, y: unknown) => {
    if (!mainWindow || typeof x !== 'number' || typeof y !== 'number') return;
    Menu.getApplicationMenu()?.popup({ window: mainWindow, x: Math.round(x), y: Math.round(y) });
  });
  ipcMain.handle(IPC.takeOpenedFile, () => {
    const file = openedFile;
    openedFile = null;
    return file;
  });
  ipcMain.on(IPC.setDirty, (_e, dirty: unknown, projectId: unknown, hasPath: unknown) => {
    docState.dirty = dirty === true;
    docState.projectId = typeof projectId === 'string' ? projectId : '';
    docState.hasPath = hasPath === true;
  });
  ipcMain.on(IPC.confirmClose, () => {
    allowClose = true;
    mainWindow?.close();
    if (quitRequested) app.quit();
  });
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

app.on('before-quit', () => {
  quitRequested = true;
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
