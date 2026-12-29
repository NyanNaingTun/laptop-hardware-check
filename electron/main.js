const { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { startServer } = require('../server/index');
const hw = require('../server/hardware');

// Prevent Chromium from throttling/suspending timers or rAF when another window
// (e.g., Task Manager, HWiNFO) overlaps or takes focus during GPU/CPU stress tests.
// Intentionally omit disable-gpu-vsync / disable-frame-rate-limit: the offscreen
// WebGL2 fenceSync engine decouples GPU compute from VSync without UI tearing.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

let mainWindow = null;
let activeServer = null;
let stressBlockerId = null;
let isShuttingDown = false;
let pdfExportSeq = 0;

function releaseStressBlocker() {
  if (stressBlockerId !== null) {
    try {
      if (powerSaveBlocker.isStarted(stressBlockerId)) {
        powerSaveBlocker.stop(stressBlockerId);
      }
    } catch (_) {}
    stressBlockerId = null;
  }
}

async function closeActiveServer() {
  releaseStressBlocker();
  try {
    if (typeof hw.stopCpuThermalStress === 'function') {
      hw.stopCpuThermalStress();
    }
  } catch (_) {}

  const srv = activeServer;
  activeServer = null;
  if (!srv) return;

  let timer = null;
  try {
    const closePromise = typeof srv.close === 'function'
      ? Promise.resolve().then(() => srv.close())
      : (srv.server && typeof srv.server.close === 'function'
        ? new Promise((resolve) => {
          try {
            if (typeof srv.server.closeAllConnections === 'function') {
              srv.server.closeAllConnections();
            }
            srv.server.close(() => resolve());
          } catch (_) {
            resolve();
          }
        })
        : Promise.resolve());

    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(resolve, 2000);
      if (typeof timer.unref === 'function') timer.unref();
    });

    await Promise.race([closePromise, timeoutPromise]);
  } catch (_) {
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function tryListenPort(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      try { tester.close(); } catch (_) {}
      resolve(null);
    });
    tester.once('listening', () => {
      const addr = tester.address();
      const assignedPort = addr && typeof addr === 'object' ? addr.port : port;
      tester.close(() => resolve(assignedPort));
    });
    tester.listen(port, '127.0.0.1');
  });
}

async function findAvailablePort(preferredPort, maxRetries = 5, retryDelayMs = 150) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const available = await tryListenPort(preferredPort);
    if (available !== null) return available;
    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  const ephemeral = await tryListenPort(0);
  return ephemeral !== null ? ephemeral : preferredPort;
}

// Toggle display-sleep prevention while GPU/CPU stress runs are active
ipcMain.handle('set-stress-active', (event, active) => {
  if (Boolean(active)) {
    if (stressBlockerId === null || !powerSaveBlocker.isStarted(stressBlockerId)) {
      stressBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
    return { ok: true, active: true, id: stressBlockerId };
  }
  releaseStressBlocker();
  return { ok: true, active: false };
});

// Direct PDF export via temp HTML file (avoids Chromium's 2MB data: URL limit)
ipcMain.handle('export-pdf-report', async (event, { htmlContent, defaultFilename } = {}) => {
  if (typeof htmlContent !== 'string' || !htmlContent.length) {
    return { ok: false, error: 'Empty HTML report content' };
  }

  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow || undefined, {
    title: 'Save FlameLion DeskCheck PDF Report',
    defaultPath: defaultFilename || 'FlameLion-DeskCheck-Report.pdf',
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  let tmpHtml = null;
  let pdfWin = null;
  try {
    tmpHtml = path.join(os.tmpdir(), `flamelion-pdf-${process.pid}-${Date.now()}-${++pdfExportSeq}.html`);
    fs.writeFileSync(tmpHtml, htmlContent, 'utf8');

    pdfWin = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: {
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    });
    await pdfWin.loadFile(tmpHtml);
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    fs.writeFileSync(filePath, pdfBuffer);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err && err.message ? err.message : String(err) };
  } finally {
    if (pdfWin && !pdfWin.isDestroyed()) {
      try {
        pdfWin.destroy();
      } catch (_) {
        try { pdfWin.close(); } catch (_) {}
      }
    }
    if (tmpHtml) {
      try { fs.unlinkSync(tmpHtml); } catch (_) {}
    }
  }
});

// 1-Click In-App GPU Switch (cleanly closes server & workers before relaunching)
ipcMain.handle('switch-gpu', async (event, mode) => {
  if (isShuttingDown) return { ok: false, busy: true };
  isShuttingDown = true;

  await closeActiveServer();

  const entryArg = (!app.isPackaged && process.argv[1] && !process.argv[1].startsWith('-'))
    ? process.argv[1]
    : '.';
  const baseArgs = app.isPackaged ? [] : [entryArg];
  const gpuFlag = mode === 'dgpu'
    ? ['--force_high_performance_gpu']
    : mode === 'igpu'
      ? ['--force_low_power_gpu']
      : [];
  const nextArgs = [...baseArgs, ...gpuFlag];

  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  let launched = false;
  let launchError = null;

  if (portableExe && fs.existsSync(portableExe)) {
    try {
      const child = spawn(portableExe, nextArgs, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
      launched = true;
    } catch (err) {
      launchError = err;
    }
  }

  if (!launched) {
    try {
      app.relaunch({ args: nextArgs });
      launched = true;
    } catch (err) {
      launchError = err;
    }
  }

  if (!launched) {
    isShuttingDown = false;
    try {
      if (!activeServer) {
        const preferredPort = Number(process.env.PORT) || 3456;
        const port = await findAvailablePort(preferredPort);
        try {
          activeServer = await startServer(port);
        } catch (srvErr) {
          if (srvErr && srvErr.code === 'EADDRINUSE') {
            activeServer = await startServer(0);
          }
        }
      }
    } catch (_) {}
    return {
      ok: false,
      error: launchError && launchError.message ? launchError.message : String(launchError || 'Failed to relaunch')
    };
  }

  setImmediate(() => {
    app.quit();
  });
  return { ok: true };
});

async function createWindow() {
  try {
    if (!activeServer) {
      const preferredPort = Number(process.env.PORT) || 3456;
      const port = await findAvailablePort(preferredPort);
      try {
        activeServer = await startServer(port);
      } catch (err) {
        if (err && err.code === 'EADDRINUSE') {
          activeServer = await startServer(0);
        } else {
          throw err;
        }
      }
    }

    mainWindow = new BrowserWindow({
      width: 1360,
      height: 880,
      minWidth: 1024,
      minHeight: 700,
      title: 'FlameLion DeskCheck — Portable Hardware Inspector',
      icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
      backgroundColor: '#0b0f19',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        backgroundThrottling: false,
        preload: path.join(__dirname, 'preload.js')
      }
    });

    mainWindow.setMenuBarVisibility(false);
    mainWindow.loadURL(`http://localhost:${activeServer.port}`);

    mainWindow.on('closed', () => {
      releaseStressBlocker();
      mainWindow = null;
    });
  } catch (err) {
    releaseStressBlocker();
    dialog.showErrorBox(
      'FlameLion DeskCheck — Startup Error',
      `Failed to start the local hardware inspection server:\n\n${err && err.message ? err.message : String(err)}`
    );
    app.quit();
  }
}

app.whenReady().then(createWindow);

app.on('before-quit', (event) => {
  releaseStressBlocker();
  if (activeServer && !isShuttingDown) {
    event.preventDefault();
    isShuttingDown = true;
    closeActiveServer().finally(() => {
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
