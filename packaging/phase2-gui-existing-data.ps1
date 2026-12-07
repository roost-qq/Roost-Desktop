[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string] $Executable,

  [Parameter(Mandatory = $true)]
  [string] $ExistingDataRoot,

  [switch] $Launch
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

. (Join-Path $PSScriptRoot 'phase2-gui-common.ps1')
Invoke-Phase2GuiEntry `
  -Mode 'existing-data' `
  -Executable $Executable `
  -DataRoot $ExistingDataRoot `
  -Launch:$Launch
