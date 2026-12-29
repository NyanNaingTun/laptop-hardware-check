const si = require('systeminformation');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec, execFile, fork, spawn } = require('child_process');
const { Worker } = require('worker_threads');
const gpuLogic = require('../public/gpu-logic');

function runCmd(cmd, timeoutMs = 4000) {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) return resolve('');
      resolve((stdout || '').trim());
    });
  });
}

function runExecFile(file, args = [], timeoutMs = 4000) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve('');
        resolve((stdout || '').trim());
      });
    } catch (_) {
      resolve('');
    }
  });
}

function runPs(psScript, timeoutMs = 5000) {
  if (os.platform() !== 'win32') return Promise.resolve('');
  return runExecFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    timeoutMs
  );
}

// =========================================================================
// GPU Stress State (Optimus D3cold nvidia-smi Pause & PDH Slot Attribution)
// =========================================================================
let gpuStressState = { active: false, slot: null, isDiscrete: false };
let lastScanTopology = { hasDgpu: false, hasIgpu: false, isDualGpu: false };

function setGpuStressState(next = {}) {
  if (!next || typeof next !== 'object') {
    gpuStressState = { active: false, slot: null, isDiscrete: false };
  } else {
    const active = Boolean(next.active);
    const slot = active && (next.slot === 'igpu' || next.slot === 'dgpu') ? next.slot : null;
    const isDiscrete = active ? Boolean(next.isDiscrete) : false;
    gpuStressState = { active, slot, isDiscrete };
  }
  return { ...gpuStressState };
}

function getGpuStressState() {
  return { ...gpuStressState };
}

// =========================================================================
// Probe-Once Capability Cache: nvidia-smi
// =========================================================================
let nvidiaSmiProbed = false;
let cachedNvidiaSmiPath = null;
let nvidiaSmiProbePromise = null;

async function resolveNvidiaSmiPath() {
  if (nvidiaSmiProbed) return cachedNvidiaSmiPath;
  if (nvidiaSmiProbePromise) return nvidiaSmiProbePromise;

  nvidiaSmiProbePromise = (async () => {
    const candidates = os.platform() === 'win32'
      ? [
          path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'nvidia-smi.exe'),
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')
        ]
      : ['/usr/bin/nvidia-smi', '/usr/local/bin/nvidia-smi'];

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          cachedNvidiaSmiPath = candidate;
          nvidiaSmiProbed = true;
          return cachedNvidiaSmiPath;
        }
      } catch (_) {}
    }

    const fallbackBin = os.platform() === 'win32' ? 'nvidia-smi.exe' : 'nvidia-smi';
    const probeOut = await runExecFile(fallbackBin, ['--version'], 1500);
    cachedNvidiaSmiPath = probeOut ? fallbackBin : null;
    nvidiaSmiProbed = true;
    return cachedNvidiaSmiPath;
  })().finally(() => {
    nvidiaSmiProbePromise = null;
  });

  return nvidiaSmiProbePromise;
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

  const raw = (await runPs(psScript, 5000)).toUpperCase();
  if (raw.includes('LOCKED') && !raw.includes('UNLOCKED')) {
    return 'LOCKED (BIOS Password Set!)';
  }
  if (raw.includes('UNLOCKED')) {
    return 'Unlocked (No BIOS Password)';
  }
  return 'Unknown — Verify in BIOS (F2/F10/Del) or Run as Admin';
}

async function getNvidiaDgpuTelemetry(options = {}) {
  // Pause nvidia-smi during active iGPU stress to prevent Optimus D3cold wake stutters
  if (!options.ignoreStressPause && gpuStressState.active && !gpuStressState.isDiscrete) {
    return [];
  }
  const smiPath = await resolveNvidiaSmiPath();
  if (!smiPath) return [];

  const out = await runExecFile(
    smiPath,
    ['--query-gpu=name,temperature.gpu,memory.total,utilization.gpu,power.draw,power.limit', '--format=csv,noheader,nounits'],
    2500
  );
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

// =========================================================================
// Persistent Single PowerShell Telemetry Worker (win32)
// Eliminates 2s CLR cold-starts & si.cpuTemperature/si.battery/si.mem storms
// =========================================================================
let psTelemetryProc = null;
let psTelemetrySnapshot = null;
let psTelemetryStdoutBuf = '';
let psTelemetryManuallyStopped = false;
let psTelemetryRestartTimestamps = [];
let psTelemetryRestartTimer = null;
let cachedDxgiMap = {}; // { luidLower: { name, isDiscrete, software } }
let knownDgpuLuid = null;

function buildPersistentWinTelemetryScript() {
  return [
    '& {',
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)',
    '',
    '# 1. Boot-cached static DXGI AdapterLuid -> Description map (zero D3cold wake during stress)',
    '$dxgiAdapters = @{}',
    'try {',
    "  $dxgiCs = @'",
    'using System;',
    'using System.Collections.Generic;',
    'using System.Runtime.InteropServices;',
    'public static class FlameLionDxgiEnum {',
    '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
    '  public struct DXGI_ADAPTER_DESC1 {',
    '    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]',
    '    public string Description;',
    '    public uint VendorId;',
    '    public uint DeviceId;',
    '    public uint SubSysId;',
    '    public uint Revision;',
    '    public UIntPtr DedicatedVideoMemory;',
    '    public UIntPtr DedicatedSystemMemory;',
    '    public UIntPtr SharedSystemMemory;',
    '    public uint AdapterLuidLow;',
    '    public int AdapterLuidHigh;',
    '    public uint Flags;',
    '  }',
    '  [DllImport("dxgi.dll")]',
    '  private static extern int CreateDXGIFactory1(ref Guid riid, out IntPtr ppFactory);',
    '  [UnmanagedFunctionPointer(CallingConvention.StdCall)]',
    '  private delegate uint ReleaseDelegate(IntPtr self);',
    '  [UnmanagedFunctionPointer(CallingConvention.StdCall)]',
    '  private delegate int EnumAdapters1Delegate(IntPtr self, uint index, out IntPtr ppAdapter);',
    '  [UnmanagedFunctionPointer(CallingConvention.StdCall)]',
    '  private delegate int GetDesc1Delegate(IntPtr self, out DXGI_ADAPTER_DESC1 desc);',
    '  public static List<string[]> Enumerate() {',
    '    var list = new List<string[]>();',
    '    Guid iid = new Guid("770aae78-f26f-4dba-a829-253c83d1b387");',
    '    IntPtr factory = IntPtr.Zero;',
    '    if (CreateDXGIFactory1(ref iid, out factory) != 0 || factory == IntPtr.Zero) return list;',
    '    try {',
    '      IntPtr vtbl = Marshal.ReadIntPtr(factory);',
    '      var enumFn = (EnumAdapters1Delegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, 12 * IntPtr.Size), typeof(EnumAdapters1Delegate));',
    '      for (uint i = 0; i < 16; i++) {',
    '        IntPtr adapter = IntPtr.Zero;',
    '        int hr = enumFn(factory, i, out adapter);',
    '        if (hr != 0 || adapter == IntPtr.Zero) break;',
    '        try {',
    '          IntPtr avtbl = Marshal.ReadIntPtr(adapter);',
    '          var descFn = (GetDesc1Delegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(avtbl, 10 * IntPtr.Size), typeof(GetDesc1Delegate));',
    '          DXGI_ADAPTER_DESC1 desc;',
    '          if (descFn(adapter, out desc) == 0) {',
    '            string luid = string.Format("luid_0x{0:x8}_0x{1:x8}", unchecked((uint)desc.AdapterLuidHigh), desc.AdapterLuidLow);',
    '            string sw = ((desc.Flags & 2u) != 0u) ? "1" : "0";',
    '            list.Add(new string[] { luid, desc.Description ?? "", sw });',
    '          }',
    '        } finally {',
    '          IntPtr avtbl = Marshal.ReadIntPtr(adapter);',
    '          var relA = (ReleaseDelegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(avtbl, 2 * IntPtr.Size), typeof(ReleaseDelegate));',
    '          relA(adapter);',
    '        }',
    '      }',
    '    } finally {',
    '      IntPtr vtbl = Marshal.ReadIntPtr(factory);',
    '      var relF = (ReleaseDelegate)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(vtbl, 2 * IntPtr.Size), typeof(ReleaseDelegate));',
    '      relF(factory);',
    '    }',
    '    return list;',
    '  }',
    '}',
    "'@",
    '  if (-not ([System.Management.Automation.PSTypeName]"FlameLionDxgiEnum").Type) {',
    '    Add-Type -TypeDefinition $dxgiCs -ErrorAction Stop',
    '  }',
    '  foreach ($entry in [FlameLionDxgiEnum]::Enumerate()) {',
    '    if ($entry -and $entry.Length -ge 3 -and $entry[0]) {',
    '      $dxgiAdapters[$entry[0].ToLowerInvariant()] = @{ name = [string]$entry[1]; software = ($entry[2] -eq "1") }',
    '    }',
    '  }',
    '} catch {}',
    '',
    '# 2. Probe-once capability cache (absent WMI/PDH providers are never re-queried)',
    '$lhmNs = $null',
    '$lhmHwMap = @{}',
    "foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) {",
    '  try {',
    '    $hws = @(Get-CimInstance -Namespace $ns -ClassName Hardware -ErrorAction Stop)',
    '    if ($hws.Count -gt 0) {',
    '      $lhmNs = $ns',
    '      foreach ($h in $hws) {',
    '        if ($h.Identifier) {',
    '          $lhmHwMap[[string]$h.Identifier] = @{ name = [string]$h.Name; type = [string]$h.HardwareType }',
    '        }',
    '      }',
    '      break',
    '    }',
    '  } catch {}',
    '}',
    '',
    '$acpiOk = $false',
    'try {',
    "  $acTest = Get-CimInstance -Namespace 'root\\wmi' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop | Select-Object -First 1",
    '  if ($null -ne $acTest) { $acpiOk = $true }',
    '} catch {}',
    '',
    '$cimEngOk = $false',
    'try {',
    '  $ceTest = Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue | Select-Object -First 1',
    '  if ($null -ne $ceTest) { $cimEngOk = $true }',
    '} catch {}',
    '',
    '$cimMemOk = $false',
    'try {',
    '  $cmTest = Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue | Select-Object -First 1',
    '  if ($null -ne $cmTest) { $cimMemOk = $true }',
    '} catch {}',
    '',
    '$pdhOk = $false',
    'if (-not $cimEngOk) {',
    '  try {',
    "    $pTest = Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue",
    '    if ($null -ne $pTest -and $pTest.CounterSamples -and $pTest.CounterSamples.Count -gt 0) { $pdhOk = $true }',
    '  } catch {}',
    '}',
    '',
    '$pdhMemOk = $false',
    'if (-not $cimMemOk) {',
    '  try {',
    "    $mTest = Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue",
    '    if ($null -ne $mTest -and $mTest.CounterSamples -and $mTest.CounterSamples.Count -gt 0) { $pdhMemOk = $true }',
    '  } catch {}',
    '}',
    '',
    '$batWmiOk = $false',
    'try {',
    "  $bwTest = Get-CimInstance -Namespace 'root\\wmi' -ClassName BatteryStatus -ErrorAction Stop | Select-Object -First 1",
    '  if ($null -ne $bwTest) { $batWmiOk = $true }',
    '} catch {}',
    '',
    '$win32BatOk = $false',
    'try {',
    '  $wbTest = Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop | Select-Object -First 1',
    '  if ($null -ne $wbTest) { $win32BatOk = $true }',
    '} catch {}',
    '',
    '$tick = 0',
    '$batSeq = 0',
    '$batSnap = @{ hasBattery = $false; batteryPercent = $null; acConnected = $null; isCharging = $null; isDischarging = $null; chargeRateW = $null; dischargeRateW = $null; powerDrawW = $null; voltageV = $null }',
    '',
    'while ($true) {',
    '  $sw = [System.Diagnostics.Stopwatch]::StartNew()',
    '  $cpuTemp = $null',
    '  $cpuPowerW = $null',
    '  $lhmGpuTemps = @()',
    '  $lhmGpuPowers = @()',
    '',
    '  if ($lhmNs) {',
    '    try {',
    '      $sensors = @(Get-CimInstance -Namespace $lhmNs -ClassName Sensor -ErrorAction SilentlyContinue)',
    '      $gpuBestByParent = @{}',
    '      $gpuPowerBestByParent = @{}',
    '      $cpuTempPrimary = $null',
    '      $cpuTempFallback = $null',
    '      $cpuPowerPrimary = $null',
    '      $cpuPowerFallback = $null',
    '      foreach ($s in $sensors) {',
    '        $parentId = [string]$s.Parent',
    '        $hw = if ($parentId -and $lhmHwMap.ContainsKey($parentId)) { $lhmHwMap[$parentId] } else { $null }',
    '        $isGpuHw = ($null -ne $hw) -and ($hw.type -match "Gpu")',
    '        $isCpuHw = ($null -ne $hw) -and ($hw.type -match "Cpu")',
    '        $sName = [string]$s.Name',
    '        if ($s.SensorType -eq "Temperature" -and $null -ne $s.Value) {',
    '          $tv = [math]::Round([double]$s.Value)',
    '          if ($tv -ge 15 -and $tv -le 115) {',
    '            if ($isGpuHw) {',
    '              if ($sName -notmatch "Hot\\s*Spot|Hotspot|Junction|Memory|VRAM|\\bVR\\b|SoC|Board") {',
    '                $isCore = $sName -match "Core|Edge"',
    '                if (-not $gpuBestByParent.ContainsKey($parentId) -or ($isCore -and -not $gpuBestByParent[$parentId].isCore)) {',
    '                  $gpuBestByParent[$parentId] = @{ name = $hw.name; tempC = $tv; isCore = $isCore }',
    '                }',
    '              }',
    '            } elseif ($isCpuHw -and $sName -notmatch "Distance|TjMax|DRAM|Graphics|Core #") {',
    '              if ($sName -match "Package|Tctl|Tdie") {',
    '                if ($null -eq $cpuTempPrimary) { $cpuTempPrimary = $tv }',
    '              } elseif ($sName -match "CPU|Core") {',
    '                if ($null -eq $cpuTempFallback) { $cpuTempFallback = $tv }',
    '              }',
    '            }',
    '          }',
    '        } elseif ($s.SensorType -eq "Power" -and $null -ne $s.Value) {',
    '          $pv = [double]$s.Value',
    '          if ($isGpuHw) {',
    '            if ($pv -gt 0 -and $pv -lt 1000 -and ($sName -match "Package|Core|Total|GPU|Board|Power") -and ($sName -notmatch "Memory|VRAM")) {',
    '              $isPrimaryGpuPwr = $sName -match "Package|Total|Board|GPU|Core"',
    '              if (-not $gpuPowerBestByParent.ContainsKey($parentId) -or ($isPrimaryGpuPwr -and -not $gpuPowerBestByParent[$parentId].isPrimary)) {',
    '                $gpuPowerBestByParent[$parentId] = @{ name = $hw.name; powerW = [math]::Round($pv, 1); isPrimary = $isPrimaryGpuPwr }',
    '              }',
    '            }',
    '          } elseif ($isCpuHw -and $pv -gt 0 -and $pv -lt 500 -and $sName -notmatch "Distance|TjMax|DRAM|Graphics|Core #") {',
    '            if ($sName -match "Package") {',
    '              if ($null -eq $cpuPowerPrimary) { $cpuPowerPrimary = [math]::Round($pv, 1) }',
    '            } elseif ($sName -match "CPU") {',
    '              if ($null -eq $cpuPowerFallback) { $cpuPowerFallback = [math]::Round($pv, 1) }',
    '            }',
    '          }',
    '        }',
    '      }',
    '      $cpuTemp = if ($null -ne $cpuTempPrimary) { $cpuTempPrimary } else { $cpuTempFallback }',
    '      $cpuPowerW = if ($null -ne $cpuPowerPrimary) { $cpuPowerPrimary } else { $cpuPowerFallback }',
    '      foreach ($kv in $gpuBestByParent.GetEnumerator()) {',
    '        $lhmGpuTemps += @{ name = $kv.Value.name; tempC = $kv.Value.tempC }',
    '      }',
    '      foreach ($kv in $gpuPowerBestByParent.GetEnumerator()) {',
    '        $lhmGpuPowers += @{ name = $kv.Value.name; powerW = $kv.Value.powerW }',
    '      }',
    '    } catch {}',
    '  }',
    '',
    '  if ($null -eq $cpuTemp -and $acpiOk) {',
    '    try {',
    "      $zones = @(Get-CimInstance -Namespace 'root\\wmi' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue)",
    '      $bestAcpi = $null',
    '      foreach ($z in $zones) {',
    '        if ($z -and $z.CurrentTemperature -gt 2732) {',
    '          $tv = [math]::Round(($z.CurrentTemperature - 2732) / 10.0)',
    '          if ($tv -ge 15 -and $tv -le 115 -and ($null -eq $bestAcpi -or $tv -gt $bestAcpi)) { $bestAcpi = $tv }',
    '        }',
    '      }',
    '      if ($null -ne $bestAcpi) { $cpuTemp = $bestAcpi }',
    '    } catch {}',
    '  }',
    '',
    '  # Task Manager per-LUID max-engine formula: max(sum per engtype) per LUID',
    '  $pdhAdapters = @()',
    '  if ($cimEngOk -or $pdhOk) {',
    '    try {',
    '      $byLuidEng = @{}',
    '      $memByLuid = @{}',
    '      if ($cimEngOk) {',
    '        $engRows = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue)',
    '        foreach ($c in $engRows) {',
    '          $inst = [string]$c.Name',
    "          $lm = [regex]::Match($inst, 'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+')",
    "          $luid = if ($lm.Success) { $lm.Value.ToLowerInvariant() } else { 'default' }",
    "          $em = [regex]::Match($inst, 'engtype_(.+)$')",
    '          if ($em.Success) { $engKey = $em.Groups[1].Value.ToLowerInvariant() }',
    '          else {',
    "            $em2 = [regex]::Match($inst, 'eng_(\\d+)')",
    "            $engKey = if ($em2.Success) { 'eng_' + $em2.Groups[1].Value } else { 'default' }",
    '          }',
    '          if (-not $byLuidEng.ContainsKey($luid)) { $byLuidEng[$luid] = @{} }',
    '          $val = [double]$c.UtilizationPercentage',
    '          if ($val -gt 0) {',
    '            $byLuidEng[$luid][$engKey] = ([double]$byLuidEng[$luid][$engKey]) + $val',
    '          } elseif (-not $byLuidEng[$luid].ContainsKey($engKey)) {',
    '            $byLuidEng[$luid][$engKey] = 0.0',
    '          }',
    '        }',
    '      } elseif ($pdhOk) {',
    "        $engSamples = (Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples",
    '        if ($engSamples) {',
    '          foreach ($c in $engSamples) {',
    '            $inst = [string]$c.InstanceName',
    "            $lm = [regex]::Match($inst, 'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+')",
    "            $luid = if ($lm.Success) { $lm.Value.ToLowerInvariant() } else { 'default' }",
    "            $em = [regex]::Match($inst, 'engtype_(.+)$')",
    '            if ($em.Success) { $engKey = $em.Groups[1].Value.ToLowerInvariant() }',
    '            else {',
    "              $em2 = [regex]::Match($inst, 'eng_(\\d+)')",
    "              $engKey = if ($em2.Success) { 'eng_' + $em2.Groups[1].Value } else { 'default' }",
    '            }',
    '            if (-not $byLuidEng.ContainsKey($luid)) { $byLuidEng[$luid] = @{} }',
    '            $val = [double]$c.CookedValue',
    '            if ($val -gt 0) {',
    '              $byLuidEng[$luid][$engKey] = ([double]$byLuidEng[$luid][$engKey]) + $val',
    '            } elseif (-not $byLuidEng[$luid].ContainsKey($engKey)) {',
    '              $byLuidEng[$luid][$engKey] = 0.0',
    '            }',
    '          }',
    '        }',
    '      }',
    '      if ($cimMemOk) {',
    '        $memRows = @(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory -ErrorAction SilentlyContinue)',
    '        foreach ($m in $memRows) {',
    "          $lm = [regex]::Match([string]$m.Name, 'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+')",
    '          if ($lm.Success) {',
    '            $lk = $lm.Value.ToLowerInvariant()',
    '            $mb = [math]::Round(([double]$m.DedicatedUsage) / 1048576.0, 1)',
    '            if (-not $memByLuid.ContainsKey($lk) -or $mb -gt $memByLuid[$lk]) { $memByLuid[$lk] = $mb }',
    '          }',
    '        }',
    '      } elseif ($pdhMemOk) {',
    "        $memSamples = (Get-Counter '\\GPU Adapter Memory(*)\\Dedicated Usage' -ErrorAction SilentlyContinue).CounterSamples",
    '        if ($memSamples) {',
    '          foreach ($m in $memSamples) {',
    "            $lm = [regex]::Match([string]$m.InstanceName, 'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+')",
    '            if ($lm.Success) {',
    '              $lk = $lm.Value.ToLowerInvariant()',
    '              $mb = [math]::Round(([double]$m.CookedValue) / 1048576.0, 1)',
    '              if (-not $memByLuid.ContainsKey($lk) -or $mb -gt $memByLuid[$lk]) { $memByLuid[$lk] = $mb }',
    '            }',
    '          }',
    '        }',
    '      }',
    '      $allLuids = @{}',
    '      foreach ($k in $byLuidEng.Keys) { $allLuids[$k] = $true }',
    '      foreach ($k in $memByLuid.Keys) { $allLuids[$k] = $true }',
    '      foreach ($lk in $allLuids.Keys) {',
    '        $maxLoad = 0.0',
    '        if ($byLuidEng.ContainsKey($lk)) {',
    '          foreach ($ev in $byLuidEng[$lk].Values) {',
    '            if ($ev -gt $maxLoad) { $maxLoad = $ev }',
    '          }',
    '        }',
    '        $clampedLoad = [math]::Max(0, [math]::Min(100, [math]::Round($maxLoad)))',
    '        $dedMb = if ($memByLuid.ContainsKey($lk)) { $memByLuid[$lk] } else { $null }',
    '        $pdhAdapters += @{ luid = $lk; load = $clampedLoad; dedicatedMB = $dedMb }',
    '      }',
    '    } catch {}',
    '  }',
    '',
    '  # Battery & ACPI _PSR PowerOnline hardware pin (every 4s = 2 ticks, multi-battery aggregated)',
    '  if (($tick % 2) -eq 0) {',
    '    $batSeq++',
    '    try {',
    "      $bsList = if ($batWmiOk) { @(Get-CimInstance -Namespace 'root\\wmi' -ClassName BatteryStatus -ErrorAction SilentlyContinue) } else { @() }",
    '      $wbList = if ($win32BatOk) { @(Get-CimInstance -ClassName Win32_Battery -ErrorAction SilentlyContinue) } else { @() }',
    '      $hasBat = ($bsList.Count -gt 0) -or ($wbList.Count -gt 0)',
    '      $pct = $null',
    '      $pctVals = @()',
    '      foreach ($wb in $wbList) {',
    '        if ($null -ne $wb -and $null -ne $wb.EstimatedChargeRemaining) {',
    '          $pInt = [int]$wb.EstimatedChargeRemaining',
    '          if ($pInt -ge 0 -and $pInt -le 100) { $pctVals += $pInt }',
    '        }',
    '      }',
    '      if ($pctVals.Count -gt 0) {',
    '        $pctSum = 0',
    '        foreach ($pv in $pctVals) { $pctSum += $pv }',
    '        $pct = [math]::Round($pctSum / $pctVals.Count)',
    '      }',
    '      $acConn = $null',
    '      $isChg = $null',
    '      $isDischg = $null',
    '      $crSum = 0.0',
    '      $hasCr = $false',
    '      $drSum = 0.0',
    '      $hasDr = $false',
    '      $voltV = $null',
    '      foreach ($bs in $bsList) {',
    '        if ($null -eq $bs) { continue }',
    '        if ($null -ne $bs.PowerOnline) {',
    '          if ($null -eq $acConn) { $acConn = [bool]$bs.PowerOnline }',
    '          elseif ([bool]$bs.PowerOnline) { $acConn = $true }',
    '        }',
    '        if ($null -ne $bs.Charging) {',
    '          if ($null -eq $isChg) { $isChg = [bool]$bs.Charging }',
    '          elseif ([bool]$bs.Charging) { $isChg = $true }',
    '        }',
    '        if ($null -ne $bs.Discharging) {',
    '          if ($null -eq $isDischg) { $isDischg = [bool]$bs.Discharging }',
    '          elseif ([bool]$bs.Discharging) { $isDischg = $true }',
    '        }',
    '        if ($bs.Charging -ne $false -and $null -ne $bs.ChargeRate) {',
    '          $cr = [double]$bs.ChargeRate',
    '          if ($cr -gt 0 -and $cr -lt 500000) { $crSum += $cr; $hasCr = $true }',
    '        }',
    '        if ($bs.Discharging -ne $false -and $null -ne $bs.DischargeRate) {',
    '          $dr = [double]$bs.DischargeRate',
    '          if ($dr -gt 0 -and $dr -lt 500000) { $drSum += $dr; $hasDr = $true }',
    '        }',
    '        if ($null -eq $voltV -and $null -ne $bs.Voltage) {',
    '          $mv = [double]$bs.Voltage',
    '          if ($mv -gt 0 -and $mv -lt 100000) { $voltV = [math]::Round($mv / 1000.0, 2) }',
    '        }',
    '      }',
    '      $crW = if ($hasCr) { [math]::Round($crSum / 1000.0, 1) } else { $null }',
    '      $drW = if ($hasDr) { [math]::Round($drSum / 1000.0, 1) } else { $null }',
    '      if ($null -eq $acConn -and $wbList.Count -gt 0) {',
    '        foreach ($wb in $wbList) {',
    '          if ($null -ne $wb -and $null -ne $wb.BatteryStatus) {',
    '            $st = [int]$wb.BatteryStatus',
    '            $wbAc = (@(2, 6, 7, 8, 9) -contains $st)',
    '            if ($null -eq $acConn -or $wbAc) { $acConn = $wbAc }',
    '            $wbChg = (@(6, 7, 8, 9) -contains $st)',
    '            if ($null -eq $isChg -or $wbChg) { $isChg = $wbChg }',
    '          }',
    '        }',
    '      }',
    '      $pDraw = if ($null -ne $crW) { $crW } elseif ($null -ne $drW) { $drW } else { $null }',
    '      $batSnap = @{',
    '        hasBattery = $hasBat;',
    '        batteryPercent = $pct;',
    '        acConnected = if ($null -ne $acConn) { $acConn } else { -not $hasBat };',
    '        isCharging = if ($null -ne $isChg) { $isChg } else { $false };',
    '        isDischarging = if ($null -ne $isDischg) { $isDischg } else { $false };',
    '        chargeRateW = $crW;',
    '        dischargeRateW = $drW;',
    '        powerDrawW = $pDraw;',
    '        voltageV = $voltV',
    '      }',
    '    } catch {}',
    '  }',
    '',
    '  $payload = @{',
    '    seq = ($tick + 1);',
    '    batSeq = $batSeq;',
    '    cpuTemp = $cpuTemp;',
    '    cpuPowerW = $cpuPowerW;',
    '    lhmGpuTemps = $lhmGpuTemps;',
    '    lhmGpuPowers = $lhmGpuPowers;',
    '    pdhAdapters = $pdhAdapters;',
    '    battery = $batSnap',
    '  }',
    '  if ($tick -eq 0) { $payload.dxgiAdapters = $dxgiAdapters }',
    '  [Console]::Out.WriteLine(($payload | ConvertTo-Json -Depth 4 -Compress))',
    '  [Console]::Out.Flush()',
    '  $tick++',
    '  $sleepMs = [math]::Max(200, 1950 - [int]$sw.ElapsedMilliseconds)',
    '  Start-Sleep -Milliseconds $sleepMs',
    '}',
    '}'
  ].join('\r\n');
}

function handleTelemetryWorkerLine(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed[0] !== '{') return;
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.dxgiAdapters && typeof parsed.dxgiAdapters === 'object') {
      const nextMap = {};
      for (const [luid, info] of Object.entries(parsed.dxgiAdapters)) {
        if (!info || typeof info !== 'object') continue;
        const name = String(info.name || '');
        const software = Boolean(info.software) || gpuLogic.isSoftwareRenderer(name);
        nextMap[luid.toLowerCase()] = {
          name,
          software,
          isDiscrete: !software && gpuLogic.isDiscreteGpu(name)
        };
      }
      if (Object.keys(nextMap).length > 0) {
        cachedDxgiMap = nextMap;
      }
    }
    const rawAdapters = Array.isArray(parsed.pdhAdapters)
      ? parsed.pdhAdapters
      : (parsed.pdhAdapters && typeof parsed.pdhAdapters === 'object' ? [parsed.pdhAdapters] : []);
    const pdhAdapters = rawAdapters
      .filter(a => a && typeof a === 'object' && typeof a.luid === 'string')
      .map(a => ({
        luid: a.luid.toLowerCase(),
        load: Math.max(0, Math.min(100, Math.round(Number(a.load) || 0))),
        dedicatedMB: (typeof a.dedicatedMB === 'number' && Number.isFinite(a.dedicatedMB)) ? a.dedicatedMB : null
      }));

    const rawLhmTemps = Array.isArray(parsed.lhmGpuTemps)
      ? parsed.lhmGpuTemps
      : (parsed.lhmGpuTemps && typeof parsed.lhmGpuTemps === 'object' ? [parsed.lhmGpuTemps] : []);
    const lhmGpuTemps = rawLhmTemps
      .filter(t => t && typeof t === 'object' && typeof t.name === 'string' && typeof t.tempC === 'number' && Number.isFinite(t.tempC))
      .map(t => ({ name: t.name, tempC: Math.round(t.tempC) }));

    const rawLhmPowers = Array.isArray(parsed.lhmGpuPowers)
      ? parsed.lhmGpuPowers
      : (parsed.lhmGpuPowers && typeof parsed.lhmGpuPowers === 'object' ? [parsed.lhmGpuPowers] : []);
    const lhmGpuPowers = rawLhmPowers
      .filter(p => p && typeof p === 'object' && typeof p.name === 'string' && typeof p.powerW === 'number' && Number.isFinite(p.powerW) && p.powerW > 0 && p.powerW < 1000)
      .map(p => ({ name: p.name, powerW: Number(p.powerW.toFixed(1)) }));

    psTelemetrySnapshot = {
      seq: (typeof parsed.seq === 'number' && Number.isFinite(parsed.seq)) ? parsed.seq : null,
      batSeq: (typeof parsed.batSeq === 'number' && Number.isFinite(parsed.batSeq)) ? parsed.batSeq : null,
      cpuTemp: (typeof parsed.cpuTemp === 'number' && Number.isFinite(parsed.cpuTemp) && parsed.cpuTemp >= 15 && parsed.cpuTemp <= 115)
        ? Math.round(parsed.cpuTemp)
        : null,
      cpuPowerW: (typeof parsed.cpuPowerW === 'number' && Number.isFinite(parsed.cpuPowerW) && parsed.cpuPowerW > 0 && parsed.cpuPowerW < 500)
        ? Number(parsed.cpuPowerW.toFixed(1))
        : null,
      lhmGpuTemps,
      lhmGpuPowers,
      pdhAdapters,
      battery: (parsed.battery && typeof parsed.battery === 'object') ? parsed.battery : null,
      updatedAt: Date.now()
    };
  } catch (_) {}
}

function ensureTelemetryWorker() {
  if (os.platform() !== 'win32') return;
  if (psTelemetryProc && psTelemetryProc.exitCode === null && !psTelemetryProc.killed) return;

  psTelemetryManuallyStopped = false;
  if (psTelemetryRestartTimer) {
    clearTimeout(psTelemetryRestartTimer);
    psTelemetryRestartTimer = null;
  }

  let child;
  try {
    child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    );
  } catch (_) {
    return;
  }

  psTelemetryProc = child;
  psTelemetryStdoutBuf = '';

  child.stdin?.on('error', () => {});
  child.stdout?.on('error', () => {});
  child.stderr?.on('error', () => {});

  if (child.stdout) {
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      psTelemetryStdoutBuf += chunk;
      if (psTelemetryStdoutBuf.length > 262144) {
        psTelemetryStdoutBuf = psTelemetryStdoutBuf.slice(-65536);
      }
      const lines = psTelemetryStdoutBuf.split(/\r?\n/);
      psTelemetryStdoutBuf = lines.pop() || '';
      for (const line of lines) {
        handleTelemetryWorkerLine(line);
      }
    });
  }

  if (child.stderr) {
    child.stderr.on('data', () => {});
  }

  child.on('error', () => {
    if (psTelemetryProc === child) psTelemetryProc = null;
  });

  child.on('exit', () => {
    if (psTelemetryProc === child) psTelemetryProc = null;
    if (psTelemetryManuallyStopped) return;
    // Bounded crash auto-restart: max 3 restarts per 60s window
    const now = Date.now();
    psTelemetryRestartTimestamps = psTelemetryRestartTimestamps.filter(ts => now - ts < 60000);
    if (psTelemetryRestartTimestamps.length < 3) {
      psTelemetryRestartTimestamps.push(now);
      psTelemetryRestartTimer = setTimeout(() => {
        psTelemetryRestartTimer = null;
        if (!psTelemetryManuallyStopped) ensureTelemetryWorker();
      }, 2000);
      if (typeof psTelemetryRestartTimer.unref === 'function') psTelemetryRestartTimer.unref();
    } else {
      psTelemetrySnapshot = null;
    }
  });

  try {
    child.stdin.write(buildPersistentWinTelemetryScript() + '\r\n\r\n');
    child.stdin.end();
  } catch (_) {}
}

function stopTelemetryWorker() {
  psTelemetryManuallyStopped = true;
  if (psTelemetryRestartTimer) {
    clearTimeout(psTelemetryRestartTimer);
    psTelemetryRestartTimer = null;
  }
  if (psTelemetryProc) {
    const proc = psTelemetryProc;
    psTelemetryProc = null;
    try { proc.stdin?.destroy(); } catch (_) {}
    try { proc.stdout?.destroy(); } catch (_) {}
    try { proc.stderr?.destroy(); } catch (_) {}
    try { proc.kill('SIGTERM'); } catch (_) {}
  }
  psTelemetryStdoutBuf = '';
  psTelemetrySnapshot = null;
}

// Lightweight zero-process CPU utilization delta via native os.cpus()
let prevCpuTimes = null;
function getNativeCpuLoadPercent() {
  const cpus = os.cpus();
  if (!Array.isArray(cpus) || cpus.length === 0) return null;
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.irq + t.idle;
  }
  if (!prevCpuTimes) {
    prevCpuTimes = { idle, total };
    return null;
  }
  const dIdle = idle - prevCpuTimes.idle;
  const dTotal = total - prevCpuTimes.total;
  prevCpuTimes = { idle, total };
  if (dTotal <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - dIdle / dTotal) * 100)));
}

// One-shot CIM/PDH GPU utilization for runFullScan (uses Task Manager max-engine per-LUID formula)
async function getWindowsGpuUtilization() {
  if (os.platform() !== 'win32') return null;
  if (psTelemetrySnapshot && Array.isArray(psTelemetrySnapshot.pdhAdapters) && psTelemetrySnapshot.pdhAdapters.length > 0) {
    const adapters = psTelemetrySnapshot.pdhAdapters;
    const total = Math.max(...adapters.map(a => a.load));
    return { total, adapters };
  }
  const psMaxEng = [
    "$rows=@(Get-CimInstance -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction SilentlyContinue);",
    "$g=@{};",
    "if($rows.Count -gt 0){",
    "  foreach($c in $rows){",
    "    $inst=[string]$c.Name;",
    "    $lm=[regex]::Match($inst,'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+');",
    "    $lk=if($lm.Success){$lm.Value.ToLowerInvariant()}else{'default'};",
    "    $em=[regex]::Match($inst,'engtype_(.+)$');",
    "    $ek=if($em.Success){$em.Groups[1].Value.ToLowerInvariant()}else{'default'};",
    "    if(-not $g.ContainsKey($lk)){$g[$lk]=@{}};",
    "    $g[$lk][$ek]=([double]$g[$lk][$ek])+[double]$c.UtilizationPercentage;",
    "  }",
    "} else {",
    "  $s=(Get-Counter '\\GPU Engine(*)\\Utilization Percentage' -ErrorAction SilentlyContinue).CounterSamples;",
    "  if($s){ foreach($c in $s){",
    "    $inst=[string]$c.InstanceName;",
    "    $lm=[regex]::Match($inst,'luid_0x[0-9a-fA-F]+_0x[0-9a-fA-F]+');",
    "    $lk=if($lm.Success){$lm.Value.ToLowerInvariant()}else{'default'};",
    "    $em=[regex]::Match($inst,'engtype_(.+)$');",
    "    $ek=if($em.Success){$em.Groups[1].Value.ToLowerInvariant()}else{'default'};",
    "    if(-not $g.ContainsKey($lk)){$g[$lk]=@{}};",
    "    $g[$lk][$ek]=([double]$g[$lk][$ek])+[double]$c.CookedValue;",
    "  }}",
    "};",
    "if($g.Count -gt 0){ $g.GetEnumerator() | ForEach-Object {",
    "  $mx=0.0; foreach($v in $_.Value.Values){if($v -gt $mx){$mx=$v}};",
    "  \"$($_.Key)=$([math]::Round($mx,1))\"",
    "}}"
  ].join(' ');
  const out = await runPs(psMaxEng, 4000);
  if (!out) return null;
  const adapters = [];
  let maxVal = 0;
  for (const line of out.split(/\r?\n/)) {
    const m = line.trim().match(/^([^=]+)=([0-9.]+)$/);
    if (m) {
      const v = Math.max(0, Math.min(100, Math.round(Number.parseFloat(m[2]))));
      if (Number.isFinite(v)) {
        adapters.push({ luid: m[1].toLowerCase(), load: v });
        if (v > maxVal) maxVal = v;
      }
    }
  }
  if (!adapters.length) return null;
  return { total: maxVal, adapters };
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
  const out = await runPs(ps, 6000);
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
  const out = await runPs(ps, 5000);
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
  const out = await runPs(ps, 5000);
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
  if (psTelemetrySnapshot && typeof psTelemetrySnapshot.cpuTemp === 'number') {
    return psTelemetrySnapshot.cpuTemp;
  }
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
  const out = await runPs(ps, 4000);
  const val = Number.parseInt(out, 10);
  if (Number.isFinite(val) && val >= 15 && val <= 115) return val;
  return null;
}

async function getWindowsBatteryPower() {
  const empty = { chargeRateW: null, dischargeRateW: null, powerDrawW: null, voltageV: null, acConnected: null, isCharging: null };
  if (os.platform() !== 'win32') return empty;
  if (psTelemetrySnapshot && psTelemetrySnapshot.battery) {
    const b = psTelemetrySnapshot.battery;
    return {
      chargeRateW: b.chargeRateW ?? null,
      dischargeRateW: b.dischargeRateW ?? null,
      powerDrawW: b.powerDrawW ?? null,
      voltageV: b.voltageV ?? null,
      acConnected: typeof b.acConnected === 'boolean' ? b.acConnected : null,
      isCharging: typeof b.isCharging === 'boolean' ? b.isCharging : null
    };
  }
  const ps = "Get-CimInstance -Namespace 'root\\wmi' -ClassName BatteryStatus -ErrorAction SilentlyContinue | Select-Object -First 1 PowerOnline, Charging, Discharging, ChargeRate, DischargeRate, Voltage | ConvertTo-Json -Compress";
  const out = await runPs(ps, 4000);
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
    const acConnected = typeof parsed?.PowerOnline === 'boolean' ? parsed.PowerOnline : null;
    const isCharging = typeof parsed?.Charging === 'boolean' ? parsed.Charging : null;
    return { chargeRateW, dischargeRateW, powerDrawW, voltageV, acConnected, isCharging };
  } catch (_) {
    return empty;
  }
}

async function getWindowsCpuPowerW() {
  if (os.platform() !== 'win32') return null;
  if (psTelemetrySnapshot && typeof psTelemetrySnapshot.cpuPowerW === 'number') {
    return psTelemetrySnapshot.cpuPowerW;
  }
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
  const out = await runPs(ps, 4000);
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

    // Thermal Shutdown, Preventive Auto-Stop, and Sustained Temp tiers are mutually exclusive (no -80 double deduction)
    if (cpuHeat?.thermalShutdown) {
      deductions.push({ label: 'Thermal Shutdown', points: 50 });
      cap = Math.min(cap ?? 100, 40);
      addGlobalCap(50, 'CPU Thermal Shutdown', 'CPU အပူလွန်ပိတ်သွား');
    } else if (cpuHeat?.thermalAutoStop) {
      const tempNote = (typeof sustainedTemp === 'number' && sustainedTemp > 0) ? ` (${sustainedTemp}°C)` : '';
      deductions.push({ label: `Thermal Kill-Switch Auto-Stop${tempNote}`, points: 50 });
      cap = Math.min(cap ?? 100, 40);
    } else if (typeof sustainedTemp === 'number' && sustainedTemp > 0) {
      if (sustainedTemp >= 98) {
        deductions.push({ label: `Sustained ${sustainedTemp}°C (≥98°C)`, points: 50 });
        cap = Math.min(cap ?? 100, 40);
      } else if (sustainedTemp >= 95) {
        deductions.push({ label: `Sustained ${sustainedTemp}°C (95–97°C)`, points: 30 });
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

    if (cpuHeat?.crash || cpuHeat?.wheaError) {
      deductions.push({ label: 'WHEA / Stress Crash', points: 70 });
      cap = Math.min(cap ?? 100, 20);
    } else if (!cpuHeat?.thermalShutdown && !cpuHeat?.thermalAutoStop && cpuHeat?.status === 'fail' && deductions.length === 0) {
      deductions.push({ label: 'CPU Overheating / Failed', points: 35 });
      cap = Math.min(cap ?? 100, 65);
    } else if (!cpuHeat?.thermalShutdown && !cpuHeat?.thermalAutoStop && cpuHeat?.status === 'warn' && deductions.length === 0) {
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
    const dgpuList = data.graphics?.dgpu || [];
    const isDualGpu = gpuLogic.hasDualGpuControllers(controllers, dgpuList);

    const igpuTasks = [
      stressResults.gpuIgpu,
      stressResults.gpuCombinedIgpu,
      stressResults.gpuComputeIgpu,
      stressResults.gpuTransferIgpu,
      stressResults.gpuRenderIgpu,
      stressResults.gpuRepeatIgpu
    ];
    const dgpuTasks = [
      stressResults.gpuDgpu,
      stressResults.gpuCombinedDgpu,
      stressResults.gpuComputeDgpu,
      stressResults.gpuTransferDgpu,
      stressResults.gpuRenderDgpu,
      stressResults.gpuRepeatDgpu
    ];
    const igpuRes = typeof gpuLogic.mergeGpuTaskResultsList === 'function'
      ? gpuLogic.mergeGpuTaskResultsList(igpuTasks)
      : igpuTasks.reduce((acc, item) => gpuLogic.mergeGpuTaskResults(acc, item), null);
    const dgpuRes = typeof gpuLogic.mergeGpuTaskResultsList === 'function'
      ? gpuLogic.mergeGpuTaskResultsList(dgpuTasks)
      : dgpuTasks.reduce((acc, item) => gpuLogic.mergeGpuTaskResults(acc, item), null);
    const singleRes = gpuLogic.mergeGpuTaskResults(stressResults.gpuStress, null);

    let gpuScore = 100;
    let gpuStatus = 'pass';
    let gpuDetail = controllers[0]?.model || 'Standard Display';
    let gpuCap = null;
    let gpuDeductions = [];

    const checkGpuGlobalCaps = (res) => {
      if (!res?.flags) return;
      if (res.flags.hardCrash) {
        addGlobalCap(40, 'GPU Hard Freeze / BSOD', 'GPU Crash/Freeze ဖြစ်');
      } else if (res.flags.computeError) {
        addGlobalCap(50, 'GPU Compute Verification Error', 'GPU Compute တွက်ချက်မှု Error တွေ့ရှိ');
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
      gpuDeductions = [...dgpuRes.deductions];
      gpuCap = dgpuRes.cap;
      checkGpuGlobalCaps(dgpuRes);
    } else if (igpuRes) {
      gpuScore = igpuRes.score;
      gpuDeductions = [...igpuRes.deductions];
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
      gpuDeductions = [...singleRes.deductions];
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
      gpuDeductions.push({
        label: failedVram.item.detail || `${failedVram.label} Verification Failed`,
        points: 70
      });
      gpuScore = Math.min(Math.max(0, gpuScore - 70), 20);
      gpuCap = Math.min(gpuCap ?? 100, 20);
      gpuStatus = 'fail';
      gpuDetail = failedVram.item.detail || `${failedVram.label} Verification Failed`;
      addGlobalCap(50, 'GPU VRAM Failure', 'GPU VRAM Error တွေ့ရှိ');
    } else if (warnVram) {
      gpuDeductions.push({
        label: warnVram.item.detail || `${warnVram.label} Partial Allocation`,
        points: 15
      });
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • ${warnVram.label} Partial`;
    }

    // Pre-Flight Precedence: Code 43 (-75/25, Global <=50) -> Code 22 (-15/85) -> Other errorCode > 0 (-15/85) -> Basic Display Adapter (-15/85, even alongside iGPU)
    const code43Gpu = controllers.find(c => Number(c.errorCode) === 43);
    const code22Gpu = !code43Gpu && controllers.find(c => Number(c.errorCode) === 22);
    const otherErrGpu = !code43Gpu && !code22Gpu && controllers.find(c => Number(c.errorCode) > 0);
    const basicAdapterGpu = !code43Gpu && !code22Gpu && !otherErrGpu && controllers.find(c => gpuLogic.isBasicDisplayAdapter(c));

    if (code43Gpu) {
      gpuDeductions.push({ label: `Windows Code 43 (${code43Gpu.model || 'GPU'})`, points: 75 });
      gpuScore = Math.min(Math.max(0, gpuScore - 75), 25);
      gpuCap = Math.min(gpuCap ?? 100, 25);
      gpuStatus = 'fail';
      gpuDetail = `Windows Code 43 Fault (${code43Gpu.model || 'GPU'})`;
      addGlobalCap(50, 'GPU Hardware Fault (Windows Code 43)', 'GPU Code 43 Error တွေ့ရှိ');
    } else if (code22Gpu) {
      gpuDeductions.push({
        label: `GPU Disabled in Device Manager (Code 22: ${code22Gpu.model || 'GPU'}) — Enable & test to rule out hidden Code 43`,
        points: 15
      });
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • GPU Disabled (Code 22)`;
    } else if (otherErrGpu) {
      gpuDeductions.push({ label: `GPU Device Error Code ${otherErrGpu.errorCode}`, points: 15 });
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • Device Error Code ${otherErrGpu.errorCode}`;
    } else if (basicAdapterGpu) {
      gpuDeductions.push({
        label: 'Microsoft Basic Display Adapter — Missing GPU Driver / Possible Hidden Code 43',
        points: 15
      });
      gpuScore = Math.min(Math.max(0, gpuScore - 15), 85);
      gpuCap = Math.min(gpuCap ?? 100, 85);
      if (gpuStatus === 'pass') gpuStatus = 'warn';
      gpuDetail = `${gpuDetail} • Basic Display Adapter (Missing Driver)`;
    }

    if (gpuScore < 55) gpuStatus = 'fail';
    else if (gpuScore < 80 && gpuStatus === 'pass') gpuStatus = 'warn';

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
      const hasAcDrain = stressResults.acDrain?.status === 'warn' || stressResults.acDrain?.status === 'fail';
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
        if (hasAcDrain) {
          deductions.push({ label: 'AC Power Drain (Undersized Charger)', points: 15 });
          cap = Math.min(cap ?? 100, 85);
        }
        const batScore = applyDeductionScore(deductions, cap);
        const batStatus = batScore >= 80 ? 'pass' : batScore >= 55 ? 'warn' : 'fail';
        const batDetail = hasAcDrain ? `${health}% Health • AC Power Drain` : `${health}% Health`;
        addCategory('battery', 15, batScore, batStatus, batDetail, { deductions, cap });
      } else if (hasAcDrain) {
        deductions.push({ label: 'AC Power Drain (Undersized Charger)', points: 15 });
        cap = Math.min(cap ?? 100, 85);
        const batScore = applyDeductionScore(deductions, cap);
        const batDetail = stressResults.acDrain?.detail
          ? `Sensor N/A • ${stressResults.acDrain.detail}`
          : 'Sensor N/A • AC Power Drain';
        addCategory('battery', 15, batScore, 'warn', batDetail, { deductions, cap });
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
    getNvidiaDgpuTelemetry({ ignoreStressPause: true }),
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
  const matchGpuErrorCode = (model) => {
    if (!Array.isArray(winGpuErrors) || !winGpuErrors.length) return 0;
    const target = (model || '').trim().toLowerCase();
    if (!target) return 0;
    const exact = winGpuErrors.find(e => e.name && e.name.trim().toLowerCase() === target);
    if (exact) return exact.errorCode;
    const hit = winGpuErrors.find(e => {
      if (!e.name) return false;
      const en = e.name.trim().toLowerCase();
      return en && (en.includes(target) || target.includes(en));
    });
    return hit ? hit.errorCode : 0;
  };

  const resolvedControllers = (graphics.controllers || []).map(g => ({
    model: g.model || 'Unknown GPU',
    vendor: g.vendor || '',
    vramMB: g.vram || 0,
    sharedVramGB: gpuLogic.isDiscreteGpu(g) ? null : Math.round((totalMemGB / 2) * 10) / 10,
    errorCode: matchGpuErrorCode(g.model)
  }));

  const hwCtrls = resolvedControllers.filter(c => !gpuLogic.isSoftwareRenderer(`${c.vendor} ${c.model}`));
  lastScanTopology = {
    hasDgpu: dgpu.length > 0 || hwCtrls.some(c => gpuLogic.isDiscreteGpu(c)),
    hasIgpu: hwCtrls.some(c => !gpuLogic.isDiscreteGpu(c)),
    isDualGpu: gpuLogic.hasDualGpuControllers(resolvedControllers, dgpu)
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
      isCharging: typeof batPower.isCharging === 'boolean' ? batPower.isCharging : Boolean(battery.isCharging),
      acConnected: typeof batPower.acConnected === 'boolean' ? batPower.acConnected : Boolean(battery.acConnected),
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
      controllers: resolvedControllers,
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

let activeThermalChild = null;
let activeFallbackWorkers = [];
let thermalStopTimer = null;
let thermalRunId = 0;
let thermalStressState = { running: false, startedAt: 0, durationSec: 0, peakTempC: null, threads: 0, lowPriority: false };

const FALLBACK_BURN_WORKER_CODE = `
  'use strict';
  const { workerData } = require('worker_threads');
  const buf = new Float64Array(16384);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = (i + 1) * 0.0001234567;
  }
  let acc = 1.000001 + (workerData.threadIndex || 0) * 0.001;
  let idx = (workerData.threadIndex || 0) * 137;

  function stepBlock() {
    const len = buf.length;
    for (let i = 0; i < 4096; i++) {
      const p = (idx + i) & (len - 1);
      const v = buf[p];
      acc = Math.sqrt(acc * 1.0000001 + v * v + 1.23456789) * 0.999999 + v * 0.125;
      buf[p] = acc - Math.floor(acc);
    }
    idx = (idx + 4096) & (len - 1);
    if (!Number.isFinite(acc) || acc > 1e6) acc = 1.000001;
  }

  if (workerData.paced) {
    function burnCycle() {
      const end = Date.now() + 50;
      while (Date.now() < end) {
        stepBlock();
      }
      setTimeout(burnCycle, 2);
    }
    const staggerMs = (workerData.threadIndex || 0) * 10;
    if (staggerMs > 0) setTimeout(burnCycle, staggerMs);
    else burnCycle();
  } else {
    while (true) {
      stepBlock();
    }
  }
`;

function startInProcessThermalFallback(runId, threads, paced) {
  if (thermalRunId !== runId || !thermalStressState.running || activeFallbackWorkers.length > 0) return;
  for (let i = 0; i < threads; i++) {
    try {
      const w = new Worker(FALLBACK_BURN_WORKER_CODE, {
        eval: true,
        workerData: { paced, threadIndex: i }
      });
      w.on('error', () => {});
      activeFallbackWorkers.push(w);
    } catch (_) {}
  }
}

function stopCpuThermalStress() {
  thermalRunId++;
  if (thermalStopTimer) {
    clearTimeout(thermalStopTimer);
    thermalStopTimer = null;
  }
  if (activeFallbackWorkers.length > 0) {
    const workersToStop = activeFallbackWorkers;
    activeFallbackWorkers = [];
    for (const w of workersToStop) {
      try { w.terminate().catch(() => {}); } catch (_) {}
    }
  }
  if (activeThermalChild) {
    const child = activeThermalChild;
    activeThermalChild = null;
    try {
      if (child.connected) {
        child.send({ type: 'stop' });
      }
    } catch (_) {}
    try {
      child.kill('SIGTERM');
    } catch (_) {}
    const killFailsafe = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      } catch (_) {}
    }, 600);
    if (typeof killFailsafe.unref === 'function') killFailsafe.unref();
  }
  thermalStressState.running = false;
  return { ...thermalStressState };
}

function startCpuThermalStress(durationSec = 30, reserveThreads = 0) {
  stopCpuThermalStress();
  const runId = ++thermalRunId;
  const safeDur = Math.min(Math.max(Number(durationSec) || 30, 5), 1800);
  const safeReserve = Math.max(0, Math.floor(Number(reserveThreads) || 0));
  const logicalCores = Math.max(1, os.cpus().length || 1);
  const threads = Math.max(1, logicalCores - safeReserve);
  const lowPriority = safeReserve > 0;
  const paced = lowPriority && logicalCores <= 2;

  const rawWorkerScript = path.join(__dirname, 'cpu-stress-worker.js');
  let workerScript = rawWorkerScript;
  if (/app\.asar(?=[\\/])/.test(rawWorkerScript)) {
    const unpacked = rawWorkerScript.replace(/app\.asar(?=[\\/])/, 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) {
      workerScript = unpacked;
    }
  }
  const configPayload = JSON.stringify({
    threads,
    paced,
    lowPriority,
    durationSec: safeDur
  });

  thermalStressState = {
    running: true,
    startedAt: Date.now(),
    durationSec: safeDur,
    peakTempC: null,
    threads,
    lowPriority
  };

  const childEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    FLAMELION_STRESS_CONFIG: configPayload
  };
  delete childEnv.ELECTRON_NO_ASAR;

  let childStarted = false;
  let child = null;
  try {
    child = fork(workerScript, [configPayload], {
      env: childEnv,
      execArgv: [],
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
  } catch (_) {
    child = null;
  }

  if (!child) {
    startInProcessThermalFallback(runId, threads, paced);
  } else {
    activeThermalChild = child;

    child.on('message', (msg) => {
      if (msg && msg.type === 'started') {
        childStarted = true;
      }
    });

    child.on('exit', (code) => {
      if (activeThermalChild === child) {
        activeThermalChild = null;
      }
      if (thermalRunId === runId && thermalStressState.running) {
        if (code !== 0 && !childStarted) {
          startInProcessThermalFallback(runId, threads, paced);
          return;
        }
        thermalStressState.running = false;
        if (thermalStopTimer) {
          clearTimeout(thermalStopTimer);
          thermalStopTimer = null;
        }
      }
    });

    child.on('error', () => {
      if (activeThermalChild === child) {
        activeThermalChild = null;
      }
      if (thermalRunId === runId && thermalStressState.running) {
        startInProcessThermalFallback(runId, threads, paced);
      } else if (thermalRunId === runId) {
        if (thermalStopTimer) {
          clearTimeout(thermalStopTimer);
          thermalStopTimer = null;
        }
        thermalStressState.running = false;
      }
    });
  }

  thermalStopTimer = setTimeout(() => {
    if (thermalRunId === runId && thermalStressState.running) {
      stopCpuThermalStress();
    }
  }, safeDur * 1000);
  if (typeof thermalStopTimer.unref === 'function') thermalStopTimer.unref();

  return { ...thermalStressState };
}

function attributeWindowsPdhGpuLoads(pdhAdapters, primaryDgpu) {
  let gpuLoad = primaryDgpu?.utilizationPercent ?? null;
  let gpuLoadSource = gpuLoad !== null ? 'nvidia-smi' : null;
  let igpuLoad = null;
  let igpuLoadSource = null;

  if (!Array.isArray(pdhAdapters) || pdhAdapters.length === 0) {
    return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
  }

  // Filter out software adapters identified by DXGI
  const hwAdapters = pdhAdapters.filter(a => {
    const info = cachedDxgiMap[a.luid];
    return !(info && info.software);
  });
  if (hwAdapters.length === 0) {
    return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
  }

  // Primary: Boot-cached static DXGI AdapterLuid -> discrete/integrated map
  const dxgiMatched = hwAdapters.filter(a => Boolean(cachedDxgiMap[a.luid]));
  if (dxgiMatched.length > 0) {
    const dgpuAdapters = dxgiMatched.filter(a => cachedDxgiMap[a.luid].isDiscrete);
    const igpuAdapters = dxgiMatched.filter(a => !cachedDxgiMap[a.luid].isDiscrete);

    if (dgpuAdapters.length > 0 && !knownDgpuLuid) {
      knownDgpuLuid = dgpuAdapters[0].luid;
    }
    if (igpuAdapters.length > 0) {
      igpuLoad = Math.max(...igpuAdapters.map(a => a.load));
      igpuLoadSource = 'Win PDH (DXGI)';
    }
    if (gpuLoad === null && dgpuAdapters.length > 0) {
      gpuLoad = Math.max(...dgpuAdapters.map(a => a.load));
      gpuLoadSource = 'Win PDH (DXGI)';
    }
    return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
  }

  // Fallback (WDAC / AppLocker blocked DXGI Add-Type):
  // 1. Learn knownDgpuLuid ONLY when nvidia-smi is active (>=15%) with >=2 adapters and clear load separation
  if (primaryDgpu && typeof primaryDgpu.utilizationPercent === 'number' && primaryDgpu.utilizationPercent >= 15 && hwAdapters.length >= 2) {
    const diffs = hwAdapters
      .map(a => ({ luid: a.luid, diff: Math.abs(a.load - primaryDgpu.utilizationPercent) }))
      .sort((a, b) => a.diff - b.diff);
    const minDiff = diffs[0].diff;
    const secondDiff = diffs[1].diff;
    if (minDiff <= 20 && (secondDiff - minDiff) >= 15) {
      knownDgpuLuid = diffs[0].luid;
    }
  }

  // 2. Attribute via cached knownDgpuLuid if present
  if (knownDgpuLuid && hwAdapters.some(a => a.luid === knownDgpuLuid)) {
    const dgpuEntry = hwAdapters.find(a => a.luid === knownDgpuLuid);
    const otherEntries = hwAdapters.filter(a => a.luid !== knownDgpuLuid);
    if (gpuLoad === null && dgpuEntry) {
      gpuLoad = dgpuEntry.load;
      gpuLoadSource = 'Win PDH';
    }
    if (otherEntries.length > 0) {
      igpuLoad = Math.max(...otherEntries.map(a => a.load));
      igpuLoadSource = 'Win PDH';
    }
    return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
  }

  // 3. While gpuStressState.active, attribute highest-load LUID to active slot and remaining to inactive slot
  if (gpuStressState.active) {
    const sorted = [...hwAdapters].sort((a, b) => b.load - a.load);
    const topLoad = sorted[0].load;
    const otherLoad = sorted.length > 1 ? Math.max(...sorted.slice(1).map(a => a.load)) : null;
    if (gpuStressState.isDiscrete) {
      if (gpuLoad === null) {
        gpuLoad = topLoad;
        gpuLoadSource = 'Win PDH';
      }
      if (otherLoad !== null) {
        igpuLoad = otherLoad;
        igpuLoadSource = 'Win PDH';
      }
    } else {
      igpuLoad = topLoad;
      igpuLoadSource = 'Win PDH';
      if (gpuLoad === null && otherLoad !== null) {
        gpuLoad = otherLoad;
        gpuLoadSource = 'Win PDH';
      }
    }
    return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
  }

  // 4. Idle fallback without DXGI/knownDgpuLuid: never assign identical total to both slots
  if (gpuLoad !== null) {
    if (hwAdapters.length >= 2) {
      let dgpuIdx = 0;
      let minDiff = Infinity;
      hwAdapters.forEach((a, idx) => {
        const diff = Math.abs(a.load - gpuLoad);
        if (diff < minDiff) {
          minDiff = diff;
          dgpuIdx = idx;
        }
      });
      const others = hwAdapters.filter((_, idx) => idx !== dgpuIdx);
      if (others.length > 0) {
        igpuLoad = Math.max(...others.map(a => a.load));
        igpuLoadSource = 'Win PDH';
      }
    } else if (hwAdapters.length === 1 && gpuLoad <= 5 && lastScanTopology.hasIgpu) {
      igpuLoad = hwAdapters[0].load;
      igpuLoadSource = 'Win PDH';
    }
  } else if (hwAdapters.length === 1) {
    if (lastScanTopology.hasDgpu && !lastScanTopology.hasIgpu) {
      gpuLoad = hwAdapters[0].load;
      gpuLoadSource = 'Win PDH';
    } else {
      igpuLoad = hwAdapters[0].load;
      igpuLoadSource = 'Win PDH';
    }
  } else {
    const sortedByMem = [...hwAdapters].sort((a, b) => (b.dedicatedMB || 0) - (a.dedicatedMB || 0));
    gpuLoad = sortedByMem[0].load;
    gpuLoadSource = 'Win PDH';
    igpuLoad = Math.max(...sortedByMem.slice(1).map(a => a.load));
    igpuLoadSource = 'Win PDH';
  }

  return { gpuLoad, gpuLoadSource, igpuLoad, igpuLoadSource };
}

async function getLiveTelemetry() {
  const isWin = os.platform() === 'win32';
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const nativeMemUsedPct = totalMem > 0 ? Math.max(0, Math.min(100, Math.round(((totalMem - freeMem) / totalMem) * 100))) : 0;

  let cpuLoadVal = getNativeCpuLoadPercent();
  let mainCpuTemp = null;
  let cpuPowerW = null;
  let gpuTemp = null;
  let gpuLoad = null;
  let gpuLoadSource = null;
  let igpuLoad = null;
  let igpuLoadSource = null;
  let gpuPowerW = null;
  let gpuPowerLimitW = null;
  let memUsedPercent = nativeMemUsedPct;
  let batteryPercent = null;
  let batteryChargeRateW = null;
  let batteryDischargeRateW = null;
  let batteryPowerDrawW = null;
  let acConnected = true;
  let isCharging = false;
  let isDischarging = false;
  let telemetrySeq = null;
  let batterySeq = null;

  if (isWin) {
    // Persistent single PS worker — ZERO si.cpuTemperature() / si.battery() / si.mem() calls on win32!
    ensureTelemetryWorker();
    const dgpu = await getNvidiaDgpuTelemetry().catch(() => []);
    const primaryDgpu = dgpu && dgpu.length ? dgpu[0] : null;
    const snap = (psTelemetrySnapshot && (Date.now() - psTelemetrySnapshot.updatedAt <= 10000))
      ? psTelemetrySnapshot
      : null;

    if (cpuLoadVal === null) {
      cpuLoadVal = 0;
    }

    telemetrySeq = snap?.seq ?? null;
    batterySeq = snap?.batSeq ?? null;
    mainCpuTemp = snap?.cpuTemp ?? null;
    cpuPowerW = snap?.cpuPowerW ?? null;

    // LHM/OHM dGPU temp & power isolation: only accept hardware matching canonical isDiscreteGpu()
    let lhmDiscreteTemp = null;
    if (snap && Array.isArray(snap.lhmGpuTemps)) {
      const discreteHit = snap.lhmGpuTemps.find(
        e => e && !gpuLogic.isSoftwareRenderer(e.name) && gpuLogic.isDiscreteGpu(e.name)
      );
      if (discreteHit) lhmDiscreteTemp = discreteHit.tempC;
    }

    let lhmDiscretePowerW = null;
    if (snap && Array.isArray(snap.lhmGpuPowers)) {
      const discretePowerHit = snap.lhmGpuPowers.find(
        e => e && !gpuLogic.isSoftwareRenderer(e.name) && gpuLogic.isDiscreteGpu(e.name)
      );
      if (discretePowerHit) lhmDiscretePowerW = discretePowerHit.powerW;
    }

    gpuTemp = primaryDgpu?.tempC ?? lhmDiscreteTemp ?? null;
    gpuPowerW = primaryDgpu?.powerDrawW ?? lhmDiscretePowerW ?? null;
    gpuPowerLimitW = primaryDgpu?.powerLimitW ?? null;

    const loads = attributeWindowsPdhGpuLoads(snap?.pdhAdapters || [], primaryDgpu);
    gpuLoad = loads.gpuLoad;
    gpuLoadSource = loads.gpuLoadSource;
    igpuLoad = loads.igpuLoad;
    igpuLoadSource = loads.igpuLoadSource;

    const bat = snap?.battery || null;
    if (bat) {
      batteryPercent = typeof bat.batteryPercent === 'number' ? bat.batteryPercent : null;
      batteryChargeRateW = typeof bat.chargeRateW === 'number' ? bat.chargeRateW : null;
      batteryDischargeRateW = typeof bat.dischargeRateW === 'number' ? bat.dischargeRateW : null;
      batteryPowerDrawW = typeof bat.powerDrawW === 'number' ? bat.powerDrawW : null;
      acConnected = typeof bat.acConnected === 'boolean' ? bat.acConnected : !bat.hasBattery;
      isCharging = Boolean(bat.isCharging);
      isDischarging = typeof bat.isDischarging === 'boolean' ? bat.isDischarging : (!isCharging && !acConnected);
    }
  } else {
    const [cpuLoadSi, cpuTempSi, batterySi, dgpu] = await Promise.all([
      cpuLoadVal === null ? si.currentLoad().catch(() => ({})) : Promise.resolve(null),
      si.cpuTemperature().catch(() => ({})),
      si.battery().catch(() => ({})),
      getNvidiaDgpuTelemetry().catch(() => [])
    ]);
    if (cpuLoadVal === null) {
      cpuLoadVal = Math.round(cpuLoadSi?.currentLoad || 0);
    }
    mainCpuTemp = cpuTempSi.main > 0 ? Math.round(cpuTempSi.main) : null;
    const primaryDgpu = dgpu && dgpu.length ? dgpu[0] : null;
    gpuTemp = primaryDgpu?.tempC ?? null;
    gpuLoad = primaryDgpu?.utilizationPercent ?? null;
    gpuLoadSource = gpuLoad !== null ? 'nvidia-smi' : null;
    gpuPowerW = primaryDgpu?.powerDrawW ?? null;
    gpuPowerLimitW = primaryDgpu?.powerLimitW ?? null;
    batteryPercent = batterySi?.percent ?? null;
    acConnected = Boolean(batterySi?.acConnected ?? !batterySi?.hasBattery);
    isCharging = Boolean(batterySi?.isCharging);
    isDischarging = !isCharging && !acConnected;
  }

  if (thermalStressState.running && mainCpuTemp !== null) {
    if (thermalStressState.peakTempC === null || mainCpuTemp > thermalStressState.peakTempC) {
      thermalStressState.peakTempC = mainCpuTemp;
    }
  }

  return {
    cpuLoad: Math.max(0, Math.min(100, Math.round(cpuLoadVal || 0))),
    cpuTemp: mainCpuTemp,
    cpuPowerW,
    gpuTemp,
    gpuLoad,
    gpuLoadSource,
    igpuLoad,
    igpuLoadSource,
    gpuPowerW,
    gpuPowerLimitW,
    memUsedPercent,
    batteryPercent,
    batteryChargeRateW,
    batteryDischargeRateW,
    batteryPowerDrawW,
    acConnected,
    isCharging,
    isDischarging,
    telemetrySeq,
    batterySeq,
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

  let fh = null;
  let rfh = null;
  try {
    const t0 = performance.now();
    fh = await fs.promises.open(tmpFile, 'w');
    for (let i = 0; i < sizeMB; i++) {
      await fh.write(chunk);
    }
    await fh.datasync();
    await fh.close();
    fh = null;
    const writeSec = (performance.now() - t0) / 1000;
    const writeMBs = Math.round(sizeMB / Math.max(writeSec, 0.01));

    const t1 = performance.now();
    const readBuf = Buffer.alloc(1024 * 1024);
    rfh = await fs.promises.open(tmpFile, 'r');
    for (let i = 0; i < sizeMB; i++) {
      await rfh.read(readBuf, 0, readBuf.length, i * 1024 * 1024);
    }
    await rfh.close();
    rfh = null;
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
    if (fh !== null) { try { await fh.close(); } catch (_) {} }
    if (rfh !== null) { try { await rfh.close(); } catch (_) {} }
    try { await fs.promises.unlink(tmpFile); } catch (_) {}
  }
}

// Real RAM Allocation & Pattern Verification Test (128MB)
async function runRamTest() {
  const sizeMB = 128;
  const t0 = performance.now();
  const buf = Buffer.alloc(sizeMB * 1024 * 1024);
  await new Promise(r => setImmediate(r));
  // Write alternating bit pattern and verify
  buf.fill(0x5A);
  await new Promise(r => setImmediate(r));
  let errors = 0;
  for (let i = 0; i < buf.length; i += 4096) {
    if (buf[i] !== 0x5A) errors++;
    if (i > 0 && (i & 0xFFFFFF) === 0) {
      await new Promise(r => setImmediate(r));
    }
  }
  buf.fill(0xA5);
  await new Promise(r => setImmediate(r));
  for (let i = 0; i < buf.length; i += 4096) {
    if (buf[i] !== 0xA5) errors++;
    if (i > 0 && (i & 0xFFFFFF) === 0) {
      await new Promise(r => setImmediate(r));
    }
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

  // 1. Single-Core (1s in a dedicated worker_threads Worker so Express main thread never blocks)
  const scStart = performance.now();
  let scOps = 0;
  let scWorker = null;
  try {
    scOps = await new Promise((resolve) => {
      scWorker = new Worker(workerCode, { eval: true, workerData: { durationMs: 1000 } });
      let settled = false;
      const done = (val) => {
        if (!settled) {
          settled = true;
          resolve(val);
        }
      };
      scWorker.on('message', (ops) => done(Number(ops) || 0));
      scWorker.on('error', () => done(0));
      scWorker.on('exit', () => done(0));
    });
  } finally {
    if (scWorker) {
      await scWorker.terminate().catch(() => {});
    }
  }
  const scSec = Math.max((performance.now() - scStart) / 1000, 0.01);
  const singleCoreKOps = Math.round(scOps / scSec / 1000);

  // 2. Multi-Core (2s using worker_threads — unbounded logical cores per Golden Rule)
  const threadsUsed = Math.max(1, os.cpus().length || 1);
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
  let tempAfterC = null;
  if (os.platform() === 'win32' && psTelemetrySnapshot && typeof psTelemetrySnapshot.cpuTemp === 'number') {
    tempAfterC = psTelemetrySnapshot.cpuTemp;
  } else {
    const temp = await si.cpuTemperature().catch(() => ({}));
    tempAfterC = temp.main > 0 ? Math.round(temp.main) : null;
  }
  const rating = multiCoreKOps >= 60000 ? 'Excellent' : multiCoreKOps >= 25000 ? 'Good' : 'Moderate';

  return {
    ok: true,
    durationSec: Number((scSec + mcSec).toFixed(2)),
    singleCoreKOps,
    multiCoreKOps,
    kOpsPerSec: multiCoreKOps,
    threadsUsed,
    tempAfterC,
    rating
  };
}

// Quick Surface Sample (32MB random 1MB block read-verify, measuring max latency ms & I/O errors)
async function runQuickSurfaceSample(sizeMB = 32) {
  const tmpFile = path.join(os.tmpdir(), `laptopcheck_surface_${Date.now()}.bin`);
  const totalBlocks = Math.min(Math.max(Number(sizeMB) || 32, 16), 512);
  const blockSize = 1024 * 1024; // 1MB
  const writeBuf = Buffer.alloc(blockSize, 0x5C);

  let fh = null;
  let rfh = null;
  try {
    fh = await fs.promises.open(tmpFile, 'w');
    for (let i = 0; i < totalBlocks; i++) {
      await fh.write(writeBuf);
    }
    await fh.datasync();
    await fh.close();
    fh = null;

    // Shuffle block indices for random-access read sample
    const indices = Array.from({ length: totalBlocks }, (_, i) => i);
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }

    const readBuf = Buffer.alloc(blockSize);
    rfh = await fs.promises.open(tmpFile, 'r');
    let ioErrors = 0;
    let maxLatencyMs = 0;
    let totalLatencyMs = 0;

    for (const idx of indices) {
      const t0 = performance.now();
      try {
        const { bytesRead } = await rfh.read(readBuf, 0, blockSize, idx * blockSize);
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

    await rfh.close();
    rfh = null;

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
    if (fh !== null) { try { await fh.close(); } catch (_) {} }
    if (rfh !== null) { try { await rfh.close(); } catch (_) {} }
    try { await fs.promises.unlink(tmpFile); } catch (_) {}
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
  await new Promise(r => setImmediate(r));

  let totalErrors = 0;
  const passBandwidths = [];
  const totalStart = performance.now();

  for (const pat of patterns) {
    const t0 = performance.now();
    buf.fill(pat);
    await new Promise(r => setImmediate(r));
    for (let i = 0; i < buf.length; i += 64) {
      if (buf[i] !== pat) totalErrors++;
      if (i > 0 && (i & 0xFFFFFF) === 0) {
        await new Promise(r => setImmediate(r));
      }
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
    if (typeof fs.promises.statfs === 'function') {
      const st = await fs.promises.statfs(tmpDir);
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
  let fh = null;

  try {
    fh = await fs.promises.open(tmpFile, 'w');
    const chunkSpeeds = [];
    for (let i = 0; i < chunks; i++) {
      const t0 = performance.now();
      await fh.write(buf, 0, buf.length, i * buf.length);
      await fh.datasync();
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
    if (fh !== null) { try { await fh.close(); } catch (_) {} }
    try { await fs.promises.unlink(tmpFile); } catch (err) { if (err && err.code !== 'ENOENT') {} }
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
  setGpuStressState,
  getGpuStressState,
  stopTelemetryWorker,
  calculateOverallScore,
  isKnownStorageBrand
};
