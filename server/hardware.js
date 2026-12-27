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
  const psLuid = "$s=(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples; if($s){$g=@{}; foreach($c in $s){$m=[regex]::Match($c.InstanceName,'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+'); $k=if($m.Success){$m.Value}else{'default'}; $g[$k]=($g[$k]+$c.CookedValue)}; $g.GetEnumerator() | ForEach-Object {\"$($_.Key)=$([math]::Round($_.Value,1))\"}}";
  let out = await runCmd(`powershell -NoProfile -Command "${psLuid}"`, 4000);
  if (out) {
    const adapters = [];
    let total = 0;
    for (const line of out.split(/\r?\n/)) {
      const m = line.trim().match(/^([^=]+)=([0-9.]+)$/);
      if (m) {
        const v = Math.max(0, Math.min(100, Math.round(Number.parseFloat(m[2]))));
        if (Number.isFinite(v)) {
          adapters.push({ luid: m[1], load: v });
          total += v;
        }
      }
    }
    if (adapters.length) {
      return { total: Math.max(0, Math.min(100, total)), adapters };
    }
  }
  const psAll = "(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples | Measure-Object -Property CookedValue -Sum | Select-Object -ExpandProperty Sum";
  out = await runCmd(`powershell -NoProfile -Command "${psAll}"`, 4000);
  const val = Number.parseFloat(out);
  if (!Number.isFinite(val)) return null;
  const clamped = Math.max(0, Math.min(100, Math.round(val)));
  return { total: clamped, adapters: [{ luid: 'default', load: clamped }] };
}

let cachedPdhGpuLoad = null;
let lastPdhGpuPollAt = 0;
let pdhGpuPollInFlight = null;

async function getWindowsGpuUtilizationThrottled(minIntervalMs = 2500) {
  if (os.platform() !== 'win32') return null;
  const now = Date.now();
  if (now - lastPdhGpuPollAt < minIntervalMs) {
    return cachedPdhGpuLoad;
  }
  if (!pdhGpuPollInFlight) {
    pdhGpuPollInFlight = getWindowsGpuUtilization()
      .then((val) => {
        if (val !== null) cachedPdhGpuLoad = val;
        lastPdhGpuPollAt = Date.now();
        return cachedPdhGpuLoad;
      })
      .catch(() => cachedPdhGpuLoad)
      .finally(() => {
        pdhGpuPollInFlight = null;
      });
  }
  return pdhGpuPollInFlight;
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

async function getWindowsGpuErrorCodes() {
  if (os.platform() !== 'win32') return [];
  const ps = [
    "$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue);",
    "if ($gpus.Count -gt 0) {",
    "  @($gpus | ForEach-Object {",
    "    $ec = if ($null -ne $_.ConfigManagerErrorCode) { [int]$_.ConfigManagerErrorCode } else { 0 };",
    "    [PSCustomObject]@{ name = [string]$_.Name; errorCode = $ec }",
    "  }) | ConvertTo-Json -Compress",
    "}"
  ].join(' ');
  const out = await runCmd(`powershell -NoProfile -Command "${ps}"`, 5000);
  if (!out) return [];
  try {
    const parsed = JSON.parse(out);
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map(g => ({
      name: (g.name || '').trim(),
      errorCode: Number(g.errorCode) || 0
    }));
  } catch (_) {
    return [];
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

function applyDeductionScore(deductions, maxCap) {
  let score = 100;
  for (const d of deductions) {
    score -= d.points;
  }
  if (typeof maxCap === 'number') {
    score = Math.min(score, maxCap);
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

function calculateOverallScore(
  data,
  interactiveResults = {},
  stressResults = {},
  physicalResults = {},
  boardResults = {}
) {
  const breakdown = {};
  let totalWeight = 0;
  let weightedSum = 0;
  const globalCaps = []; // { cap, reason, reasonMm }

  const addGlobalCap = (cap, reason, reasonMm) => {
    globalCaps.push({ cap, reason, reasonMm });
  };

  const addCategory = (key, weight, score, status, detail, extra = {}) => {
    if (score === null) {
      breakdown[key] = { score: null, weight: 0, baseWeight: weight, status, detail, ...extra };
    } else {
      breakdown[key] = { score, weight, baseWeight: weight, status, detail, ...extra };
      weightedSum += score * weight;
      totalWeight += weight;
    }
  };

  // =========================================================================
  // 1. CPU & Thermals (18%) — Sustained Temp & Clock Stability
  // =========================================================================
  {
    const deductions = [];
    let cap = null;
    const cpuHeat = stressResults.cpuHeat || null;
    const sustainedTemp = typeof cpuHeat?.sustainedTempC === 'number'
      ? cpuHeat.sustainedTempC
      : (typeof cpuHeat?.peakTempC === 'number' ? cpuHeat.peakTempC : data.cpu?.temperature);
    const clockDropPct = typeof cpuHeat?.clockDropPct === 'number' ? cpuHeat.clockDropPct : 0;

    if (typeof sustainedTemp === 'number' && sustainedTemp > 0) {
      if (sustainedTemp >= 95) {
        deductions.push({ label: `Sustained ${sustainedTemp}°C (≥95°C)`, points: 30 });
        cap = Math.min(cap ?? 100, 65);
      } else if (sustainedTemp >= 90) {
        deductions.push({ label: `Sustained ${sustainedTemp}°C (90–94°C)`, points: 15 });
        cap = Math.min(cap ?? 100, 85);
      } else if (sustainedTemp >= 80) {
        deductions.push({ label: `Sustained ${sustainedTemp}°C (80–89°C)`, points: 5 });
      }
    }

    if (clockDropPct > 35) {
      deductions.push({ label: `Clock drop ${clockDropPct}% (>35%)`, points: 50 });
      cap = Math.min(cap ?? 100, 40);
    } else if (clockDropPct >= 20) {
      deductions.push({ label: `Clock drop ${clockDropPct}% (20–35%)`, points: 25 });
      cap = Math.min(cap ?? 100, 70);
    } else if (clockDropPct >= 10) {
      deductions.push({ label: `Clock drop ${clockDropPct}% (10–20%)`, points: 10 });
    }

    if (cpuHeat?.thermalShutdown) {
      deductions.push({ label: 'Thermal Shutdown', points: 50 });
      cap = Math.min(cap ?? 100, 40);
      addGlobalCap(50, 'CPU Thermal Shutdown', 'CPU အပူလွန်ပိတ်သွား');
    } else if (cpuHeat?.crash || cpuHeat?.wheaError) {
      deductions.push({ label: 'WHEA / Stress Crash', points: 70 });
      cap = Math.min(cap ?? 100, 20);
    } else if (cpuHeat?.status === 'fail' && deductions.length === 0) {
      deductions.push({ label: 'CPU Overheating / Failed', points: 35 });
      cap = Math.min(cap ?? 100, 65);
    } else if (cpuHeat?.status === 'warn' && deductions.length === 0) {
      deductions.push({ label: 'CPU Warm / Throttling', points: 15 });
      cap = Math.min(cap ?? 100, 85);
    }

    // Task 1: Core Speed & Scaling Check
    if (stressResults.cpuBench?.status === 'fail') {
      deductions.push({ label: 'CPU Core/Scaling Failure (<45%)', points: 70 });
      cap = Math.min(cap ?? 100, 20);
    } else if (stressResults.cpuBench?.status === 'warn') {
      deductions.push({ label: 'Low Multi-Core Scaling (45–64%)', points: 10 });
    }

    // Fan noise check folds into CPU cooling health
    if (stressResults.fanNoise?.status === 'fail') {
      deductions.push({ label: 'Faulty Cooling Fan', points: 35 });
      cap = Math.min(cap ?? 100, 55);
    } else if (stressResults.fanNoise?.status === 'warn') {
      deductions.push({ label: 'Noisy Cooling Fan', points: 10 });
    }

    const cpuScore = applyDeductionScore(deductions, cap);
    const cpuStatus = cpuScore >= 80 ? 'pass' : cpuScore >= 55 ? 'warn' : 'fail';
    const cpuDetail = cpuHeat?.detail
      || (typeof sustainedTemp === 'number' && sustainedTemp > 0
        ? `${sustainedTemp}°C (${sustainedTemp < 80 ? 'Cool' : sustainedTemp < 90 ? 'Warm' : 'Hot'})`
        : `${data.cpu?.cores || '?'} Cores`);
    addCategory('cpu', 18, cpuScore, cpuStatus, cpuDetail, { deductions, cap });
  }

  // =========================================================================
  // 2. Storage & SMART (17%) — Health, Media Errors, Temp & Speed
  // =========================================================================
  {
    const deductions = [];
    let cap = null;
    const disks = data.storage?.disks || [];
    const nvmeHealth = data.storage?.nvmeHealth || [];
    let detailParts = [];
    let storageFailing = false;

    for (const d of nvmeHealth) {
      const mt = `${d.mediaType || ''} ${d.type || ''} ${d.name || ''}`.toUpperCase();
      const isNvme = mt.includes('NVME') || mt.includes('SSD');
      const healthStr = (d.healthStatus || '').toLowerCase();
      const errCount = (Number(d.readErrorsUncorrected) || 0) + (Number(d.writeErrorsUncorrected) || 0);

      if (healthStr && healthStr !== 'healthy') {
        deductions.push({ label: `SMART ${d.healthStatus}`, points: 80 });
        cap = Math.min(cap ?? 100, 15);
        storageFailing = true;
        detailParts.push(`SMART ${d.healthStatus}`);
      }
      if (errCount > 10) {
        deductions.push({ label: `Media Errors (${errCount})`, points: 80 });
        cap = Math.min(cap ?? 100, 15);
        storageFailing = true;
        detailParts.push(`${errCount} Media Errors`);
      } else if (errCount > 0) {
        deductions.push({ label: `Media Errors (${errCount})`, points: 35 });
        cap = Math.min(cap ?? 100, 55);
        detailParts.push(`${errCount} Media Errors`);
      }

      if (typeof d.wearPercent === 'number') {
        const healthPct = Math.max(0, 100 - d.wearPercent);
        if (healthPct < 20) {
          deductions.push({ label: `Drive Health ${healthPct}% (<20%)`, points: 70 });
          cap = Math.min(cap ?? 100, 25);
          detailParts.push(`${healthPct}% Health`);
        } else if (healthPct < 50) {
          deductions.push({ label: `Drive Health ${healthPct}% (20–49%)`, points: 45 });
          cap = Math.min(cap ?? 100, 50);
          detailParts.push(`${healthPct}% Health`);
        } else if (healthPct < 70) {
          deductions.push({ label: `Drive Health ${healthPct}% (50–69%)`, points: 25 });
          cap = Math.min(cap ?? 100, 75);
          detailParts.push(`${healthPct}% Health`);
        } else if (healthPct < 90) {
          deductions.push({ label: `Drive Health ${healthPct}% (70–89%)`, points: 10 });
          cap = Math.min(cap ?? 100, 90);
          detailParts.push(`${healthPct}% Health`);
        }
      }

      if (typeof d.tempC === 'number') {
        if ((isNvme && d.tempC >= 70) || (!isNvme && d.tempC >= 55)) {
          deductions.push({ label: `Hot Drive (${d.tempC}°C)`, points: 15 });
          cap = Math.min(cap ?? 100, 80);
          detailParts.push(`${d.tempC}°C`);
        }
      }
    }

    if (nvmeHealth.length === 0 && disks.length > 0) {
      const hasFail = disks.some(d => {
        const st = (d.smartStatus || '').toLowerCase();
        return st && !['ok', 'unknown'].includes(st);
      });
      if (hasFail) {
        deductions.push({ label: 'SMART FAIL / Bad Sectors', points: 80 });
        cap = Math.min(cap ?? 100, 15);
        storageFailing = true;
        detailParts.push('SMART Warning / Bad Sectors');
      }
    }

    if (stressResults.diskBench?.status === 'fail') {
      deductions.push({ label: 'Severely Degraded Disk Speed (<50%)', points: 35 });
      cap = Math.min(cap ?? 100, 60);
      detailParts.push(stressResults.diskBench.detail || 'Severely Slow Disk');
    } else if (stressResults.diskBench?.status === 'warn') {
      deductions.push({ label: 'Sluggish Disk Speed', points: 15 });
      cap = Math.min(cap ?? 100, 85);
      detailParts.push(stressResults.diskBench.detail || 'Slow Disk');
    }

    if (stressResults.diskSurface?.status === 'fail') {
      deductions.push({ label: 'Surface Scan I/O / Bad Sectors', points: 80 });
      cap = Math.min(cap ?? 100, 15);
      storageFailing = true;
      detailParts.push(stressResults.diskSurface.detail || 'Surface I/O Errors');
    } else if (stressResults.diskSurface?.status === 'warn') {
      deductions.push({ label: 'Surface Latency / Media Warnings', points: 35 });
      cap = Math.min(cap ?? 100, 55);
      detailParts.push(stressResults.diskSurface.detail || 'Surface Warnings');
    }

    if (stressResults.diskSustained?.status === 'fail') {
      deductions.push({ label: 'Sustained Write I/O Error', points: 80 });
      cap = Math.min(cap ?? 100, 15);
      storageFailing = true;
      detailParts.push(stressResults.diskSustained.detail || 'Sustained Write Failed');
    } else if (stressResults.diskSustained?.status === 'warn') {
      deductions.push({ label: 'SLC Cache Collapse (>70% drop)', points: 15 });
      detailParts.push(stressResults.diskSustained.detail || 'SLC Cache Collapse');
    }

    const unverifiedSsd = disks.some(d => /SSD|NVME/i.test(`${d.type || ''} ${d.name || ''}`) && d.name && !isKnownStorageBrand(d.name));
    if (unverifiedSsd) {
      detailParts.push('Caution: Generic/Unknown SSD Brand');
    }

    if (storageFailing) {
      addGlobalCap(45, 'Failing Storage / SMART', 'Storage ပျက်စီး/SMART Error');
    }

    const storageScore = applyDeductionScore(deductions, cap);
    const storageStatus = storageScore >= 80 ? 'pass' : storageScore >= 55 ? 'warn' : 'fail';
    let storageDetail = detailParts.join(' • ');
    if (!storageDetail) {
      const hasSSD = disks.some(d => /SSD|NVME/i.test(d.type || ''))
        || nvmeHealth.some(d => /SSD|NVME/i.test(`${d.mediaType || ''} ${d.name || ''}`));
      storageDetail = hasSSD ? 'SSD Healthy' : (disks.length ? 'HDD Healthy' : 'SMART OK');
    }
    addCategory('storage', 17, storageScore, storageStatus, storageDetail, { deductions, cap });
  }

  // =========================================================================
  // 3. RAM / Memory (15%) — Bandwidth, Capacity Anomaly & Bit Errors
  // =========================================================================
  {
    const deductions = [];
    let cap = null;
    const totalGb = data.memory?.totalGB || 0;
    const activeSlots = (data.memory?.slots || []).filter(s => (s.sizeGB || 0) > 0);
    const installedSlotsGb = activeSlots.reduce((sum, s) => sum + (s.sizeGB || 0), 0);
    const missingGb = installedSlotsGb - totalGb;
    const missingPct = installedSlotsGb > 0 ? (missingGb / installedSlotsGb) * 100 : 0;
    let ramDetail = `${totalGb.toFixed(1)} GB RAM (Healthy)`;

    if (installedSlotsGb > 0 && missingPct > 20) {
      deductions.push({ label: `Unrecognized RAM (${missingGb.toFixed(1)}GB missing)`, points: 20 });
      cap = Math.min(cap ?? 100, 75);
      ramDetail = `Expected ~${installedSlotsGb}GB, usable ${totalGb.toFixed(1)}GB`;
    } else if (activeSlots.length === 1 && (data.memory?.slots || []).length >= 2) {
      deductions.push({ label: 'Single-Channel RAM', points: 5 });
    }

    if (stressResults.ramBench?.status === 'fail') {
      deductions.push({ label: 'RAM Bit / Pattern Errors', points: 75 });
      cap = Math.min(cap ?? 100, 20);
      ramDetail = stressResults.ramBench.detail || 'RAM Bit Errors Detected';
      addGlobalCap(45, 'RAM Bit Errors', 'RAM Bit Error တွေ့ရှိ');
    } else if (stressResults.ramBench?.status === 'warn') {
      deductions.push({ label: 'Degraded RAM Bandwidth', points: 20 });
      cap = Math.min(cap ?? 100, 75);
      ramDetail = stressResults.ramBench.detail || 'Low RAM Bandwidth';
    }

    const ramScore = applyDeductionScore(deductions, cap);
    const ramStatus = ramScore >= 80 ? 'pass' : ramScore >= 55 ? 'warn' : 'fail';
    addCategory('ram', 15, ramScore, ramStatus, ramDetail, { deductions, cap });
  }

  // =========================================================================
  // 4. GPU & Graphics (15%) — Adaptive Sustained Throughput, Thermals & Dual-GPU
  // =========================================================================
  {
    const controllers = data.graphics?.controllers || [];
    const isDiscrete = (c) => /nvidia|geforce|rtx|gtx|quadro|tesla|titan|radeon\s*rx|radeon\s*pro|firepro|arc\s*[a-z]\d|arc\s*pro/i.test(`${c.vendor || ''} ${c.model || ''}`);
    const hasDgpu = controllers.some(isDiscrete);
    const hasIgpu = controllers.some(c => !isDiscrete(c));
    const isDualGpu = controllers.length >= 2 && hasDgpu && hasIgpu;

    const scoreGpuSlot = (slot) => {
      if (!slot) return null;
      if (typeof slot.score === 'number') {
        return {
          score: Math.max(0, Math.min(100, Math.round(slot.score))),
          status: slot.status || (slot.score >= 80 ? 'pass' : slot.score >= 55 ? 'warn' : 'fail'),
          detail: slot.detail || `Score ${slot.score}/100`,
          deductions: Array.isArray(slot.deductions) ? slot.deductions : [],
          cap: typeof slot.cap === 'number' ? slot.cap : null,
          flags: slot.flags || {}
        };
      }
      const fallbackScore = slot.status === 'fail' ? 20 : slot.status === 'warn' ? 65 : 100;
      return {
        score: fallbackScore,
        status: slot.status || 'pass',
        detail: slot.detail || `GPU ${(slot.status || 'pass').toUpperCase()}`,
        deductions: [],
        cap: null,
        flags: slot.flags || {}
      };
    };

    const igpuRes = scoreGpuSlot(stressResults.gpuIgpu);
    const dgpuRes = scoreGpuSlot(stressResults.gpuDgpu);
    const singleRes = scoreGpuSlot(stressResults.gpuStress);

    let gpuScore = 100;
    let gpuStatus = 'pass';
    let gpuDetail = controllers[0]?.model || 'Standard Display';
    let gpuCap = null;
    let gpuDeductions = [];

    const checkGpuGlobalCaps = (res) => {
      if (!res?.flags) return;
      if (res.flags.hardCrash) {
        addGlobalCap(40, 'GPU Hard Freeze / BSOD', 'GPU Crash/Freeze ဖြစ်');
      } else if (res.flags.artifacts || res.flags.vramFail || res.flags.code43Fallback) {
        addGlobalCap(50, 'GPU Artifacts / Dead dGPU', 'GPU Artifact သို့မဟုတ် dGPU ပျက်');
      }
    };

    if (igpuRes && dgpuRes) {
      const anyFail = igpuRes.status === 'fail' || dgpuRes.status === 'fail' || igpuRes.score === 0 || dgpuRes.score === 0;
      gpuScore = Math.min(igpuRes.score, dgpuRes.score);
      if (anyFail) {
        gpuStatus = 'fail';
        if (igpuRes.score === 0 || dgpuRes.score === 0) {
          gpuScore = 0;
        }
      } else {
        gpuStatus = (igpuRes.status === 'warn' || dgpuRes.status === 'warn') ? 'warn' : 'pass';
      }
      gpuDeductions = [...igpuRes.deductions, ...dgpuRes.deductions];
      gpuCap = (typeof igpuRes.cap === 'number' && typeof dgpuRes.cap === 'number')
        ? Math.min(igpuRes.cap, dgpuRes.cap)
        : (typeof igpuRes.cap === 'number' ? igpuRes.cap : dgpuRes.cap);
      gpuDetail = `iGPU ${igpuRes.score}/100 • dGPU ${dgpuRes.score}/100`;
      checkGpuGlobalCaps(igpuRes);
      checkGpuGlobalCaps(dgpuRes);
    } else if (dgpuRes) {
      gpuScore = dgpuRes.score;
      gpuStatus = dgpuRes.status;
      gpuDetail = dgpuRes.detail;
      gpuDeductions = dgpuRes.deductions;
      gpuCap = dgpuRes.cap;
      checkGpuGlobalCaps(dgpuRes);
    } else if (igpuRes) {
      gpuScore = igpuRes.score;
      gpuDeductions = igpuRes.deductions;
      gpuCap = igpuRes.cap;
      if (isDualGpu) {
        gpuScore = Math.min(gpuScore, 80);
        gpuCap = Math.min(gpuCap ?? 100, 80);
        gpuDetail = `${igpuRes.detail} • Cap 80 (dGPU Untested)`;
        gpuStatus = gpuScore >= 80 ? 'warn' : (gpuScore >= 55 ? 'warn' : 'fail');
      } else {
        gpuStatus = igpuRes.status;
        gpuDetail = igpuRes.detail;
      }
      checkGpuGlobalCaps(igpuRes);
    } else if (singleRes) {
      gpuScore = singleRes.score;
      gpuStatus = singleRes.status;
      gpuDetail = singleRes.detail;
      gpuDeductions = singleRes.deductions;
      gpuCap = singleRes.cap;
      checkGpuGlobalCaps(singleRes);
    }

    // Task 2: Video Memory (VRAM) Check — independent iGPU / dGPU / legacy keys
    const vramEntries = [
      { key: 'gpuVramIgpu', label: 'iGPU VRAM', item: stressResults.gpuVramIgpu },
      { key: 'gpuVramDgpu', label: 'dGPU VRAM', item: stressResults.gpuVramDgpu },
      { key: 'gpuVram', label: 'VRAM', item: stressResults.gpuVram }
    ].filter(e => e.item && e.item.status);
    const failedVram = vramEntries.find(e => e.item.status === 'fail');
    const warnVram = vramEntries.find(e => e.item.status === 'warn');
    if (failedVram) {
      gpuScore = Math.min(Math.max(0, gpuScore - 70), 20);
      gpuCap = Math.min(gpuCap ?? 100, 20);
      gpuStatus = 'fail';
      gpuDetail = failedVram.item.detail || `${failedVram.label} Verification Failed`;
      addGlobalCap(50, 'GPU VRAM Failure', 'GPU VRAM Error တွေ့ရှိ');
    } else if (warnVram) {
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • ${warnVram.label} Partial`;
    }

    // Pre-Flight: Windows ConfigManagerErrorCode (Code 43 = dead/faulty GPU silicon or VBIOS)
    const code43Gpu = controllers.find(c => Number(c.errorCode) === 43);
    const otherErrGpu = !code43Gpu && controllers.find(c => Number(c.errorCode) > 0);
    if (code43Gpu) {
      gpuDeductions.push({ label: `Windows Code 43 (${code43Gpu.model || 'GPU'})`, points: 75 });
      gpuScore = Math.min(gpuScore, 25);
      gpuCap = Math.min(gpuCap ?? 100, 25);
      gpuStatus = 'fail';
      gpuDetail = `Windows Code 43 Fault (${code43Gpu.model || 'GPU'})`;
      addGlobalCap(50, 'GPU Hardware Fault (Windows Code 43)', 'GPU Code 43 Error တွေ့ရှိ');
    } else if (otherErrGpu) {
      gpuDeductions.push({ label: `GPU Device Error Code ${otherErrGpu.errorCode}`, points: 15 });
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • Device Error Code ${otherErrGpu.errorCode}`;
    }

    addCategory('gpu', 15, gpuScore, gpuStatus, gpuDetail, { deductions: gpuDeductions, cap: gpuCap, isDualGpu });
  }

  // =========================================================================
  // 5. Battery Health (15%) — N/A on Desktops, Swollen Battery Cap <= 35
  // =========================================================================
  {
    const deductions = [];
    let cap = null;
    const swollen = Boolean(physicalResults.swollenBattery || boardResults.swollenBattery);
    const missingLaptopBattery = Boolean(physicalResults.missingBattery);

    if (swollen) {
      deductions.push({ label: 'Swollen Battery (Fire Hazard)', points: 95 });
      cap = 5;
      addGlobalCap(35, 'Swollen Battery (Safety Hazard)', 'ဘက်ထရီဖောင်းနေ (အန္တရာယ်ရှိ)');
      addCategory('battery', 15, 5, 'fail', 'SWOLLEN BATTERY — Safety Hazard', { deductions, cap });
    } else if (missingLaptopBattery) {
      deductions.push({ label: 'Battery Missing (Laptop)', points: 85 });
      cap = 15;
      addCategory('battery', 15, 15, 'fail', 'Battery Missing', { deductions, cap });
    } else if (data.battery && data.battery.hasBattery) {
      if (typeof data.battery.healthPercent === 'number') {
        const health = data.battery.healthPercent;
        if (health < 30) {
          deductions.push({ label: `Battery Health ${health}% (<30%)`, points: 70 });
          cap = Math.min(cap ?? 100, 25);
        } else if (health < 50) {
          deductions.push({ label: `Battery Health ${health}% (30–49%)`, points: 45 });
          cap = Math.min(cap ?? 100, 50);
        } else if (health < 70) {
          deductions.push({ label: `Battery Health ${health}% (50–69%)`, points: 25 });
          cap = Math.min(cap ?? 100, 75);
        } else if (health < 85) {
          deductions.push({ label: `Battery Health ${health}% (70–84%)`, points: 10 });
          cap = Math.min(cap ?? 100, 90);
        }
        if (typeof data.battery.cycleCount === 'number' && data.battery.cycleCount > 600) {
          deductions.push({ label: `High Cycles (${data.battery.cycleCount})`, points: 5 });
        }
        const hasAcDrain = stressResults.acDrain?.status === 'warn' || stressResults.acDrain?.status === 'fail';
        if (hasAcDrain) {
          deductions.push({ label: 'AC Power Drain (Undersized Charger)', points: 15 });
          cap = Math.min(cap ?? 100, 85);
        }
        const batScore = applyDeductionScore(deductions, cap);
        const batStatus = batScore >= 80 ? 'pass' : batScore >= 55 ? 'warn' : 'fail';
        const batDetail = hasAcDrain ? `${health}% Health • AC Power Drain` : `${health}% Health`;
        addCategory('battery', 15, batScore, batStatus, batDetail, { deductions, cap });
      } else {
        addCategory('battery', 15, null, 'na', 'Unknown (Sensor N/A)');
      }
    } else {
      addCategory('battery', 15, null, 'na', 'No Battery (AC/Desktop)');
    }
  }

  // =========================================================================
  // 6. Interactive Tests (8%) — Dynamic N/A if none tested
  // =========================================================================
  {
    const scoredKeys = Object.keys(interactiveResults).filter(
      k => interactiveResults[k] === 'pass' || interactiveResults[k] === 'fail'
    );
    if (scoredKeys.length > 0) {
      const passed = scoredKeys.filter(k => interactiveResults[k] === 'pass').length;
      const failedKeys = scoredKeys.filter(k => interactiveResults[k] === 'fail');
      const deductions = [];
      let cap = null;

      for (const k of failedKeys) {
        if (k === 'display') {
          deductions.push({ label: 'Display Defect', points: 40 });
          cap = Math.min(cap ?? 100, 55);
        } else if (k === 'keyboard' || k === 'touchpad' || k === 'audio') {
          deductions.push({ label: `${k} Failed`, points: 30 });
          cap = Math.min(cap ?? 100, 65);
        } else {
          deductions.push({ label: `${k} Failed`, points: 15 });
          cap = Math.min(cap ?? 100, 85);
        }
      }

      const intScore = applyDeductionScore(deductions, cap);
      const intStatus = failedKeys.length === 0 ? 'pass' : intScore >= 60 ? 'warn' : 'fail';
      addCategory('interactive', 8, intScore, intStatus, `${passed}/${scoredKeys.length} Passed`, { deductions, cap });
    } else {
      addCategory('interactive', 8, null, 'pending', 'Run Interactive Tests');
    }
  }

  // =========================================================================
  // 7. Physical & Cosmetic (7%) — Grade A/B/C, Hinges, Liquid Corrosion
  // =========================================================================
  {
    const grade = physicalResults.cosmeticGrade || null; // 'A', 'B', 'C'
    const flags = physicalResults.flags || {};
    const hasAnyInput = Boolean(grade || Object.values(flags).some(Boolean));

    if (hasAnyInput) {
      const deductions = [];
      let cap = null;
      const notes = [];

      if (grade === 'B') {
        deductions.push({ label: 'Cosmetic Grade B', points: 10 });
        cap = Math.min(cap ?? 100, 90);
        notes.push('Grade B');
      } else if (grade === 'C') {
        deductions.push({ label: 'Cosmetic Grade C', points: 25 });
        cap = Math.min(cap ?? 100, 75);
        notes.push('Grade C');
      } else if (grade === 'A') {
        notes.push('Grade A');
      }

      if (flags.crackedBezelOrLooseHinge) {
        deductions.push({ label: 'Cracked Bezel / Loose Hinge', points: 40 });
        cap = Math.min(cap ?? 100, 55);
        notes.push('Cracked/Loose Hinge');
      }
      if (flags.brokenHingeOrBentChassis) {
        deductions.push({ label: 'Broken Hinge / Bent Chassis', points: 65 });
        cap = Math.min(cap ?? 100, 30);
        notes.push('Broken Hinge/Chassis');
      }
      if (flags.liquidCorrosion) {
        deductions.push({ label: 'Liquid Residue / Corrosion', points: 80 });
        cap = Math.min(cap ?? 100, 15);
        notes.push('Liquid Corrosion');
        addGlobalCap(45, 'Liquid Residue / Corrosion', 'ရေဝင်/ဆားပေါက်လက္ခဏာ');
      }

      const physScore = applyDeductionScore(deductions, cap);
      const physStatus = physScore >= 80 ? 'pass' : physScore >= 55 ? 'warn' : 'fail';
      addCategory('physical', 7, physScore, physStatus, notes.join(' • ') || 'Inspected', { deductions, cap });
    } else {
      addCategory('physical', 7, null, 'pending', 'Inspect Physical Condition');
    }
  }

  // =========================================================================
  // 8. Motherboard, Ports & Locks (5%) — BIOS/MDM Lock Cap <= 40
  // =========================================================================
  {
    const deductions = [];
    let cap = null;
    const notes = [];
    const autoBiosLocked = typeof data.security?.biosLock === 'string' && data.security.biosLock.startsWith('LOCKED');
    const flags = boardResults.flags || {};

    if (autoBiosLocked || flags.biosOrMdmLock) {
      deductions.push({ label: 'BIOS / MDM / Activation Lock', points: 85 });
      cap = Math.min(cap ?? 100, 10);
      notes.push('BIOS/MDM LOCKED');
      addGlobalCap(40, 'BIOS / MDM / Activation Lock', 'BIOS/MDM Lock ကျနေ');
    }
    if (flags.looseChargingPort) {
      deductions.push({ label: 'Loose Charging Port', points: 40 });
      cap = Math.min(cap ?? 100, 55);
      notes.push('Loose Charge Port');
    }
    if (flags.multipleDeadPortsOrWifi) {
      deductions.push({ label: 'Dead Wi-Fi / LAN / Multi-USB', points: 35 });
      cap = Math.min(cap ?? 100, 60);
      notes.push('Dead Wi-Fi/Ports');
    } else if (flags.singleDeadUsbOrBt) {
      deductions.push({ label: '1 Dead USB or BT Fault', points: 15 });
      cap = Math.min(cap ?? 100, 85);
      notes.push('1 Dead USB/BT');
    }

    const boardScore = applyDeductionScore(deductions, cap);
    const boardStatus = boardScore >= 80 ? 'pass' : boardScore >= 55 ? 'warn' : 'fail';
    addCategory('motherboard', 5, boardScore, boardStatus, notes.join(' • ') || 'Unlocked • Ports OK', { deductions, cap });
  }

  // =========================================================================
  // Weighted Normalization & Global Overall Safety Caps
  // =========================================================================
  let overall = totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;

  const blockers = [];
  const blockersMm = [];
  let appliedGlobalCap = null;
  for (const gc of globalCaps) {
    if (appliedGlobalCap === null || gc.cap < appliedGlobalCap) {
      appliedGlobalCap = gc.cap;
    }
    if (!blockers.includes(gc.reason)) blockers.push(gc.reason);
    if (!blockersMm.includes(gc.reasonMm)) blockersMm.push(gc.reasonMm);
  }
  if (appliedGlobalCap !== null) {
    overall = Math.min(overall, appliedGlobalCap);
  }

  let grade = 'F';
  if (overall >= 95) grade = 'A+';
  else if (overall >= 85) grade = 'A';
  else if (overall >= 70) grade = 'B';
  else if (overall >= 55) grade = 'C';
  else if (overall >= 40) grade = 'D';

  // Buyer-Focused Verdicts
  let verdict;
  if (blockers.length > 0 || overall < 55) {
    verdict = {
      label: blockers.length > 0 ? `Walk Away / Avoid (${blockers.join(', ')})` : 'Walk Away / Avoid',
      color: 'rose',
      burmese: blockers.length > 0
        ? `မဝယ်သင့်ပါ (${blockersMm.join('၊ ')})`
        : 'မဝယ်သင့်ပါ — စွမ်းဆောင်ရည်/အရည်အသွေး ကျဆင်းနေ'
    };
  } else if (overall >= 85) {
    verdict = {
      label: 'Strong Buy',
      color: 'emerald',
      burmese: 'ဝယ်ယူရန် အလွန်သင့်တော် (ကျဆင်းမှုနည်း)'
    };
  } else if (overall >= 70) {
    verdict = {
      label: 'Buy / Light Negotiate',
      color: 'cyan',
      burmese: 'ဝယ်ယူရန်သင့် / အနည်းငယ်ဈေးညှိဝယ်သင့်'
    };
  } else {
    verdict = {
      label: 'Negotiate Price Down',
      color: 'amber',
      burmese: 'ဈေးချညှိဝယ်သင့် — အသုံးပြုထားမှု/ကျဆင်းမှု သိသာ'
    };
  }

  return { overall, grade, verdict, breakdown, blockers, appliedGlobalCap, totalWeight };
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
    cpuPowerW,
    winGpuErrors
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
    getWindowsCpuPowerW(),
    getWindowsGpuErrorCodes()
  ]);

  const pdhInit = dgpu.length === 0 ? await getWindowsGpuUtilization() : null;
  const gpuUtilizationPercent = pdhInit ? pdhInit.total : null;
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

  const totalMemGB = (mem.total || os.totalmem()) / (1024 ** 3);
  const isDiscreteGpu = (g) => {
    const m = `${g.vendor || ''} ${g.model || ''}`.toLowerCase();
    if (/nvidia|geforce|rtx|gtx|quadro|tesla|radeon\s+rx|radeon\s+pro|arc\s+[ab]\d/.test(m)) return true;
    return (g.vram || 0) >= 3072;
  };
  const matchGpuErrorCode = (model) => {
    if (!Array.isArray(winGpuErrors) || !winGpuErrors.length) return 0;
    const target = (model || '').toLowerCase();
    const hit = winGpuErrors.find(e => e.name && (e.name.toLowerCase() === target || e.name.toLowerCase().includes(target) || target.includes(e.name.toLowerCase())));
    return hit ? hit.errorCode : 0;
  };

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
      totalGB: totalMemGB,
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
        vramMB: g.vram || 0,
        sharedVramGB: isDiscreteGpu(g) ? null : Math.round((totalMemGB / 2) * 10) / 10,
        errorCode: matchGpuErrorCode(g.model)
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

function startCpuThermalStress(durationSec = 30, reserveThreads = 0) {
  stopCpuThermalStress();
  const safeDur = Math.min(Math.max(Number(durationSec) || 30, 5), 300);
  const safeReserve = Math.max(0, Math.floor(Number(reserveThreads) || 0));
  const threads = Math.max(1, Math.min(os.cpus().length || 1, 128) - safeReserve);
  const workerCode = safeReserve > 0
    ? `
      function burnCycle() {
        const end = Date.now() + 16;
        let x = 0;
        while (Date.now() < end) {
          for (let i = 0; i < 50000; i++) x += Math.sqrt(i * 1.234567);
        }
        setTimeout(burnCycle, 4);
      }
      burnCycle();
    `
    : `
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
  let gpuLoad = primaryDgpu?.utilizationPercent ?? null;
  let gpuLoadSource = gpuLoad !== null ? 'nvidia-smi' : null;
  let igpuLoad = null;
  let igpuLoadSource = null;
  if (os.platform() === 'win32') {
    const pdhData = await getWindowsGpuUtilizationThrottled().catch(() => null);
    if (pdhData !== null) {
      const adapters = Array.isArray(pdhData.adapters) ? pdhData.adapters : [];
      let resolvedIgpuLoad = pdhData.total;
      if (gpuLoad !== null && adapters.length >= 2) {
        // Match the adapter closest to nvidia-smi dGPU load and pick the highest remaining adapter as iGPU
        let dgpuIdx = 0;
        let minDiff = Infinity;
        adapters.forEach((a, idx) => {
          const diff = Math.abs(a.load - gpuLoad);
          if (diff < minDiff) {
            minDiff = diff;
            dgpuIdx = idx;
          }
        });
        const otherAdapters = adapters.filter((_, idx) => idx !== dgpuIdx);
        resolvedIgpuLoad = otherAdapters.length
          ? Math.max(...otherAdapters.map(a => a.load))
          : Math.max(0, pdhData.total - gpuLoad);
      } else if (gpuLoad !== null && gpuLoad > 5 && adapters.length === 1) {
        resolvedIgpuLoad = Math.max(0, pdhData.total - gpuLoad);
      }
      igpuLoad = Math.max(0, Math.min(100, Math.round(resolvedIgpuLoad)));
      igpuLoadSource = 'Win PDH';
      if (gpuLoad === null) {
        gpuLoad = pdhData.total;
        gpuLoadSource = 'Win PDH';
      }
    }
  }
  return {
    cpuLoad: Math.round(cpuLoad.currentLoad || 0),
    cpuTemp: mainCpuTemp,
    cpuPowerW,
    gpuTemp: primaryDgpu?.tempC ?? null,
    gpuLoad,
    gpuLoadSource,
    igpuLoad,
    igpuLoadSource,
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
  const threadsUsed = Math.max(1, Math.min(os.cpus().length, 128));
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
    for (let i = 0; i < buf.length; i += 64) {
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
    passSpeeds: passBandwidths,
    dropPct,
    status: totalErrors === 0 ? `PASS — 0 Errors (${targetMB}MB × 5 Passes)` : `FAIL — ${totalErrors} Memory Errors`
  };
}

const KNOWN_STORAGE_BRANDS_RE = /samsung|wd|western\s*digital|wdc|sk\s*hynix|hynix|micron|kioxia|crucial|intel|kingston|sandisk|seagate|toshiba|solidigm|phison|corsair|sabrent|adata|lexar|teamgroup|team\s*group|transcend|patriot|msi|asus|gigabyte|hp|dell|lenovo|apple|hitachi|hgst|fujitsu|pny|apacer|netac|hikvision|ymtc|zhitai|biwin|foresee|union\s*memory|\b(hfm|hfs|bc7|bc9|mzvl|pm9|mtfdk|kbg|kxg|sn5|sn7|sn8|pc7|pc8)[a-z0-9]*/i;

function isKnownStorageBrand(name) {
  if (!name || typeof name !== 'string') return true;
  return KNOWN_STORAGE_BRANDS_RE.test(name);
}

// Separate Dedicated Sustained Write Test (1GB in 128MB chunks; dynamic 512MB cap if free space < 2GB)
async function runSustainedWriteTest() {
  const tmpDir = os.tmpdir();
  let totalMB = 1024;
  try {
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(tmpDir);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      const freeGB = freeBytes / (1024 * 1024 * 1024);
      if (Number.isFinite(freeGB) && freeGB < 2) {
        totalMB = 512;
      }
    }
  } catch (_) {}

  const chunkMB = 128;
  const chunks = Math.max(2, Math.floor(totalMB / chunkMB));
  const tmpFile = path.join(tmpDir, `laptopcheck_sustained_${Date.now()}.bin`);
  const buf = Buffer.alloc(chunkMB * 1024 * 1024, 0xA5);
  let fd = null;

  try {
    fd = fs.openSync(tmpFile, 'w');
    const chunkSpeeds = [];
    for (let i = 0; i < chunks; i++) {
      const t0 = performance.now();
      fs.writeSync(fd, buf, 0, buf.length, i * buf.length);
      fs.fsyncSync(fd);
      const sec = Math.max((performance.now() - t0) / 1000, 0.001);
      chunkSpeeds.push(Math.round(chunkMB / sec));
    }
    const firstChunkMBs = chunkSpeeds[0] || 0;
    const lastChunkMBs = chunkSpeeds[chunkSpeeds.length - 1] || 0;
    const avgMBs = Math.round(chunkSpeeds.reduce((a, b) => a + b, 0) / chunkSpeeds.length);
    const dropPct = firstChunkMBs > 0 ? Math.max(0, Math.round(((firstChunkMBs - lastChunkMBs) / firstChunkMBs) * 100)) : 0;
    const slcCacheCollapse = dropPct > 70;

    return {
      ok: true,
      totalMB: chunks * chunkMB,
      chunkMB,
      chunks,
      firstChunkMBs,
      lastChunkMBs,
      avgMBs,
      chunkSpeeds,
      dropPct,
      slcCacheCollapse,
      status: slcCacheCollapse ? 'warn' : 'pass',
      detail: slcCacheCollapse
        ? `SLC Cache Collapse (-${dropPct}%: ${firstChunkMBs} → ${lastChunkMBs} MB/s)`
        : `Sustained OK (${firstChunkMBs} → ${lastChunkMBs} MB/s, -${dropPct}%)`
    };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (_) {} }
    try { fs.unlinkSync(tmpFile); } catch (_) {}
  }
}

module.exports = {
  runFullScan,
  getLiveTelemetry,
  runDiskBenchmark,
  runSustainedWriteTest,
  runQuickSurfaceSample,
  runRamTest,
  runDeepRamStress,
  runCpuStress,
  startCpuThermalStress,
  stopCpuThermalStress,
  calculateOverallScore,
  isKnownStorageBrand
};
