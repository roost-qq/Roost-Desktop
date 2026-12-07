[CmdletBinding()]
param(
  [string] $CandidateReport = '',
  [string] $CandidateInstaller = '',
  [string] $CandidateWinUnpacked = '',
  [string] $DeliveryRoot = 'E:\codxwork\Roost验收\RoostDesktop-0.2.0-beta.1-20261207'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$stagingRootBase = [IO.Path]::GetFullPath((Join-Path $projectRoot 'staging'))
$reportsRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot 'reports'))
$acceptanceRoot = [IO.Path]::GetFullPath('E:\codxwork\Roost验收')
$pathComparison = [StringComparison]::OrdinalIgnoreCase
$expectedRelease = '0.2.0-beta.1'
$expectedInstallerName =
  "roost-desktop-$expectedRelease-win-x64-unsigned.exe"
$guiReportPath = Join-Path $reportsRoot 'phase2-candidate-gui-selfcheck-20261207.json'
$p0StatusReportPath = Join-Path $reportsRoot 'phase2-p0-status.json'

if ([string]::IsNullOrWhiteSpace($CandidateReport)) {
  $CandidateReport = Join-Path $reportsRoot 'phase2-candidate-artifact.json'
}

function Get-FullPath {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [string] $Base = $projectRoot
  )

  if ([string]::IsNullOrWhiteSpace($Path)) {
    throw 'Path must not be empty.'
  }
  if ($Path.IndexOf([char] 0) -ge 0) {
    throw 'Path contains a null character.'
  }
  if (-not [IO.Path]::IsPathRooted($Path)) {
    $Path = Join-Path $Base $Path
  }
  return [IO.Path]::GetFullPath($Path)
}

function Test-EqualsPath {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Left,
    [Parameter(Mandatory = $true)]
    [string] $Right
  )

  return [string]::Equals(
    [IO.Path]::GetFullPath($Left).TrimEnd([char[]] @('\', '/')),
    [IO.Path]::GetFullPath($Right).TrimEnd([char[]] @('\', '/')),
    $pathComparison
  )
}

function Assert-PathInside {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Scope,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  $resolvedScope = [IO.Path]::GetFullPath($Scope).TrimEnd([char[]] @('\', '/'))
  $resolvedPath = [IO.Path]::GetFullPath($Path).TrimEnd([char[]] @('\', '/'))
  $prefix = $resolvedScope + [IO.Path]::DirectorySeparatorChar
  if (
    -not $resolvedPath.StartsWith($prefix, $pathComparison)
  ) {
    throw "$Label must be inside $resolvedScope; found $resolvedPath"
  }
}

function Assert-NoReparsePoint {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  $current = [IO.Path]::GetFullPath($Path)
  while (-not [string]::IsNullOrWhiteSpace($current)) {
    if (Test-Path -LiteralPath $current) {
      $item = Get-Item -LiteralPath $current -Force
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
        throw "$Label path contains a reparse point: $current"
      }
    }
    $parent = [IO.Path]::GetDirectoryName($current)
    if (
      [string]::IsNullOrWhiteSpace($parent) -or
      [string]::Equals($parent, $current, $pathComparison)
    ) {
      break
    }
    $current = $parent
  }
}

function Assert-File {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
    throw "$Label is missing: $Path"
  }
  Assert-NoReparsePoint -Path $Path -Label $Label
}

function Assert-Directory {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  if (-not (Test-Path -LiteralPath $Path -PathType Container)) {
    throw "$Label is missing: $Path"
  }
  Assert-NoReparsePoint -Path $Path -Label $Label
}

function Get-RequiredProperty {
  param(
    [Parameter(Mandatory = $true)]
    [object] $Object,
    [Parameter(Mandatory = $true)]
    [string] $Name,
    [string] $Label = 'candidate artifact report'
  )

  $property = $Object.PSObject.Properties[$Name]
  if ($null -eq $property) {
    throw "$Label is missing required property '$Name'."
  }
  return $property.Value
}

function Get-RequiredHash {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Value,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  $normalized = $Value.Trim().ToLowerInvariant()
  if ($normalized -notmatch '^[0-9a-f]{64}$') {
    throw "$Label is not a SHA-256 digest."
  }
  return $normalized
}

function Get-Sha256 {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path
  )

  return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Assert-Hash {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Expected,
    [Parameter(Mandatory = $true)]
    [string] $Label
  )

  $actual = Get-Sha256 -Path $Path
  if (-not [string]::Equals($actual, $Expected, $pathComparison)) {
    throw "$Label hash mismatch. Expected $Expected, got $actual"
  }
  return $actual
}

function Write-Utf8File {
  param(
    [Parameter(Mandatory = $true)]
    [string] $Path,
    [Parameter(Mandatory = $true)]
    [string] $Contents
  )

  [IO.File]::WriteAllText(
    $Path,
    $Contents,
    [Text.UTF8Encoding]::new($false)
  )
}

$candidateReportPath = Get-FullPath -Path $CandidateReport
Assert-PathInside -Path $candidateReportPath -Scope $projectRoot -Label 'Candidate report'
Assert-File -Path $candidateReportPath -Label 'Candidate report'

$report = Get-Content -LiteralPath $candidateReportPath -Raw | ConvertFrom-Json
$status = [string] (Get-RequiredProperty -Object $report -Name 'status')
if ($status -cne 'passed') {
  throw "Candidate artifact report status must be passed; found '$status'."
}

$candidateRelease = [string] (
  Get-RequiredProperty -Object $report -Name 'candidateProductRelease'
)
if ($candidateRelease -cne $expectedRelease) {
  throw "Candidate release must be $expectedRelease; found '$candidateRelease'."
}

$inputs = Get-RequiredProperty -Object $report -Name 'inputs'
$reportInstallerValue = [string] (
  Get-RequiredProperty -Object $inputs -Name 'installer'
)
$reportWinUnpackedValue = [string] (
  Get-RequiredProperty -Object $inputs -Name 'winUnpacked'
)
$resolvedInstaller = Get-FullPath -Path $reportInstallerValue
$resolvedWinUnpacked = Get-FullPath -Path $reportWinUnpackedValue

if (-not [string]::IsNullOrWhiteSpace($CandidateInstaller)) {
  $resolvedInstaller = Get-FullPath -Path $CandidateInstaller
}
if (-not [string]::IsNullOrWhiteSpace($CandidateWinUnpacked)) {
  $resolvedWinUnpacked = Get-FullPath -Path $CandidateWinUnpacked
}

Assert-PathInside -Path $resolvedInstaller -Scope $projectRoot -Label 'Candidate installer'
Assert-PathInside -Path $resolvedWinUnpacked -Scope $projectRoot -Label 'Candidate win-unpacked'
Assert-File -Path $resolvedInstaller -Label 'Candidate installer'
Assert-Directory -Path $resolvedWinUnpacked -Label 'Candidate win-unpacked'

if (
  -not [string]::Equals(
    [IO.Path]::GetFileName($resolvedInstaller),
    $expectedInstallerName,
    $pathComparison
  )
) {
  throw "Candidate installer filename must be $expectedInstallerName."
}

$unpackedExecutable = Join-Path $resolvedWinUnpacked 'Roost Desktop.exe'
$unpackedAsar = Join-Path $resolvedWinUnpacked 'resources\app.asar'
Assert-File -Path $unpackedExecutable -Label 'Candidate executable'
Assert-File -Path $unpackedAsar -Label 'Candidate app.asar'

$checks = Get-RequiredProperty -Object $report -Name 'checks'
$sourceCoverage = Get-RequiredProperty -Object $checks -Name 'sourceCoverage'
$sourceCoverageVersion = [int] (
  Get-RequiredProperty -Object $sourceCoverage -Name 'version'
)
if ($sourceCoverageVersion -ne 2) {
  throw (
    'Candidate report uses an old source coverage version. ' +
    'Rerun the final artifact verifier after rebuilding.'
  )
}
$packagedSources = @(
  Get-RequiredProperty -Object $checks -Name 'packagedSources'
)
if ($packagedSources.Count -eq 0) {
  throw 'Candidate artifact report contains no packaged source checks.'
}
$reportedSourceCount = [int] (
  Get-RequiredProperty -Object $sourceCoverage -Name 'packagedSourceCount'
)
if ($reportedSourceCount -ne $packagedSources.Count) {
  throw 'Candidate source coverage count does not match packaged source checks.'
}
foreach ($packagedSource in $packagedSources) {
  $sourceValue = [string] (
    Get-RequiredProperty -Object $packagedSource -Name 'source' -Label 'packaged source check'
  )
  $expectedSourceHash = Get-RequiredHash -Value (
    [string] (
      Get-RequiredProperty `
        -Object $packagedSource `
        -Name 'sourceSha256' `
        -Label "packaged source check for $sourceValue"
    )
  ) -Label "Candidate source hash for $sourceValue"
  $sourcePath = Get-FullPath -Path $sourceValue
  Assert-PathInside -Path $sourcePath -Scope $projectRoot -Label "Packaged source $sourceValue"
  Assert-File -Path $sourcePath -Label "Packaged source $sourceValue"
  $currentSourceHash = Assert-Hash `
    -Path $sourcePath `
    -Expected $expectedSourceHash `
    -Label "Current packaged source $sourceValue"
}

$payloadHashes = Get-RequiredProperty -Object $checks -Name 'payloadHashes'
$installerExpected = Get-RequiredHash -Value (
  [string] (Get-RequiredProperty -Object $payloadHashes -Name 'installerSha256')
) -Label 'Candidate installer report hash'
$executableHashes = Get-RequiredProperty -Object $payloadHashes -Name 'executable'
$executableExpected = Get-RequiredHash -Value (
  [string] (Get-RequiredProperty -Object $executableHashes -Name 'winUnpackedSha256')
) -Label 'Candidate executable report hash'
$asarHashes = Get-RequiredProperty -Object $payloadHashes -Name 'appAsar'
$asarExpected = Get-RequiredHash -Value (
  [string] (Get-RequiredProperty -Object $asarHashes -Name 'winUnpackedSha256')
) -Label 'Candidate app.asar report hash'

$installerActual = Assert-Hash `
  -Path $resolvedInstaller `
  -Expected $installerExpected `
  -Label 'Candidate installer'
$executableActual = Assert-Hash `
  -Path $unpackedExecutable `
  -Expected $executableExpected `
  -Label 'Candidate executable'
$asarActual = Assert-Hash `
  -Path $unpackedAsar `
  -Expected $asarExpected `
  -Label 'Candidate app.asar'

Assert-File -Path $guiReportPath -Label 'Final candidate GUI report'
Assert-File -Path $p0StatusReportPath -Label 'Final P0 status report'
$guiReport = Get-Content -LiteralPath $guiReportPath -Raw | ConvertFrom-Json
$p0StatusReport = Get-Content -LiteralPath $p0StatusReportPath -Raw | ConvertFrom-Json

$guiCandidateRelease = [string] (
  Get-RequiredProperty `
    -Object $guiReport `
    -Name 'candidateProductRelease' `
    -Label 'final candidate GUI report'
)
if ($guiCandidateRelease -cne $expectedRelease) {
  throw "Final GUI report release must be $expectedRelease; found '$guiCandidateRelease'."
}
$finalGui = Get-RequiredProperty `
  -Object $guiReport `
  -Name 'finalCandidate' `
  -Label 'final candidate GUI report'
$finalGuiStatus = [string] (
  Get-RequiredProperty `
    -Object $finalGui `
    -Name 'status' `
    -Label 'final candidate GUI report'
)
if ($finalGuiStatus -cne 'passed-limited') {
  throw "Final GUI report status must be passed-limited; found '$finalGuiStatus'."
}
$guiInstallerHash = Get-RequiredHash -Value (
  [string] (
    Get-RequiredProperty `
      -Object $finalGui `
      -Name 'installerSha256' `
      -Label 'final candidate GUI report'
  )
) -Label 'Final GUI installer hash'
$guiAsarHash = Get-RequiredHash -Value (
  [string] (
    Get-RequiredProperty `
      -Object $finalGui `
      -Name 'appAsarSha256' `
      -Label 'final candidate GUI report'
  )
) -Label 'Final GUI app.asar hash'
if ($guiInstallerHash -cne $installerActual) {
  throw 'Final GUI installer hash does not match the verified artifact.'
}
if ($guiAsarHash -cne $asarActual) {
  throw 'Final GUI app.asar hash does not match the verified artifact.'
}

$p0CandidateRelease = [string] (
  Get-RequiredProperty `
    -Object $p0StatusReport `
    -Name 'candidateProductRelease' `
    -Label 'final P0 status report'
)
if ($p0CandidateRelease -cne $expectedRelease) {
  throw "Final P0 status release must be $expectedRelease; found '$p0CandidateRelease'."
}

$deliveryPath = Get-FullPath -Path $DeliveryRoot
Assert-PathInside -Path $deliveryPath -Scope $acceptanceRoot -Label 'Delivery root'
if (Test-Path -LiteralPath $deliveryPath) {
  throw (
    'Delivery root already exists. This script never overwrites delivery or user data. ' +
    "Choose a unique -DeliveryRoot: $deliveryPath"
  )
}
Assert-NoReparsePoint -Path $deliveryPath -Label 'Delivery root parent'

$timestamp = [DateTimeOffset]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
$runId = [Guid]::NewGuid().ToString('N').Substring(0, 12)
$stagingPath = Join-Path $stagingRootBase "phase2-delivery-assemble-$timestamp-$runId"
Assert-PathInside -Path $stagingPath -Scope $stagingRootBase -Label 'Delivery staging'
if (Test-Path -LiteralPath $stagingPath) {
  throw "Unique delivery staging path already exists: $stagingPath"
}

$appDirectoryName = 'Roost Desktop'
$dataDirectoryName = 'isolated-data'
$launcherName = '启动隔离验收版.cmd'
$readmeName = '交付说明.txt'
$manifestName = '交付清单.json'
$reportCopyName = 'candidate-artifact.status.json'
$guiReportCopyName = 'candidate-gui-selfcheck.json'
$p0StatusCopyName = 'phase2-p0-status.json'

New-Item -ItemType Directory -Path $stagingPath | Out-Null
$stagedApp = Join-Path $stagingPath $appDirectoryName
New-Item -ItemType Directory -Path $stagedApp | Out-Null
$stagedInstaller = Join-Path $stagingPath $expectedInstallerName

Copy-Item -LiteralPath $resolvedInstaller -Destination $stagedInstaller

& robocopy.exe `
  $resolvedWinUnpacked `
  $stagedApp `
  /E /COPY:DAT /DCOPY:DAT /R:2 /W:2 /XJ /NFL /NDL /NJH /NJS
$robocopyExit = $LASTEXITCODE
if ($robocopyExit -ge 8) {
  throw "robocopy failed while copying win-unpacked; exit code $robocopyExit."
}

Copy-Item -LiteralPath $candidateReportPath -Destination (
  Join-Path $stagingPath $reportCopyName
)
Copy-Item -LiteralPath $guiReportPath -Destination (
  Join-Path $stagingPath $guiReportCopyName
)
Copy-Item -LiteralPath $p0StatusReportPath -Destination (
  Join-Path $stagingPath $p0StatusCopyName
)

$stagedExecutable = Join-Path $stagedApp 'Roost Desktop.exe'
$stagedAsar = Join-Path $stagedApp 'resources\app.asar'
$guiReportHash = Get-Sha256 -Path $guiReportPath
$p0StatusHash = Get-Sha256 -Path $p0StatusReportPath
$copiedInstallerHash = Assert-Hash `
  -Path $stagedInstaller `
  -Expected $installerExpected `
  -Label 'Copied installer'
$copiedExecutableHash = Assert-Hash `
  -Path $stagedExecutable `
  -Expected $executableExpected `
  -Label 'Copied executable'
$copiedAsarHash = Assert-Hash `
  -Path $stagedAsar `
  -Expected $asarExpected `
  -Label 'Copied app.asar'
$copiedGuiReportHash = Assert-Hash `
  -Path (Join-Path $stagingPath $guiReportCopyName) `
  -Expected $guiReportHash `
  -Label 'Copied final GUI report'
$copiedP0StatusHash = Assert-Hash `
  -Path (Join-Path $stagingPath $p0StatusCopyName) `
  -Expected $p0StatusHash `
  -Label 'Copied P0 status report'

$launcher = @'
@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "__ROOST_DELIVERY=%~dp0"
set "__ROOST_APP=%__ROOST_DELIVERY%Roost Desktop"

if not exist "%__ROOST_APP%\Roost Desktop.exe" (
  echo Roost Desktop executable is missing.
  pause
  exit /b 1
)

rem Capture only the Windows runtime values needed by the child process.
set "__ROOST_SYSTEMROOT=%SystemRoot%"
set "__ROOST_WINDIR=%windir%"
set "__ROOST_SYSTEMDRIVE=%SystemDrive%"
set "__ROOST_COMSPEC=%ComSpec%"
set "__ROOST_PATHEXT=%PATHEXT%"
set "__ROOST_OS=%OS%"
set "__ROOST_PROCESSOR_ARCHITECTURE=%PROCESSOR_ARCHITECTURE%"
set "__ROOST_PROCESSOR_IDENTIFIER=%PROCESSOR_IDENTIFIER%"
set "__ROOST_PROCESSOR_LEVEL=%PROCESSOR_LEVEL%"
set "__ROOST_PROCESSOR_REVISION=%PROCESSOR_REVISION%"
set "__ROOST_NUMBER_OF_PROCESSORS=%NUMBER_OF_PROCESSORS%"
set "__ROOST_PROGRAMDATA=%ProgramData%"
set "__ROOST_PROGRAMFILES=%ProgramFiles%"
set "__ROOST_PROGRAMFILESX86=%ProgramFiles(x86)%"
set "__ROOST_PROGRAMW6432=%ProgramW6432%"
set "__ROOST_COMMONPROGRAMFILES=%CommonProgramFiles%"
set "__ROOST_COMMONPROGRAMFILESX86=%CommonProgramFiles(x86)%"
set "__ROOST_COMMONPROGRAMW6432=%CommonProgramW6432%"
set "__ROOST_PUBLIC=%PUBLIC%"

rem Clear every inherited variable except the private captures. This removes
rem model API keys, proxy/debug injection, agent credentials and inherited
rem user-data overrides before the new data root is assigned.
set "OPENAI_API_KEY="
set "DEEPSEEK_API_KEY="
set "ANTHROPIC_API_KEY="
set "AZURE_OPENAI_API_KEY="
set "NODE_OPTIONS="
set "ELECTRON_RUN_AS_NODE="
for /f "tokens=1 delims==" %%E in ('set ^| findstr /B /V /C:"__ROOST_"') do set "%%E="

set "SystemRoot=%__ROOST_SYSTEMROOT%"
set "windir=%__ROOST_WINDIR%"
set "SystemDrive=%__ROOST_SYSTEMDRIVE%"
set "ComSpec=%__ROOST_COMSPEC%"
set "PATHEXT=%__ROOST_PATHEXT%"
set "OS=%__ROOST_OS%"
set "PROCESSOR_ARCHITECTURE=%__ROOST_PROCESSOR_ARCHITECTURE%"
set "PROCESSOR_IDENTIFIER=%__ROOST_PROCESSOR_IDENTIFIER%"
set "PROCESSOR_LEVEL=%__ROOST_PROCESSOR_LEVEL%"
set "PROCESSOR_REVISION=%__ROOST_PROCESSOR_REVISION%"
set "NUMBER_OF_PROCESSORS=%__ROOST_NUMBER_OF_PROCESSORS%"
set "ProgramData=%__ROOST_PROGRAMDATA%"
set "ProgramFiles=%__ROOST_PROGRAMFILES%"
set "ProgramFiles(x86)=%__ROOST_PROGRAMFILESX86%"
set "ProgramW6432=%__ROOST_PROGRAMW6432%"
set "CommonProgramFiles=%__ROOST_COMMONPROGRAMFILES%"
set "CommonProgramFiles(x86)=%__ROOST_COMMONPROGRAMFILESX86%"
set "CommonProgramW6432=%__ROOST_COMMONPROGRAMW6432%"
set "PUBLIC=%__ROOST_PUBLIC%"
set "PATH=%SystemRoot%\System32;%SystemRoot%"

set "ROOST_DELIVERY=%__ROOST_DELIVERY%"
set "ROOST_APP=%__ROOST_APP%"
set "ROOST_DATA=%ROOST_DELIVERY%isolated-data"
set "ROOST_USER=%ROOST_DATA%\user"
if not exist "%ROOST_DATA%" mkdir "%ROOST_DATA%" >nul
if not exist "%ROOST_USER%\profile" mkdir "%ROOST_USER%\profile" >nul
if not exist "%ROOST_USER%\appdata\roaming" mkdir "%ROOST_USER%\appdata\roaming" >nul
if not exist "%ROOST_USER%\appdata\local" mkdir "%ROOST_USER%\appdata\local" >nul
if not exist "%ROOST_USER%\temp" mkdir "%ROOST_USER%\temp" >nul
if not exist "%ROOST_USER%\xdg\config" mkdir "%ROOST_USER%\xdg\config" >nul
if not exist "%ROOST_USER%\xdg\cache" mkdir "%ROOST_USER%\xdg\cache" >nul
if not exist "%ROOST_USER%\xdg\data" mkdir "%ROOST_USER%\xdg\data" >nul
if not exist "%ROOST_USER%\xdg\state" mkdir "%ROOST_USER%\xdg\state" >nul
if not exist "%ROOST_DATA%\logs" mkdir "%ROOST_DATA%\logs" >nul

set "ROOST_DESKTOP_DATA_ROOT=%ROOST_DATA%"
set "DSH_HOME=%ROOST_DATA%\dsh-home"
set "DSH_ROOST_DATA=%ROOST_DATA%\dsh-roost"
set "ROOST_HOME=%ROOST_DATA%\services\roost"
set "HOME=%ROOST_USER%\profile"
set "USERPROFILE=%ROOST_USER%\profile"
set "APPDATA=%ROOST_USER%\appdata\roaming"
set "LOCALAPPDATA=%ROOST_USER%\appdata\local"
set "TEMP=%ROOST_USER%\temp"
set "TMP=%ROOST_USER%\temp"
set "XDG_CONFIG_HOME=%ROOST_USER%\xdg\config"
set "XDG_CACHE_HOME=%ROOST_USER%\xdg\cache"
set "XDG_DATA_HOME=%ROOST_USER%\xdg\data"
set "XDG_STATE_HOME=%ROOST_USER%\xdg\state"

for /f "tokens=1 delims==" %%E in ('set ^| findstr /B /C:"__ROOST_"') do set "%%E="
start "" /D "%ROOST_APP%" "%ROOST_APP%\Roost Desktop.exe" "--user-data-dir=%ROOST_DATA%\electron-user-data"
endlocal
'@

Write-Utf8File `
  -Path (Join-Path $stagingPath $launcherName) `
  -Contents ($launcher.Replace("`r`n", "`n")) 

$readme = @"
Roost Desktop ${expectedRelease} 候选交付
生成时间：$([DateTimeOffset]::Now.ToString('yyyy-MM-ddTHH:mm:sszzz'))

一、文件
- $expectedInstallerName：实际候选安装器。双击安装等同于用户主动安装；本交付脚本不会自动安装。
- $appDirectoryName\：由已验证的 win-unpacked 逐文件复制的绿色运行目录。
- $launcherName：新 UI 自查的首选入口。双击后使用本目录新数据根启动绿色运行目录，
  不调用安装器，不读取旧真实数据或凭据。
- candidate-artifact.status.json：生成文件时使用的候选完整性报告副本。
- $guiReportCopyName：最终候选限定 GUI 自查报告副本，不含原始敏感日志。
- $p0StatusCopyName：最终 P0 状态副本；真实业务和用户验收 pending 会原样保留。
- $manifestName：本次复制来源、SHA-256 与未验证范围台账。

二、隔离数据
新 UI 自查默认全新数据根位于本目录的 $dataDirectoryName\。
浏览器/Electron 用户目录、HOME、TEMP、DSH/Roost 数据、缓存与日志都指向本目录下的
新目录。启动入口不链接、不读取、不复制、不迁移、不删除任何旧真实数据或凭据。
本目录整体位于工作区 E:\codxwork 内；不要把它当作已发布的正式安装包。

三、本次可声明的检查
候选完整性报告状态为 passed，且 sourceCoverage version 为 2，报告源码 hash 与当前工作区一致。
复制前已核对候选安装器、win-unpacked\Roost Desktop.exe 和 resources\app.asar
与报告 SHA-256 一致；最终限定 GUI 报告的 installer/app.asar hash 也与该 artifact 一致。
复制后再次核对了目标文件 SHA-256。
本组装脚本没有运行安装器、没有启动 GUI、没有调用真实服务、没有读取用户数据。
最终限定 GUI 自查以复制进本目录的报告为准；真实业务和用户最终验收仍未完成。

四、建议验收顺序
1. 新 UI 验收：先通过应用菜单退出当前候选自查窗口并确认进程结束，再双击
   “$launcherName”。它使用本目录 isolated-data，适合本轮新界面验收。
2. 真实旧配置验收：先退出旧版并确认其进程结束，再运行本目录安装器手动升级，随后从开始
   菜单启动并使用默认数据根。E 盘历史自定义根不会自动混入；需要继续使用时，按原启动器或
   显式 root 方式启动，不得把它链接为本交付的默认数据。
3. 真实 QQ/收费模型仅在用户明确选择账号或目标后测试；连续 8 小时稳定性和系统 DPI 使用
   独立验收记录。

五、本期主要改动
- 单层八导航、可恢复统一向导、真实模型管理桥；
- 人设/记忆与 revision 冲突保护、诊断版本/health 和隐私预览；
- 响应/主人状态错误原因、离线管理入口与空记忆显示修复。

六、仍未验证，不得标记通过
- 最终用户 GUI 验收。
- 精确 1024x720 窗口验收。
- 收费模型的真实账号、额度、请求与失败路径验收。
- 真实 QQ 登录、收消息、发送授权与主动消息验收。
- 连续 8 小时稳定性与资源泄漏验收。
- Windows 不同系统缩放比例、DPI、多显示器及真实桌面验收。
- 真实旧配置、旧凭据、旧会话与旧记忆的升级验收。
- 安装、升级、卸载、回滚、签名信任与干净机器流程。

这些 pending 项不能由 mock、静态检查、hash 校验或本说明替代。
本目录只在本地准备，不发布 GitHub，不表示全部 P0 已验收。
"@

Write-Utf8File `
  -Path (Join-Path $stagingPath $readmeName) `
  -Contents ($readme.Replace("`r`n", "`n"))

$manifest = [ordered]@{
  schemaVersion = 1
  kind = 'roost-phase2-delivery-assembly'
  status = 'assembled-not-accepted'
  recordedAt = [DateTimeOffset]::UtcNow.ToString('o')
  candidateProductRelease = $expectedRelease
  candidateArtifactStatus = $status
  source = [ordered]@{
    candidateReport = $candidateReportPath
    candidateGuiReport = $guiReportPath
    p0StatusReport = $p0StatusReportPath
    installer = $resolvedInstaller
    winUnpacked = $resolvedWinUnpacked
  }
  destination = [ordered]@{
    deliveryRoot = $deliveryPath
    installer = Join-Path $deliveryPath $expectedInstallerName
    appDirectory = Join-Path $deliveryPath $appDirectoryName
    isolatedDataRoot = Join-Path $deliveryPath $dataDirectoryName
    launcher = Join-Path $deliveryPath $launcherName
    readme = Join-Path $deliveryPath $readmeName
    candidateGuiReport = Join-Path $deliveryPath $guiReportCopyName
    p0StatusReport = Join-Path $deliveryPath $p0StatusCopyName
  }
  hashes = [ordered]@{
    installer = $installerActual
    executable = $executableActual
    appAsar = $asarActual
    copiedInstaller = $copiedInstallerHash
    copiedExecutable = $copiedExecutableHash
    copiedAppAsar = $copiedAsarHash
    candidateGuiReport = $copiedGuiReportHash
    p0StatusReport = $copiedP0StatusHash
  }
  checks = [ordered]@{
    candidateReportPassed = $true
    reportHashesMatchedSource = $true
    reportedSourceHashesMatchedCurrentWorkspace = $true
    finalGuiStatusMatched = $true
    finalGuiHashesMatchedArtifact = $true
    sourceHashesMatchedCopies = $true
    targetDidNotExistBeforeAssembly = $true
    overwriteUsed = $false
    oldUserDataLinkedByDefault = $false
    installerAutoExecuted = $false
    guiAutoStarted = $false
    realServiceStarted = $false
  }
  pendingAcceptance = @(
    'final-user-gui-acceptance',
    'paid-model-real-account-and-spend',
    'real-qq-end-to-end',
    'eight-hour-stability',
    'windows-system-scaling-and-real-desktop',
    'real-legacy-configuration-upgrade',
    'install-upgrade-uninstall-rollback-and-signing-trust'
  )
}

Write-Utf8File `
  -Path (Join-Path $stagingPath $manifestName) `
  -Contents (
    ($manifest | ConvertTo-Json -Depth 12) + [Environment]::NewLine
  )

$deliveryParent = [IO.Path]::GetDirectoryName($deliveryPath)
if (-not (Test-Path -LiteralPath $deliveryParent -PathType Container)) {
  New-Item -ItemType Directory -Path $deliveryParent | Out-Null
}
Assert-PathInside -Path $stagingPath -Scope $stagingRootBase -Label 'Delivery staging'
Assert-PathInside -Path $deliveryPath -Scope $acceptanceRoot -Label 'Delivery root'
if (Test-Path -LiteralPath $deliveryPath) {
  throw "Delivery root appeared before move; refusing to overwrite: $deliveryPath"
}
Move-Item -LiteralPath $stagingPath -Destination $deliveryPath

$finalInstaller = Join-Path $deliveryPath $expectedInstallerName
$finalExecutable = Join-Path $deliveryPath "$appDirectoryName\Roost Desktop.exe"
$finalAsar = Join-Path $deliveryPath "$appDirectoryName\resources\app.asar"
$finalInstallerHash = Assert-Hash `
  -Path $finalInstaller `
  -Expected $installerExpected `
  -Label 'Final installer'
$finalExecutableHash = Assert-Hash `
  -Path $finalExecutable `
  -Expected $executableExpected `
  -Label 'Final executable'
$finalAsarHash = Assert-Hash `
  -Path $finalAsar `
  -Expected $asarExpected `
  -Label 'Final app.asar'

$assemblyReportPath = Join-Path `
  $reportsRoot `
  "phase2-delivery-assembly-$timestamp-$runId.json"
$assemblyReport = [ordered]@{
  schemaVersion = 1
  kind = 'roost-phase2-delivery-assembly-result'
  status = 'assembled-not-accepted'
  recordedAt = [DateTimeOffset]::UtcNow.ToString('o')
  deliveryRoot = $deliveryPath
  candidateReport = $candidateReportPath
  candidateGuiReport = $guiReportPath
  p0StatusReport = $p0StatusReportPath
  installerHash = $finalInstallerHash
  executableHash = $finalExecutableHash
  appAsarHash = $finalAsarHash
  copiedInstallerHash = $copiedInstallerHash
  launcher = Join-Path $deliveryPath $launcherName
  readme = Join-Path $deliveryPath $readmeName
  candidateGuiReportCopy = Join-Path $deliveryPath $guiReportCopyName
  p0StatusReportCopy = Join-Path $deliveryPath $p0StatusCopyName
  manifest = Join-Path $deliveryPath $manifestName
  installerExecuted = $false
  guiStarted = $false
  realServiceStarted = $false
  userDataRead = $false
  overwriteUsed = $false
  publicGitHubPublication = $false
}
Write-Utf8File `
  -Path $assemblyReportPath `
  -Contents (
    ($assemblyReport | ConvertTo-Json -Depth 8) + [Environment]::NewLine
  )

Write-Output 'Status: assembled-not-accepted'
Write-Output "Delivery root: $deliveryPath"
Write-Output "Installer SHA-256: $finalInstallerHash"
Write-Output "Executable SHA-256: $finalExecutableHash"
Write-Output "App ASAR SHA-256: $finalAsarHash"
Write-Output "Assembly report: $assemblyReportPath"
