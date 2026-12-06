const { app, BrowserWindow, dialog } = require('electron');
const { randomBytes } = require('node:crypto');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { networkInterfaces } = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow;
let isQuitting = false;
let allowQuit = false;
let shutdownServer;
let shutdownPromise;

function parseEnv(source) {
  return Object.fromEntries(source.split(/\r?\n/).flatMap((line) => {
    if (!line || line.trimStart().startsWith('#')) return [];
    const index = line.indexOf('=');
    return index < 0 ? [] : [[line.slice(0, index), line.slice(index + 1)]];
  }));
}

function preferredLanHost() {
  const addresses = Object.values(networkInterfaces()).flat().filter(Boolean);
  return addresses.find((address) => address.family === 'IPv4' && address.address.startsWith('192.168.50.'))?.address || '127.0.0.1';
}

function ensureConfig(envPath, templatePath) {
  if (!existsSync(envPath)) {
    const host = preferredLanHost();
    const template = readFileSync(templatePath, 'utf8')
      .replace(/^HOST=.*$/m, `HOST=${host}`)
      .replace(/^IOS_REMOTE_CONTROL_SERVER_URL=.*$/m, `IOS_REMOTE_CONTROL_SERVER_URL=http://${host}:8787`)
      .replace(/^CONTROL_TOKEN=.*$/m, `CONTROL_TOKEN=${randomBytes(32).toString('hex')}`);
    writeFileSync(envPath, template, { mode: 0o600 });
  }
  return parseEnv(readFileSync(envPath, 'utf8'));
}

async function waitForServer(url) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Server did not become ready at ${url}`);
}

async function createWindow() {
  const appRoot = app.getAppPath();
  const sourceRoot = app.isPackaged ? path.join(process.resourcesPath, 'iphone-midscene-remote') : path.resolve(__dirname, '..');
  const iconPath = path.join(sourceRoot, 'ios-driver', 'branding', 'icon-1024.png');
  const dataRoot = app.getPath('userData');
  const runtimeRoot = path.join(dataRoot, 'runtime');
  const envPath = app.isPackaged ? path.join(dataRoot, '.env') : path.join(sourceRoot, '.env');
  const templatePath = app.isPackaged ? path.join(sourceRoot, '.env.example') : path.join(sourceRoot, '.env.example');
  mkdirSync(runtimeRoot, { recursive: true });
  // Midscene creates its report directory relative to process.cwd(). A packaged
  // macOS app can start with `/` as its working directory, which would make it
  // try to create `/midscene_run` and fail with EACCES/ENOENT. Keep all runtime
  // output inside Electron's writable per-user data directory instead.
  process.chdir(runtimeRoot);
  const config = ensureConfig(envPath, templatePath);

  process.env.IPHONE_REMOTE_RESOURCE_ROOT = sourceRoot;
  process.env.IPHONE_REMOTE_RUNTIME_DIR = runtimeRoot;
  process.env.IPHONE_REMOTE_ENV_PATH = envPath;
  process.env.PATH = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    process.env.PATH || '',
  ].filter(Boolean).join(':');
  for (const [key, value] of Object.entries(config)) process.env[key] = value;

  const serverEntry = path.join(appRoot, 'server', 'dist', 'index.js');
  const serverModule = await import(pathToFileURL(serverEntry).href);
  shutdownServer = typeof serverModule.shutdown === 'function' ? serverModule.shutdown : undefined;

  const port = config.PORT || '8787';
  const configuredHost = config.HOST || '127.0.0.1';
  const browserHost = configuredHost === '0.0.0.0' || configuredHost === '::' ? '127.0.0.1' : configuredHost;
  const localUrl = `http://${browserHost}:${port}/?desktop=1`;
  await waitForServer(localUrl);

  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 880,
    minHeight: 620,
    title: 'iPhone Midscene Manager',
    icon: iconPath,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(iconPath);
  await mainWindow.loadURL(localUrl);
  await mainWindow.webContents.executeJavaScript(
    `localStorage.setItem('controlToken', ${JSON.stringify(config.CONTROL_TOKEN || '')}); location.reload();`,
  );
}

function stopManagedWda() {
  const sourceRoot = app.isPackaged ? path.join(process.resourcesPath, 'iphone-midscene-remote') : path.resolve(__dirname, '..');
  const script = path.join(sourceRoot, 'ios-driver', 'scripts', 'stop-wda.sh');
  spawnSync('/bin/zsh', [script], {
    env: {
      ...process.env,
      IPHONE_REMOTE_RUNTIME_DIR: path.join(app.getPath('userData'), 'runtime'),
      IPHONE_REMOTE_ENV_PATH: app.isPackaged ? path.join(app.getPath('userData'), '.env') : path.join(sourceRoot, '.env'),
    },
    timeout: 15_000,
  });
}

app.whenReady().then(createWindow).catch((error) => {
  dialog.showErrorBox('iPhone Midscene Manager', error instanceof Error ? error.stack || error.message : String(error));
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow().catch(console.error);
});

app.on('before-quit', (event) => {
  if (allowQuit) return;
  event.preventDefault();
  if (shutdownPromise) return;
  isQuitting = true;
  shutdownPromise = (async () => {
    // Stop the renderer first so it cannot submit new tasks while the local
    // website and device processes are being shut down.
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    if (shutdownServer) await shutdownServer().catch(() => undefined);
    stopManagedWda();
  })().finally(() => {
    allowQuit = true;
    app.quit();
  });
});
