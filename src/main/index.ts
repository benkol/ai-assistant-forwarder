// Electron entry point: window, tray, notifications, login item, auto-update.
// All app logic lives in Engine.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, Notification, safeStorage, shell, Tray, utilityProcess } from 'electron';
import electronUpdater from 'electron-updater';
import { drawMark } from '../../scripts/png.mjs';
import type { Settings } from '../shared/types.js';
import { demoFetch, demoOpenExternal, isDemo } from './demo.js';
import { Engine } from './engine.js';
import { trayColor } from './health.js';
import { FileLogger, installConsoleScrubber } from './log.js';
import type { Cipher } from './store.js';
import type { OAuthClientConfig } from './transports/oauth.js';
import type { WorkerHandle } from './whatsapp/client.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { autoUpdater } = electronUpdater;

// For tests and screenshots: a separate data folder.
if (process.env.AAF_USER_DATA) app.setPath('userData', process.env.AAF_USER_DATA);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('com.aiassistantforwarder.app');

const logger = new FileLogger(path.join(app.getPath('userData'), 'logs'));
installConsoleScrubber(logger);
process.on('uncaughtException', (e) => logger.error(`Uncaught: ${e.message}`));
process.on('unhandledRejection', (e) => logger.error(`Unhandled: ${(e as Error)?.message ?? 'unknown'}`));

// Electron's asynchronous safeStorage (Windows DPAPI). It also reads data the
// older synchronous calls wrote, so existing logins keep working.
const cipher: Cipher = {
  available: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (s) => safeStorage.encryptStringAsync(s),
  decrypt: async (b) => {
    const r = await safeStorage.decryptStringAsync(b);
    return { result: r.result, reencrypt: r.shouldReEncrypt };
  },
};

function readOAuthConfig(): OAuthClientConfig {
  try {
    return JSON.parse(fs.readFileSync(path.join(here, 'build-config.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** Demo mode fakes the sign-in servers, but only offers the providers this build really supports. */
function demoOAuthConfig(): OAuthClientConfig {
  const real = readOAuthConfig();
  return {
    google: { clientId: 'demo' },
    ...(real.microsoft?.clientId || process.env.AAF_DEMO_MICROSOFT === '1' ? { microsoft: { clientId: 'demo' } } : {}),
  };
}

const COLORS = { green: '#1E9E5A', yellow: '#E0A100', red: '#D93025' } as const;
const icons = Object.fromEntries(
  Object.entries(COLORS).map(([k, c]) => [k, nativeImage.createFromBuffer(drawMark(32, c), { scaleFactor: 2 })]),
) as Record<keyof typeof COLORS, Electron.NativeImage>;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;
let engine: Engine;

function spawnWorker(): WorkerHandle {
  const child = utilityProcess.fork(path.join(here, 'worker.mjs'), [], { serviceName: 'WhatsApp connection', stdio: 'ignore' });
  return {
    postMessage: (m) => child.postMessage(m),
    on: ((ev: 'message' | 'exit', cb: (x: never) => void) => { child.on(ev as 'message', cb as () => void); }) as WorkerHandle['on'],
    kill: () => { child.kill(); },
  };
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow();
  if (win!.isMinimized()) win!.restore();
  win!.show();
  win!.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    show: false,
    title: 'AI Assistant Forwarder',
    icon: path.join(here, 'renderer', 'icon.png'),
    autoHideMenuBar: true,
    backgroundColor: '#F6F7F9',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  void win.loadFile(path.join(here, 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    const hidden = process.argv.includes('--hidden') && engine.settings.setupComplete;
    if (!hidden) win?.show();
  });
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win?.hide();
    if (!engine.settings.setupComplete) return;
    notifyOnce('still-running', 'Still running', 'AI Assistant Forwarder keeps forwarding in the background. Find it in the system tray, next to the clock.');
  });
  // No navigation away from the app, no new windows. Links open in the browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

const shown = new Set<string>();
function notifyOnce(key: string, title: string, body: string) {
  if (shown.has(key)) return;
  shown.add(key);
  notify(title, body);
}

function notify(title: string, body: string) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: path.join(here, 'renderer', 'icon.png') });
  n.on('click', showWindow);
  n.show();
}

function refreshTray() {
  if (!tray) return;
  const s = engine.getState();
  const color = trayColor(s.health.link);
  tray.setImage(icons[color]);
  const status = {
    connected: 'Connected', connecting: 'Connecting…', reconnecting: 'Reconnecting…', linking: 'Waiting for you to link WhatsApp', unlinked: 'WhatsApp is not linked',
  }[s.health.link];
  tray.setToolTip(`AI Assistant Forwarder: ${status}${s.settings.paused ? ' (paused)' : ''}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: status, enabled: false },
    { type: 'separator' },
    { label: 'Open dashboard', click: showWindow },
    { label: s.settings.paused ? 'Resume forwarding' : 'Pause forwarding', click: () => engine.updateSettings({ paused: !s.settings.paused }) },
    { label: `Send now${s.queueCount ? ` (${s.queueCount} waiting)` : ''}`, enabled: s.queueCount > 0 && s.settings.setupComplete, click: () => { void engine.deliverDigest(true); } },
    { type: 'separator' },
    { label: 'Quit', click: () => { quitting = true; app.quit(); } },
  ]));
}

function applyLoginItem(s: Settings) {
  // Demo, test and screenshot runs must not register themselves to start at login.
  if (!app.isPackaged || isDemo() || process.env.AAF_USER_DATA) return;
  app.setLoginItemSettings({ openAtLogin: s.startAtLogin, args: ['--hidden'], name: 'AI Assistant Forwarder' });
}

function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => { engine.update = { status: 'checking' }; engine.emit('state'); });
  autoUpdater.on('update-not-available', () => { engine.update = { status: 'idle' }; engine.emit('state'); });
  autoUpdater.on('update-available', (i) => { engine.update = { status: 'available', version: i.version }; engine.emit('state'); });
  autoUpdater.on('update-downloaded', (i) => {
    engine.update = { status: 'downloaded', version: i.version };
    engine.emit('state');
    notifyOnce(`update-${i.version}`, 'Update ready', `Version ${i.version} will be installed the next time the app restarts.`);
  });
  autoUpdater.on('error', (e) => { logger.warn(`Update check failed: ${e.message}`); engine.update = { status: 'error' }; engine.emit('state'); });
  const check = () => { void autoUpdater.checkForUpdates().catch(() => {}); };
  setTimeout(check, 30_000);
  setInterval(check, 6 * 60 * 60 * 1000);
}

type Action = (...args: never[]) => unknown;

function actions(): Record<string, Action> {
  return {
    updateSettings: (patch: Partial<Settings>) => engine.updateSettings(patch),
    setChat: (id: string, patch: Parameters<Engine['setChat']>[1]) => engine.setChat(id, patch),
    addByPhone: (phone: string) => engine.addByPhone(phone),
    startWhatsApp: () => engine.startWhatsApp(),
    linkWithPhone: (phone: string | null) => engine.linkWithPhone(phone === null ? null : String(phone)),
    unlinkWhatsApp: () => engine.unlinkWhatsApp(),
    signIn: (provider: 'google' | 'microsoft', extended: boolean) => engine.signIn(provider, extended),
    signOut: () => engine.signOut(),
    sendTest: () => engine.sendTest(),
    sendNow: () => engine.deliverDigest(true),
    decide: (id: number, yes: boolean) => engine.sam.decide(id, yes),
    cleanupSent: () => engine.cleanupSent(),
    teachPrompt: () => engine.teachPrompt(),
    teachWhere: () => engine.adapter?.teachWhere ?? '',
    sendAsMeAvailable: () => engine.sendAsMeAvailable(),
    copy: (text: string) => clipboard.writeText(String(text)),
    openExternal: (url: string) => { if (/^https:\/\//.test(url)) void shell.openExternal(url); },
    openLogs: () => shell.openPath(path.join(app.getPath('userData'), 'logs')),
    restartToUpdate: () => { quitting = true; autoUpdater.quitAndInstall(); },
    checkForUpdates: () => (app.isPackaged ? autoUpdater.checkForUpdates().then(() => true).catch(() => false) : false),
  };
}

app.whenReady().then(async () => {
  engine = new Engine({
    dataDir: isDemo() ? path.join(app.getPath('userData'), 'demo') : app.getPath('userData'),
    cipher,
    oauthConfig: isDemo() ? demoOAuthConfig() : readOAuthConfig(),
    openExternal: isDemo() ? demoOpenExternal : (url) => shell.openExternal(url),
    fetchImpl: isDemo() ? demoFetch : undefined,
    desktopNotify: notify,
    spawnWorker,
    log: logger,
    version: app.getVersion(),
  });
  // Decrypt the saved logins before the window can ask for anything.
  await engine.init();

  const table = actions();
  ipcMain.handle('aaf:getState', () => engine.getState());
  ipcMain.handle('aaf:action', async (_e, name: string, args: unknown[]) => {
    const fn = table[name];
    if (!fn) throw new Error(`Unknown action ${name}`);
    try {
      return await (fn as (...a: unknown[]) => unknown)(...(Array.isArray(args) ? args : []));
    } catch (err) {
      logger.warn(`Action ${name} failed: ${(err as Error).message}`);
      throw new Error((err as Error).message);
    }
  });

  let pushTimer: NodeJS.Timeout | null = null;
  let knownPending = new Set(engine.sam.pending().map((r) => r.id));
  engine.on('state', () => {
    if (pushTimer) return;
    pushTimer = setTimeout(() => {
      pushTimer = null;
      const state = engine.getState();
      win?.webContents.send('aaf:state', state);
      refreshTray();
      for (const r of engine.sam.pending()) {
        if (!knownPending.has(r.id)) notify('Your assistant wants to send a message', `To ${r.chatName}: "${r.text.slice(0, 120)}". Approve it in the app or reply YES ${r.id} in "Message yourself".`);
      }
      knownPending = new Set(engine.sam.pending().map((r) => r.id));
    }, 150);
  });
  engine.on('settings', (before: Settings) => {
    if (before.startAtLogin !== engine.settings.startAtLogin) applyLoginItem(engine.settings);
  });
  engine.on('linked', () => showWindow());

  tray = new Tray(icons.red);
  tray.on('click', showWindow);
  refreshTray();
  createWindow();
  applyLoginItem(engine.settings);
  await engine.start();
  setupUpdater();
}).catch((e) => logger.error(`Startup failed: ${(e as Error).message}`));

app.on('second-instance', () => showWindow());
app.on('window-all-closed', () => { /* keep running in the tray */ });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', (e) => {
  if (!engine) return;
  e.preventDefault();
  void engine.stop().finally(() => app.exit(0));
});
