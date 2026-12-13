import { app } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import nodeNet from 'node:net';
import path from 'node:path';
import { net } from 'electron';

const DEFAULT_PORT = 8000;

let activePort = DEFAULT_PORT;
let child: ChildProcess | null = null;
let startedByUs = false;
let starting = false;
let restartAttempts = 0;
let restartTimer: NodeJS.Timeout | null = null;
let allowRestart = true;
let portResolutionPromise: Promise<number> | null = null;

export function getBackendBaseUrl(): string {
  return `http://127.0.0.1:${activePort}`;
}

export async function resolveBackendBaseUrl(): Promise<string> {
  if (portResolutionPromise) {
    await portResolutionPromise;
  }
  return `http://127.0.0.1:${activePort}`;
}

function getHealthUrl(port = activePort): string {
  return `http://127.0.0.1:${port}/health`;
}

function isPortBindable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = nodeNet.createServer();
    server.unref();
    server.once('error', () => {
      resolve(false);
    });
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function pickAvailablePort(preferred = DEFAULT_PORT): Promise<number> {
  for (let p = preferred; p < preferred + 25; p++) {
    if (await isPortBindable(p)) return p;
  }
  return new Promise((resolve) => {
    const server = nodeNet.createServer();
    server.unref();
    server.once('error', () => resolve(preferred));
    server.once('listening', () => {
      const addr = server.address();
      const chosen = typeof addr === 'object' && addr ? addr.port : preferred;
      server.close(() => resolve(chosen));
    });
    server.listen(0, '127.0.0.1');
  });
}

function dataDir(): string {
  const dir = app.getPath('userData');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function backendLogPath(): string {
  return path.join(dataDir(), 'backend-launch.log');
}

function logLaunch(message: string): void {
  try {
    fs.appendFileSync(backendLogPath(), `[${new Date().toISOString()}] ${message}\n`);
  } catch {
    /* ignore */
  }
  console.info('[Recall]', message);
}

function walkParents(start: string, max = 6): string[] {
  const out: string[] = [];
  let cur = path.resolve(start);
  for (let i = 0; i < max; i++) {
    out.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

function pythonBackendCandidates(): { cmd: string; args: string[]; cwd: string }[] {
  const seeds = [
    process.cwd(),
    app.getAppPath(),
    path.dirname(app.getPath('exe')),
  ];
  const roots = new Set<string>();
  for (const seed of seeds) {
    for (const dir of walkParents(seed)) roots.add(dir);
  }

  const out: { cmd: string; args: string[]; cwd: string }[] = [];
  for (const root of roots) {
    const entry = path.join(root, 'backend_entry.py');
    if (!fs.existsSync(entry)) continue;

    const venvWin = path.join(root, '.venv', 'Scripts', 'python.exe');
    const venvWin2 = path.join(root, 'venv', 'Scripts', 'python.exe');
    const venvUnix = path.join(root, '.venv', 'bin', 'python');
    const venvUnix2 = path.join(root, 'venv', 'bin', 'python');

    if (fs.existsSync(venvWin)) {
      out.push({ cmd: venvWin, args: [entry], cwd: root });
    } else if (fs.existsSync(venvWin2)) {
      out.push({ cmd: venvWin2, args: [entry], cwd: root });
    } else if (fs.existsSync(venvUnix)) {
      out.push({ cmd: venvUnix, args: [entry], cwd: root });
    } else if (fs.existsSync(venvUnix2)) {
      out.push({ cmd: venvUnix2, args: [entry], cwd: root });
    } else {
      out.push({
        cmd: process.platform === 'win32' ? 'python.exe' : 'python3',
        args: [entry],
        cwd: root,
      });
    }
  }
  return out;
}

function backendExeCandidates(): { exe: string; cwd: string; args?: string[] }[] {
  const serverName = process.platform === 'win32' ? 'recall-server.exe' : 'recall-server';
  const resources = process.resourcesPath;
  const localResources = path.join(process.cwd(), 'resources', 'backend');
  const pairs = [
    { exe: path.join(resources, 'backend', 'recall-server', 'recall-cards.exe'), cwd: path.join(resources, 'backend', 'recall-server') },
    // Packaged onedir distribution
    {
      exe: path.join(resources, 'backend', 'recall-server', serverName),
      cwd: path.join(resources, 'backend', 'recall-server'),
    },
    ...(process.platform === 'win32' ? [{
      exe: path.join(resources, 'backend', 'recall-server', 'python.exe'),
      cwd: path.join(resources, 'backend', 'recall-server'),
      args: ['backend_entry.py'],
    }] : []),
    // Packaged single-file distribution
    {
      exe: path.join(resources, 'backend', 'recall-server.exe'),
      cwd: path.join(resources, 'backend'),
    },
    // Local development compiled directory
    {
      exe: path.join(localResources, 'recall-server', serverName),
      cwd: path.join(localResources, 'recall-server'),
    },
    // Local development standalone
    {
      exe: path.join(localResources, 'recall-server.exe'),
      cwd: localResources,
    },
  ];

  return pairs.filter((p) => fs.existsSync(p.exe));
}

export async function isBackendHealthy(timeoutMs = 600, port = activePort): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const request = net.request({ method: 'GET', url: getHealthUrl(port) });
      const timer = setTimeout(() => {
        try {
          request.abort();
        } catch {
          /* ignore */
        }
        resolve(false);
      }, timeoutMs);
      request.on('response', (response) => {
        clearTimeout(timer);
        response.resume();
        resolve(!!response.statusCode && response.statusCode < 400);
      });
      request.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
      request.end();
    } catch {
      resolve(false);
    }
  });
}

function scheduleRestart(reason: string): void {
  if (!allowRestart || !startedByUs) return;
  if (restartAttempts >= 8) {
    logLaunch(`Giving up restarting backend after failures (${reason})`);
    return;
  }
  if (restartTimer) return;
  const delay = Math.min(10_000, 800 + restartAttempts * 700);
  restartAttempts += 1;
  logLaunch(`Scheduling backend restart #${restartAttempts} in ${delay}ms (${reason})`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    void (async () => {
      if (await isBackendHealthy()) {
        restartAttempts = 0;
        return;
      }
      child = null;
      activePort = await pickAvailablePort(DEFAULT_PORT);
      spawnBackend(activePort);
    })();
  }, delay);
}

function findBundledTesseract(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, 'bin', 'tesseract', process.platform === 'win32' ? 'tesseract.exe' : 'tesseract'),
    path.join(process.cwd(), 'bin', 'tesseract', 'tesseract.exe'),
    path.join(process.cwd(), 'resources', 'bin', 'tesseract', 'tesseract.exe'),
  ];
  return candidates.find((c) => fs.existsSync(c));
}

// Only supervise the sidecar spawned by this app. A process can stay alive
// with a blocked event loop, in which case the normal exit handler never runs.
function supervise(proc: ChildProcess) {
  let misses = 0;
  let checking = false;
  const timer = setInterval(async () => {
    if (checking || child !== proc || !allowRestart) return;
    checking = true;
    const ok = await isBackendHealthy(2000);
    checking = false;
    if (child !== proc || !allowRestart) return;
    if (ok) { misses = 0; restartAttempts = 0; return; }
    if (++misses >= 3 && restartAttempts < 8) {
      logLaunch('Backend unresponsive for three health checks. Restarting.');
      proc.kill();
    }
  }, 12000);
  timer.unref();
  proc.once('exit', () => clearInterval(timer));
  proc.once('error', () => clearInterval(timer));
}

function spawnBackend(port = activePort): void {
  if (child) return;

  activePort = port;
  const tesseractPath = findBundledTesseract();
  const extraEnv: Record<string, string> = {
    RECALL_SETTINGS_PATH: path.join(dataDir(), 'settings.json'),
    RECALL_PARENT_PIPE: '1',
    RECALL_HOST: '127.0.0.1',
    RECALL_PORT: String(port),
    OPENBLAS_NUM_THREADS: '1',
  };
  if (tesseractPath) {
    extraEnv.TESSERACT_PATH = tesseractPath;
  }

  const packaged = backendExeCandidates()[0];
  if (packaged) {
    logLaunch(`Starting packaged backend on 127.0.0.1:${port}: ${packaged.exe}`);
    const outLog = fs.openSync(backendLogPath(), 'a');
    const proc = spawn(packaged.exe, packaged.args ?? [], {
      cwd: packaged.cwd,
      env: {
        ...process.env,
        ...extraEnv,
      },
      stdio: ['pipe', outLog, outLog],
      windowsHide: true,
      detached: false,
    });
    fs.closeSync(outLog);
    proc.on('error', (error) => {
      logLaunch(error.message);
      if (child === proc) child = null;
      scheduleRestart(error.message);
    });
    child = proc;
    supervise(proc);
    startedByUs = true;
    proc.on('exit', (code) => {
      logLaunch(`Backend exited with code ${code}`);
      if (child === proc) child = null;
      if (allowRestart) scheduleRestart(`exit ${code}`);
    });
    return;
  }

  const py = app.isPackaged ? undefined : pythonBackendCandidates()[0];
  if (py) {
    logLaunch(`Starting Python backend on 127.0.0.1:${port}: ${py.cmd} (${py.cwd})`);
    const outLog = fs.openSync(backendLogPath(), 'a');
    const proc = spawn(py.cmd, py.args, {
      cwd: py.cwd,
      env: {
        ...process.env,
        ...extraEnv,
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['pipe', outLog, outLog],
      windowsHide: true,
    });
    fs.closeSync(outLog);
    proc.on('error', (error) => {
      logLaunch(error.message);
      if (child === proc) child = null;
      scheduleRestart(error.message);
    });
    child = proc;
    supervise(proc);
    startedByUs = true;
    proc.on('exit', (code) => {
      logLaunch(`Python backend exited with code ${code}`);
      if (child === proc) child = null;
      if (allowRestart) scheduleRestart(`exit ${code}`);
    });
    return;
  }

  logLaunch('No backend executable or Python entrypoint found');
}

/** Non-blocking: start backend as part of normal app lifecycle. */
export function startBackendInBackground(): void {
  if (starting) return;
  starting = true;
  allowRestart = true;
  portResolutionPromise = (async () => {
    try {
      if (!app.isPackaged && await isBackendHealthy(200, DEFAULT_PORT)) {
        activePort = DEFAULT_PORT;
        startedByUs = false;
        restartAttempts = 0;
        logLaunch('Backend already healthy on 127.0.0.1:8000');
        return DEFAULT_PORT;
      }
      const port = await pickAvailablePort(DEFAULT_PORT);
      if (port !== DEFAULT_PORT) {
        logLaunch(`Port ${DEFAULT_PORT} is unavailable; using fallback port ${port}`);
      }
      spawnBackend(port);
      void waitForBackend(30000).then((ready) => {
        if (!ready) logLaunch('Backend readiness timed out');
      });
      return port;
    } finally {
      starting = false;
    }
  })();
}

export async function waitForBackend(maxMs = 8000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    if (await isBackendHealthy()) {
      restartAttempts = 0;
      return true;
    }
    await new Promise((r) => setTimeout(r, 350));
  }
  return false;
}

export function stopBackend(): void {
  allowRestart = false;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (!startedByUs || !child) return;
  try {
    child.stdin?.end();
  } catch {
    /* ignore */
  }
  child = null;
  startedByUs = false;
}

process.on('exit', () => stopBackend());
process.on('SIGINT', () => {
  stopBackend();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopBackend();
  process.exit(0);
});

