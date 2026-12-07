[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet(
    'test',
    'preflight',
    'baseline',
    'install-upstream',
    'build-upstream',
    'check-roost',
    'package-roost',
    'dir-roost',
    'phase2-preflight',
    'phase2-p0-report',
    'verify-roost-candidate'
  )]
  [string] $Task
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$toolsRoot = Join-Path $projectRoot '.tools'
$nodeDirectory = Join-Path $toolsRoot 'node-v24.22.3-win-x64'
$nodeExecutable = Join-Path $nodeDirectory 'node.exe'
$pnpmEntrypoint = Join-Path $toolsRoot 'pnpm\bin\pnpm.mjs'
$shimDirectory = Join-Path $toolsRoot 'bin'
$shimPath = Join-Path $shimDirectory 'pnpm.cmd'
$upstreamRoot = Join-Path $projectRoot 'upstream\deepseek-harness'
$roostSourceRoot = Join-Path $projectRoot 'upstream\qq-bot-roost'
$roostSourceLockPath = Join-Path $projectRoot 'product\source-lock.json'
$roostSeedScript = Join-Path $projectRoot 'packaging\prepare-roost-seed.mjs'
$roostClientBuildScript = Join-Path $projectRoot (
  'upstream\dsh-roost\scripts\build-client.mjs'
)

$pnpmHome = Join-Path $toolsRoot 'pnpm-home'
$pnpmStore = Join-Path $toolsRoot 'pnpm-store'
$npmCache = Join-Path $toolsRoot 'npm-cache'
$xdgCache = Join-Path $toolsRoot 'cache'
$xdgData = Join-Path $toolsRoot 'data'
$xdgState = Join-Path $toolsRoot 'state'
$corepackHome = Join-Path $toolsRoot 'corepack'
$tempDirectory = Join-Path $toolsRoot 'tmp'
$electronBuilderCache = Join-Path $toolsRoot 'cache\electron-builder'
$electronBuilderCachePackage = Join-Path $electronBuilderCache 'package.json'
$electronCache = Join-Path $toolsRoot 'cache\electron'
$nsisDirectory = Join-Path $toolsRoot 'bin\nsis-3.0.4.1'
$nsisResourcesDirectory = Join-Path $toolsRoot 'bin\nsis-resources-3.4.1'
$sevenZipExecutable = Join-Path $toolsRoot 'bin\7zip-1.0.0-win-x64-v2\bin\7za.exe'

function Exit-WithToolError {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Message
  )

  [Console]::Error.WriteLine("run-with-toolchain: $Message")
  exit 127
}

function Initialize-ElectronBuilderCachePackage {
  $expectedContent = @'
{
  "private": true,
  "type": "commonjs"
}
'@

  if (Test-Path -LiteralPath $electronBuilderCachePackage) {
    if (-not (Test-Path -LiteralPath $electronBuilderCachePackage -PathType Leaf)) {
      Exit-WithToolError "Electron Builder cache package manifest is not a file: $electronBuilderCachePackage"
    }

    try {
      $manifest = Get-Content -LiteralPath $electronBuilderCachePackage -Raw |
        ConvertFrom-Json
    }
    catch {
      Exit-WithToolError (
        "Electron Builder cache package manifest is invalid: " +
        "$electronBuilderCachePackage; expected $expectedContent"
      )
    }
    if ($null -eq $manifest -or $manifest -isnot [pscustomobject]) {
      Exit-WithToolError (
        "Electron Builder cache package manifest is invalid: " +
        "$electronBuilderCachePackage; expected $expectedContent"
      )
    }

    $manifestKeys = @($manifest.PSObject.Properties.Name | Sort-Object)
    $sameContent = (
      $manifestKeys.Count -eq 2 -and
      $manifestKeys[0] -eq 'private' -and
      $manifestKeys[1] -eq 'type' -and
      $manifest.private -is [bool] -and
      $manifest.private -eq $true -and
      $manifest.type -is [string] -and
      $manifest.type -ceq 'commonjs'
    )
    if (-not $sameContent) {
      Exit-WithToolError (
        "Electron Builder cache package manifest conflicts with the toolchain: " +
        "$electronBuilderCachePackage; expected $expectedContent"
      )
    }
    return
  }

  [IO.File]::WriteAllText(
    $electronBuilderCachePackage,
    $expectedContent,
    [Text.UTF8Encoding]::new($false)
  )
}

if (-not (Test-Path -LiteralPath $nodeExecutable -PathType Leaf)) {
  Exit-WithToolError "Missing pinned Node executable: $nodeExecutable"
}

if (-not (Test-Path -LiteralPath $pnpmEntrypoint -PathType Leaf)) {
  Exit-WithToolError "Missing pinned pnpm entrypoint: $pnpmEntrypoint"
}

New-Item -ItemType Directory -Path @(
  $shimDirectory,
  $tempDirectory,
  $electronBuilderCache,
  $electronCache
) -Force | Out-Null

Initialize-ElectronBuilderCachePackage

$shimContent = @'
@echo off
setlocal
"%~dp0..\node-v24.22.3-win-x64\node.exe" "%~dp0..\pnpm\bin\pnpm.mjs" %*
exit /b %errorlevel%
'@ -replace "`n", "`r`n"

if (
  -not (Test-Path -LiteralPath $shimPath -PathType Leaf) -or
  [IO.File]::ReadAllText($shimPath) -ne $shimContent
) {
  [IO.File]::WriteAllText(
    $shimPath,
    $shimContent,
    [Text.UTF8Encoding]::new($false)
  )
}

$previousPath = if ($null -eq $env:PATH) { '' } else { $env:PATH }
$env:PATH = @($shimDirectory, $nodeDirectory, $previousPath) -join ';'
$env:PNPM_HOME = $pnpmHome
$env:PNPM_STORE_DIR = $pnpmStore
$env:npm_config_store_dir = $pnpmStore
$env:npm_config_cache = $npmCache
$env:XDG_CACHE_HOME = $xdgCache
$env:XDG_DATA_HOME = $xdgData
$env:XDG_STATE_HOME = $xdgState
$env:COREPACK_HOME = $corepackHome
$env:TEMP = $tempDirectory
$env:TMP = $tempDirectory
$env:ELECTRON_BUILDER_CACHE = $electronBuilderCache
$env:ELECTRON_CACHE = $electronCache

if (
  (Test-Path -LiteralPath $nsisDirectory -PathType Container) -and
  (Test-Path -LiteralPath $nsisResourcesDirectory -PathType Container) -and
  (Test-Path -LiteralPath $sevenZipExecutable -PathType Leaf)
) {
  $env:ELECTRON_BUILDER_NSIS_DIR = $nsisDirectory
  $env:ELECTRON_BUILDER_NSIS_RESOURCES_DIR = $nsisResourcesDirectory
  $env:ELECTRON_BUILDER_7ZIP_PATH = $sevenZipExecutable
}

function Invoke-NodeInDirectory {
  param(
    [Parameter(Mandatory = $true)]
    [string] $WorkingDirectory,
    [Parameter(Mandatory = $true)]
    [string[]] $Arguments
  )

  Push-Location -LiteralPath $WorkingDirectory
  try {
    & $nodeExecutable @Arguments | Out-Host
    return $LASTEXITCODE
  }
  finally {
    Pop-Location
  }
}

function Invoke-PnpmInUpstream {
  param(
    [Parameter(Mandatory = $true)]
    [string[]] $Arguments
  )

  if (-not (Test-Path -LiteralPath $upstreamRoot -PathType Container)) {
    Exit-WithToolError "Missing upstream workspace: $upstreamRoot"
  }

  Push-Location -LiteralPath $upstreamRoot
  try {
    & $nodeExecutable $pnpmEntrypoint @Arguments | Out-Host
    return $LASTEXITCODE
  }
  finally {
    Pop-Location
  }
}

function Get-DeepSeekHarnessCommit {
  if (-not (Test-Path -LiteralPath $roostSourceLockPath -PathType Leaf)) {
    Exit-WithToolError "Missing source lock: $roostSourceLockPath"
  }

  try {
    $sourceLock = Get-Content -LiteralPath $roostSourceLockPath -Raw |
      ConvertFrom-Json
  }
  catch {
    Exit-WithToolError "Cannot read source lock $roostSourceLockPath`: $($_.Exception.Message)"
  }

  $componentMatches = @(
    $sourceLock.components |
      Where-Object { $_.id -eq 'deepseek-harness' }
  )
  if ($componentMatches.Count -ne 1) {
    Exit-WithToolError 'source-lock.json must contain exactly one deepseek-harness component.'
  }

  $commit = [string] $componentMatches[0].commit
  if ($commit -notmatch '^(?:[0-9a-f]{40}|[0-9a-f]{64})$') {
    Exit-WithToolError 'deepseek-harness commit must be a full lowercase Git object ID.'
  }

  return $commit
}

function New-RoostSeedDirectory {
  $stagingRoot = Join-Path $projectRoot 'staging'
  do {
    $seedDirectory = Join-Path $stagingRoot (
      'roost-seed-build-' + [Guid]::NewGuid().ToString('N')
    )
  } while (Test-Path -LiteralPath $seedDirectory)

  return [IO.Path]::GetFullPath($seedDirectory)
}

function Invoke-RoostPnpm {
  param(
    [Parameter(Mandatory = $true)]
    [string] $ClientCommitHash,
    [string] $SeedDirectory,
    [Parameter(Mandatory = $true)]
    [string[]] $Arguments
  )

  $previousProduct = [Environment]::GetEnvironmentVariable(
    'DSH_DESKTOP_PRODUCT',
    'Process'
  )
  $previousCommit = [Environment]::GetEnvironmentVariable(
    'DSH_CLIENT_COMMIT_HASH',
    'Process'
  )
  $previousSeed = [Environment]::GetEnvironmentVariable(
    'ROOST_DESKTOP_SEED_DIR',
    'Process'
  )

  try {
    $env:DSH_DESKTOP_PRODUCT = 'roost'
    $env:DSH_CLIENT_COMMIT_HASH = $ClientCommitHash
    if ($SeedDirectory) {
      $env:ROOST_DESKTOP_SEED_DIR = $SeedDirectory
    }
    else {
      Remove-Item 'Env:ROOST_DESKTOP_SEED_DIR' -ErrorAction SilentlyContinue
    }

    return Invoke-PnpmInUpstream -Arguments $Arguments
  }
  finally {
    [Environment]::SetEnvironmentVariable(
      'DSH_DESKTOP_PRODUCT',
      $previousProduct,
      'Process'
    )
    [Environment]::SetEnvironmentVariable(
      'DSH_CLIENT_COMMIT_HASH',
      $previousCommit,
      'Process'
    )
    [Environment]::SetEnvironmentVariable(
      'ROOST_DESKTOP_SEED_DIR',
      $previousSeed,
      'Process'
    )
  }
}

function Invoke-RoostPackageTask {
  param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('check', 'package', 'dir')]
    [string] $Mode
  )

  if (-not (Test-Path -LiteralPath $roostClientBuildScript -PathType Leaf)) {
    Exit-WithToolError (
      "Blocked: missing frontend build entrypoint: $roostClientBuildScript. " +
      'Refusing to package a potentially stale dsh-roost client.'
    )
  }

  $clientBuildExitCode = Invoke-NodeInDirectory `
    -WorkingDirectory $projectRoot `
    -Arguments @($roostClientBuildScript)
  if ($clientBuildExitCode -ne 0) {
    return $clientBuildExitCode
  }

  $clientCommitHash = Get-DeepSeekHarnessCommit
  if ($Mode -eq 'check') {
    return Invoke-RoostPnpm `
      -ClientCommitHash $clientCommitHash `
      -Arguments @(
        '--dir',
        'apps/desktop',
        'run',
        'package',
        '--',
        'win-x64',
        '--unsigned',
        '--check'
      )
  }

  if (-not (Test-Path -LiteralPath $roostSourceRoot -PathType Container)) {
    Exit-WithToolError "Missing Roost source directory: $roostSourceRoot"
  }
  if (-not (Test-Path -LiteralPath $roostSeedScript -PathType Leaf)) {
    Exit-WithToolError "Missing Roost seed preparation script: $roostSeedScript"
  }

  $seedDirectory = New-RoostSeedDirectory
  $seedExitCode = Invoke-NodeInDirectory `
    -WorkingDirectory $projectRoot `
    -Arguments @(
      'packaging/prepare-roost-seed.mjs',
      '--source',
      $roostSourceRoot,
      '--destination',
      $seedDirectory,
      '--source-lock',
      $roostSourceLockPath
    )
  if ($seedExitCode -ne 0) {
    return $seedExitCode
  }

  $packageArguments = @(
    '--dir',
    'apps/desktop',
    'run',
    'package',
    '--',
    'win-x64',
    '--unsigned'
  )
  if ($Mode -eq 'dir') {
    $packageArguments += '--dir'
  }

  return Invoke-RoostPnpm `
    -ClientCommitHash $clientCommitHash `
    -SeedDirectory $seedDirectory `
    -Arguments $packageArguments
}

switch ($Task) {
  'test' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @(
        '--experimental-strip-types',
        '--test',
        'tests/*.test.mjs',
        'tests/*.test.ts'
      )
  }
  'preflight' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @('packaging/preflight.mjs')
  }
  'baseline' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @('packaging/record-baseline.mjs')
  }
  'install-upstream' {
    $exitCode = Invoke-PnpmInUpstream -Arguments @(
      'install',
      '--frozen-lockfile',
      "--store-dir=$pnpmStore",
      "--cache-dir=$npmCache"
    )
  }
  'build-upstream' {
    $clientCommitHash = Get-DeepSeekHarnessCommit
    $hadPreviousClientCommitHash = Test-Path 'Env:DSH_CLIENT_COMMIT_HASH'
    $previousClientCommitHash = if ($hadPreviousClientCommitHash) {
      $env:DSH_CLIENT_COMMIT_HASH
    }
    else {
      $null
    }

    try {
      $env:DSH_CLIENT_COMMIT_HASH = $clientCommitHash
      $exitCode = Invoke-PnpmInUpstream -Arguments @(
        'run',
        'build:artifacts'
      )
    }
    finally {
      if ($hadPreviousClientCommitHash) {
        $env:DSH_CLIENT_COMMIT_HASH = $previousClientCommitHash
      }
      else {
        Remove-Item 'Env:DSH_CLIENT_COMMIT_HASH' -ErrorAction SilentlyContinue
      }
    }
  }
  'check-roost' {
    $exitCode = Invoke-RoostPackageTask -Mode 'check'
  }
  'package-roost' {
    $exitCode = Invoke-RoostPackageTask -Mode 'package'
  }
  'dir-roost' {
    $exitCode = Invoke-RoostPackageTask -Mode 'dir'
  }
  'phase2-preflight' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @('packaging/phase2-preflight.mjs')
  }
  'phase2-p0-report' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @('packaging/phase2-p0-status.mjs')
  }
  'verify-roost-candidate' {
    $exitCode = Invoke-NodeInDirectory `
      -WorkingDirectory $projectRoot `
      -Arguments @('packaging/phase2-verify-candidate.mjs')
  }
}

exit $exitCode

