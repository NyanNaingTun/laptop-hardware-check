const { app, BrowserWindow, dialog, ipcMain } = require('electron');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { startServer } = require('../server/index');

let mainWindow = null;

function findAvailablePort(preferredPort) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.once('error', () => resolve(preferredPort));
      fallback.listen(0, '127.0.0.1', () => {
        const assignedPort = fallback.address().port;
        fallback.close(() => resolve(assignedPort));
      });
    });
    tester.once('listening', () => {
      tester.close(() => resolve(preferredPort));
    });
    tester.listen(preferredPort, '127.0.0.1');
  });
}

// Direct PDF export without opening the Print dialog
ipcMain.handle('export-pdf-report', async (event, { htmlContent, defaultFilename }) => {
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Save FlameLion DeskCheck PDF Report',
    defaultPath: defaultFilename || 'FlameLion-DeskCheck-Report.pdf',
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  let pdfWin = null;
  try {
    pdfWin = new BrowserWindow({
      show: false,
      width: 900,
      height: 1200,
      webPreferences: { offscreen: true }
    });
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(htmlContent));
    const pdfBuffer = await pdfWin.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
    });
    fs.writeFileSync(filePath, pdfBuffer);
    return { ok: true, filePath };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (pdfWin) pdfWin.close();
  }
});

// 1-Click In-App GPU Switch (works reliably for both Portable .exe and unpacked Electron)
const { spawn } = require('child_process');
ipcMain.handle('switch-gpu', async (event, mode) => {
  const filteredArgs = process.argv.slice(1).filter(
    arg => arg !== '--force_high_performance_gpu' && arg !== '--force_low_power_gpu'
  );
  const nextArgs = mode === 'dgpu'
    ? [...filteredArgs, '--force_high_performance_gpu']
    : mode === 'igpu'
      ? [...filteredArgs, '--force_low_power_gpu']
      : filteredArgs;
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  if (portableExe && fs.existsSync(portableExe)) {
    const child = spawn(portableExe, nextArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.unref();
  } else {
    app.relaunch({ args: nextArgs });
  }
  app.exit(0);
  return { ok: true };
});

async function createWindow() {
  try {
    const preferredPort = Number(process.env.PORT) || 3456;
    const port = await findAvailablePort(preferredPort);
    const started = await startServer(port);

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
        preload: path.join(__dirname, 'preload.js')
      }
    });

    mainWindow.setMenuBarVisibility(false);
    mainWindow.loadURL(`http://localhost:${started.port}`);

    mainWindow.on('closed', () => {
      mainWindow = null;
    });
  } catch (err) {
    dialog.showErrorBox(
      'FlameLion DeskCheck — Startup Error',
      `Failed to start the local hardware inspection server:\n\n${err && err.message ? err.message : String(err)}`
    );
    app.quit();
  }
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
