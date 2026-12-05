const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, session, shell, desktopCapturer, webContents } = require('electron');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createUpdates } = require('./updates.cjs');

const title = 'Motion Labs';
const editorUrl = 'motionlabs://editor/';
const profile = path.join(process.platform === 'win32' && process.env.LOCALAPPDATA || app.getPath('appData'), title);
const library = path.join(profile, 'Library');
const testMode = !app.isPackaged && process.env.MOTION_LABS_TEST_PROFILE;
const sessionPath = testMode ? path.resolve(testMode) : library;

app.setName(title);
mkdirSync(sessionPath, { recursive: true });
app.setPath('userData', testMode ? sessionPath : profile);
app.setPath('sessionData', sessionPath);

protocol.registerSchemesAsPrivileged([
  { scheme: 'motionlabs', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

const sameEditor = url => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'motionlabs:' && parsed.host === 'editor';
  } catch {
    return false;
  }
};

function createWindow() {
  const window = new BrowserWindow({
    title,
    width: 1440, height: 920, minWidth: 380, minHeight: 560,
    backgroundColor: '#10151e',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (!sameEditor(url)) event.preventDefault();
  });
  window.webContents.on('will-prevent-unload', event => {
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', buttons: ['Keep editing', 'Close'], defaultId: 0, cancelId: 0,
      message: 'Some project changes are still saving or could not be saved.'
    });
    if (choice === 1) event.preventDefault();
  });
  void window.loadURL(editorUrl);
}

if (!testMode && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(() => {
    const dist = path.join(app.getAppPath(), 'dist');
    protocol.handle('motionlabs', async request => {
      if (!sameEditor(request.url)) return new Response(null, { status: 404 });
      let pathname;
      try { pathname = decodeURIComponent(new URL(request.url).pathname); }
      catch { return new Response(null, { status: 400 }); }
      const file = path.resolve(dist, '.' + (pathname === '/' ? '/index.html' : pathname));
      const relative = path.relative(dist, file);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return new Response(null, { status: 403 });
      try {
        const response = await net.fetch(pathToFileURL(file).href);
        const headers = new Headers(response.headers);
        headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self' blob: data:; frame-src 'self' blob: data:; object-src 'none'; base-uri 'none'; form-action 'self'");
        return new Response(response.body, { status: response.status, headers });
      } catch {
        return new Response(null, { status: 404 });
      }
    });
    ipcMain.handle('library:reveal', async event => {
      if (!sameEditor(event.senderFrame?.url)) throw new Error('Library access is available in Motion Labs.');
      const error = await shell.openPath(sessionPath);
      if (error) throw new Error(error);
    });
    const updates = createUpdates({ app, shell, directory: path.join(profile, 'Updates'), publish: state => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (sameEditor(window.webContents.getURL())) window.webContents.send('update:state', state);
      }
    } });
    for (const action of ['get', 'check', 'download', 'cancel', 'install']) {
      ipcMain.handle(`update:${action}`, event => {
        if (!sameEditor(event.senderFrame?.url) || event.senderFrame.parent) throw new Error('Updates are available from the Motion Labs editor.');
        return updates[action]();
      });
    }
    if (testMode) {
      session.defaultSession.on('will-download', (_event, item) => {
        item.setSavePath(path.join(sessionPath, path.basename(item.getFilename())));
      });
    }
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(sameEditor(details.requestingUrl ?? contents.getURL()) && ['media', 'display-capture'].includes(permission));
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin) =>
      sameEditor(origin || contents?.getURL()) && ['media', 'display-capture'].includes(permission));
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      if (!sameEditor(request.frame?.url) || !request.userGesture) return callback({});
      const contents = webContents.fromFrame(request.frame);
      const window = contents && BrowserWindow.fromWebContents(contents);
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        if (!window || !sources.length) return callback({});
        const { response } = await dialog.showMessageBox(window, {
          message: 'Choose what to record', buttons: ['Cancel', ...sources.map(source => source.name)],
          cancelId: 0, defaultId: 0, noLink: true
        });
        const audio = request.audioRequested && process.platform === 'win32' ? 'loopback' : undefined;
        callback(response > 0 ? { video: sources[response - 1], audio } : {});
      } catch {
        callback({});
      }
    }, { useSystemPicker: true });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
      { role: 'editMenu' },
      { role: 'windowMenu' }
    ]));
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => app.quit());
}
