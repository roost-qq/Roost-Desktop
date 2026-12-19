# Roost Desktop

Roost Desktop 是 Windows x64 桌面整合版。可以在一个窗口里接入模型和 QQ 机器人，管理工作区、会话、人格、记忆、权限和插件。

## 0.3.0-beta.4 · 人格同步与快捷重连

- **设置 → 外观与个性化** 会在分区栏下方直接展开。改完点「收起」或「设置概览」，无需离开当前页面。
- **工作台 → QQ 账号** 显示在线、离线或「其他设备已接管」。普通断网会自动重试。被另一端接管后，先停止那一端的自动回复，在这里点「重新连接」。
- **设置 → 手机联动** 可选择同步默认人格，默认关闭。搭配手机版 `0.1.0-alpha.6`，首次在手机上选择以哪端为准。[查看联动范围和操作](docs/电脑联动.md)。
- 卸载程序会先请求本安装目录中的托盘应用退出。若有未保存的内容，可以取消退出。请安装完整 Windows 包获取此修复，单独更新内核不会替换卸载程序。

## 下载与安装

**[下载 Windows x64 安装包](https://github.com/roost-qq/Roost-Desktop/releases/download/v0.3.0-beta.4/roost-desktop-0.3.0-beta.4-win-x64-unsigned.exe)** · [发布说明与校验文件](https://github.com/roost-qq/Roost-Desktop/releases/tag/v0.3.0-beta.4) · [配套 Android 版](https://github.com/roost-qq/Roost-apk/releases/tag/v0.1.0-alpha.6)

首次安装只需下载 `.exe`，已包含兼容内核 `2026121902`。从旧版升级时，请先备份重要配置及工作区文件，从系统托盘彻底退出 Roost Desktop，再运行安装包。此 Windows x64 测试版未签名，请核对下载来源和安装包 SHA-256。

```text
a3da97fe1564948e0939e7d867ca06edb2b4614313f07f162261ce6168204183
```

## 电脑和手机联动

配套使用 [Roost Android 0.1.0-alpha.6](https://github.com/roost-qq/Roost-apk/releases/download/v0.1.0-alpha.6/roost-android-0.1.0-alpha.6-universal.apk)。只想让电脑回复时，手机向导可以选「先保存，稍后启动」。

1. 电脑和手机接入同一可信局域网，配置同一个机器人的 AppID。电脑只启用这一个机器人并打开记忆功能。
2. 在电脑 **设置 → 设置概览 → 手机联动** 选择与手机同网段的网卡，点 **配对手机**。手机进入 **设置 → 电脑联动**，扫码或手动输入，核对地址后点 **配对并同步**。配对码仅使用一次，5 分钟后失效。
3. 电脑保持运行，手机打开应用或运行机器人服务时自动联动。两端都能点 **立即同步**。可从电脑版暂停或解除配对。换设备接管回复前，先停止原设备的自动回复。
4. 想同步默认人格时，电脑点 **允许同步人格**，再到手机 **电脑联动 → 开启人格同步**，选择使用哪端的人格。两端都改过时再由你选择。关闭后保留当前人格。专属绑定和工具权限留在原设备。

联动默认关闭，一台电脑配一部手机。长期事实按通用、私聊、群共享区分。最近 30 分钟内已送达的普通文字问答按私聊或群成员匹配，每人最多 5 轮，合计最多 60 轮。同步内容不会触发 QQ 重发。日记、关系图、插件配置和凭据保留在原设备。传输使用 TLS 1.3 和设备证书绑定。使用在线模型时，相关记忆会随上下文发给配置的模型服务商。详见[电脑联动说明](docs/电脑联动.md)。

## 0.3.0-beta.2 更新

- 修复多套 Roost 同时运行时桌面端连到旧端口、QQ 在线却收不到消息的问题。桌面端会向自己启动的框架确认端口，并检查本机是否已订阅消息。
- 修复框架重启后新消息被误判为重复的问题。重复投递的同一条消息仍只处理一次。
- 简化 QQ 账号接入和配置向导。已在线的机器人无需重新扫码。主人可以稍后绑定，跳过直连时会提示如何恢复收信。
- 区分 DeepSeek 官方 API 和账号登录。模型测试会分别提示凭据、权限、额度和限流问题，关闭设置后自动刷新列表。再次测试需手动点击，可能产生费用。
- 修复鼠标停在设置页的 Roost 面板内时无法用滚轮上下滚动的问题。
- 新增 Windows 开机自启动，默认关闭。
- 内置兼容内核 `2026121605`，包含 dsh-roost `1.4.13` 和 qq-bot-roost `1.2.7`。

## 开机自启动

安装新版 Windows 桌面外壳后，在 **设置 → 设置概览** 切换 **开机自启动**。默认关闭，点击后立即保存。仅更新内核的旧版外壳需要通过安装包升级。

开启后，当前 Windows 用户下次登录时，Roost Desktop 会在系统托盘运行。点击托盘图标或再次打开快捷方式即可显示工作台。如果托盘不可用，主窗口会直接显示。主动退出后不会自动重开，QQ 连接仍按原配置工作。

若 Windows 禁用了启动项，可在 **Windows 设置 → 应用 → 启动** 中重新启用，或回到 Roost 设置概览移除启动项。此选择只作用于当前 Windows 账户，不随机器人备份迁移。

## 如何更新

打开 **设置 → 更新**。桌面版会自动检查版本，只有点击 **下载内核更新** 后才会下载安装所需的文件。下载完成后从系统托盘退出，联网重新启动。若首次启动时无法核对版本，会继续使用当前内核，等下次启动再检查。新内核未通过启动确认时，再次启动会回退到之前可用的版本。

| 更新内容 | 操作 |
| --- | --- |
| Roost 接入插件和机器人框架 | 使用桌面兼容内核更新。上游版本可能先于兼容内核发布，请以更新页中的可用构建为准。 |
| 自行安装的市场插件 | 在“插件管理”中单独更新。内核更新保留配置、会话、记忆和用户插件。 |
| 桌面外壳、Electron 和宿主运行时 | 从本仓库的 [Releases](https://github.com/roost-qq/Roost-Desktop/releases) 下载新版安装包。 |

首次支持独立内核的版本是 `0.2.0-beta.2`。本次安装包已包含同版内核，无需手动解压或导入 `.rku`。更新程序只从本仓库的固定 GitHub HTTPS 地址获取清单和附件，支持 Windows 系统配置的 HTTP 和 HTTPS 代理，并校验 SHA-256、文件路径与组件版本。清单和内核包没有独立的发布者数字签名，更新信任依赖该仓库和 HTTPS。

## 上游组件和目录

本仓库包含以下锁定版本的上游源码及 Roost 集成修改。`product/source-lock.json` 是来源元数据，请与源码一起保留。

| 组件 | 版本 | 固定提交 | 源码目录 | 原始归档 |
| --- | --- | --- | --- | --- |
| DeepSeek Harness | `0.2.3-alpha.3` | `841f76d3c51966375ebed9b25512ebce4ac02079` | `upstream/deepseek-harness` | `upstream/deepseek-harness-841f76d.zip` |
| dsh-roost | `1.4.13` | `e7c881b198378f60abab3eac69184f6f515748a5` | `upstream/dsh-roost` | `upstream/dsh-roost-e7c881b.zip` |
| qq-bot-roost | `1.2.7` | `340f73e0b73b882082d9d0eae34b2d92a918ef72` | `upstream/qq-bot-roost` | `upstream/qq-bot-roost-340f73e.zip` |

原始归档及其校验值由 `source-lock.json` 记录：

| 归档 | SHA-256 |
| --- | --- |
| `upstream/deepseek-harness-841f76d.zip` | `b49a28c38bd2f695cce4371d6f24e03a4d6a180f6d435cc51d450ad7b023b27b` |
| `upstream/dsh-roost-e7c881b.zip` | `8404ffc79ae46861c2d9fc20f01527031e6b647099ca4a216d17b1d4aed22555` |
| `upstream/qq-bot-roost-340f73e.zip` | `a989ba34bc124a0fbf76cf184598d02ee1897dab246ae0082fef6706567dc235` |

## 构建前恢复锁定归档

GitHub 的提交归档不随源码仓库上传，但它们是构建前置条件。`preflight` 需要检查这些归档，`package-roost` 的源码来源记录和种子准备流程也必须读取并校验对应归档。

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

构建输出和安装产物不随源码仓库发布。仓库中的规则会排除工作区缓存、用户数据、真实配置、凭据、运行日志、安装器、构建产物和上游下载 ZIP；`.env.example` 等模板文件应保留。`reports/` 中的本机验收与历史构建证据也不上传；依赖这些证据的交付审计检查需在本地重新生成记录。

## 独立构建内核

使用已准备好的 Node.js 24 工具链和上面的锁定归档。更新 `product/source-lock.json` 与组件源码，在 `upstream/dsh-roost/src/desktop-kernel.js` 中同步版本并递增 `KERNEL.build`。如修改了前端，先在 `upstream/dsh-roost` 运行 `node scripts/build-client.mjs`。将审核过的新增运行文件纳入 Git 索引后，回到仓库根目录执行以下命令。

```powershell
node packaging/build-roost-kernel.mjs --tag v0.3.0-beta.4
node --test upstream/dsh-roost/test/desktop-kernel.test.js
```

上面的标签用于复建本版。后续发布请换成新的版本标签。脚本从锁定来源生成框架文件，校验前端构建并完整试解包，输出 `staging/kernel/roost-kernel-<构建号>.rku` 和 `product/kernel.json`。如需核对同版安装包，可加 `--seed <win-unpacked下的resources/roost-seed目录>`。在 Windows 上使用已有的兼容外壳运行离线验证。

```powershell
node --experimental-transform-types packaging/verify-roost-kernel.mjs <win-unpacked目录> <内核包路径>
```

### 记忆联动回归

以下命令在桌面源码根目录运行。后两项分别使用打包版插件宿主和隐藏的 Electron 窗口，在独立临时目录创建虚构机器人。运行时需要一张可信局域网网卡，配对期间会短暂监听选中的私有 IPv4 地址。测试不会使用实际 QQ 凭据和在线模型。

```powershell
node --test upstream/dsh-roost/test/memory-link.test.js upstream/dsh-roost/test/product-memory-sync.test.js
node --experimental-transform-types packaging/phase5-inbound-check.mjs <win-unpacked目录> <报告路径> --restart --memory-link
node packaging/memory-link-smoke.mjs
```

给上述 `phase5-inbound-check.mjs` 命令加上 `--local-kernel`，可改为从 `staging/kernel` 加载与 `product/kernel.json` 匹配的内核做同样检查。外部内核不包含可选的 `ws` 模块，自动传输会使用 SSE。完整安装包的自动传输使用 WebSocket。

发布时将内核包作为本仓库对应版本的 Release 附件，并将匹配的清单和源码提交至 `main`。兼容协议和宿主依赖不变时，无需重新构建桌面外壳。若协议或宿主依赖变更，请先发布包含适配逻辑的新外壳。

## 许可证和第三方说明

本仓库保持各上游目录现有的许可证和版权声明。DeepSeek Harness 上游目录使用 MIT 许可证；dsh-roost 和 qq-bot-roost 使用 `AGPL-3.0-only`。DeepSeek Harness 中 vendored 第三方组件继续适用各自目录中的 `LICENSE`、`NOTICE` 和版权文件。

各组件的许可与本地集成修改索引见顶层 `THIRD_PARTY_NOTICES`。本 README 不把整个仓库概括为 MIT，也不替代任何组件许可证。桌面整合自有代码的总许可证由维护者在公开仓库中另行确定；本仓库不新增或替代许可证声明。
