import dotenv from 'dotenv';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { execFile } from 'node:child_process';
import { describeWdaError, probeWda, wdaHttpJson } from './wdaTransport.js';
import { promisify } from 'node:util';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { agentFromWebDriverAgent, type IOSAgent } from '@midscene/ios';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, '../..');
const resourceRoot = process.env.IPHONE_REMOTE_RESOURCE_ROOT || projectRoot;
const runtimeRoot = process.env.IPHONE_REMOTE_RUNTIME_DIR || path.join(projectRoot, '.runtime');
const configuredEnvPath = process.env.IPHONE_REMOTE_ENV_PATH || path.join(projectRoot, '.env');
dotenv.config({ path: configuredEnvPath });

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);
const token = process.env.CONTROL_TOKEN || '';
const configuredWdaBaseUrl = (process.env.WDA_BASE_URL || 'http://127.0.0.1:8100').replace(/\/$/, '');
const configuredWdaMjpegUrl = process.env.WDA_MJPEG_URL || undefined;
const registrationTtlMs = 24 * 60 * 60 * 1000;
const pendingRegistrationTtlMs = 10 * 60 * 1000;
const maxRegisteredDevices = 3;
const remoteControlBundleId = process.env.IOS_REMOTE_CONTROL_BUNDLE_ID || 'com.jaysonzsj.IntegrationApp';
const configuredDeviceUdid = process.env.IOS_DEVICE_UDID?.trim() || '';
const defaultDevelopmentTeam = process.env.IOS_DEVELOPMENT_TEAM?.trim() || '6PBHU7AH66';
const startWdaScript = path.join(resourceRoot, 'ios-driver/scripts/start-wda.sh');
const stopWdaScript = path.join(resourceRoot, 'ios-driver/scripts/stop-wda.sh');
const installDriverScript = path.join(resourceRoot, 'ios-driver/scripts/install-ios-driver.sh');
const execFileAsync = promisify(execFile);
const envPath = configuredEnvPath;
const editableEnvKeys = [
  'HOST',
  'PORT',
  'CONTROL_TOKEN',
  'WDA_BASE_URL',
  'WDA_MJPEG_URL',
  'IOS_REMOTE_CONTROL_BUNDLE_ID',
  'IOS_REMOTE_CONTROL_SERVER_URL',
  'IOS_DEVICE_UDID',
  'IOS_DEVELOPMENT_TEAM',
  'IOS_WDA_BUNDLE_ID',
  'MIDSCENE_MODEL_BASE_URL',
  'MIDSCENE_MODEL_API_KEY',
  'MIDSCENE_MODEL_NAME',
  'MIDSCENE_MODEL_FAMILY',
] as const;
type EditableEnvKey = typeof editableEnvKeys[number];
const secretEnvKeys = new Set<EditableEnvKey>(['CONTROL_TOKEN', 'MIDSCENE_MODEL_API_KEY']);

if (!token || token === 'replace-with-a-long-random-token') {
  throw new Error('Set CONTROL_TOKEN in .env before starting the server.');
}
const registeredDevices = new Map<string, { udid: string; ip: string; registeredAt: number }>();
const pendingRegistrations = new Map<string, { udid: string; createdAt: number }>();
const deviceRegistryPath = path.join(runtimeRoot, 'device-registry.json');

await mkdir(runtimeRoot, { recursive: true });
try {
  const saved = JSON.parse(await readFile(deviceRegistryPath, 'utf8')) as { devices?: unknown };
  if (Array.isArray(saved.devices)) {
    for (const item of saved.devices.slice(0, maxRegisteredDevices)) {
      if (!item || typeof item !== 'object') continue;
      const device = item as Record<string, unknown>;
      if (typeof device.udid !== 'string' || typeof device.ip !== 'string' || typeof device.registeredAt !== 'number') continue;
      if (Date.now() - device.registeredAt >= registrationTtlMs) continue;
      registeredDevices.set(device.udid, { udid: device.udid, ip: device.ip, registeredAt: device.registeredAt });
    }
  }
} catch {}

async function persistDeviceRegistry() {
  const temporaryPath = `${deviceRegistryPath}.tmp-${process.pid}`;
  const data = JSON.stringify({ devices: [...registeredDevices.values()] }, null, 2);
  await writeFile(temporaryPath, `${data}\n`, { mode: 0o600 });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, deviceRegistryPath);
}

function removeExpiredRegistrations() {
  const now = Date.now();
  for (const [udid, device] of registeredDevices) {
    if (now - device.registeredAt >= registrationTtlMs) {
      registeredDevices.delete(udid);
    }
  }
}

function removeExpiredPendingRegistrations() {
  const now = Date.now();
  for (const [code, pending] of pendingRegistrations) {
    if (now - pending.createdAt >= pendingRegistrationTtlMs) pendingRegistrations.delete(code);
  }
}

function requestIpv4(req: express.Request) {
  return (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
}

function isRegistrationLanIp(ip: string) {
  const match = ip.match(/^192\.168\.50\.(\d{1,3})$/);
  const lastOctet = match ? Number(match[1]) : -1;
  return Boolean(match && lastOctet >= 1 && lastOctet <= 254 && ip !== host);
}

function newPairingCode() {
  let code = '';
  do code = String(randomInt(100000, 1000000));
  while (pendingRegistrations.has(code));
  return code;
}

async function usbDeviceUdids() {
  return execFileAsync('idevice_id', ['-l'], { timeout: 3000 })
    .then(({ stdout }) => stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    .catch(() => [] as string[]);
}

async function isPairedDeviceAvailable(udid: string) {
  return execFileAsync('xcrun', ['devicectl', 'list', 'devices'], { timeout: 5000 })
    .then(({ stdout }) => stdout.split(/\r?\n/).some((line) => line.includes(udid) && /available|connected/.test(line)))
    .catch(() => false);
}

type RunState = {
  id: string | null;
  status: 'idle' | 'running' | 'stopping' | 'done' | 'error';
  prompt: string;
  message: string;
  startedAt: string | null;
  finishedAt: string | null;
  events: RunEvent[];
};

type RunEvent = {
  sequence: number;
  phase: string;
  message: string;
  timestamp: string;
};

type DeviceRuntime = {
  state: RunState;
  activeAgent: IOSAgent | null;
  wdaControl: { status: 'idle' | 'starting' | 'stopping' | 'error'; message: string };
  wdaCheck: { address: string | null; error: string | null; elapsedMs: number };
  readyWdaBaseUrl: string | null;
  wdaStartGeneration: number;
  wdaStartInFlight: boolean;
  deviceCache: { checkedAt: number; online: boolean; mode: 'usb' | 'wifi'; udid: string };
};

function newRunState(): RunState {
  return { id: null, status: 'idle', prompt: '', message: '', startedAt: null, finishedAt: null, events: [] };
}

const deviceRuntimes = new Map<string, DeviceRuntime>();

function runtimeFor(udid: string) {
  let runtime = deviceRuntimes.get(udid);
  if (!runtime) {
    runtime = {
      state: newRunState(),
      activeAgent: null,
      wdaControl: { status: 'idle', message: '' },
      wdaCheck: { address: null, error: null, elapsedMs: 0 },
      readyWdaBaseUrl: null,
      wdaStartGeneration: 0,
      wdaStartInFlight: false,
      deviceCache: { checkedAt: 0, online: false, mode: 'wifi', udid },
    };
    deviceRuntimes.set(udid, runtime);
  }
  return runtime;
}

function deviceRuntimeRoot(udid: string) {
  return path.join(runtimeRoot, 'devices', udid);
}

const driverInstall = {
  status: 'idle' as 'idle' | 'installing' | 'done' | 'error',
  udid: '',
  message: '',
};

async function getDeviceStatus(udid: string, force = false) {
  const runtime = runtimeFor(udid);
  const now = Date.now();
  if (!force && now - runtime.deviceCache.checkedAt < 1500) {
    return { udid, online: runtime.deviceCache.online, mode: runtime.deviceCache.mode };
  }

  const wiredUdids = await usbDeviceUdids();
  if (wiredUdids.includes(udid)) {
    runtime.deviceCache = { checkedAt: now, online: true, mode: 'usb', udid };
    return { udid, online: true, mode: 'usb' as const };
  }

  const registration = registeredDevices.get(udid) || null;
  const online = Boolean(registration && await isPairedDeviceAvailable(udid));
  runtime.deviceCache = { checkedAt: now, online, mode: 'wifi', udid };
  return { udid, online, mode: 'wifi' as const };
}

async function isWdaReady(udid: string) {
  const runtime = runtimeFor(udid);
  const start = Date.now();
  const device = await getDeviceStatus(udid);
  const registration = registeredDevices.get(udid) || null;
  const base = device.mode === 'wifi'
    ? (registration ? `http://${registration.ip}:8100` : null)
    : `http://127.0.0.1:${18100 + [...registeredDevices.keys()].indexOf(udid)}`;
  let error: string | null = null;
  if (base) {
    try {
      await probeWda(base);
    } catch (cause) {
      error = describeWdaError(cause);
    }
  } else {
    error = '当前 iPhone 未登记 IPv4 地址';
  }
  const previous = runtime.wdaCheck;
  runtime.wdaCheck = { address: base, error, elapsedMs: Date.now() - start };
  if (error && (previous.error !== error || previous.address !== base)) {
    console.warn(`[WDA ${udid}]`, base ?? 'unregistered', error, `${runtime.wdaCheck.elapsedMs}ms`);
  }
  runtime.readyWdaBaseUrl = error ? null : base;
  return Boolean(runtime.readyWdaBaseUrl);
}

async function readEnvSettings() {
  const source = await readFile(envPath, 'utf8').catch(() => '');
  const parsed = dotenv.parse(source);
  const values = Object.fromEntries(editableEnvKeys
    .filter((key) => !secretEnvKeys.has(key))
    .map((key) => [key, parsed[key] || (key === 'IOS_DEVELOPMENT_TEAM' ? defaultDevelopmentTeam : '')]));
  return {
    values,
    secrets: {
      CONTROL_TOKEN: Boolean(parsed.CONTROL_TOKEN),
      MIDSCENE_MODEL_API_KEY: Boolean(parsed.MIDSCENE_MODEL_API_KEY),
    },
  };
}

async function updateEnvSettings(updates: Partial<Record<EditableEnvKey, string>>) {
  const original = await readFile(envPath, 'utf8').catch(() => '');
  const lines = original ? original.split(/\r?\n/) : [];
  for (const key of editableEnvKeys) {
    if (!(key in updates)) continue;
    const value = updates[key];
    if (typeof value !== 'string' || value.includes('\n') || value.includes('\r')) {
      throw new Error(`${key} contains an invalid value`);
    }
    if (secretEnvKeys.has(key) && value === '') continue;
    const index = lines.findIndex((line) => line.startsWith(`${key}=`));
    const nextLine = `${key}=${value}`;
    if (index >= 0) lines[index] = nextLine;
    else lines.push(nextLine);
  }
  const temporaryPath = `${envPath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, `${lines.join('\n').replace(/\n+$/, '')}\n`, { mode: 0o600 });
  await chmod(temporaryPath, 0o600);
  await rename(temporaryPath, envPath);
}

function progressMessage(phase: string, data: Record<string, unknown>) {
  const text = [data.log, data.thought, data.output]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim();
  const action = data.action && typeof data.action === 'object'
    ? data.action as Record<string, unknown>
    : undefined;
  const actionName = typeof action?.name === 'string' ? action.name : '';
  const actionTarget = typeof action?.target === 'string' ? action.target : '';
  const actionText = [actionName, actionTarget].filter(Boolean).join(' · ');
  const error = typeof data.error === 'string' ? data.error : '';

  if (text) return text;
  if (phase === 'action_running' && actionText) return `正在执行：${actionText}`;
  if (phase === 'action_done' && actionText) return `已完成：${actionText}`;
  if (phase === 'action_failed') return error || `操作失败：${actionText || '未知操作'}`;
  if (phase === 'plan_thinking') return '正在观察界面并规划下一步';
  if (phase === 'plan_planned') return '已生成下一步操作';
  if (phase === 'complete') return 'Midscene 已完成任务';
  if (phase === 'failed') return error || 'Midscene 执行失败';
  if (phase === 'start') return 'Midscene 已开始执行';
  return '';
}

function appendEvent(runtime: DeviceRuntime, sequence: number, phase: string, message: string) {
  if (!message || runtime.state.events.some((event) => event.sequence === sequence && event.phase === phase)) return;
  runtime.state.events.push({ sequence, phase, message, timestamp: new Date().toISOString() });
  if (runtime.state.events.length > 100) runtime.state.events.splice(0, runtime.state.events.length - 100);
  runtime.state.message = message;
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireToken(req: express.Request, res: express.Response, next: express.NextFunction) {
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '');
  const supplied = bearer || String(req.query.token || '');
  if (!safeEqual(supplied, token)) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  next();
}

async function runTask(udid: string, id: string, prompt: string) {
  const runtime = runtimeFor(udid);
  let removeProgressListener: (() => void) | undefined;
  try {
    if (!await isWdaReady(udid) || !runtime.readyWdaBaseUrl) throw new Error(runtime.wdaCheck.error ?? 'WDA 未就绪');
    const wdaBaseUrl = runtime.readyWdaBaseUrl;
    const wdaMjpegUrl = (await getDeviceStatus(udid)).mode === 'wifi' ? undefined : configuredWdaMjpegUrl;
    runtime.activeAgent = await agentFromWebDriverAgent({
      wdaBaseUrl,
      ...(wdaMjpegUrl ? { wdaMjpegUrl } : {}),
      inputStrategy: 'bulk',
      autoDismissKeyboard: true,
      appNameMapping: {
        'iOS Remote Control': remoteControlBundleId,
      },
      aiContexts: {
        aiAct: [
          'The iPhone UI may be Simplified Chinese.',
          'Prefer accessibility elements and exact visible labels.',
          'Never repeat the same swipe more than twice.',
          'Do not send, delete, purchase, pay, or publish unless the user task explicitly requests it.',
          'Stop when the requested outcome is visibly complete.',
        ].join(' '),
      },
    });

    removeProgressListener = runtime.activeAgent.addProgressListener((event) => {
      if (runtime.state.id !== id || event.scope !== 'aiAct') return;
      const data = event.data && typeof event.data === 'object'
        ? event.data as Record<string, unknown>
        : {};
      appendEvent(runtime, event.sequence, event.phase, progressMessage(event.phase, data));
    });

    await runtime.activeAgent.aiAct(prompt, { deepThink: true, deepLocate: true });
    if (runtime.state.id === id) {
      runtime.state.status = 'done';
      runtime.state.message = '任务已完成';
    }
  } catch (error) {
    if (runtime.state.id === id) {
      runtime.state.status = 'error';
      runtime.state.message = error instanceof Error ? error.message : String(error);
    }
  } finally {
    removeProgressListener?.();
    runtime.state.finishedAt = new Date().toISOString();
    const agent = runtime.activeAgent;
    runtime.activeAgent = null;
    if (agent) await agent.destroy().catch(() => undefined);
  }
}

const app = express();
app.use(express.json({ limit: '64kb' }));

const publicDir = path.resolve(currentDir, '../public');
app.use(express.static(publicDir));
app.use('/api', requireToken);

function requestedRegisteredUdid(req: express.Request) {
  const value = typeof req.body?.udid === 'string' ? req.body.udid : typeof req.query.udid === 'string' ? req.query.udid : '';
  const udid = value.trim();
  return udid && registeredDevices.has(udid) ? udid : null;
}

async function deviceStatusPayload(udid: string) {
  const runtime = runtimeFor(udid);
  const registration = registeredDevices.get(udid) || null;
  const [device, wdaReady] = await Promise.all([getDeviceStatus(udid), isWdaReady(udid)]);
  if (wdaReady && (runtime.wdaControl.status === 'starting' || runtime.wdaControl.status === 'error')) {
    runtime.wdaControl.status = 'idle';
    runtime.wdaControl.message = 'WDA 启动成功';
  }
  return {
    device,
    connection: { mode: device.mode, wifiIp: registration?.ip || null, registered: Boolean(registration) },
    wda: wdaReady ? 'ready' : 'offline',
    wdaControl: runtime.wdaControl,
    wdaCheck: runtime.wdaCheck,
    run: runtime.state,
  };
}

app.get('/api/devices/usb', async (_req, res) => {
  const devices = await usbDeviceUdids();
  res.json({ devices });
});

app.get('/api/devices', async (_req, res) => {
  removeExpiredRegistrations();
  const wiredUdids = await usbDeviceUdids();
  const allUdids = [...new Set([...registeredDevices.keys(), ...wiredUdids, ...(configuredDeviceUdid ? [configuredDeviceUdid] : [])])];
  const devices = await Promise.all(allUdids.map(async (udid) => {
    const registration = registeredDevices.get(udid) || null;
    const usb = wiredUdids.includes(udid);
    const paired = usb || await isPairedDeviceAvailable(udid);
    return {
      udid,
      usb,
      paired,
      registered: Boolean(registration),
      wifiIp: registration?.ip || null,
      registeredAt: registration ? new Date(registration.registeredAt).toISOString() : null,
      online: usb || Boolean(registration && paired),
      mode: usb ? 'usb' : registration && paired ? 'wifi' : 'offline',
    };
  }));
  res.json({ devices, registeredCount: registeredDevices.size, maxRegisteredDevices });
});

app.delete('/api/device/:udid', async (req, res) => {
  const udid = String(req.params.udid || '').trim();
  if (!registeredDevices.has(udid)) return res.status(404).json({ error: '设备未注册' });
  const runtime = runtimeFor(udid);
  if (runtime.state.status === 'running' || runtime.activeAgent || await isWdaReady(udid)) {
    return res.status(409).json({ error: '请先停止此设备任务并关闭 WDA，再移除设备' });
  }
  registeredDevices.delete(udid);
  deviceRuntimes.delete(udid);
  await persistDeviceRegistry();
  res.json({ removed: true, udid });
});

app.post('/api/device/install-driver', async (req, res) => {
  const udid = typeof req.body?.udid === 'string' ? req.body.udid.trim() : '';
  const wiredUdids = await usbDeviceUdids();
  if (!wiredUdids.includes(udid)) return res.status(409).json({ error: '安装驱动时设备必须通过 USB 连接并保持解锁' });
  if (driverInstall.status === 'installing') return res.status(409).json({ error: '已有驱动安装任务正在运行', driverInstall });
  const runtime = runtimeFor(udid);
  if (runtime.state.status === 'running' || runtime.state.status === 'stopping' || runtime.activeAgent) {
    return res.status(409).json({ error: '请先停止此设备的 Midscene 任务' });
  }
  if (runtime.wdaControl.status === 'starting' || runtime.wdaControl.status === 'stopping' || await isWdaReady(udid)) {
    return res.status(409).json({ error: '请先关闭此设备的 WDA，再安装驱动' });
  }

  driverInstall.status = 'installing';
  driverInstall.udid = udid;
  driverInstall.message = '正在构建并安装 iOS Remote Control 与 WDA Runner';
  void execFileAsync('/bin/zsh', [installDriverScript], {
    cwd: runtimeRoot,
    env: { ...process.env, IOS_DEVICE_UDID: udid },
    timeout: 10 * 60_000,
    maxBuffer: 16 * 1024 * 1024,
  }).then(({ stdout }) => {
    runtime.deviceCache.checkedAt = 0;
    driverInstall.status = 'done';
    driverInstall.message = stdout.trim().split(/\r?\n/).slice(-1)[0] || '驱动安装完成，WDA 已启动';
  }).catch((error: unknown) => {
    driverInstall.status = 'error';
    driverInstall.message = error instanceof Error ? error.message : String(error);
  });
  res.status(202).json({ started: true, driverInstall });
});

app.post('/api/device/register', async (req, res) => {
  const udid = typeof req.body?.udid === 'string' ? req.body.udid.trim() : '';
  if (!/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{8}-[0-9a-fA-F]{16})$/.test(udid)) {
    return res.status(400).json({ error: 'UDID 格式无效' });
  }

  if (!await isPairedDeviceAvailable(udid)) {
    return res.status(409).json({ error: '该 UDID 未在 Xcode 设备列表中配对或当前不可用' });
  }

  removeExpiredPendingRegistrations();
  for (const [code, pending] of pendingRegistrations) {
    if (pending.udid === udid) pendingRegistrations.delete(code);
  }
  const code = newPairingCode();
  pendingRegistrations.set(code, { udid, createdAt: Date.now() });
  return res.status(202).json({
    pending: true,
    udid,
    pairingCode: code,
    expiresInSeconds: pendingRegistrationTtlMs / 1000,
    message: '设备验证通过，请在对应 iPhone 上输入一次性配对码',
  });
});

app.get('/api/device/registration/context', (req, res) => {
  removeExpiredPendingRegistrations();
  const sourceIp = requestIpv4(req);
  const canConfirm = isRegistrationLanIp(sourceIp);
  res.json({
    canConfirm,
    sourceIp: canConfirm ? sourceIp : null,
    pendingCount: pendingRegistrations.size,
    pending: canConfirm ? [] : [...pendingRegistrations.entries()].map(([pairingCode, item]) => ({
      pairingCode,
      udid: item.udid,
      createdAt: new Date(item.createdAt).toISOString(),
    })),
  });
});

app.post('/api/device/registration/confirm', async (req, res) => {
  removeExpiredPendingRegistrations();
  const pairingCode = typeof req.body?.pairingCode === 'string' ? req.body.pairingCode.trim() : '';
  const pending = pendingRegistrations.get(pairingCode);
  if (!/^\d{6}$/.test(pairingCode) || !pending) {
    return res.status(404).json({ error: '配对码无效或已过期，请在 Mac 上重新验证设备' });
  }
  const ip = requestIpv4(req);
  if (!isRegistrationLanIp(ip)) {
    return res.status(400).json({ error: '第二阶段必须在 192.168.50.0/24 内的 iPhone 上确认' });
  }
  if (!await isPairedDeviceAvailable(pending.udid)) {
    return res.status(409).json({ error: '该 UDID 未在 Xcode 设备列表中配对或当前不可用' });
  }

  removeExpiredRegistrations();
  if (!registeredDevices.has(pending.udid) && registeredDevices.size >= maxRegisteredDevices) {
    return res.status(409).json({ error: `最多注册 ${maxRegisteredDevices} 台设备，请先移除旧设备` });
  }
  const udid = pending.udid;
  registeredDevices.set(udid, { udid, ip, registeredAt: Date.now() });
  pendingRegistrations.delete(pairingCode);
  await persistDeviceRegistry();
  const runtime = runtimeFor(udid);
  runtime.deviceCache.checkedAt = 0;
  runtime.readyWdaBaseUrl = null;
  res.json({ registered: true, udid, ip, expiresInSeconds: registrationTtlMs / 1000 });
});

app.get('/api/status', async (req, res) => {
  const udid = requestedRegisteredUdid(req);
  if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
  res.json({ server: 'ok', ...(await deviceStatusPayload(udid)), driverInstall });
});

app.get('/api/status/all', async (_req, res) => {
  removeExpiredRegistrations();
  const devices = await Promise.all([...registeredDevices.keys()].map(async (udid) => ({ udid, ...(await deviceStatusPayload(udid)) })));
  res.json({ server: 'ok', devices, registeredCount: devices.length, maxRegisteredDevices, driverInstall });
});

app.get('/api/settings', async (_req, res) => {
  res.json(await readEnvSettings());
});

app.put('/api/settings', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
  const updates: Partial<Record<EditableEnvKey, string>> = {};
  for (const key of editableEnvKeys) {
    if (key in body && typeof body[key] === 'string') updates[key] = body[key];
  }
  try {
    await updateEnvSettings(updates);
    res.json({ saved: true, restartRequired: true });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/api/wda/start', async (req, res) => {
  const udid = requestedRegisteredUdid(req);
  if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
  const runtime = runtimeFor(udid);
  if (runtime.wdaStartInFlight || runtime.wdaControl.status === 'starting' || runtime.wdaControl.status === 'stopping') {
    return res.status(409).json({ error: 'WDA state is changing', wdaControl: runtime.wdaControl });
  }

  const device = await getDeviceStatus(udid, true);
  if (!device.online) {
    const error = device.mode === 'wifi'
      ? 'iPhone 无线设备不可用，请先在注册页面提交 UDID，并确认 Xcode 无线配对可用'
      : 'iPhone 不在线，请连接数据线并解锁手机';
    return res.status(409).json({ error, device });
  }
  if (await isWdaReady(udid)) {
    return res.json({ started: false, message: 'WDA 已经在运行' });
  }

  const generation = ++runtime.wdaStartGeneration;
  runtime.wdaStartInFlight = true;
  runtime.wdaControl.status = 'starting';
  runtime.wdaControl.message = '正在启动 WDA，请保持 iPhone 解锁';
  const perDeviceRuntimeRoot = deviceRuntimeRoot(udid);
  await mkdir(perDeviceRuntimeRoot, { recursive: true });
  const registration = registeredDevices.get(udid) || null;
  const localPort = 18100 + [...registeredDevices.keys()].indexOf(udid);
  void execFileAsync('/bin/zsh', [startWdaScript], {
    cwd: perDeviceRuntimeRoot,
    env: {
      ...process.env,
      IPHONE_REMOTE_RUNTIME_DIR: perDeviceRuntimeRoot,
      IOS_DEVICE_UDID: device.udid,
      IOS_DEVICE_CONNECTION: device.mode,
      IOS_DEVICE_WIFI_IP: device.mode === 'wifi' ? registration?.ip || '' : '',
      IOS_WDA_LOCAL_PORT: String(localPort),
    },
    timeout: 205_000,
    maxBuffer: 8 * 1024 * 1024,
  }).then(
    () => ({ scriptSucceeded: true, locked: false }),
    (error: { stderr?: string; message?: string }) => ({
      scriptSucceeded: false,
      locked: /Unlock .* to Continue/i.test(`${error.stderr ?? ''} ${error.message ?? ''}`),
    }),
  ).then(async ({ scriptSucceeded, locked }) => {
    if (generation !== runtime.wdaStartGeneration) return;
    const ready = await isWdaReady(udid);
    if (generation !== runtime.wdaStartGeneration) return;
    if (ready) {
      runtime.wdaControl.status = 'idle';
      runtime.wdaControl.message = 'WDA 已就绪';
      return;
    }
    runtime.wdaControl.status = 'error';
    runtime.wdaControl.message = locked
      ? 'Xcode 要求解锁 iPhone，请保持亮屏后再试'
      : `${scriptSucceeded ? '启动脚本已返回，但 Manager 无法连接 WDA' : '尚未确认 WDA 已启动'}：${runtime.wdaCheck.error ?? '未知错误'}。未自动停止 WDA。`;
  }).catch((error: unknown) => {
    if (generation !== runtime.wdaStartGeneration) return;
    runtime.wdaControl.status = 'error';
    runtime.wdaControl.message = `检查 WDA 失败：${describeWdaError(error)}。未自动停止 WDA。`;
  }).finally(() => { runtime.wdaStartInFlight = false; });
  res.status(202).json({ started: true, udid, wdaControl: runtime.wdaControl });
});

app.post('/api/wda/stop', async (req, res) => {
  const udid = requestedRegisteredUdid(req);
  if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
  const runtime = runtimeFor(udid);
  if (runtime.wdaControl.status === 'stopping') {
    return res.status(409).json({ error: 'WDA 正在关闭', wdaControl: runtime.wdaControl });
  }
  ++runtime.wdaStartGeneration;
  runtime.wdaControl.status = 'stopping';
  runtime.wdaControl.message = '正在关闭 WDA';
  try {
    if (runtime.activeAgent) {
      await runtime.activeAgent.destroy().catch(() => undefined);
      runtime.activeAgent = null;
      runtime.state.status = 'error';
      runtime.state.message = 'WDA 已由用户关闭';
      runtime.state.finishedAt = new Date().toISOString();
    }
    const perDeviceRuntimeRoot = deviceRuntimeRoot(udid);
    await execFileAsync('/bin/zsh', [stopWdaScript], {
      cwd: perDeviceRuntimeRoot,
      env: { ...process.env, IPHONE_REMOTE_RUNTIME_DIR: perDeviceRuntimeRoot, IOS_DEVICE_UDID: udid },
      timeout: 15_000,
    });
    runtime.readyWdaBaseUrl = null;
    runtime.wdaControl.status = 'idle';
    runtime.wdaControl.message = 'WDA 已关闭';
    res.json({ stopped: true, udid, wdaControl: runtime.wdaControl });
  } catch (error) {
    runtime.wdaControl.status = 'error';
    runtime.wdaControl.message = error instanceof Error ? error.message : String(error);
    res.status(500).json({ stopped: false, udid, wdaControl: runtime.wdaControl });
  }
});

app.get('/api/screenshot', async (req, res) => {
  try {
    const udid = requestedRegisteredUdid(req);
    if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
    const runtime = runtimeFor(udid);
    if (!await isWdaReady(udid) || !runtime.readyWdaBaseUrl) throw new Error(runtime.wdaCheck.error ?? 'WDA 未就绪');
    const body = await wdaHttpJson(runtime.readyWdaBaseUrl, '/screenshot', 6000) as { value?: string };
    if (!body.value) throw new Error('WDA returned no screenshot');
    res.type('png').send(Buffer.from(body.value, 'base64'));
  } catch (error) {
    res.status(503).json({ error: String(error) });
  }
});

app.post('/api/tasks', async (req, res) => {
  const udid = requestedRegisteredUdid(req);
  if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
  const runtime = runtimeFor(udid);
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });
  if (!await isWdaReady(udid)) return res.status(409).json({ error: '请先启动此设备的 WDA' });
  if (runtime.state.status === 'running' || runtime.state.status === 'stopping') {
    return res.status(409).json({ error: '此设备已有任务正在运行', run: runtime.state });
  }

  const id = randomUUID();
  Object.assign(runtime.state, {
    id,
    status: 'running',
    prompt,
    message: '正在连接 Midscene 与 WDA',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    events: [],
  });
  void runTask(udid, id, prompt);
  res.status(202).json({ id, udid, run: runtime.state });
});

app.post('/api/stop', async (req, res) => {
  const udid = requestedRegisteredUdid(req);
  if (!udid) return res.status(404).json({ error: '请选择已注册设备' });
  const runtime = runtimeFor(udid);
  if (!runtime.activeAgent) return res.json({ stopped: false, udid, run: runtime.state });
  runtime.state.status = 'stopping';
  runtime.state.message = '正在停止';
  await runtime.activeAgent.destroy().catch(() => undefined);
  runtime.activeAgent = null;
  runtime.state.status = 'error';
  runtime.state.message = '已由用户停止';
  runtime.state.finishedAt = new Date().toISOString();
  res.json({ stopped: true, udid, run: runtime.state });
});

const httpServer = app.listen(port, host, () => {
  console.log(`iPhone Remote: http://${host}:${port}`);
  console.log('WDA: USB preferred; registered Wi-Fi fallback');
});

export async function shutdown() {
  await Promise.all([...deviceRuntimes.entries()].map(async ([udid, runtime]) => {
    if (runtime.activeAgent) {
      await runtime.activeAgent.destroy().catch(() => undefined);
      runtime.activeAgent = null;
    }
    const perDeviceRuntimeRoot = deviceRuntimeRoot(udid);
    await execFileAsync('/bin/zsh', [stopWdaScript], {
      cwd: perDeviceRuntimeRoot,
      env: { ...process.env, IPHONE_REMOTE_RUNTIME_DIR: perDeviceRuntimeRoot, IOS_DEVICE_UDID: udid },
      timeout: 15_000,
    }).catch(() => undefined);
  }));
  await new Promise<void>((resolve) => {
    httpServer.close(() => resolve());
    setTimeout(resolve, 5000).unref();
  });
}
