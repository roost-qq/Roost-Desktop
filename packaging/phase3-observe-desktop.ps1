[CmdletBinding()]
param(
  [Parameter(Mandatory)][string] $LaunchReport,
  [Parameter(Mandatory)][string] $Installer,
  [Parameter(Mandatory)][ValidatePattern('^[a-fA-F0-9]{64}$')][string] $InstallerSha256,
  [Parameter(Mandatory)][string] $OutputDirectory
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$launch = Get-Content -LiteralPath $LaunchReport -Raw | ConvertFrom-Json
if ($launch.mode -ne 'isolated' -or !$launch.environmentIsolated -or $launch.status -ne 'launched') {
  throw 'Expected a launched, isolated Desktop test instance.'
}
$installerHash = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash.ToLowerInvariant()
if ($InstallerSha256 -ne $installerHash) { throw 'Installer SHA-256 differs from the frozen candidate.' }
$appHash = (Get-FileHash -LiteralPath $launch.appAsar -Algorithm SHA256).Hash.ToLowerInvariant()
$desktopProcess = Get-Process -Id $launch.pid -ErrorAction Stop
if ($desktopProcess.Path -ne $launch.executable) { throw 'Desktop PID belongs to a different executable.' }
$started = [DateTimeOffset] $desktopProcess.StartTime
if ([Math]::Abs(($started - [DateTimeOffset]::Parse($launch.recordedAt)).TotalSeconds) -gt 60) {
  throw 'Desktop process creation time does not match the launch record.'
}
New-Item -ItemType Directory -Path $OutputDirectory -ErrorAction Stop | Out-Null
$samples = Join-Path $OutputDirectory 'samples.jsonl'
$summary = Join-Path $OutputDirectory 'status.json'
$phase = [ordered]@{
  kind = 'roost-desktop-eight-hour-observation'
  status = 'observing'
  installerSha256 = $installerHash
  appAsarSha256 = $appHash
  executable = $launch.executable
  launchReport = [IO.Path]::GetFullPath($LaunchReport)
  desktopPid = $desktopProcess.Id
  startedAt = [DateTimeOffset]::UtcNow.ToString('o')
  lastSampleAt = $null
  expectedSeconds = 8 * 60 * 60
  intervalSeconds = 60
  elapsedSeconds = 0
  sampleCount = 0
  largestGapSeconds = 0
}

function Write-Status {
  $tempFile = Join-Path $OutputDirectory 'status.tmp'
  [IO.File]::WriteAllText($tempFile, ($phase | ConvertTo-Json))
  [IO.File]::Move($tempFile, $summary, $true)
}

function Get-ProcessTree([int] $RootId) {
  $properties = @('ProcessId', 'ParentProcessId', 'CreationDate', 'HandleCount', 'ThreadCount', 'PrivatePageCount', 'WorkingSetSize')
  $layer = @(Get-CimInstance Win32_Process -Filter "ProcessId=$RootId" -Property $properties)
  if ($layer.Count -ne 1) { throw 'Desktop process exited.' }
  $seen = @{}
  while ($layer.Count) {
    $filters = foreach ($proc in $layer) {
      $seen[[int] $proc.ProcessId] = $proc
      "ParentProcessId=$($proc.ProcessId)"
    }
    $layer = @(Get-CimInstance Win32_Process -Filter ($filters -join ' OR ') -Property $properties | Where-Object {
      !$seen.ContainsKey([int] $_.ProcessId) -and $_.CreationDate -ge $seen[[int] $_.ParentProcessId].CreationDate
    })
  }
  return $seen
}

# Probe the public identity endpoint only after matching the lease PID to this process tree.
$handler = [Net.Http.HttpClientHandler]::new()
$handler.UseProxy = $false
$handler.AllowAutoRedirect = $false
$http = [Net.Http.HttpClient]::new($handler)
$http.Timeout = [TimeSpan]::FromSeconds(4)
$leaseFile = Join-Path $launch.dataRoot 'services/roost/data/ports.json'
$clock = [Diagnostics.Stopwatch]::StartNew()
$previous = 0
try {
  Write-Status
  do {
    $desktopProcess.Refresh()
    if ($desktopProcess.HasExited -or !$desktopProcess.Responding) { throw 'Desktop exited or stopped responding.' }
    $procs = Get-ProcessTree $desktopProcess.Id
    $lease = (Get-Content -LiteralPath $leaseFile -Raw | ConvertFrom-Json).roost
    $port = [int] $lease.actual
    if (!$procs.ContainsKey([int] $lease.pid) -or $port -lt 1 -or $port -gt 65535) { throw 'Isolated service lease does not match the Desktop process tree.' }
    $response = $http.GetAsync("http://127.0.0.1:$port/healthz").GetAwaiter().GetResult()
    try {
      $status = [int] $response.StatusCode
      $health = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json
      if ($status -notin @(200,503) -or $health.pid -ne $lease.pid) { throw 'Unexpected service identity or status.' }
    } finally {
      $response.Dispose()
    }
    $elapsed = [int] [Math]::Floor($clock.Elapsed.TotalSeconds)
    $gap = $elapsed - $previous
    if ($gap -gt 180) { throw "Observation interrupted for $gap seconds." }
    $members = @($procs.Values)
    $at = [DateTimeOffset]::UtcNow.ToString('o')
    $sample = [ordered]@{
      at = $at
      elapsedSeconds = $elapsed
      processCount = $members.Count
      workingSetBytes = ($members | Measure-Object WorkingSetSize -Sum).Sum
      privateBytes = ($members | Measure-Object PrivatePageCount -Sum).Sum
      handles = ($members | Measure-Object HandleCount -Sum).Sum
      threads = ($members | Measure-Object ThreadCount -Sum).Sum
      servicePid = [int] $lease.pid
      healthStatus = $status
      desktopResponding = $true
    }
    [IO.File]::AppendAllText($samples, (($sample | ConvertTo-Json -Compress) + [Environment]::NewLine))
    $phase.sampleCount++
    $phase.elapsedSeconds = $elapsed
    $phase.lastSampleAt = $at
    $phase.largestGapSeconds = [Math]::Max($phase.largestGapSeconds, $gap)
    $previous = $elapsed
    Write-Status
    if ($elapsed -lt $phase.expectedSeconds) {
      Start-Sleep -Seconds ([Math]::Min($phase.intervalSeconds, $phase.expectedSeconds - $elapsed))
    }
  } while ($elapsed -lt $phase.expectedSeconds)
  $phase.status = 'observation-complete'
} catch {
  $phase.status = 'interrupted'
  $phase.error = $_.Exception.Message
  throw
} finally {
  $http.Dispose()
  Write-Status
}
