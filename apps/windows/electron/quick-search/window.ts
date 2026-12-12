import { BrowserWindow, screen, app } from 'electron';
import path from 'node:path';
import { resolvePreload } from '../preload-path';

const BASE_WIDTH = 700;
const MIN_HEIGHT = 82;
const DEFAULT_HEIGHT = 240;

let quickSearchWindow: BrowserWindow | null = null;
let blurCloseTimer: NodeJS.Timeout | null = null;
let lastShownAt = 0;
let currentWidth = BASE_WIDTH;
let currentHeight = DEFAULT_HEIGHT;


function computeBounds(width: number, height: number): Electron.Rectangle {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const { x, y, width: workW, height: workH } = display.workArea;
  const clampedW = Math.max(460, Math.min(Math.round(width), Math.max(460, workW - 32)));
  const maxH = Math.max(MIN_HEIGHT, Math.round(workH * 0.78));
  const clampedH = Math.max(MIN_HEIGHT, Math.min(Math.round(height), maxH));
  const left = Math.round(x + (workW - clampedW) / 2);
  const preferredTop = Math.round(y + Math.min(110, workH * 0.11));
  const top = Math.min(preferredTop, Math.max(y + 12, y + workH - clampedH - 16));
  return {
    x: left,
    y: top,
    width: clampedW,
    height: clampedH,
  };
}

function positionOnActiveDisplay(win: BrowserWindow): void {
  const bounds = computeBounds(currentWidth, currentHeight);
  win.setResizable(true);
  win.setBounds(bounds);
  win.setResizable(false);
}

export function resizeQuickSearch(width?: number, height?: number): void {
  const win = getQuickSearchWindow();
  if (!win) return;
  const targetW = typeof width === 'number' && Number.isFinite(width) ? width : currentWidth;
  const targetH = typeof height === 'number' && Number.isFinite(height) ? height : currentHeight;
  const bounds = computeBounds(targetW, targetH);
  currentWidth = bounds.width;
  currentHeight = bounds.height;
  const cur = win.getBounds();
  if (
    Math.abs(cur.width - bounds.width) > 2 ||
    Math.abs(cur.height - bounds.height) > 2 ||
    Math.abs(cur.x - bounds.x) > 2
  ) {
    // Windows Electron 28 ignores setBounds height changes if resizable is false
    win.setResizable(true);
    win.setBounds(bounds);
    win.setResizable(false);
  }
}

function loadQuickSearchContent(win: BrowserWindow): void {
  const hash = '#/quick-search';
  if (process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(`${process.env.VITE_DEV_SERVER_URL}${hash}`);
  } else {
    win.loadFile(path.join(app.getAppPath(), 'dist/index.html'), { hash: '/quick-search' });
  }
}

export function createQuickSearchWindow(): BrowserWindow {
  if (quickSearchWindow && !quickSearchWindow.isDestroyed()) {
    return quickSearchWindow;
  }

  quickSearchWindow = new BrowserWindow({
    width: BASE_WIDTH,
    height: DEFAULT_HEIGHT,
    minWidth: 460,
    minHeight: MIN_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    backgroundColor: '#00000000',
    title: 'Recall Quick Search',
    webPreferences: {
      preload: resolvePreload(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // Keep above fullscreen apps on Windows
  quickSearchWindow.setAlwaysOnTop(true, 'screen-saver');
  quickSearchWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  loadQuickSearchContent(quickSearchWindow);

  quickSearchWindow.on('blur', () => {
    if (Date.now() - lastShownAt < 250) {
      return;
    }
    // Slight delay so Enter/open-file click can complete before hide
    if (blurCloseTimer) clearTimeout(blurCloseTimer);
    blurCloseTimer = setTimeout(() => {
      if (
        quickSearchWindow &&
        !quickSearchWindow.isDestroyed() &&
        !quickSearchWindow.isFocused()
      ) {
        hideQuickSearch();
      }
    }, 160);
  });

  quickSearchWindow.on('closed', () => {
    quickSearchWindow = null;
  });

  screen.on('display-metrics-changed', () => {
    if (quickSearchWindow && !quickSearchWindow.isDestroyed() && quickSearchWindow.isVisible()) {
      positionOnActiveDisplay(quickSearchWindow);
    }
  });

  return quickSearchWindow;
}

export function getQuickSearchWindow(): BrowserWindow | null {
  return quickSearchWindow && !quickSearchWindow.isDestroyed()
    ? quickSearchWindow
    : null;
}

export function showQuickSearch(): void {
  const win = createQuickSearchWindow();
  lastShownAt = Date.now();
  currentWidth = BASE_WIDTH;
  positionOnActiveDisplay(win);
  if (win.isMinimized()) win.restore();
  win.setAlwaysOnTop(true, 'screen-saver');
  if (!win.isVisible()) {
    win.show();
  }
  win.moveTop();
  win.focus();
  win.webContents.focus();
  win.webContents.send('quick-search:focus');
}

export function hideQuickSearch(): void {
  if (blurCloseTimer) {
    clearTimeout(blurCloseTimer);
    blurCloseTimer = null;
  }
  const win = getQuickSearchWindow();
  if (win && win.isVisible()) {
    win.hide();
    win.webContents.send('quick-search:clear');
  }
}

export function toggleQuickSearch(): void {
  const win = getQuickSearchWindow();
  if (win && win.isVisible()) {
    hideQuickSearch();
  } else {
    showQuickSearch();
  }
}

export function destroyQuickSearchWindow(): void {
  hideQuickSearch();
  if (quickSearchWindow && !quickSearchWindow.isDestroyed()) {
    quickSearchWindow.destroy();
  }
  quickSearchWindow = null;
}


