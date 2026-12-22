const net = require('net');
const { app, BrowserWindow, dialog } = require('electron');
const { startServer } = require('../server/index');

// Prefer discrete GPU on dual-GPU gaming laptops (NVIDIA Optimus / AMD Switchable)
app.commandLine.appendSwitch('force_high_performance_gpu');

let mainWindow = null;

function findAvailablePort(preferredPort = 3456) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => {
      // Preferred port is busy; fall back to an OS-assigned ephemeral port
      const fallback = net.createServer();
      fallback.unref();
      fallback.once('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    probe.listen(preferredPort, '127.0.0.1', () => {
      probe.close(() => resolve(preferredPort));
    });
  });
}

async function createWindow() {
  let port;
  try {
    const targetPort = await findAvailablePort(3456);
    const started = await startServer(targetPort);
    port = started.port;
  } catch (err) {
    dialog.showErrorBox(
      'LaptopCheck Portable — Startup Error',
      `Failed to start the local inspection server:\n${err.message || err}`
    );
    app.quit();
    return;
  }

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 700,
    title: 'LaptopCheck Portable — Second-Hand Hardware Inspector',
    backgroundColor: '#0b0f19',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
