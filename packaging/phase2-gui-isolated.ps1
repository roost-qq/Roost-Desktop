[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string] $Executable,

  [string] $DataRoot,

  [string] $ReuseLaunchReport,

  [switch] $Launch
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))

if ([string]::IsNullOrWhiteSpace($DataRoot)) {
  $timestamp = [DateTimeOffset]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')
  $runId = [Guid]::NewGuid().ToString('N').Substring(0, 8)
  $DataRoot = Join-Path $projectRoot "staging\phase2-gui-isolated-$timestamp-$runId"
}

. (Join-Path $PSScriptRoot 'phase2-gui-common.ps1')
$invokeParameters = @{
  Mode = 'isolated'
  Executable = $Executable
  DataRoot = $DataRoot
  Launch = $Launch
}
if ($PSBoundParameters.ContainsKey('ReuseLaunchReport')) {
  $invokeParameters.ReuseLaunchReport = $ReuseLaunchReport
}
Invoke-Phase2GuiEntry @invokeParameters
