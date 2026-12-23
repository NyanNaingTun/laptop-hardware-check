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
  const out = await runCmd('nvidia-smi --query-gpu=name,temperature.gpu,memory.total,utilization.gpu,power.draw,power.limit --format=csv,noheader,nounits', 3000);
  if (!out) return [];
  return out.split(/\r?\n/).map(line => {
    const parts = line.split(',').map(s => s.trim());
    if (parts.length < 4) return null;
    const tempC = Number(parts[1]);
    const vramMB = Number(parts[2]);
    const utilizationPercent = Number(parts[3]);
    const powerDraw = parts.length >= 5 ? Number(parts[4]) : NaN;
    const powerLimit = parts.length >= 6 ? Number(parts[5]) : NaN;
    return {
      name: parts[0] || 'NVIDIA GPU',
      tempC: Number.isFinite(tempC) ? tempC : null,
      vramMB: Number.isFinite(vramMB) ? vramMB : null,
      utilizationPercent: Number.isFinite(utilizationPercent) ? utilizationPercent : null,
      powerDrawW: Number.isFinite(powerDraw) && powerDraw >= 0 ? Number(powerDraw.toFixed(1)) : null,
      powerLimitW: Number.isFinite(powerLimit) && powerLimit > 0 ? Number(powerLimit.toFixed(1)) : null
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

async function getWindowsCpuTempFallback() {
  if (os.platform() !== 'win32') return null;
  const ps = [
    "$t = $null;",
    "foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) {",
    "  if ($null -eq $t) {",
    "    $s = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction SilentlyContinue | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Name -match 'Package|CPU|Core|Tctl|Tdie' } | Select-Object -First 1;",
    "    if ($s -and $s.Value -gt 0) { $t = [math]::Round([double]$s.Value) }",
    "  }",
    "}",
    "if ($null -eq $t) {",
    "  $acpi = Get-CimInstance -Namespace 'root\\wmi' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1;",
    "  if ($acpi -and $acpi.CurrentTemperature -gt 2732) { $t = [math]::Round(($acpi.CurrentTemperature - 2732) / 10.0) }",
    "}",
    "if ($null -ne $t) { Write-Output $t }"
  ].join(' ');
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 4000);
  const val = Number.parseInt(out, 10);
  if (Number.isFinite(val) && val >= 15 && val <= 115) return val;
  return null;
}

async function getWindowsBatteryPower() {
  const empty = { chargeRateW: null, dischargeRateW: null, powerDrawW: null, voltageV: null };
  if (os.platform() !== 'win32') return empty;
  const ps = "Get-CimInstance -Namespace 'root\\wmi' -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1 ChargeRate, DischargeRate, Voltage | ConvertTo-Json -Compress";
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 4000);
  if (!out) return empty;
  try {
    const parsed = JSON.parse(out);
    const cr = Number(parsed?.ChargeRate);
    const dr = Number(parsed?.DischargeRate);
    const mv = Number(parsed?.Voltage);
    const chargeRateW = Number.isFinite(cr) && cr > 0 && cr < 500000 ? Number((cr / 1000).toFixed(1)) : null;
    const dischargeRateW = Number.isFinite(dr) && dr > 0 && dr < 500000 ? Number((dr / 1000).toFixed(1)) : null;
    const voltageV = Number.isFinite(mv) && mv > 0 && mv < 100000 ? Number((mv / 1000).toFixed(2)) : null;
    const powerDrawW = chargeRateW ?? dischargeRateW ?? null;
    return { chargeRateW, dischargeRateW, powerDrawW, voltageV };
  } catch (_) {
    return empty;
  }
}

async function getWindowsCpuPowerW() {
  if (os.platform() !== 'win32') return null;
  const ps = [
    "$p = $null;",
    "foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) {",
    "  if ($null -eq $p) {",
    "    $s = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction SilentlyContinue | Where-Object { $_.SensorType -eq 'Power' -and $_.Name -match 'Package|CPU' } | Select-Object -First 1;",
    "    if ($s -and $s.Value -gt 0) { $p = [math]::Round([double]$s.Value, 1) }",
    "  }",
    "}",
    "if ($null -ne $p) { Write-Output $p }"
  ].join(' ');
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 4000);
  const val = Number.parseFloat(out);
  if (Number.isFinite(val) && val > 0 && val < 500) return Number(val.toFixed(1));
  return null;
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

function calculateOverallScore(data, interactiveResults = {}, stressResults = {}) {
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

  let worstNvme = null;
  for (const d of nvmeHealth) {
    const mt = `${d.mediaType || ''} ${d.type || ''} ${d.name || ''}`.toUpperCase();
    const isSSD = mt.includes('SSD') || mt.includes('NVME');
    let dScore = null;
    let dStatus = 'pass';
    let dDetail = '';

    if (
      (d.healthStatus && d.healthStatus.toLowerCase() !== 'healthy') ||
      (typeof d.readErrorsUncorrected === 'number' && d.readErrorsUncorrected > 0) ||
      (typeof d.writeErrorsUncorrected === 'number' && d.writeErrorsUncorrected > 0)
    ) {
      dScore = 15;
      dStatus = 'fail';
      dDetail = 'Bad — Errors/Failing';
    } else {
      if (typeof d.wearPercent === 'number') {
        if (d.wearPercent >= 95) {
          dScore = 25;
          dStatus = 'fail';
          dDetail = `Critical — High Wear (${d.wearPercent}%)`;
        } else if (d.wearPercent >= 80) {
          dScore = 55;
          dStatus = 'warn';
          dDetail = `Caution — High Wear (${d.wearPercent}%)`;
        }
      }
      if (typeof d.tempC === 'number') {
        if (isSSD) {
          if (d.tempC >= 80 && (dScore === null || 40 < dScore)) {
            dScore = 40;
            dStatus = 'fail';
            dDetail = `High SSD Temp (${d.tempC}°C)`;
          } else if (d.tempC >= 70 && d.tempC < 80 && (dScore === null || 75 < dScore)) {
            dScore = 75;
            dStatus = 'warn';
            dDetail = `Caution — Warm SSD (${d.tempC}°C)`;
          }
        } else {
          if (d.tempC >= 60 && (dScore === null || 35 < dScore)) {
            dScore = 35;
            dStatus = 'fail';
            dDetail = `High HDD Temp (${d.tempC}°C)`;
          } else if (d.tempC >= 50 && d.tempC < 60 && (dScore === null || 65 < dScore)) {
            dScore = 65;
            dStatus = 'warn';
            dDetail = `Caution — Warm HDD (${d.tempC}°C)`;
          }
        }
      }
    }

    if (dScore !== null && (!worstNvme || dScore < worstNvme.score)) {
      worstNvme = { score: dScore, status: dStatus, detail: dDetail };
    }
  }

  if (worstNvme) {
    storageScore = worstNvme.score;
    storageStatus = worstNvme.status;
    storageDetail = worstNvme.detail;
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
        || nvmeHealth.some(d => `${d.mediaType || ''} ${d.name || ''}`.toUpperCase().includes('SSD') || `${d.mediaType || ''} ${d.name || ''}`.toUpperCase().includes('NVME'));
      const anySmartOk = disks.some(d => (d.smartStatus || '').toLowerCase() === 'ok')
        || nvmeHealth.some(d => (d.healthStatus || '').toLowerCase() === 'healthy');
      storageScore = 100;
      storageDetail = hasSSD
        ? (anySmartOk ? 'SSD Healthy' : 'SSD (SMART N/A)')
        : (anySmartOk ? 'HDD Healthy' : 'HDD (SMART N/A)');
    }
  } else if (nvmeHealth.length > 0) {
    const hasSSD = nvmeHealth.some(d => `${d.mediaType || ''} ${d.name || ''}`.toUpperCase().includes('SSD') || `${d.mediaType || ''} ${d.name || ''}`.toUpperCase().includes('NVME'));
    storageScore = 100;
    storageDetail = hasSSD ? 'SSD Healthy' : 'Disk Healthy';
  }

  // Fold optional diskBench / surface sample result into Storage
  if (stressResults.diskBench?.status === 'fail') {
    storageScore = Math.min(storageScore, 20);
    storageStatus = 'fail';
    storageDetail = stressResults.diskBench.detail || 'Disk I/O Errors / Failed';
  } else if (stressResults.diskBench?.status === 'warn' && storageStatus !== 'fail') {
    storageScore = Math.min(storageScore, 60);
    storageStatus = 'warn';
    storageDetail = stressResults.diskBench.detail || 'Disk Slow / Latency Spikes';
  }

  breakdown.storage = { score: storageScore, weight: 20, status: storageStatus, detail: storageDetail };
  weightedSum += storageScore * 20;
  totalWeight += 20;

  // 3. CPU & Thermals (15%) — 100% Health-Based
  const temp = data.cpu?.temperature;
  let cpuScore = 100;
  let cpuStatus = 'pass';
  let cpuDetail = `${data.cpu?.cores || '?'} Cores`;
  if (typeof temp === 'number' && temp > 0) {
    if (temp < 70) { cpuScore = 100; cpuDetail = `${temp}°C (Cool)`; }
    else if (temp <= 85) { cpuScore = 75; cpuStatus = 'warn'; cpuDetail = `${temp}°C (Warm)`; }
    else { cpuScore = 40; cpuStatus = 'fail'; cpuDetail = `${temp}°C (Overheating)`; }
  }
  if (stressResults.cpuHeat?.status === 'pass') {
    cpuScore = 100;
    cpuStatus = 'pass';
    cpuDetail = stressResults.cpuHeat.detail || 'Heat Stress Passed';
  } else if (stressResults.cpuHeat?.status === 'warn') {
    cpuScore = 65;
    cpuStatus = 'warn';
    cpuDetail = stressResults.cpuHeat.detail || 'Heat Stress Warm';
  } else if (stressResults.cpuHeat?.status === 'fail') {
    cpuScore = 25;
    cpuStatus = 'fail';
    cpuDetail = stressResults.cpuHeat.detail || 'CPU Overheating';
  }
  breakdown.cpu = { score: cpuScore, weight: 15, status: cpuStatus, detail: cpuDetail };
  weightedSum += cpuScore * 15;
  totalWeight += 15;

  // 4. RAM / Memory (15%) — 100% Dynamic Health-Based (any slot count & any future capacity)
  const totalGb = data.memory?.totalGB || 0;
  const activeSlots = (data.memory?.slots || []).filter(s => (s.sizeGB || 0) > 0);
  const installedSlotsGb = activeSlots.reduce((sum, s) => sum + (s.sizeGB || 0), 0);
  const missingGb = installedSlotsGb - totalGb;
  const missingPct = installedSlotsGb > 0 ? (missingGb / installedSlotsGb) * 100 : 0;
  let ramScore = 100;
  let ramStatus = 'pass';
  let ramDetail = `${totalGb.toFixed(1)} GB RAM (Healthy)`;
  if (installedSlotsGb > 0 && missingPct > 20) {
    ramScore = 40;
    ramStatus = 'warn';
    ramDetail = `Expected ~${installedSlotsGb}GB (${activeSlots.length} stick${activeSlots.length > 1 ? 's' : ''}), usable ${totalGb.toFixed(1)}GB (${missingGb.toFixed(1)}GB missing)`;
  }
  if (stressResults.ramBench?.status === 'fail') {
    ramScore = 10;
    ramStatus = 'fail';
    ramDetail = stressResults.ramBench.detail || 'RAM Pattern Errors Detected';
  } else if (stressResults.ramBench?.status === 'warn') {
    ramScore = Math.min(ramScore, 70);
    ramStatus = 'warn';
    ramDetail = stressResults.ramBench.detail || 'Low RAM Bandwidth';
  }
  breakdown.ram = {
    score: ramScore,
    weight: 15,
    status: ramStatus,
    detail: ramDetail
  };
  weightedSum += ramScore * 15;
  totalWeight += 15;

  // 5. GPU & Display (10%) — Single-GPU & Dual-GPU Auto-Routed Scoring
  let gpuScore = 100;
  let gpuStatus = 'pass';
  let gpuDetail = data.graphics?.controllers?.[0]?.model || 'Standard Display';
  const gpuSlotScore = (st) => (st === 'fail' ? 20 : st === 'warn' ? 60 : 100);
  const igpuRes = stressResults.gpuIgpu;
  const dgpuRes = stressResults.gpuDgpu;

  if (igpuRes && dgpuRes) {
    const iScore = gpuSlotScore(igpuRes.status);
    const dScore = gpuSlotScore(dgpuRes.status);
    gpuScore = Math.min(iScore, dScore);
    gpuStatus = (igpuRes.status === 'fail' || dgpuRes.status === 'fail')
      ? 'fail'
      : (igpuRes.status === 'warn' || dgpuRes.status === 'warn')
        ? 'warn'
        : 'pass';
    if (dgpuRes.status === 'fail') gpuDetail = dgpuRes.detail || 'dGPU Overheating / Failed';
    else if (igpuRes.status === 'fail') gpuDetail = igpuRes.detail || 'iGPU Overheating / Failed';
    else gpuDetail = `iGPU ${igpuRes.status.toUpperCase()} • dGPU ${dgpuRes.status.toUpperCase()}`;
  } else if (dgpuRes) {
    gpuScore = gpuSlotScore(dgpuRes.status);
    gpuStatus = dgpuRes.status;
    gpuDetail = dgpuRes.detail || `dGPU ${dgpuRes.status.toUpperCase()}`;
  } else if (igpuRes) {
    gpuScore = gpuSlotScore(igpuRes.status);
    gpuStatus = igpuRes.status;
    gpuDetail = igpuRes.detail || `iGPU ${igpuRes.status.toUpperCase()}`;
  } else if (stressResults.gpuStress?.status === 'pass') {
    gpuScore = 100;
    gpuStatus = 'pass';
    gpuDetail = stressResults.gpuStress.detail || 'GPU Stress Passed';
  } else if (stressResults.gpuStress?.status === 'warn') {
    gpuScore = 60;
    gpuStatus = 'warn';
    gpuDetail = stressResults.gpuStress.detail || 'GPU Throttling / Warm';
  } else if (stressResults.gpuStress?.status === 'fail') {
    gpuScore = 20;
    gpuStatus = 'fail';
    gpuDetail = stressResults.gpuStress.detail || 'GPU Overheating / Failed';
  }
  breakdown.gpu = {
    score: gpuScore,
    weight: 10,
    status: gpuStatus,
    detail: gpuDetail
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

  let overall = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

  // Critical Hardware Safety Caps (a broken/locked laptop must NEVER get "Recommended Buy")
  const blockers = [];
  const blockersMm = [];
  if (stressResults.ramBench?.status === 'fail') {
    overall = Math.min(overall, 49);
    blockers.push('Failing RAM');
    blockersMm.push('RAM Error ရှိ');
  }
  if (breakdown.storage.status === 'fail') {
    overall = Math.min(overall, 55);
    blockers.push('Failing Disk');
    blockersMm.push('Disk ပျက်စီး/Error ရှိ');
  }
  if (typeof data.security?.biosLock === 'string' && data.security.biosLock.startsWith('LOCKED')) {
    overall = Math.min(overall, 55);
    blockers.push('BIOS Locked');
    blockersMm.push('BIOS Lock ကျနေ');
  }
  if (stressResults.cpuHeat?.status === 'fail') {
    overall = Math.min(overall, 55);
    blockers.push('CPU Overheating');
    blockersMm.push('CPU အပူလွန်');
  }
  if (stressResults.gpuStress?.status === 'fail' || stressResults.gpuIgpu?.status === 'fail' || stressResults.gpuDgpu?.status === 'fail') {
    overall = Math.min(overall, 55);
    blockers.push('GPU Overheating');
    blockersMm.push('GPU အပူလွန်');
  }
  if (stressResults.fanNoise?.status === 'warn') {
    overall = Math.max(0, overall - 5);
  } else if (stressResults.fanNoise?.status === 'fail') {
    overall = Math.min(overall, 55);
    blockers.push('Bad Cooling Fan');
    blockersMm.push('ပန်ကာပျက်/အသံဆိုး');
  }

  let grade = 'F';
  if (overall >= 95) grade = 'A+';
  else if (overall >= 85) grade = 'A';
  else if (overall >= 75) grade = 'B';
  else if (overall >= 60) grade = 'C';
  else if (overall >= 45) grade = 'D';

  let verdict;
  if (blockers.length > 0) {
    verdict = {
      label: `Major Issues: ${blockers.join(', ')}`,
      color: 'rose',
      burmese: `အရေးကြီးပြဿနာ (${blockersMm.join('၊ ')}) — မဝယ်မီ သေချာစစ်ပါ`
    };
  } else if (overall >= 80) {
    verdict = { label: 'Recommended Buy', color: 'emerald', burmese: 'ဝယ်ယူရန် သင့်တော်ပါတယ် (ကောင်းမွန်)' };
  } else if (overall >= 60) {
    verdict = { label: 'Caution / Negotiate', color: 'amber', burmese: 'ဈေးညှိဝယ်သင့် / အနည်းငယ်စစ်ဆေးရန်လို' };
  } else {
    verdict = { label: 'Major Issues Found', color: 'rose', burmese: 'ပြဿနာရှိနေပါတယ် — မဝယ်မီ သေချာစစ်ပါ' };
  }

  return { overall, grade, verdict, breakdown, blockers };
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
    winBios,
    batPower,
    cpuPowerW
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
    getWindowsBiosInfo(),
    getWindowsBatteryPower(),
    getWindowsCpuPowerW()
  ]);

  const gpuUtilizationPercent = dgpu.length === 0 ? await getWindowsGpuUtilization() : null;
  const resolvedCpuTemp = cpuTemp.main > 0
    ? Math.round(cpuTemp.main)
    : await getWindowsCpuTempFallback();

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
      temperature: resolvedCpuTemp,
      powerW: cpuPowerW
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
      voltage: battery.voltage || batPower.voltageV || null,
      chargeRateW: batPower.chargeRateW,
      dischargeRateW: batPower.dischargeRateW,
      powerDrawW: batPower.powerDrawW,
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
  const [cpuLoad, cpuTemp, mem, battery, dgpu, batPower, cpuPowerW] = await Promise.all([
    si.currentLoad().catch(() => ({})),
    si.cpuTemperature().catch(() => ({})),
    si.mem().catch(() => ({})),
    si.battery().catch(() => ({})),
    getNvidiaDgpuTelemetry().catch(() => []),
    getWindowsBatteryPower().catch(() => ({ chargeRateW: null, dischargeRateW: null, powerDrawW: null, voltageV: null })),
    getWindowsCpuPowerW().catch(() => null)
  ]);
  const mainCpuTemp = cpuTemp.main > 0
    ? Math.round(cpuTemp.main)
    : await getWindowsCpuTempFallback();
  if (thermalStressState.running && mainCpuTemp !== null) {
    if (thermalStressState.peakTempC === null || mainCpuTemp > thermalStressState.peakTempC) {
      thermalStressState.peakTempC = mainCpuTemp;
    }
  }
  const primaryDgpu = dgpu && dgpu.length ? dgpu[0] : null;
  return {
    cpuLoad: Math.round(cpuLoad.currentLoad || 0),
    cpuTemp: mainCpuTemp,
    cpuPowerW,
    gpuTemp: primaryDgpu?.tempC ?? null,
    gpuLoad: primaryDgpu?.utilizationPercent ?? null,
    gpuPowerW: primaryDgpu?.powerDrawW ?? null,
    gpuPowerLimitW: primaryDgpu?.powerLimitW ?? null,
    memUsedPercent: mem.total ? Math.round((mem.active / mem.total) * 100) : 0,
    batteryPercent: battery.percent ?? null,
    batteryChargeRateW: batPower.chargeRateW,
    batteryDischargeRateW: batPower.dischargeRateW,
    batteryPowerDrawW: batPower.powerDrawW,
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

// Quick Surface Sample (32MB random 1MB block read-verify, measuring max latency ms & I/O errors)
async function runQuickSurfaceSample(sizeMB = 32) {
  const tmpFile = path.join(os.tmpdir(), `laptopcheck_surface_${Date.now()}.bin`);
  const totalBlocks = Math.min(Math.max(Number(sizeMB) || 32, 16), 512);
  const blockSize = 1024 * 1024; // 1MB
  const writeBuf = Buffer.alloc(blockSize, 0x5C);

  let fd = null;
  let rfd = null;
  try {
    fd = fs.openSync(tmpFile, 'w');
    for (let i = 0; i < totalBlocks; i++) {
      fs.writeSync(fd, writeBuf);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    // Shuffle block indices for random-access read sample
    const indices = Array.from({ length: totalBlocks }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const readBuf = Buffer.alloc(blockSize);
    rfd = fs.openSync(tmpFile, 'r');
    let ioErrors = 0;
    let maxLatencyMs = 0;
    let totalLatencyMs = 0;

    for (const idx of indices) {
      const t0 = performance.now();
      try {
        const bytesRead = fs.readSync(rfd, readBuf, 0, blockSize, idx * blockSize);
        if (bytesRead !== blockSize || readBuf[0] !== 0x5C || readBuf[blockSize - 1] !== 0x5C) {
          ioErrors++;
        }
      } catch (_) {
        ioErrors++;
      }
      const lat = performance.now() - t0;
      if (lat > maxLatencyMs) maxLatencyMs = lat;
      totalLatencyMs += lat;
    }

    fs.closeSync(rfd);
    rfd = null;

    const avgLatencyMs = Number((totalLatencyMs / totalBlocks).toFixed(2));
    const maxLatRounded = Number(maxLatencyMs.toFixed(2));
    const status = ioErrors > 0 ? 'fail' : maxLatRounded >= 500 ? 'warn' : 'pass';
    const label = status === 'fail'
      ? `FAIL — ${ioErrors} I/O Error(s) Detected`
      : status === 'warn'
        ? `WARN — Latency Spike (${maxLatRounded}ms >= 500ms)`
        : `PASS — 0 I/O Errors (Max ${maxLatRounded}ms)`;

    return {
      ok: status !== 'fail',
      status,
      blocksTested: totalBlocks,
      sizeMB: totalBlocks,
      ioErrors,
      avgLatencyMs,
      maxLatencyMs: maxLatRounded,
      label
    };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) {} }
    if (rfd !== null) { try { fs.closeSync(rfd); } catch (_) {} }
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

// Dynamic Multi-Pass Deep RAM Stress Test (Shop: 35% Free RAM up to 768MB; Home: 55% Free RAM up to 1536MB)
async function runDeepRamStress(mode = 'shop') {
  const freeMB = Math.floor(os.freemem() / (1024 * 1024));
  const ratio = mode === 'home' ? 0.55 : 0.35;
  const maxSafeMB = mode === 'home' ? 1536 : 768;
  const targetMB = Math.max(128, Math.min(Math.floor(freeMB * ratio), maxSafeMB));
  const patterns = [0x00, 0xFF, 0x55, 0xAA, 0x3C];
  const buf = Buffer.alloc(targetMB * 1024 * 1024);

  let totalErrors = 0;
  const passBandwidths = [];
  const totalStart = performance.now();

  for (const pat of patterns) {
    const t0 = performance.now();
    buf.fill(pat);
    for (let i = 0; i < buf.length; i += 4096) {
      if (buf[i] !== pat) totalErrors++;
    }
    const sec = Math.max((performance.now() - t0) / 1000, 0.001);
    passBandwidths.push(Math.round((targetMB * 2) / sec));
  }

  const elapsedMs = Math.round(performance.now() - totalStart);
  const startBw = passBandwidths[0] || 0;
  const endBw = passBandwidths[passBandwidths.length - 1] || 0;
  const avgBw = Math.round(passBandwidths.reduce((a, b) => a + b, 0) / passBandwidths.length);
  const dropPct = startBw > 0 ? Math.round(((startBw - endBw) / startBw) * 100) : 0;

  return {
    ok: totalErrors === 0,
    mode,
    testedMB: targetMB,
    passes: patterns.length,
    errors: totalErrors,
    elapsedMs,
    startBandwidthMBs: startBw,
    endBandwidthMBs: endBw,
    bandwidthMBs: avgBw,
    dropPct,
    status: totalErrors === 0 ? `PASS — 0 Errors (${targetMB}MB × 5 Passes)` : `FAIL — ${totalErrors} Memory Errors`
  };
}

module.exports = {
  runFullScan,
  getLiveTelemetry,
  runDiskBenchmark,
  runQuickSurfaceSample,
  runRamTest,
  runDeepRamStress,
  runCpuStress,
  startCpuThermalStress,
  stopCpuThermalStress,
  calculateOverallScore
};
