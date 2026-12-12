import { nativeTheme, app, BrowserWindow, ipcMain, dialog, shell, net, Menu, screen } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  destroyQuickSearchWindow,
  showQuickSearch,
  toggleQuickSearch,
} from './quick-search/window';
import {
  registerQuickSearchShortcut,
  unregisterQuickSearchShortcut,
} from './quick-search/shortcut';
import { createTray, destroyTray } from './quick-search/tray';
import {
  applyLaunchAtLoginFromSettings,
  registerQuickSearchIpc,
} from './quick-search/ipc';
import { loadAppIcon } from './icon';
import { resolvePreload } from './preload-path';
import { resolveBackendBaseUrl, startBackendInBackground, stopBackend } from './backend-process';
import { launchWindowsAppUri } from './app-launcher';
import { startClipboardMonitor, stopClipboardMonitor } from './clipboard-monitor';

app.setAppUserModelId('com.recall.app');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const startHidden = process.argv.includes('--hidden');
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;


function createWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.setAlwaysOnTop(true);
    mainWindow.focus();
    mainWindow.setAlwaysOnTop(false);
    return;
  }

  const { width: workW, height: workH } = screen.getPrimaryDisplay().workAreaSize;
  const winWidth = Math.min(1320, Math.max(820, Math.round(workW * 0.86)));
  const winHeight = Math.min(860, Math.max(580, Math.round(workH * 0.86)));

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: Math.min(760, workW),
    minHeight: Math.min(520, workH),
    center: true,
    autoHideMenuBar: true,
    frame: true,
    titleBarStyle: 'default',
    title: 'Recall',
    backgroundColor: '#09090b',
    icon: loadAppIcon(),
    show: !startHidden,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: resolvePreload(),
    },
  });

  mainWindow.removeMenu();
  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error(`[Recall] mainWindow failed to load: ${errorCode} - ${errorDescription}`);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[Recall] render-process-gone: ${details.reason} (exitCode: ${details.exitCode})`);
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(app.getAppPath(), 'dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => {
    console.log('[Recall] mainWindow ready-to-show');
    if (mainWindow && !mainWindow.isDestroyed() && !startHidden) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.setAlwaysOnTop(true);
  mainWindow.focus();
  mainWindow.setAlwaysOnTop(false);
}

function openSettings(): void {
  showMainWindow();
  const send = () => mainWindow?.webContents.send('app:navigate', '/settings');
  if (mainWindow?.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', send);
  } else {
    send();
  }
}

function quitApp(): void {
  isQuitting = true;
  unregisterQuickSearchShortcut();
  destroyTray();
  destroyQuickSearchWindow();
  stopClipboardMonitor();
  stopBackend();
  app.quit();
}

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.bmp': 'image/bmp',
    '.tif': 'image/tiff',
    '.tiff': 'image/tiff',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
  };
  return map[ext] || 'application/octet-stream';
}

function detectFileType(filePath: string): 'image' | 'pdf' | 'document' {
  const mime = getMimeType(filePath);
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  return 'document';
}

function getNotesDir(): string {
  const dir = path.join(app.getPath('userData'), 'notes');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function makeRequest(
  method: string,
  endpoint: string,
  body?: unknown
): Promise<unknown> {
  const baseUrl = await resolveBackendBaseUrl();
  return new Promise((resolve, reject) => {
    const url = `${baseUrl}${endpoint}`;
    const request = net.request({ method, url });
    request.setHeader('Content-Type', 'application/json');
    request.setHeader('Accept', 'application/json');
    let responseData = '';
    request.on('response', (response) => {
      response.on('data', (chunk) => {
        responseData += chunk.toString();
      });
      response.on('end', () => {
        try {
          const parsed = JSON.parse(responseData);
          if (response.statusCode && response.statusCode >= 400) {
            reject(new Error(parsed.detail || `HTTP ${response.statusCode}`));
          } else {
            resolve(parsed);
          }
        } catch {
          resolve(responseData);
        }
      });
      response.on('error', reject);
    });
    request.on('error', reject);
    if (body) request.write(JSON.stringify(body));
    request.end();
  });
}

function registerCoreIpc(): void {
  ipcMain.handle('api:request', async (event, endpoint: string, method: string, body?: string, timeoutMs = 8000) => {
    const frame = event.senderFrame;
    const renderer = pathToFileURL(path.join(app.getAppPath(), 'dist/index.html')).href;
    if (app.isPackaged && (!frame || frame.url.split('#')[0] !== renderer || frame.parent)) {
      throw new Error('Unknown renderer');
    }
    if (!/^\/(health|stats|files|search|indexing|clipboard|events|ai)(?:[/?]|$)/.test(endpoint)
        || !['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      throw new Error('Unknown backend request');
    }
    const base = await resolveBackendBaseUrl();
    const url = new URL(endpoint, base);
    if (url.origin !== base) throw new Error('Invalid backend address');
    try {
      const response = await fetch(url, {
        method, body, redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(Math.min(180000, Math.max(1, timeoutMs))),
      });
      return { status: response.status, text: await response.text() };
    } catch (err) {
      const message =
        err instanceof DOMException && err.name === 'TimeoutError'
          ? 'Request to Recall engine timed out.'
          : 'Cannot connect to Recall engine. Make sure it is running.';
      return { status: 503, text: JSON.stringify({ detail: message }) };
    }
  });
  ipcMain.handle('api:getBaseUrl', async () => resolveBackendBaseUrl());
  ipcMain.handle('api:getHealth', async () => makeRequest('GET', '/health'));
  ipcMain.handle('api:getFiles', async (_e, params?: Record<string, string>) => {
    const query = params ? '?' + new URLSearchParams(params).toString() : '';
    return makeRequest('GET', `/files${query}`);
  });
  ipcMain.handle('api:createFile', async (_e, data: unknown) =>
    makeRequest('POST', '/files', data)
  );
  ipcMain.handle(
    'api:search',
    async (_e, query: string, params?: Record<string, string>) => {
      const searchParams = new URLSearchParams({ q: query, ...params });
      return makeRequest('GET', `/search?${searchParams.toString()}`);
    }
  );
  ipcMain.handle('api:getStats', async () => makeRequest('GET', '/stats'));

  ipcMain.handle('dialog:openFiles', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: 'Add files to Recall',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Supported',
          extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'pdf'],
        },
        { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff'] },
        { name: 'PDFs', extensions: ['pdf'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const result =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showOpenDialog(mainWindow, opts)
        : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) return [];
    return result.filePaths.map((filePath) => {
      const stats = fs.statSync(filePath);
      return {
        path: filePath,
        filename: path.basename(filePath),
        file_size: stats.size,
        mime_type: getMimeType(filePath),
        file_type: detectFileType(filePath),
      };
    });
  });

  ipcMain.handle('dialog:openDirectory', async () => {
    const opts: Electron.OpenDialogOptions = {
      title: 'Choose a folder for Recall to index',
      properties: ['openDirectory'],
    };
    const result =
      mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showOpenDialog(mainWindow, opts)
        : await dialog.showOpenDialog(opts);
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'notes:save',
    async (_e, payload: { title: string; content: string }) => {
      const safeTitle =
        (payload.title || 'Untitled note')
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
          .trim()
          .slice(0, 80) || 'Untitled note';
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `${safeTitle}-${stamp}.txt`;
      const filePath = path.join(getNotesDir(), filename);
      const body = `# ${payload.title}\n\n${payload.content}`;
      fs.writeFileSync(filePath, body, 'utf8');
      return {
        path: filePath,
        filename,
        file_size: Buffer.byteLength(body, 'utf8'),
        mime_type: 'text/plain',
        file_type: 'note' as const,
        content: body,
      };
    }
  );

  ipcMain.handle('shell:showItemInFolder', async (_e, filePath: string) => {
    if (filePath && fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return true;
    }
    return false;
  });

  ipcMain.handle('shell:openPath', async (_e, filePath: string) => {
    if (typeof filePath === 'string' && filePath.startsWith('app://')) {
      const res = await launchWindowsAppUri(filePath);
      return res.ok ? '' : (res.error || 'Could not launch application');
    }
    if (typeof filePath === 'string' && filePath.startsWith('ms-settings:')) {
      await shell.openExternal(filePath);
      return '';
    }
    if (filePath && fs.existsSync(filePath)) return shell.openPath(filePath);
    return 'File not found';
  });

  ipcMain.handle('shell:openExternal', async (_e, url: string) => {
    if (
      typeof url === 'string' &&
      (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('ms-settings:'))
    ) {
      await shell.openExternal(url);
    }
  });

  ipcMain.handle('fs:getFileInfo', async (_e, filePath: string) => {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const stats = fs.statSync(filePath);
    return {
      path: filePath,
      filename: path.basename(filePath),
      file_size: stats.size,
      mime_type: getMimeType(filePath),
      file_type: detectFileType(filePath),
      file_url: pathToFileURL(filePath).href,
    };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quick-search')) {
      toggleQuickSearch();
    } else {
      showMainWindow();
    }
  });
}

if (gotLock) app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'dark';
  registerCoreIpc();
  registerQuickSearchIpc({ showMain: showMainWindow, openSettings });
  if (process.argv.includes('--quick-search')) {
    showQuickSearch();
  } else {
    createWindow();
  }
  applyLaunchAtLoginFromSettings();

  const shortcutResult = registerQuickSearchShortcut(() => toggleQuickSearch());
  const shortcutLogLine = shortcutResult.error
    ? `Quick Search shortcut error: ${shortcutResult.error}`
    : shortcutResult.usedFallback
      ? `Primary shortcut unavailable; using ${shortcutResult.accelerator}`
      : `Quick Search shortcut registered: ${shortcutResult.accelerator}`;
  console.info('[Recall]', shortcutLogLine);
  try {
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'backend-launch.log'),
      `[${new Date().toISOString()}] ${shortcutLogLine}\n`
    );
  } catch {
    /* ignore */
  }

  createTray({
    showMain: showMainWindow,
    openSettings,
    quit: quitApp,
  });

  // Self-host local backend concurrently in the background
  startBackendInBackground();
  startClipboardMonitor();

  app.on('activate', () => {
    showMainWindow();
  });
}); // gotLock

app.on('before-quit', () => {
  isQuitting = true;
  unregisterQuickSearchShortcut();
  destroyTray();
  destroyQuickSearchWindow();
  stopClipboardMonitor();
  stopBackend();
});

app.on('will-quit', () => {
  unregisterQuickSearchShortcut();
});

app.on('window-all-closed', () => {
  // Keep running in tray on Windows/Linux
  if (process.platform === 'darwin') {
    // macOS typically keeps apps alive; no-op
  }
});
