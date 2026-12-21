const { app, BrowserWindow, session, Menu } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.onnx': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

let localServer = null;
let mainWindow = null;

function startStaticServer(distDir) {
  return new Promise((resolve, reject) => {
    const rootResolved = path.resolve(distDir);
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/' || relPath === '') relPath = '/index.html';

        const filePath = path.resolve(rootResolved, '.' + relPath);
        if (!filePath.startsWith(rootResolved)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        fs.stat(filePath, (err, stat) => {
          if (err || !stat.isFile()) {
            // SPA fallback to index.html only for extensionless routes
            if (!path.extname(relPath)) {
              const idx = path.join(rootResolved, 'index.html');
              fs.readFile(idx, (e2, data) => {
                if (e2) {
                  res.writeHead(404);
                  res.end('Not Found');
                } else {
                  res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
                  res.end(data);
                }
              });
            } else {
              res.writeHead(404);
              res.end('Not Found');
            }
            return;
          }

          const ext = path.extname(filePath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Content-Length': stat.size,
            'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
          });
          fs.createReadStream(filePath).pipe(res);
        });
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
      }
    });

    server.on('error', reject);
    // Bind strictly to 127.0.0.1 (localhost secure context for WebRTC/getUserMedia camera!)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

// Single-instance lock so double-clicking shortcut focuses existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createMainWindow() {
  // Automatically grant webcam / microphone media permissions for local hand-seal recognition
  session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media' || permission === 'mediaKeySystem';
  });
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'mediaKeySystem');
  });

  const distDir = path.join(__dirname, '..', 'dist');
  const started = await startStaticServer(distDir);
  localServer = started.server;

  Menu.setApplicationMenu(null);

  const iconPath = path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: '忍法帖 · 结印之阵',
    backgroundColor: '#060a14',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  });

  // Allow F11 fullscreen toggle cleanly on Windows
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.maximize();
  await mainWindow.loadURL(`http://127.0.0.1:${started.port}/`);
}

app.whenReady().then(createMainWindow).catch((err) => {
  console.error('[Electron] Failed to launch:', err);
  app.quit();
});

app.on('window-all-closed', () => {
  if (localServer) {
    try {
      localServer.close();
    } catch {
      // ignore
    }
    localServer = null;
  }
  app.quit();
});
