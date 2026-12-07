# Roost Desktop

Roost Desktop `0.2.0-beta.1` 是面向 Roost 插件场景的 Windows x64 桌面整合版。本仓库公开可构建源码及本地集成修改，不包含用户数据、凭据或运行日志；Windows 安装器作为 GitHub Release 附件单独发布，不在源码树中。

源码仓库：<https://github.com/roost-qq/Roost-Desktop>

当前版本面向以下使用场景：

- 接入和切换模型，管理工作区与会话；
- 使用 Roost 机器人管理、人格、记忆、权限和聊天能力；
- 在桌面端访问机器人原生 Web 管理页面；
- 使用 Roost 工作流所需的工具、后台服务和安全审批。

界面和功能以本版源码及实际运行结果为准。

## 下载 Windows x64 版本

`v0.2.0-beta.1` 的发布页：

<https://github.com/roost-qq/Roost-Desktop/releases/tag/v0.2.0-beta.1>

请在上述 Release 页面下载 `roost-desktop-0.2.0-beta.1-win-x64-unsigned.exe`。该版本面向 Windows x64，安装器未签名，后续版本采用手动下载和安装。安装器作为 Release 附件独立提供，不会改变本仓库以源码为主的内容范围。

安装器 SHA-256：

```text
b65c95b4ffb2f267f2dcdab406ea4dfaaa92e110c450195b2d265ab65b38596c
```

## 本版更新

- 提供 Roost 专用侧栏与首次接入向导，集中管理模型、机器人、工作区和会话。
- 左侧“插件管理”直接打开 Roost 原生插件页，保留“已安装”和“插件市场”；机器人未启动时可直接启动并重试。
- 改进模型配置提示、默认模型保存反馈和读取确认。
- 改进 QQ 扫码接入和注册状态提示，进入接入向导的 QQ 账号步骤时自动启动 Roost。
- 增加配置版本校验和冲突保护，保留此前模型思考档位兼容、超时隔离与回复收尾修复。

本版已于 2026-12-08 由用户验收并授权发布。自动检查通过的范围包括构建、运行时离线检查、源码与安装产物一致性，以及本轮插件入口的限定 GUI 检查。自动 P0 记录仍为 6 项通过、20 项待验证；用户验收不代表逐项自动证据齐全。真实外部服务、完整 DPI 矩阵、长时间稳定性与安装升级等场景的自动证据仍有缺口。

## 上游组件和目录

本仓库包含以下锁定版本的上游源码及 Roost 集成修改。`product/source-lock.json` 是来源元数据，请与源码一起保留。

| 组件 | 版本 | 固定提交 | 源码目录 | 原始归档 |
| --- | --- | --- | --- | --- |
| DeepSeek Harness | `0.2.3-alpha.3` | `841f76d3c51966375ebed9b25512ebce4ac02079` | `upstream/deepseek-harness` | `upstream/deepseek-harness-841f76d.zip` |
| dsh-roost | `1.4.12` | `baad444076c3eb492010a6b229cb41a52e0ce948` | `upstream/dsh-roost` | `upstream/dsh-roost-baad444.zip` |
| qq-bot-roost | `1.2.5` | `ac6b0cde65843b0da3e2d1ea03117cf0a6322e6d` | `upstream/qq-bot-roost` | `upstream/qq-bot-roost-ac6b0cd.zip` |

原始归档及其校验值由 `source-lock.json` 记录：

| 归档 | SHA-256 |
| --- | --- |
| `upstream/deepseek-harness-841f76d.zip` | `b49a28c38bd2f695cce4371d6f24e03a4d6a180f6d435cc51d450ad7b023b27b` |
| `upstream/dsh-roost-baad444.zip` | `29e8794f48b854cdffc4c9ee8c19e16b7efb72fe307ebf236d6a84f3323a0fc4` |
| `upstream/qq-bot-roost-ac6b0cd.zip` | `f63d1cbdcd3bf5aea53addaab961dbba7ebe0c29913c708711f5a6355ff33158` |

## 构建前恢复锁定归档

GitHub 的提交归档不随源码仓库上传，但它们是构建前置条件。`preflight` 需要检查这些归档，`package-roost` 的源码来源记录和种子准备流程也必须读取并校验对应归档。不能把 ZIP 当作只供 preflight 使用的可选文件。

在源码根目录运行下面的 PowerShell 代码可以在归档缺失时按锁中仓库和提交下载，并用 `source-lock.json` 的 SHA-256 验证。代码只把 ZIP 放到 `source.archive` 指定的位置，不解压，也不覆盖已经包含本地修复的 `upstream/*` 源码目录。

```powershell
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$projectRoot = (Get-Location).Path
$lock = Get-Content -LiteralPath '.\product\source-lock.json' -Raw |
  ConvertFrom-Json
$normalizedRoot = [IO.Path]::GetFullPath($projectRoot).TrimEnd(
  [IO.Path]::DirectorySeparatorChar
) + [IO.Path]::DirectorySeparatorChar

foreach ($component in $lock.components) {
  if ($component.source.kind -ne 'github-commit-archive') {
    throw "Unsupported source kind for $($component.id): $($component.source.kind)"
  }

  $archivePath = [IO.Path]::GetFullPath(
    (Join-Path $projectRoot $component.source.archive)
  )
  if (-not $archivePath.StartsWith(
    $normalizedRoot,
    [StringComparison]::OrdinalIgnoreCase
  )) {
    throw "Archive path escapes the project root: $($component.source.archive)"
  }

  if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $archivePath) -Force |
      Out-Null
    $temporaryPath = "$archivePath.part"
    $url = "$($component.repository.TrimEnd('/'))/archive/$($component.commit).zip"
    try {
      Invoke-WebRequest -Uri $url -OutFile $temporaryPath
      Move-Item -LiteralPath $temporaryPath -Destination $archivePath
    }
    finally {
      if (Test-Path -LiteralPath $temporaryPath -PathType Leaf) {
        Remove-Item -LiteralPath $temporaryPath -Force
      }
    }
  }

  $actual = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $expected = [string]$component.source.sha256
  if ($actual -ne $expected.ToLowerInvariant()) {
    throw "SHA-256 mismatch for $($component.source.archive): expected $expected, got $actual"
  }
  Write-Host "verified $($component.source.archive)"
}
```

如果校验失败，应停止构建并调查下载来源或锁文件，不要修改锁文件来接受未知归档。仓库中的 `upstream` 目录包含本地集成修复；不要把原始 ZIP 直接解压覆盖到这些目录。只检查原始内容时，可解压到独立临时目录，并按锁中的 `archiveRoot` 核对归档根目录。

## 构建工具链

真实构建目标为 Windows x64，需要：

- Visual Studio C++ 工具链及 `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`；
- Git；
- Node.js `24.22.3`；
- pnpm `11.28.5`；
- 仓库根目录下按 `packaging/toolchain-lock.json` 准备的 `.tools` 目录；
- 恢复源码所需的网络、pnpm 依赖安装及后续构建所需的缓存或网络条件。

`toolchain-lock.json` 记录 Node 归档和可执行文件 SHA-256、pnpm 版本与完整性值，以及本地 `.tools` 路径。请按锁准备并校验工具，不要把本机工具目录提交到仓库。`preflight` 会检查 Windows x64、源码及版本元数据、PATH 中的 Node/pnpm、Git 和 Visual Studio C++ 组件；PowerShell 7 与 `tar` 只做可选检查。

公开副本不是“克隆后一键成功”的即装即用环境：要先恢复锁定归档、准备匹配的工具链和依赖，再按实际 Task 构建。

## 构建 Task

`packaging/run-with-toolchain.ps1` 接受以下 Task：

| Task | 用途 |
| --- | --- |
| `test` | 使用锁定 Node 运行仓库根测试。 |
| `preflight` | 检查 Windows x64、锁定源码、包元数据和开发工具链。 |
| `baseline` | 记录当前源码基线。 |
| `install-upstream` | 在 DeepSeek Harness 工作区按冻结锁安装 pnpm 依赖。 |
| `build-upstream` | 构建上游产物。 |
| `check-roost` | 检查 Roost Windows x64 未签名包配置和工具链。 |
| `package-roost` | 准备 Roost 种子并执行 Windows x64 未签名打包；内部会运行构建，不是跳过构建的独立封装步骤。 |
| `dir-roost` | 执行同一准备和构建链路，生成未打包的目录产物。 |
| `phase2-preflight` | 检查第二期版本、范围和基线；完整检查需要本地历史基线记录。 |
| `phase2-p0-report` | 根据本地检查表和证据生成第二期 P0 状态记录。 |
| `verify-roost-candidate` | 核对已生成安装器、解包目录和当前源码；需先生成相应产物。 |

从源码根目录以 Windows PowerShell 调用示例：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task preflight
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task install-upstream
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task build-upstream
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task check-roost
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task test
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\packaging\run-with-toolchain.ps1 -Task package-roost
```

构建输出和安装产物不随源码仓库发布。仓库中的规则会排除工作区缓存、用户数据、真实配置、凭据、运行日志、安装器、构建产物和上游下载 ZIP；`.env.example` 等模板文件应保留。`reports/` 中的本机验收与历史构建证据也不上传；依赖这些证据的交付审计检查需在本地重新生成记录，公开源码快照不能直接复用维护者的检查结果。

## 许可证和第三方说明

本仓库保持各上游目录现有的许可证和版权声明。DeepSeek Harness 上游目录使用 MIT 许可证；dsh-roost 和 qq-bot-roost 使用 `AGPL-3.0-only`。DeepSeek Harness 中 vendored 第三方组件继续适用各自目录中的 `LICENSE`、`NOTICE` 和版权文件。

各组件的许可与本地集成修改索引见顶层 `THIRD_PARTY_NOTICES`。本 README 不把整个仓库概括为 MIT，也不替代任何组件许可证。桌面整合自有代码的总许可证由维护者在公开仓库中另行确定；本仓库不新增或替代许可证声明。
