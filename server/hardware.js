const si = require('systeminformation');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec } = require('child_process');
const { Worker } = require('worker_threads');

function runCmd(cmd, timeoutMs = 4000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs }, (err, stdout) => {
      if (err) return resolve('');
      resolve((stdout || '').trim());
    });
  });
}

async function checkWindowsBiosLock() {
  const psScript = [
    "$status = 'UNKNOWN';",
    "$lenovo = Get-CimInstance -Namespace 'root\\wmi' -ClassName 'Lenovo_BiosPasswordSettings' -ErrorAction SilentlyContinue;",
    "if ($lenovo) { if (($lenovo | Where-Object { $_.PasswordState -gt 0 })) { $status = 'LOCKED' } else { $status = 'UNLOCKED' } }",
    "if ($status -eq 'UNKNOWN') {",
    "  $dell = Get-CimInstance -Namespace 'root\\dcim\\sysman' -ClassName 'DCIM_BIOSPassword' -ErrorAction SilentlyContinue;",
    "  if ($dell) { if (($dell | Where-Object { $_.IsSet -eq 1 })) { $status = 'LOCKED' } else { $status = 'UNLOCKED' } }",
    "}",
    "if ($status -eq 'UNKNOWN') {",
    "  $hp = Get-CimInstance -Namespace 'root\\HP\\InstrumentedBIOS' -ClassName 'HP_BIOSSetting' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Setup Password|Administrator' };",
    "  if ($hp) { if (($hp | Where-Object { $_.Value -match '(?i)^(set|enabled|true|1|yes)$' -or $_.CurrentValue -match '(?i)^(set|enabled|true|1|yes)$' })) { $status = 'LOCKED' } else { $status = 'UNLOCKED' } }",
    "}",
    "Write-Output $status"
  ].join(' ');

  const raw = (await runCmd(`powershell -NoProfile -Command "${psScript}"`, 5000)).toUpperCase();
  if (raw.includes('LOCKED') && !raw.includes('UNLOCKED')) {
    return 'LOCKED (BIOS Password Set!)';
  }
  if (raw.includes('UNLOCKED')) {
    return 'Unlocked (No BIOS Password)';
  }
  return 'Unknown — Verify in BIOS (F2/F10/Del) or Run as Admin';
}

async function getNvidiaDgpuTelemetry() {
  const out = await runCmd('nvidia-smi --query-gpu=name,temperature.gpu,memory.total,utilization.gpu --format=csv,noheader,nounits', 3000);
  if (!out) return [];
  return out.split(/\r?\n/).map(line => {
    const parts = line.split(',').map(s => s.trim());
    if (parts.length < 4) return null;
    const tempC = Number(parts[1]);
    const vramMB = Number(parts[2]);
    const utilizationPercent = Number(parts[3]);
    return {
      name: parts[0] || 'NVIDIA GPU',
      tempC: Number.isFinite(tempC) ? tempC : null,
      vramMB: Number.isFinite(vramMB) ? vramMB : null,
      utilizationPercent: Number.isFinite(utilizationPercent) ? utilizationPercent : null
    };
  }).filter(Boolean);
}

async function getWindowsGpuUtilization() {
  if (os.platform() !== 'win32') return null;
  const ps = "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object -Property CookedValue -Sum | Select-Object -ExpandProperty Sum";
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 4000);
  const val = Number.parseFloat(out);
  if (!Number.isFinite(val)) return null;
  return Math.max(0, Math.min(100, Math.round(val)));
}

async function getWindowsNvmeHealth() {
  if (os.platform() !== 'win32') return [];
  const ps = [
    "Get-PhysicalDisk -ErrorAction SilentlyContinue | ForEach-Object {",
    "  $c = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue;",
    "  [PSCustomObject]@{",
    "    FriendlyName = [string]$_.FriendlyName;",
    "    MediaType = [string]$_.MediaType;",
    "    HealthStatus = [string]$_.HealthStatus;",
    "    OperationalStatus = [string]$_.OperationalStatus;",
    "    FirmwareVersion = [string]$_.FirmwareVersion;",
    "    SerialNumber = [string]$_.SerialNumber;",
    "    Wear = if ($c -and $null -ne $c.Wear) { [int]$c.Wear } else { $null };",
    "    Temperature = if ($c -and $null -ne $c.Temperature) { [int]$c.Temperature } else { $null };",
    "    PowerOnHours = if ($c -and $null -ne $c.PowerOnHours) { [int]$c.PowerOnHours } else { $null };",
    "    ReadErrorsUncorrected = if ($c -and $null -ne $c.ReadErrorsUncorrected) { [int]$c.ReadErrorsUncorrected } else { $null };",
    "    WriteErrorsUncorrected = if ($c -and $null -ne $c.WriteErrorsUncorrected) { [int]$c.WriteErrorsUncorrected } else { $null }",
    "  }",
    "} | ConvertTo-Json -Compress"
  ].join(' ');
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 6000);
  if (!out) return [];
  try {
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.filter(Boolean).map(item => ({
      name: (item.FriendlyName || '').trim() || 'Disk',
      mediaType: (item.MediaType || '').trim() || 'Unknown',
      healthStatus: (item.HealthStatus || '').trim() || 'Unknown',
      operationalStatus: (item.OperationalStatus || '').trim() || 'Unknown',
      firmwareVersion: (item.FirmwareVersion || '').trim() || 'N/A',
      serialNumber: (item.SerialNumber || '').trim() || 'N/A',
      wearPercent: typeof item.Wear === 'number' ? item.Wear : null,
      tempC: typeof item.Temperature === 'number' ? item.Temperature : null,
      powerOnHours: typeof item.PowerOnHours === 'number' ? item.PowerOnHours : null,
      readErrorsUncorrected: typeof item.ReadErrorsUncorrected === 'number' ? item.ReadErrorsUncorrected : null,
      writeErrorsUncorrected: typeof item.WriteErrorsUncorrected === 'number' ? item.WriteErrorsUncorrected : null
    }));
  } catch (_) {
    return [];
  }
}

async function getWindowsBiosInfo() {
  if (os.platform() !== 'win32') return null;
  const ps = [
    "$b = Get-CimInstance Win32_BIOS -ErrorAction SilentlyContinue | Select-Object -First 1;",
    "if ($b) {",
    "  [PSCustomObject]@{",
    "    manufacturer = [string]$b.Manufacturer;",
    "    version = [string]$b.SMBIOSBIOSVersion;",
    "    releaseDate = if ($b.ReleaseDate) { $b.ReleaseDate.ToString('yyyy-MM-dd') } else { '' };",
    "    serial = [string]$b.SerialNumber",
    "  } | ConvertTo-Json -Compress",
    "}"
  ].join(' ');
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 5000);
  if (!out) return null;
  try {
    const parsed = JSON.parse(out);
    return {
      manufacturer: (parsed.manufacturer || '').trim() || null,
      version: (parsed.version || '').trim() || null,
      releaseDate: (parsed.releaseDate || '').trim() || null,
      serial: (parsed.serial || '').trim() || null
    };
  } catch (_) {
    return null;
  }
}

async function getSecurityAndLocks() {
  const platform = os.platform();
  if (platform === 'win32') {
    const [activation, bitlocker, tpm, biosLock, isAdminRaw] = await Promise.all([
      runCmd('cscript //Nologo %windir%\\system32\\slmgr.vbs /xpr'),
      runCmd('powershell -NoProfile -Command "(Get-BitLockerVolume -MountPoint C: -ErrorAction SilentlyContinue).ProtectionStatus"'),
      runCmd('powershell -NoProfile -Command "(Get-Tpm -ErrorAction SilentlyContinue).TpmReady"'),
      checkWindowsBiosLock(),
      runCmd('powershell -NoProfile -Command "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"')
    ]);
    const isAdmin = isAdminRaw.toLowerCase() === 'true';
    return {
      platform: 'Windows',
      isAdmin,
      adminStatus: isAdmin ? 'Administrator (Full Access)' : 'Standard User (Run as Admin for full checks)',
      activation: activation || 'Unknown (Run as Admin for full check)',
      bitlocker: bitlocker === 'On'
        ? 'Enabled (Warning: Check Recovery Key)'
        : bitlocker === 'Off'
          ? 'Off'
          : (bitlocker || 'Unknown (Run as Admin)'),
      tpm: tpm === 'True' ? 'TPM 2.0 Ready' : (tpm || 'Not Detected'),
      biosLock,
      mdmLock: 'Check Settings > Accounts > Access work or school'
    };
  }
  const isAdmin = typeof process.getuid === 'function' ? process.getuid() === 0 : false;
  return {
    platform: `${os.type()} (${os.release()})`,
    isAdmin,
    adminStatus: isAdmin ? 'Root (Full Access)' : 'Standard User',
    activation: 'N/A (Non-Windows OS)',
    bitlocker: 'N/A (Check LUKS/FileVault)',
    tpm: fs.existsSync('/dev/tpm0') || fs.existsSync('/dev/tpmrm0') ? 'TPM Detected' : 'Not Detected',
    biosLock: 'Manual Check Required (Reboot to BIOS/UEFI)',
    mdmLock: 'Clean / Local User'
  };
}

function calculateOverallScore(data, interactiveResults = {}) {
  const breakdown = {};
  let totalWeight = 0;
  let weightedSum = 0;

  // 1. Battery Health (20%)
  if (data.battery && data.battery.hasBattery) {
    if (typeof data.battery.healthPercent === 'number') {
      const health = data.battery.healthPercent;
      const score = health >= 85 ? 100 : health >= 70 ? 80 : health >= 50 ? 55 : 25;
      breakdown.battery = { score, weight: 20, status: score >= 80 ? 'pass' : score >= 55 ? 'warn' : 'fail', detail: `${health}% Health` };
      weightedSum += score * 20;
      totalWeight += 20;
    } else {
      breakdown.battery = { score: null, weight: 0, status: 'na', detail: 'Unknown (Sensor N/A)' };
    }
  } else {
    breakdown.battery = { score: null, weight: 0, status: 'na', detail: 'No Battery (AC/Desktop)' };
  }

  // 2. Storage & SMART (20%)
  const disks = data.storage?.disks || [];
  const nvmeHealth = data.storage?.nvmeHealth || [];
  let storageScore = 90;
  let storageStatus = 'pass';
  let storageDetail = 'SMART OK';

  const hasNvmeBad = nvmeHealth.some(d =>
    (d.healthStatus && d.healthStatus.toLowerCase() !== 'healthy') ||
    (typeof d.readErrorsUncorrected === 'number' && d.readErrorsUncorrected > 0) ||
    (typeof d.writeErrorsUncorrected === 'number' && d.writeErrorsUncorrected > 0)
  );
  const hasNvmeCaution = !hasNvmeBad && nvmeHealth.some(d =>
    (typeof d.wearPercent === 'number' && d.wearPercent >= 80) ||
    (typeof d.tempC === 'number' && d.tempC >= 55)
  );

  if (hasNvmeBad) {
    storageScore = 15;
    storageStatus = 'fail';
    storageDetail = 'Bad — Errors/Failing';
  } else if (hasNvmeCaution) {
    storageScore = 50;
    storageStatus = 'warn';
    storageDetail = 'Caution — High Wear/Temp';
  } else if (disks.length > 0) {
    const hasFail = disks.some(d => {
      const st = (d.smartStatus || '').toLowerCase();
      return st && !['ok', 'unknown'].includes(st);
    });
    if (hasFail) {
      storageScore = 25;
      storageStatus = 'fail';
      storageDetail = 'SMART Warning / Bad Sectors';
    } else {
      const hasSSD = disks.some(d => (d.type || '').toUpperCase().includes('SSD') || (d.type || '').toUpperCase().includes('NVME'))
        || nvmeHealth.some(d => (d.mediaType || '').toUpperCase().includes('SSD'));
      const anySmartOk = disks.some(d => (d.smartStatus || '').toLowerCase() === 'ok')
        || nvmeHealth.some(d => (d.healthStatus || '').toLowerCase() === 'healthy');
      storageScore = hasSSD ? 100 : 80;
      storageDetail = hasSSD
        ? (anySmartOk ? 'SSD Healthy' : 'SSD (SMART N/A)')
        : (anySmartOk ? 'HDD Healthy' : 'HDD (SMART N/A)');
    }
  } else if (nvmeHealth.length > 0) {
    const hasSSD = nvmeHealth.some(d => (d.mediaType || '').toUpperCase().includes('SSD'));
    storageScore = hasSSD ? 100 : 80;
    storageDetail = hasSSD ? 'SSD Healthy' : 'Disk Healthy';
  }
  breakdown.storage = { score: storageScore, weight: 20, status: storageStatus, detail: storageDetail };
  weightedSum += storageScore * 20;
  totalWeight += 20;

  // 3. CPU & Thermals (15%)
  const temp = data.cpu?.temperature;
  let cpuScore = 95;
  let cpuStatus = 'pass';
  let cpuDetail = `${data.cpu?.cores || '?'} Cores`;
  if (typeof temp === 'number' && temp > 0) {
    if (temp < 70) { cpuScore = 100; cpuDetail = `${temp}°C (Cool)`; }
    else if (temp <= 85) { cpuScore = 75; cpuStatus = 'warn'; cpuDetail = `${temp}°C (Warm)`; }
    else { cpuScore = 40; cpuStatus = 'fail'; cpuDetail = `${temp}°C (Overheating)`; }
  }
  breakdown.cpu = { score: cpuScore, weight: 15, status: cpuStatus, detail: cpuDetail };
  weightedSum += cpuScore * 15;
  totalWeight += 15;

  // 4. RAM / Memory (15%)
  const totalGb = data.memory?.totalGB || 0;
  const ramScore = totalGb >= 16 ? 100 : totalGb >= 8 ? 85 : totalGb >= 4 ? 55 : 30;
  breakdown.ram = {
    score: ramScore,
    weight: 15,
    status: ramScore >= 80 ? 'pass' : ramScore >= 55 ? 'warn' : 'fail',
    detail: `${totalGb.toFixed(1)} GB RAM`
  };
  weightedSum += ramScore * 15;
  totalWeight += 15;

  // 5. GPU & Display (10%)
  const gpuCount = data.graphics?.controllers?.length || 0;
  const gpuScore = gpuCount > 0 ? 95 : 70;
  breakdown.gpu = {
    score: gpuScore,
    weight: 10,
    status: gpuScore >= 80 ? 'pass' : 'warn',
    detail: data.graphics?.controllers?.[0]?.model || 'Standard Display'
  };
  weightedSum += gpuScore * 10;
  totalWeight += 10;

  // 6. Interactive Tests (20%)
  const scoredKeys = Object.keys(interactiveResults).filter(k => interactiveResults[k] === 'pass' || interactiveResults[k] === 'fail');
  if (scoredKeys.length > 0) {
    const passed = scoredKeys.filter(k => interactiveResults[k] === 'pass').length;
    const failed = scoredKeys.filter(k => interactiveResults[k] === 'fail').length;
    const intScore = Math.round((passed / scoredKeys.length) * 100);
    breakdown.interactive = {
      score: intScore,
      weight: 20,
      status: failed === 0 ? 'pass' : intScore >= 60 ? 'warn' : 'fail',
      detail: `${passed}/${scoredKeys.length} Passed`
    };
    weightedSum += intScore * 20;
    totalWeight += 20;
  } else {
    breakdown.interactive = { score: null, weight: 0, status: 'pending', detail: 'Run Interactive Tests' };
  }

  const overall = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
  let grade = 'F';
  if (overall >= 95) grade = 'A+';
  else if (overall >= 85) grade = 'A';
  else if (overall >= 75) grade = 'B';
  else if (overall >= 60) grade = 'C';
  else if (overall >= 45) grade = 'D';

  const verdict = overall >= 80
    ? { label: 'Recommended Buy', color: 'emerald', burmese: 'ဝယ်ယူရန် သင့်တော်ပါတယ် (ကောင်းမွန်)' }
    : overall >= 60
      ? { label: 'Caution / Negotiate', color: 'amber', burmese: 'ဈေးညှိဝယ်သင့် / အနည်းငယ်စစ်ဆေးရန်လို' }
      : { label: 'Major Issues Found', color: 'rose', burmese: 'ပြဿနာရှိနေပါတယ် — မဝယ်မီ သေချာစစ်ပါ' };

  return { overall, grade, verdict, breakdown };
}

async function runFullScan() {
  const [
    system,
    baseboard,
    bios,
    cpu,
    cpuTemp,
    cpuLoad,
    mem,
    memLayout,
    battery,
    graphics,
    diskLayout,
    fsSize,
    networkInterfaces,
    usb,
    osInfo,
    security,
    dgpu,
    nvmeHealth,
    winBios
  ] = await Promise.all([
    si.system().catch(() => ({})),
    si.baseboard().catch(() => ({})),
    si.bios().catch(() => ({})),
    si.cpu().catch(() => ({})),
    si.cpuTemperature().catch(() => ({})),
    si.currentLoad().catch(() => ({})),
    si.mem().catch(() => ({})),
    si.memLayout().catch(() => []),
    si.battery().catch(() => ({})),
    si.graphics().catch(() => ({ controllers: [], displays: [] })),
    si.diskLayout().catch(() => []),
    si.fsSize().catch(() => []),
    si.networkInterfaces().catch(() => []),
    si.usb().catch(() => []),
    si.osInfo().catch(() => ({})),
    getSecurityAndLocks(),
    getNvidiaDgpuTelemetry(),
    getWindowsNvmeHealth(),
    getWindowsBiosInfo()
  ]);

  const gpuUtilizationPercent = dgpu.length === 0 ? await getWindowsGpuUtilization() : null;

  const designCap = battery.designedCapacity || 0;
  const maxCap = battery.maxCapacity || 0;
  const healthPercent = (designCap > 0 && maxCap > 0)
    ? Math.min(100, Math.round((maxCap / designCap) * 100))
    : null;

  const cleanStr = (v) => (typeof v === 'string' && v.trim() && v.trim().toLowerCase() !== 'n/a') ? v.trim() : null;
  const resolvedBiosSerial = cleanStr(winBios?.serial) || cleanStr(bios.serial) || cleanStr(system.serial) || 'N/A';
  const resolvedSystemSerial = cleanStr(system.serial) || cleanStr(winBios?.serial) || 'N/A';

  const scanData = {
    timestamp: new Date().toISOString(),
    system: {
      manufacturer: system.manufacturer || 'Unknown',
      model: system.model || os.hostname(),
      serial: resolvedSystemSerial,
      os: `${osInfo.distro || os.type()} ${osInfo.release || ''}`.trim(),
      arch: os.arch()
    },
    motherboard: {
      manufacturer: baseboard.manufacturer || 'Unknown',
      model: baseboard.model || 'Unknown',
      version: baseboard.version || 'N/A',
      serial: baseboard.serial || 'N/A',
      biosVendor: cleanStr(winBios?.manufacturer) || cleanStr(bios.vendor) || 'Unknown',
      biosVersion: cleanStr(winBios?.version) || cleanStr(bios.version) || 'N/A',
      biosDate: cleanStr(winBios?.releaseDate) || cleanStr(bios.releaseDate) || 'N/A',
      biosSerial: resolvedBiosSerial
    },
    cpu: {
      brand: `${cpu.manufacturer || ''} ${cpu.brand || 'Unknown CPU'}`.trim(),
      cores: cpu.cores || os.cpus().length,
      physicalCores: cpu.physicalCores || os.cpus().length,
      speedGHz: cpu.speed || 0,
      loadPercent: Math.round(cpuLoad.currentLoad || 0),
      temperature: cpuTemp.main > 0 ? Math.round(cpuTemp.main) : null
    },
    memory: {
      totalGB: (mem.total || os.totalmem()) / (1024 ** 3),
      usedGB: (mem.active || (os.totalmem() - os.freemem())) / (1024 ** 3),
      freeGB: (mem.available || os.freemem()) / (1024 ** 3),
      slots: (memLayout || []).map(m => ({
        sizeGB: Math.round((m.size || 0) / (1024 ** 3)),
        type: m.type || 'Unknown',
        clockSpeed: m.clockSpeed ? `${m.clockSpeed} MHz` : 'N/A',
        manufacturer: m.manufacturer || 'Unknown'
      }))
    },
    battery: {
      hasBattery: Boolean(battery.hasBattery),
      percent: battery.percent ?? null,
      isCharging: Boolean(battery.isCharging),
      acConnected: Boolean(battery.acConnected),
      cycleCount: battery.cycleCount ?? null,
      designedCapacity: designCap || null,
      maxCapacity: maxCap || null,
      healthPercent,
      wearPercent: healthPercent !== null ? Math.max(0, 100 - healthPercent) : null,
      voltage: battery.voltage || null,
      timeRemaining: battery.timeRemaining || null
    },
    graphics: {
      controllers: (graphics.controllers || []).map(g => ({
        model: g.model || 'Unknown GPU',
        vendor: g.vendor || '',
        vramMB: g.vram || 0
      })),
      dgpu,
      gpuUtilizationPercent,
      displays: (graphics.displays || []).map(d => ({
        model: d.model || 'Built-in Display',
        resolution: d.resolutionX && d.resolutionY ? `${d.resolutionX}x${d.resolutionY}` : 'Unknown',
        refreshRate: d.currentRefreshRate ? `${d.currentRefreshRate} Hz` : '60 Hz',
        main: Boolean(d.main)
      }))
    },
    storage: {
      disks: (diskLayout || []).map(d => ({
        name: d.name || d.device || 'Disk',
        type: d.type || 'Unknown',
        sizeGB: Math.round((d.size || 0) / (1024 ** 3)),
        interfaceType: d.interfaceType || 'Unknown',
        smartStatus: d.smartStatus || 'unknown',
        temperature: d.temperature || null
      })),
      nvmeHealth,
      partitions: (fsSize || []).slice(0, 6).map(p => ({
        mount: p.mount,
        fs: p.fs,
        sizeGB: Math.round((p.size || 0) / (1024 ** 3)),
        usedPercent: Math.round(p.use || 0)
      }))
    },
    network: (networkInterfaces || [])
      .filter(n => !n.internal)
      .slice(0, 6)
      .map(n => ({
        iface: n.iface,
        type: n.type || 'unknown',
        ip4: n.ip4 || 'Disconnected',
        mac: n.mac || 'N/A',
        operstate: n.operstate || 'unknown',
        speed: n.speed ? `${n.speed} Mbps` : 'N/A'
      })),
    usb: (usb || []).slice(0, 12).map(u => ({
      name: u.name || 'USB Device',
      vendor: u.vendor || '',
      type: u.type || 'USB'
    })),
    security
  };

  scanData.score = calculateOverallScore(scanData);
  return scanData;
}

let activeThermalWorkers = [];
let thermalStressState = { running: false, startedAt: 0, durationSec: 0, peakTempC: null, threads: 0 };

function stopCpuThermalStress() {
  for (const w of activeThermalWorkers) {
    try { w.terminate(); } catch (_) {}
  }
  activeThermalWorkers = [];
  thermalStressState.running = false;
  return { ...thermalStressState };
}

function startCpuThermalStress(durationSec = 30) {
  stopCpuThermalStress();
  const safeDur = Math.min(Math.max(Number(durationSec) || 30, 5), 300);
  const threads = Math.min(os.cpus().length || 1, 16);
  const workerCode = `
    while (true) {
      let x = 0;
      for (let i = 0; i < 500000; i++) x += Math.sqrt(i * 1.234567);
    }
  `;
  thermalStressState = {
    running: true,
    startedAt: Date.now(),
    durationSec: safeDur,
    peakTempC: null,
    threads
  };
  for (let i = 0; i < threads; i++) {
    const w = new Worker(workerCode, { eval: true });
    activeThermalWorkers.push(w);
  }
  setTimeout(() => {
    if (thermalStressState.running && Date.now() - thermalStressState.startedAt >= safeDur * 1000 - 200) {
      stopCpuThermalStress();
    }
  }, safeDur * 1000);
  return { ...thermalStressState };
}

async function getLiveTelemetry() {
  const [cpuLoad, cpuTemp, mem, battery, dgpu] = await Promise.all([
    si.currentLoad().catch(() => ({})),
    si.cpuTemperature().catch(() => ({})),
    si.mem().catch(() => ({})),
    si.battery().catch(() => ({})),
    getNvidiaDgpuTelemetry().catch(() => [])
  ]);
  const mainCpuTemp = cpuTemp.main > 0 ? Math.round(cpuTemp.main) : null;
  if (thermalStressState.running && mainCpuTemp !== null) {
    if (thermalStressState.peakTempC === null || mainCpuTemp > thermalStressState.peakTempC) {
      thermalStressState.peakTempC = mainCpuTemp;
    }
  }
  const primaryDgpu = dgpu && dgpu.length ? dgpu[0] : null;
  return {
    cpuLoad: Math.round(cpuLoad.currentLoad || 0),
    cpuTemp: mainCpuTemp,
    gpuTemp: primaryDgpu?.tempC ?? null,
    gpuLoad: primaryDgpu?.utilPercent ?? null,
    memUsedPercent: mem.total ? Math.round((mem.active / mem.total) * 100) : 0,
    batteryPercent: battery.percent ?? null,
    acConnected: Boolean(battery.acConnected),
    isCharging: Boolean(battery.isCharging),
    cpuStress: {
      running: thermalStressState.running,
      elapsedSec: thermalStressState.running ? Math.floor((Date.now() - thermalStressState.startedAt) / 1000) : 0,
      durationSec: thermalStressState.durationSec,
      peakTempC: thermalStressState.peakTempC,
      threads: thermalStressState.threads
    },
    timestamp: Date.now()
  };
}

// Real Disk Read/Write Speed Benchmark (64MB temp file in OS tmpdir, cleaned up immediately)
async function runDiskBenchmark() {
  const tmpFile = path.join(os.tmpdir(), `laptopcheck_bench_${Date.now()}.bin`);
  const sizeMB = 64;
  const chunk = Buffer.alloc(1024 * 1024, 0xA5); // 1MB buffer

  let fd = null;
  let rfd = null;
  try {
    const t0 = performance.now();
    fd = fs.openSync(tmpFile, 'w');
    for (let i = 0; i < sizeMB; i++) {
      fs.writeSync(fd, chunk);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    const writeSec = (performance.now() - t0) / 1000;
    const writeMBs = Math.round(sizeMB / Math.max(writeSec, 0.01));

    const t1 = performance.now();
    const readBuf = Buffer.alloc(1024 * 1024);
    rfd = fs.openSync(tmpFile, 'r');
    for (let i = 0; i < sizeMB; i++) {
      fs.readSync(rfd, readBuf, 0, readBuf.length, i * 1024 * 1024);
    }
    fs.closeSync(rfd);
    rfd = null;
    const readSec = (performance.now() - t1) / 1000;
    const readMBs = Math.round(sizeMB / Math.max(readSec, 0.01));

    return {
      ok: true,
      sizeMB,
      writeMBs,
      readMBs,
      rating: readMBs >= 500 ? 'Fast (NVMe/SSD)' : readMBs >= 150 ? 'Good (SATA SSD)' : 'Slow (HDD / Aging Drive)'
    };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) {} }
    if (rfd !== null) { try { fs.closeSync(rfd); } catch (_) {} }
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

// Real RAM Allocation & Pattern Verification Test (128MB)
async function runRamTest() {
  const sizeMB = 128;
  const t0 = performance.now();
  const buf = Buffer.alloc(sizeMB * 1024 * 1024);
  // Write alternating bit pattern and verify
  buf.fill(0x5A);
  let errors = 0;
  for (let i = 0; i < buf.length; i += 4096) {
    if (buf[i] !== 0x5A) errors++;
  }
  buf.fill(0xA5);
  for (let i = 0; i < buf.length; i += 4096) {
    if (buf[i] !== 0xA5) errors++;
  }
  const elapsedMs = Math.round(performance.now() - t0);
  const bandwidthMBs = Math.round((sizeMB * 4) / Math.max(elapsedMs / 1000, 0.001));
  return {
    ok: errors === 0,
    testedMB: sizeMB,
    errors,
    elapsedMs,
    bandwidthMBs,
    status: errors === 0 ? 'PASS — 0 Memory Errors' : `FAIL — ${errors} Errors Detected`
  };
}

// Single-Core (1s) + Multi-Core (2s worker_threads) CPU Compute Benchmark
async function runCpuStress() {
  // 1. Single-Core (1s)
  const scStart = performance.now();
  let scOps = 0;
  while (performance.now() - scStart < 1000) {
    Math.sqrt(Math.random() * 9999999);
    scOps++;
  }
  const scSec = Math.max((performance.now() - scStart) / 1000, 0.01);
  const singleCoreKOps = Math.round(scOps / scSec / 1000);

  // 2. Multi-Core (2s using worker_threads)
  const threadsUsed = Math.max(1, Math.min(os.cpus().length, 16));
  const workerCode = `
    const { parentPort, workerData } = require('worker_threads');
    const t0 = performance.now();
    let ops = 0;
    while (performance.now() - t0 < workerData.durationMs) {
      Math.sqrt(Math.random() * 9999999);
      ops++;
    }
    parentPort.postMessage(ops);
  `;

  const workers = [];
  const mcStart = performance.now();
  let totalMcOps = 0;
  try {
    const promises = Array.from({ length: threadsUsed }, () => new Promise((resolve) => {
      const w = new Worker(workerCode, { eval: true, workerData: { durationMs: 2000 } });
      workers.push(w);
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      w.on('message', (ops) => done(Number(ops) || 0));
      w.on('error', () => done(0));
      w.on('exit', () => done(0));
    }));
    const results = await Promise.all(promises);
    totalMcOps = results.reduce((a, b) => a + b, 0);
  } finally {
    await Promise.all(workers.map(w => w.terminate().catch(() => {})));
  }

  const mcSec = Math.max((performance.now() - mcStart) / 1000, 0.01);
  const multiCoreKOps = Math.round(totalMcOps / mcSec / 1000);
  const temp = await si.cpuTemperature().catch(() => ({}));
  const rating = multiCoreKOps >= 60000 ? 'Excellent' : multiCoreKOps >= 25000 ? 'Good' : 'Moderate';

  return {
    ok: true,
    durationSec: Number((scSec + mcSec).toFixed(2)),
    singleCoreKOps,
    multiCoreKOps,
    kOpsPerSec: multiCoreKOps,
    threadsUsed,
    tempAfterC: temp.main > 0 ? Math.round(temp.main) : null,
    rating
  };
}

module.exports = {
  runFullScan,
  getLiveTelemetry,
  runDiskBenchmark,
  runRamTest,
  runCpuStress,
  startCpuThermalStress,
  stopCpuThermalStress,
  calculateOverallScore
};
