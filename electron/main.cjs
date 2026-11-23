const { app, BrowserWindow, net, protocol, shell, Notification, safeStorage } = require('electron');
const { fork } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { pathToFileURL } = require('node:url');

const APP_SCHEME = 'myyoutube';
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

app.setName('MyYoutubeRecord');

const appRoot = path.resolve(__dirname, '..');
const isDevelopment = !app.isPackaged;
if (isDevelopment) {
  // Keep development isolated from the installed app's single-instance lock and Chromium cache.
  const developmentUserDataPath = process.env.APP_CONFIG_DIR || path.join(app.getPath('appData'), 'MyYoutubeRecord-dev');
  app.setPath('userData', developmentUserDataPath);
  app.setPath('sessionData', path.join(developmentUserDataPath, 'session-data'));
}
let backendPort;
let backendProcess;
let shuttingDown = false;

function scheduleWeeklyReminder() {
  const markerPath = path.join(app.getPath('userData'), 'last-review-reminder.txt');
  const check = () => {
    const now = new Date();
    if (now.getDay() !== 1 || now.getHours() < 9) return;
    const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    try {
      try {
        if (fs.readFileSync(markerPath, 'utf8').trim() === day) return;
      } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error;
      }
      fs.writeFileSync(markerPath, day, 'utf8');
    } catch (error) {
      console.error('Could not save the weekly review reminder state:', error);
      return;
    }
    if (Notification.isSupported()) {
      new Notification({ title: 'MyYoutubeRecord', body: 'Monday reminder: review your YouTube channel data.' }).show();
    }
  };
  check();
  setInterval(check, 60_000).unref();
}

const hasSingleInstance = app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  console.error(`[startup] Another MyYoutubeRecord instance already owns the user-data profile: ${app.getPath('userData')}`);
  app.quit();
} else {
  console.info(`[startup] Single-instance lock acquired; user data: ${app.getPath('userData')}`);
}

function startBackend() {
  const userDataPath = process.env.APP_CONFIG_DIR || app.getPath('userData');
  console.info(`[startup] Preparing backend and secure token storage in ${userDataPath}`);
  fs.mkdirSync(userDataPath, { recursive: true });
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure local storage is unavailable on this computer.');
  console.info('[startup] Electron safeStorage is available.');
  const keyPath = path.join(userDataPath, 'instagram-token-key.enc');
  let encryptionKey;
  try {
    encryptionKey = safeStorage.decryptString(fs.readFileSync(keyPath));
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw new Error('The saved Instagram encryption key could not be opened.');
    encryptionKey = randomBytes(32).toString('base64');
    const encryptedKey = safeStorage.encryptString(encryptionKey);
    const temporaryKeyPath = `${keyPath}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(temporaryKeyPath, encryptedKey, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporaryKeyPath, keyPath);
  }

  const backendPath = app.isPackaged
    ? path.join(process.resourcesPath, 'backend', 'server.cjs')
    : require.resolve('tsx/cli');
  const backendArgs = app.isPackaged ? [] : [path.join(appRoot, 'server/index.ts')];
  console.info(`[startup] Starting backend process: ${backendPath}`);

  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      HOST: '127.0.0.1',
      NODE_ENV: app.isPackaged ? 'production' : 'development',
      PORT: app.isPackaged ? '0' : '3001',
      APP_CONFIG_DIR: userDataPath,
      CLIENT_DIST_DIR: path.join(process.resourcesPath, 'dist'),
      DOTENV_CONFIG_PATH: app.isPackaged ? path.join(userDataPath, '.env') : path.join(appRoot, '.env'),
      INSTAGRAM_TOKEN_ENCRYPTION_KEY: encryptionKey,
    };
    backendProcess = fork(backendPath, backendArgs, {
      cwd: userDataPath,
      env,
      execPath: process.execPath,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    let settled = false;
    const timeout = setTimeout(() => finish(new Error('The local API server did not start within 20 seconds.')), 20_000);
    const finish = (error, port) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve(port);
    };

    backendProcess.stdout.on('data', (chunk) => console.log(`[backend] ${chunk.toString().trimEnd()}`));
    backendProcess.stderr.on('data', (chunk) => console.error(`[backend] ${chunk.toString().trimEnd()}`));
    backendProcess.on('message', (message) => {
      if (message && message.type === 'server-ready' && Number.isInteger(message.port)) {
        console.info(`[startup] Backend API is listening on http://127.0.0.1:${message.port}`);
        if (message.instagramCallbackConfigured && message.instagramCallbackReady) console.info(`[startup] Instagram OAuth callback is listening on localhost:${message.instagramCallbackPort || 41837}.`);
        else if (message.instagramCallbackConfigured) console.error(`[startup] Instagram callback did not bind to localhost:${message.instagramCallbackPort || 41837}; check whether the port is already in use.`);
        else console.info('[startup] Instagram OAuth callback is disabled until INSTAGRAM_APP_ID and INSTAGRAM_APP_SECRET are configured.');
        finish(null, message.port);
      }
    });
    backendProcess.once('error', (error) => finish(error));
    backendProcess.once('exit', (code) => {
      console.error(`[startup] Backend process exited with code ${code}; shutdown requested: ${shuttingDown}.`);
      if (!shuttingDown) finish(new Error(`The local API server exited during startup (code ${code}). See [backend] log lines above for the cause.`));
      if (!shuttingDown && app.isReady()) app.quit();
    });
  });
}

function registerAppProtocol() {
  const frontendDir = app.isPackaged
    ? path.join(app.getAppPath(), 'dist')
    : path.join(appRoot, 'dist');

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response('Not found', { status: 404 });

    if (url.pathname.startsWith('/api/')) {
      if (!backendPort || !['GET', 'HEAD', 'POST'].includes(request.method)) {
        return new Response('Not found', { status: 404 });
      }
      try {
        const headers = {};
        const contentType = request.headers.get('content-type');
        if (contentType) headers['content-type'] = contentType;
        const body = request.method === 'POST' ? Buffer.from(await request.arrayBuffer()) : undefined;
        return await fetch(`http://127.0.0.1:${backendPort}${url.pathname}${url.search}`, {
          method: request.method,
          headers,
          ...(body ? { body } : {}),
        });
      } catch {
        return Response.json({ error: 'The local API server is unavailable. Restart MyYoutubeRecord and try again.' }, { status: 502 });
      }
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    const filePath = path.resolve(frontendDir, `.${decodedPath}`);
    const relativePath = path.relative(frontendDir, filePath);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) return new Response('Forbidden', { status: 403 });

    try {
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      if (path.extname(filePath)) return new Response('Not found', { status: 404 });
      return net.fetch(pathToFileURL(path.join(frontendDir, 'index.html')).toString());
    }
  });
}

function createWindow() {
  console.info(`[startup] Creating the ${app.isPackaged ? 'packaged' : 'development'} application window.`);
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'MyYoutubeRecord',
    autoHideMenuBar: true,
    menuBarVisible: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(`[startup] Window failed to load ${validatedURL} (${errorCode}): ${errorDescription}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('[startup] Renderer process exited unexpectedly:', details);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  const windowUrl = app.isPackaged ? `${APP_SCHEME}://app/index.html` : 'http://localhost:5173';
  void win.loadURL(windowUrl)
    .then(() => console.info(`[startup] Application window loaded ${windowUrl}.`))
    .catch((error) => console.error(`[startup] Could not load ${windowUrl}:`, error));
}

if (hasSingleInstance) {
  app.whenReady().then(async () => {
    console.info('[startup] Electron is ready; starting the local backend.');
    try {
      backendPort = await startBackend();
      if (app.isPackaged) {
        delete process.env.YOUTUBE_API_KEY;
        registerAppProtocol();
      }
      scheduleWeeklyReminder();
      createWindow();
      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[startup] Application initialization failed:', error instanceof Error ? error.stack || error.message : error);
      const { dialog } = require('electron');
      dialog.showErrorBox('MyYoutubeRecord could not start', `${message}\n\nCheck the app settings in ${app.getPath('userData')}.`);
      app.quit();
    }
  });

  app.on('before-quit', () => {
    console.info('[startup] Quit requested; shutting down the local backend.');
    shuttingDown = true;
    if (backendProcess && backendProcess.connected) {
      backendProcess.send({ type: 'shutdown' });
      const forceStop = setTimeout(() => backendProcess?.kill(), 2500);
      forceStop.unref();
    }
  });

  app.on('window-all-closed', () => {
    console.info('[startup] All application windows were closed.');
    if (process.platform !== 'darwin') app.quit();
  });
}
