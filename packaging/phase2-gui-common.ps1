Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$phase2ProjectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$phase2StagingRoot = [IO.Path]::GetFullPath((Join-Path $phase2ProjectRoot 'staging'))
$phase2ReportsRoot = [IO.Path]::GetFullPath((Join-Path $phase2ProjectRoot 'reports'))
$phase2PathComparison = [StringComparison]::OrdinalIgnoreCase

function Invoke-Phase2GuiEntry {
  param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('isolated', 'existing-data')]
    [string] $Mode,

    [Parameter(Mandatory = $true)]
    [string] $Executable,

    [Parameter(Mandatory = $true)]
    [string] $DataRoot,

    [string] $ReuseLaunchReport = '',

    [switch] $Launch
  )

  function Get-FullPath {
    param([string] $Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
      throw 'Path must not be empty.'
    }
    if ($Path.IndexOf([char] 0) -ge 0) {
      throw 'Path contains a null character.'
    }
    return [IO.Path]::GetFullPath($Path)
  }

  function Assert-PathInside {
    param(
      [string] $Path,
      [string] $Scope,
      [string] $Label
    )
    $scopePath = [IO.Path]::GetFullPath($Scope).TrimEnd('\', '/')
    $candidatePath = [IO.Path]::GetFullPath($Path).TrimEnd('\', '/')
    $prefix = $scopePath + [IO.Path]::DirectorySeparatorChar
    if (
      $candidatePath.Equals($scopePath, $phase2PathComparison) -or
      -not $candidatePath.StartsWith($prefix, $phase2PathComparison)
    ) {
      throw "$Label must be inside $scopePath; found $candidatePath"
    }
  }

  function Assert-NoReparsePoint {
    param([string] $Path, [string] $Label)
    $current = [IO.Path]::GetFullPath($Path)
    while (-not [string]::IsNullOrEmpty($current)) {
      if (Test-Path -LiteralPath $current) {
        $item = Get-Item -LiteralPath $current -Force
        if (
          ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
        ) {
          throw "$Label path contains a reparse point: $current"
        }
      }
      $parent = [IO.Path]::GetDirectoryName($current)
      if ([string]::IsNullOrEmpty($parent) -or $parent -eq $current) {
        break
      }
      $current = $parent
    }
  }

  function Get-ProjectPath {
    param([string] $Path)
    if ([string]::IsNullOrWhiteSpace($Path)) {
      throw 'Path must not be empty.'
    }
    $candidate = if ([IO.Path]::IsPathRooted($Path)) {
      $Path
    }
    else {
      Join-Path $phase2ProjectRoot $Path
    }
    return Get-FullPath $candidate
  }

  function Get-ExactJsonProperty {
    param(
      [Parameter(Mandatory = $true)]
      [object] $Record,

      [Parameter(Mandatory = $true)]
      [string] $Name
    )

    $properties = @(
      $Record.PSObject.Properties |
        Where-Object { $_.Name -ceq $Name }
    )
    if ($properties.Count -ne 1) {
      throw "Launch report must contain exactly one '$Name' property."
    }
    return $properties[0].Value
  }

  function Resolve-ReuseLaunchReport {
    param(
      [Parameter(Mandatory = $true)]
      [string] $Path,

      [Parameter(Mandatory = $true)]
      [string] $ExecutablePath,

      [Parameter(Mandatory = $true)]
      [string] $DataRootPath
    )

    $candidate = Get-ProjectPath $Path
    Assert-PathInside `
      -Path $candidate `
      -Scope $phase2ReportsRoot `
      -Label 'ReuseLaunchReport'
    Assert-NoReparsePoint -Path $candidate -Label 'ReuseLaunchReport'
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      throw "ReuseLaunchReport must be a real file: $candidate"
    }
    $reportItem = Get-Item -LiteralPath $candidate -Force
    if (
      $reportItem.PSIsContainer -or
      ($reportItem.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
    ) {
      throw "ReuseLaunchReport must be a real ordinary file: $candidate"
    }

    try {
      $json = [IO.File]::ReadAllText($candidate, [Text.Encoding]::UTF8)
      $record = $json | ConvertFrom-Json -ErrorAction Stop
    }
    catch {
      throw "ReuseLaunchReport is not valid JSON: $candidate"
    }

    $reportedKind = Get-ExactJsonProperty -Record $record -Name 'kind'
    $reportedMode = Get-ExactJsonProperty -Record $record -Name 'mode'
    $reportedEnvironmentIsolated = Get-ExactJsonProperty `
      -Record $record `
      -Name 'environmentIsolated'
    $reportedExecutable = Get-ExactJsonProperty -Record $record -Name 'executable'
    $reportedDataRoot = Get-ExactJsonProperty -Record $record -Name 'dataRoot'

    if (
      $reportedKind -isnot [string] -or
      -not [string]::Equals(
        $reportedKind,
        'roost-phase2-gui-entry',
        [StringComparison]::Ordinal
      )
    ) {
      throw "ReuseLaunchReport kind must be exactly 'roost-phase2-gui-entry': $candidate"
    }
    if (
      $reportedMode -isnot [string] -or
      -not [string]::Equals(
        $reportedMode,
        'isolated',
        [StringComparison]::Ordinal
      )
    ) {
      throw "ReuseLaunchReport mode must be exactly 'isolated': $candidate"
    }
    if (
      $reportedEnvironmentIsolated -isnot [bool] -or
      -not $reportedEnvironmentIsolated
    ) {
      throw "ReuseLaunchReport environmentIsolated must be exactly true: $candidate"
    }
    if (
      $reportedExecutable -isnot [string] -or
      [string]::IsNullOrWhiteSpace($reportedExecutable) -or
      -not [string]::Equals(
        (Get-FullPath $reportedExecutable),
        $ExecutablePath,
        $phase2PathComparison
      )
    ) {
      throw "ReuseLaunchReport executable does not match the current normalized executable: $candidate"
    }
    if (
      $reportedDataRoot -isnot [string] -or
      [string]::IsNullOrWhiteSpace($reportedDataRoot) -or
      -not [string]::Equals(
        (Get-FullPath $reportedDataRoot),
        $DataRootPath,
        $phase2PathComparison
      )
    ) {
      throw "ReuseLaunchReport dataRoot does not match the current normalized data root: $candidate"
    }
    return $candidate
  }

  if (-not [IO.Path]::IsPathRooted($Executable)) {
    throw 'Executable must be an absolute path.'
  }
  $executablePath = Get-FullPath $Executable
  if (
    -not [string]::Equals(
      [IO.Path]::GetExtension($executablePath),
      '.exe',
      $phase2PathComparison
    )
  ) {
    throw "Executable must end in .exe: $executablePath"
  }
  if (-not (Test-Path -LiteralPath $executablePath -PathType Leaf)) {
    throw "Executable is missing: $executablePath"
  }
  Assert-NoReparsePoint -Path $executablePath -Label 'Executable'
  $appAsar = Join-Path ([IO.Path]::GetDirectoryName($executablePath)) 'resources\app.asar'
  if (-not (Test-Path -LiteralPath $appAsar -PathType Leaf)) {
    throw "Application ASAR is missing beside the executable: $appAsar"
  }

  $dataRootPath = Get-FullPath ([Environment]::ExpandEnvironmentVariables($DataRoot))
  Assert-NoReparsePoint -Path $dataRootPath -Label 'DataRoot'
  $reuseLaunchReportPath = $null
  $reusedNonEmptyDataRoot = $false
  if ($Mode -eq 'isolated') {
    Assert-PathInside -Path $dataRootPath -Scope $phase2StagingRoot -Label 'DataRoot'
    if ($PSBoundParameters.ContainsKey('ReuseLaunchReport')) {
      if ([string]::IsNullOrWhiteSpace($ReuseLaunchReport)) {
        throw 'ReuseLaunchReport must not be empty when supplied.'
      }
      $reuseLaunchReportPath = Resolve-ReuseLaunchReport `
        -Path $ReuseLaunchReport `
        -ExecutablePath $executablePath `
        -DataRootPath $dataRootPath
    }
    if (Test-Path -LiteralPath $dataRootPath) {
      $dataRootItem = Get-Item -LiteralPath $dataRootPath -Force
      if (-not $dataRootItem.PSIsContainer) {
        throw "Isolated DataRoot is not a directory: $dataRootPath"
      }
      if (@(Get-ChildItem -LiteralPath $dataRootPath -Force).Count -ne 0) {
        if ($null -eq $reuseLaunchReportPath) {
          throw (
            'Isolated DataRoot must be new or empty unless ' +
            "ReuseLaunchReport authorizes it: $dataRootPath"
          )
        }
        $reusedNonEmptyDataRoot = $true
      }
    }
    else {
      New-Item -ItemType Directory -Path $dataRootPath | Out-Null
    }
  }
  else {
    if ($PSBoundParameters.ContainsKey('ReuseLaunchReport')) {
      throw 'ReuseLaunchReport is only supported when Mode is isolated.'
    }
    if (-not (Test-Path -LiteralPath $dataRootPath -PathType Container)) {
      throw "Existing user DataRoot is missing: $dataRootPath"
    }
  }

  $timestamp = [DateTimeOffset]::UtcNow.ToString(
    'yyyyMMddTHHmmssfffZ',
    [Globalization.CultureInfo]::InvariantCulture
  )
  $runId = [Guid]::NewGuid().ToString('N').Substring(0, 12)
  $reportPath = Join-Path $phase2ReportsRoot (
    "phase2-gui-$Mode-$timestamp-$runId.json"
  )
  $workingDirectory = [IO.Path]::GetDirectoryName($executablePath)
  $record = [ordered]@{
    schemaVersion = 1
    kind = 'roost-phase2-gui-entry'
    mode = $Mode
    recordedAt = [DateTimeOffset]::UtcNow.ToString('o')
    status = if ($Launch) { 'launching' } else { 'prepared-not-launched' }
    executable = $executablePath
    appAsar = $appAsar
    dataRoot = $dataRootPath
    environmentIsolated = $Mode -eq 'isolated'
    reuseLaunchReport = $reuseLaunchReportPath
    reusedNonEmptyDataRoot = $reusedNonEmptyDataRoot
    launchRequested = [bool] $Launch
    dataOperations = [ordered]@{
      credentialsCopied = $false
      credentialsMigrated = $false
      credentialsDeleted = $false
      userDataDeleted = $false
      realServiceStarted = $false
    }
  }

  if ($Launch) {
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    $startInfo.FileName = $executablePath
    $startInfo.WorkingDirectory = $workingDirectory
    $startInfo.UseShellExecute = $false

    if ($Mode -eq 'isolated') {
      $userRoot = Join-Path $dataRootPath 'user'
      $userProfile = Join-Path $userRoot 'profile'
      $appData = Join-Path $userRoot 'appdata\roaming'
      $localAppData = Join-Path $userRoot 'appdata\local'
      $tempDirectory = Join-Path $userRoot 'temp'
      $privateDirectories = @(
        $userRoot,
        $userProfile,
        $appData,
        $localAppData,
        $tempDirectory,
        (Join-Path $dataRootPath 'logs'),
        (Join-Path $userRoot 'xdg\config'),
        (Join-Path $userRoot 'xdg\cache'),
        (Join-Path $userRoot 'xdg\data'),
        (Join-Path $userRoot 'xdg\state')
      )
      foreach ($directory in $privateDirectories) {
        if (-not (Test-Path -LiteralPath $directory)) {
          New-Item -ItemType Directory -Path $directory | Out-Null
        }
      }

      $systemRoot = [Environment]::GetEnvironmentVariable('SystemRoot', 'Process')
      if ([string]::IsNullOrWhiteSpace($systemRoot)) {
        throw 'SystemRoot is not set.'
      }
      $systemRoot = [IO.Path]::GetFullPath($systemRoot)
      $system32 = Join-Path $systemRoot 'System32'
      $startInfo.Environment.Clear()
      foreach ($name in @(
        'PROCESSOR_ARCHITECTURE',
        'PROCESSOR_IDENTIFIER',
        'PROCESSOR_LEVEL',
        'PROCESSOR_REVISION',
        'NUMBER_OF_PROCESSORS',
        'ProgramData',
        'ProgramFiles',
        'ProgramFiles(x86)',
        'ProgramW6432',
        'CommonProgramFiles',
        'CommonProgramFiles(x86)',
        'CommonProgramW6432',
        'PUBLIC'
      )) {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if (-not [string]::IsNullOrWhiteSpace($value)) {
          $startInfo.Environment[$name] = $value
        }
      }
      $startInfo.Environment['SystemRoot'] = $systemRoot
      $startInfo.Environment['windir'] = $systemRoot
      $startInfo.Environment['SystemDrive'] = [IO.Path]::GetPathRoot($systemRoot).TrimEnd('\')
      $startInfo.Environment['ComSpec'] = Join-Path $system32 'cmd.exe'
      $startInfo.Environment['PATH'] = @($system32, $systemRoot) -join ';'
      $startInfo.Environment['PATHEXT'] = '.COM;.EXE;.BAT;.CMD'
      $startInfo.Environment['OS'] = 'Windows_NT'
      $startInfo.Environment['HOME'] = $userProfile
      $startInfo.Environment['USERPROFILE'] = $userProfile
      $startInfo.Environment['APPDATA'] = $appData
      $startInfo.Environment['LOCALAPPDATA'] = $localAppData
      $startInfo.Environment['TEMP'] = $tempDirectory
      $startInfo.Environment['TMP'] = $tempDirectory
      $startInfo.Environment['XDG_CONFIG_HOME'] = Join-Path $userRoot 'xdg\config'
      $startInfo.Environment['XDG_CACHE_HOME'] = Join-Path $userRoot 'xdg\cache'
      $startInfo.Environment['XDG_DATA_HOME'] = Join-Path $userRoot 'xdg\data'
      $startInfo.Environment['XDG_STATE_HOME'] = Join-Path $userRoot 'xdg\state'
    }

    $startInfo.Environment['ROOST_DESKTOP_DATA_ROOT'] = $dataRootPath
    $process = [Diagnostics.Process]::Start($startInfo)
    if ($null -eq $process) {
      throw "Windows failed to start the executable: $executablePath"
    }
    $record.status = 'launched'
    $record.pid = $process.Id
    $record.dataOperations.realServiceStarted = $true
  }

  $record.reportPath = $reportPath
  $temporaryReport = "$reportPath.tmp"
  if (-not (Test-Path -LiteralPath $phase2ReportsRoot)) {
    New-Item -ItemType Directory -Path $phase2ReportsRoot | Out-Null
  }
  [IO.File]::WriteAllText(
    $temporaryReport,
    (($record | ConvertTo-Json -Depth 8) + [Environment]::NewLine),
    [Text.UTF8Encoding]::new($false)
  )
  Move-Item -LiteralPath $temporaryReport -Destination $reportPath
  Write-Output "Mode: $Mode"
  Write-Output "Status: $($record.status)"
  Write-Output "Executable: $executablePath"
  Write-Output "Data root: $dataRootPath"
  Write-Output "Report: $reportPath"
}
