# Roost Desktop

Roost Desktop 是 Windows x64 桌面整合版。可以在一个窗口里接入模型和 QQ 机器人，管理工作区、会话、人格、记忆、权限和插件。

## 1.0.0 · 首个正式版

[下载 Windows x64 安装包](https://github.com/roost-qq/Roost-Desktop/releases/download/v1.0.0/roost-desktop-1.0.0-win-x64-unsigned.exe) · [正式版说明和文件校验](https://github.com/roost-qq/Roost-Desktop/releases/tag/v1.0.0)

### 连接与服务

- 首次接入使用 **工作台 → 配置向导**。之后可在 **连接** 里检查账号状态、更换凭证、配置直连或绑定主人。
- 连接页精简为 **连接概览、账号注册、直连与主人**。启动和停止服务统一放在 **连接概览 → 服务启停**。
- 开发者可在 **设置 → 高级管理与接口 → QQ 接口调试** 查询机器人身份、管理全局菜单和指令面板。

### 外观与个性化

打开 **设置 → 外观与个性化**，或按 **Ctrl+K** 在设置页搜索“壁纸”。桌面外观的更改会立即生效，自动保存在本机。

- **壁纸库** 可以多选图片和视频，按添加顺序保留最近的 24 项。选中一张本地壁纸后，点 **下一张** 手动切换，或选择 15 秒、1 分钟、5 分钟、15 分钟、1 小时轮播。至少需要两项。连接 Wallpaper Engine 后，轮播会暂停，点本地缩略图即可切回。
- **质感与配色** 提供通透、柔雾、专注三组搭配。可单独调节面板不透明度、玻璃模糊、边框亮度与壁纸遮罩，或选用自定义主题色。玻璃与遮罩在有壁纸时生效。
- **字体与动效** 可以更换界面字体、调节字号、启用鼠标视差或在窗口失焦时暂停播放与轮播。
- **导出预设** 保存 Roost 外观与播放设置为 JSON。预设不带壁纸、路径或图库，可在另一台电脑上导入并选择本地壁纸。仅支持 Roost 桌面版预设，文件上限 8 KB。可下载[青岚、暮蓝和暖墨三套示例](docs/examples/themes)，选择其中一个 JSON 文件导入。
- **清除当前** 会断开联动或隐藏当前背景，保留图库和外观设置。**恢复默认** 会清空图库记录并重置外观。两项操作均保留原文件和系统壁纸。

个性化功能参考了 [dsh-wallpaper-engine](https://github.com/elysia395/dsh-wallpaper-engine#readme) 的壁纸、玻璃与字体分组，使用 Roost 自己的本地文件和预设实现。

### 图片、视频和 Wallpaper Engine

- **选择图片或视频** 支持 PNG、JPEG、WebP、GIF、MP4、M4V 和 WebM。视频静音循环播放，窗口隐藏时暂停。系统启用减少动态效果时，视频默认暂停。
- **连接 Wallpaper Engine** 后选择安装目录里的 `config.json`。窗口可见时每 15 秒检查一次主屏的壁纸选择。若只想使用一张壁纸，选该项目里的 `project.json`。支持引擎的 `projects` 目录和 Steam 创意工坊的 `workshop/content/431960` 目录。
- Roost 独立播放视频，不同步播放进度。场景和网页项目仅显示可用的预览图。文件不可用时可重新选择。Roost 只读取本机文件，不会启动外部项目、捕获桌面或修改 Wallpaper Engine 配置。

## 0.4.0-beta.10 · 设置搜索与 MCP 服务

- 打开「设置」即可在最上方搜索功能。向下滚动后，按 **Ctrl+K** 回到搜索框，按 **Esc** 清空关键词。点击「全部功能入口」可按分类查看。

- 打开 **插件管理 → MCP 服务**，或在设置中搜索 `MCP`。可以添加本机程序和远程服务，测试连接、查看工具、启停或重新连接。QQ 离线也能配置。
- QQ 主会话按现有权限调用 MCP 工具。旧版默认开启的「强制委派」会在升级时关闭。希望继续限制主会话的用户，可在「群聊策略 → 后台任务」重新开启。
- 扩展安装会保留桌面版配置的 MCP 服务和模型设置。凭据由本机凭据服务单独保存。操作示例和升级注意事项见[接入 MCP 服务](docs/MCP服务.md)。

## 0.4.0-beta.8 · 收信状态、诊断与退出改进

- 工作台按实际订阅的机器人显示收信状态、账号尾号和服务端口。断线时可以看下次重试时间。手动停止或手机接管后，电脑仍会等你主动接回。
- 在「诊断」页查看下一步建议，可直接复制脱敏摘要，或先预览再导出 JSON。摘要不包含密钥、聊天正文和原始日志。
- 有未保存的设置时，按 Esc 可继续编辑。保存过程中会显示进度并阻止重复提交。退出时会等待后台服务清理，关闭到托盘仍可接收消息。
- 修复群聊数字设置缺少读屏名称的问题。自动化测试可使用[桌面测试接入说明](docs/桌面测试接入.md)中的独立目录和就绪信号。

## 0.4.0-beta.7 · 界面更新、手机接管与安装改进

- 点击左上角 Roost 返回工作台。侧栏可以用上下方向键移动焦点，按 Enter 打开选中页面。连接与模型的异常原因会直接显示在侧栏底部。模型、设置页面支持搜索。
- 覆盖安装时，如果 Roost 仍在运行，点「确定」即可正常退出并继续安装。点「取消」会停止这次操作，应用保持运行。新版卸载程序使用相同的确认流程。

- 工作台会自动更新最近问答、QQ 连接与消息订阅。窗口隐藏时暂停界面轮询，消息服务继续运行。连接异常时可在诊断页逐项核对，诊断不会发送 QQ 消息或调用付费模型。
- 配置向导分别显示已保存的设置、最近验证结果和实际收发状态。模型只返回空白或思考内容时，测试不会通过。
- 在设置概览检查 GitHub 完整安装包，或关闭自动检查。存储统计按需运行。清理缓存仅处理本机媒体与头像，工作区、会话文字、记忆和凭据保留。
- 与 Android 0.1.0-alpha.9 配对后，在目标设备发起接管。换网后可核对原电脑身份并更新地址。详见[联动操作](docs/电脑联动.md)。

## 0.4.0-beta.5 · 修复覆盖升级后加载旧组件的问题

- 曾在面板单独安装过 `dsh-roost` 的用户，覆盖升级后可能仍在使用旧版组件，或看到「QQ 服务未安装」。本版固定使用安装包中的 Roost 1.5.0 和 QQ 服务 1.2.8。保留用户目录中的文件和其他插件。
- 修复模型请求重试耗尽后，排队的下一条输入可能一直等待的问题。
- Windows 构建优先选择带 C++ 工具的正式版 Visual Studio。没有匹配的正式版时，再查找 Preview 或 Insiders。

**从 0.3 或更早版本升级**时，即使旧面板显示「内核已是最新」，仍需[下载完整 Windows 安装包](https://github.com/roost-qq/Roost-Desktop/releases/download/v1.0.0/roost-desktop-1.0.0-win-x64-unsigned.exe)。请先备份重要数据，再沿用原安装位置。无需删除用户目录或单独安装 `dsh-roost`。旧版的独立内核通道已停止更新。

## 0.4.0-beta.4 · 整版更新

- 桌面版正常退出时记录当前 QQ 账号是否在线。下次启动会恢复同一台电脑上次在线的已配对机器人。手动停止、被手机接管、换号或无法确认状态时保持离线。旧版没有退出记录，首次升级可能需要在工作台点一次「重新连接」。
- 本机直连建立前已到达 QQ 服务的消息，在首次接通时可从最近 60 秒的缓冲中补收。服务离线期间未到达本机的消息无法补收。
- 启动后，每个会话第一条通过响应规则的私聊或群 @ 会提示模型优先回答。若模型只返回静默标记，桌面版会通过原有审核流程发送一句「在，消息收到了。」。不额外请求模型，已发送的消息不会重复发送。
- 启动进入工作台时会核对已保存的向导设置。出现「以下设置需要确认」时，点对应按钮检查该项，保存后可直接返回工作台。单纯升级版本不需要重走向导。
- 模型标为「待测试」时，当前设置还没有成功的连接记录。旧版只检查了配置是否齐全，升级后可在「模型」里点「测试连接」确认。连接测试可能计费，启动检查不会调用模型或发送 QQ 消息。测试失败时先检查登录状态或 API Key，再重试。
- 插件列表为空时，可以直接浏览插件市场。已在本机放好插件的用户可以点「扫描本地插件」。
- 桌面版内置 Roost 1.5.0 的发送前审核、后台任务委派、混合式记忆整理和扩展功能，并同步了 QQ 服务 1.2.8。只需安装一个 Windows 应用。关闭网页、手机或其他 Roost 程序不影响桌面版运行。
- 在 **设置 → 审核与自动化 → 发送前审核** 查看审核记录或调整策略。开启语气审核会增加模型调用。若机器人收到消息却没有回复，请先查看这里是否记录了拦截，再检查模型和凭据。
- 账号、对话、工作区、记忆和自行安装的插件沿用现有数据目录。保留手机联动、默认人格同步、被其他设备接管后的快捷重连、开机自启动和托盘退出。
- 发送前审核、记忆整理和后台任务由本机应用统一管理。使用在线模型时仍需要联网和有效凭据，QQ 收发需要机器人在线。

## 下载与安装

[下载 Windows x64 完整安装包](https://github.com/roost-qq/Roost-Desktop/releases/download/v1.0.0/roost-desktop-1.0.0-win-x64-unsigned.exe) · [发布说明](https://github.com/roost-qq/Roost-Desktop/releases/tag/v1.0.0) · [SHA-256 校验值](https://github.com/roost-qq/Roost-Desktop/releases/download/v1.0.0/SHA256SUMS.txt)

Windows 安装包尚未签名，请核对下载来源和 SHA-256。

升级前先备份重要数据和工作区。直接运行新版完整安装包，建议沿用原安装位置以保留工作区路径。若正在回复消息，可等回复结束再确认关闭。如果应用提示有未保存的内容，先处理提示，再点安装窗口里的「重试」。静默安装遇到正在运行的实例会取消。旧版下载的独立更新包不会被加载。请保留 `%LOCALAPPDATA%\RoostDesktop` 文件夹，里面有配置、会话、插件和配对信息。

## 电脑和手机联动

配套使用 [Roost Android 0.1.0-alpha.9](https://github.com/roost-qq/Roost-apk/releases/download/v0.1.0-alpha.9/roost-android-0.1.0-alpha.9-universal.apk)。只想让电脑回复时，手机向导可以选「先保存，稍后启动」。

1. 电脑和手机接入同一可信局域网，配置同一个机器人的 AppID。电脑只启用这一个机器人并打开记忆功能。
2. 在电脑 **设置 → 设置概览 → 手机联动** 选择与手机同网段的网卡，点 **配对手机**。手机进入 **设置 → 电脑联动**，扫码或手动输入，核对地址后点 **配对并同步**。配对码仅使用一次，5 分钟后失效。
3. 电脑保持运行，手机打开应用或运行机器人服务时自动联动。两端都能点 **立即同步**。可从电脑版暂停或解除配对。需要切换时，等当前回复结束，保持原设备在线，再从目标设备发起接管。
4. 想同步默认人格时，电脑点 **允许同步人格**，再到手机 **电脑联动 → 开启人格同步**，选择使用哪端的人格。两端都改过时再由你选择。关闭后保留当前人格。默认人格同步不包含专属绑定或工具权限。

联动默认关闭，一台电脑配一部手机。长期事实按通用、私聊、群共享区分。最近 30 分钟内已送达的普通文字问答按私聊或群成员匹配，每人最多 5 轮，合计最多 60 轮。同步内容不会触发 QQ 重发。日记、关系图和凭据保留在原设备。按需同步设置只传输所选项，支持私聊和默认群回复开关、共同私聊的人设绑定、已安装的掷骰子和回声插件开关。传输使用 TLS 1.3 和设备证书绑定。使用在线模型时，相关记忆会随上下文发给配置的模型服务商。详见[电脑联动说明](docs/电脑联动.md)。

## 开机自启动

在 **设置 → 设置概览** 切换 **开机自启动**。默认关闭。开启后，当前 Windows 用户下次登录时，Roost Desktop 会在托盘运行。点击托盘图标或再次打开快捷方式即可显示工作台。主动退出后不会自动重开。

## 如何更新

在 **设置 → 关于与下载** 查看桌面版本，点击 **查看新版与安装包** 打开本仓库发布页。运行新版本安装包即可一并升级所有内置功能。用户自行添加的插件、扩展和人设仍在相应页面管理。

## 机器人面板

桌面版的 **插件管理** 直接显示已安装插件和插件市场。点左上角的 **全部功能** 展开原有页面，窄窗口用三横线按钮。要单独查看完整侧栏，可用 **在浏览器打开**。机器人插件与扩展市场分别管理，插件自带的页面仍在「插件」分组下。

- 顶栏可切换机器人、上下线和切换明暗。完整配色在 **系统 → 外观**。
- 概览里可暂停当前机器人或暂停全部。**内置插件试运行** 只影响内置插件。连接参数、后台服务和调试发送在下方展开，调试发送会实际投递。
- 在 **插件 → 插件管理 → 已安装** 切换安全模式，设置会单独保存，重启服务后生效。手动放入插件后点 **扫描本地插件**。
- **开放平台** 的 Webhook 保存、校验和切换 WebSocket 共用一个操作区。请选择动作再点 **执行**。

## 上游组件和目录

本仓库包含以下锁定版本的上游源码及 Roost 集成修改。`product/source-lock.json` 是来源元数据，请与源码一起保留。

| 组件 | 版本 | 固定提交 | 源码目录 | 原始归档 |
| --- | --- | --- | --- | --- |
| DeepSeek Harness | `0.2.3-alpha.3` | `841f76d3c51966375ebed9b25512ebce4ac02079` | `upstream/deepseek-harness` | `upstream/deepseek-harness-841f76d.zip` |
| dsh-roost | `1.5.0` | `cfb4c3327fd45d3c5eb171ac722a1004b256bbf2` | `upstream/dsh-roost` | `upstream/dsh-roost-cfb4c33.zip` |
| qq-bot-roost | `1.2.8` | `8e2cda2379003c1643760fe8b0b3b476e3318803` | `upstream/qq-bot-roost` | `upstream/qq-bot-roost-8e2cda2.zip` |

原始归档及其校验值由 `source-lock.json` 记录：

| 归档 | SHA-256 |
| --- | --- |
| `upstream/deepseek-harness-841f76d.zip` | `b49a28c38bd2f695cce4371d6f24e03a4d6a180f6d435cc51d450ad7b023b27b` |
| `upstream/dsh-roost-cfb4c33.zip` | `618e849b56dfc9c6423926c2343b4ecaa335eb66fd311f637e1f76a2ccef2753` |
| `upstream/qq-bot-roost-8e2cda2.zip` | `f77bb25faa5e40d82fab4390434707eddcc4cd231b46e32335cf2af78093aad3` |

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

在 Windows x64 上构建前，请先恢复锁定归档并准备以下工具。

- Visual Studio C++ 组件 `Microsoft.VisualStudio.Component.VC.Tools.x86.x64`。构建脚本优先查找正式版，未找到匹配项时再查 Preview 或 Insiders。
- Git、Node.js `24.22.3`、pnpm `11.28.5`。
- 将支持 `Get-AuthenticodeSignature` 的 PowerShell 7 和 `tar` 加入 PATH。根目录的 `preflight` 将它们列为可选项，桌面打包会检查两者，包括 `--unsigned --dir`。
- 按 `packaging/toolchain-lock.json` 准备并校验仓库根目录的 `.tools`。请勿将本机工具目录提交到仓库。

首次安装依赖和构建需要联网或备齐缓存。如果设置了 `ROOST_DESKTOP_OFFLINE=1`，请将 `DSH_DESKTOP_NPM_METADATA_CACHE_DIR` 指向已有缓存的绝对路径，目录下应包含 `pnpm/v12/metadata`。仅有 pnpm 包存储时，`prepare:dsh` 仍可能报 `ERR_PNPM_NO_OFFLINE_META`。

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
| `package-roost` | 校验内置 QQ 服务文件并构建 Windows x64 未签名安装包。 |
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

## 同步上游版本

1. 对照 `product/source-lock.json` 里记录的旧提交和新提交，将上游变化合并到本仓库的桌面实现。保留本地模型适配、工作区修复、用户数据目录、联动、被顶号后的离线等待以及安装和退出逻辑。
2. 更新来源记录和版本号。核对新增资源、插件接口和运行时依赖。单独检查会话处理和模型选择的差异，变更时同步更新 `packaging/phase2-delivery-lib.mjs` 的源码校验值并回归测试。
3. 运行 `package-roost` 后执行 `verify-roost-candidate`。安装包会记录整份 `product/source-lock.json` 的 SHA-256，因此请保留该文件的构建时状态，将最终验证结果和成品校验值写入 [product/desktop-artifact.json](product/desktop-artifact.json)。打包时把 QQ 程序放在 `resources/roost-qq`，桌面启动时只将这个安装路径传给本机服务。用户的配置、数据、日志和插件都保存在 `ROOST_HOME`。不从用户数据目录选择或更新内置代码。
4. 使用干净配置和旧版数据副本各测试一次。确认启动、私聊、群 @、审核、重连、双向联动和设置页可用。发布时只提供整版安装包和校验文件。`product/kernel.json` 冻结在旧版最后一次发布的内容，供 0.3 及更早的更新器读取。新版不读取、修改或发布这份清单。

### 整版升级、消息与手机联动回归

在桌面源码根目录使用锁定的 Node 24 运行以下命令。先完成打包，并确认 `reports` 目录存在。测试使用临时配置、虚构的机器人和本地模型响应。配对测试需要一张可信局域网网卡，配对期间会短暂监听选中的私有 IPv4 地址。

```powershell
$app = 'upstream/deepseek-harness/apps/desktop/.desktop-build/targets/win-x64/unsigned-artifacts/win-unpacked'
node --test upstream/dsh-roost/test/memory-link.test.js upstream/dsh-roost/test/product-memory-sync.test.js
node --experimental-transform-types packaging/standalone-check.mjs $app reports/standalone.json
node --experimental-transform-types packaging/desktop-profile-check.mjs $app reports/desktop-profile.json
node --experimental-transform-types packaging/desktop-resume-check.mjs $app reports/resume.json
node --experimental-transform-types packaging/phase5-inbound-check.mjs $app reports/early.json --early
node --experimental-transform-types packaging/phase5-inbound-check.mjs $app reports/skip-first.json --skip-first
node --experimental-transform-types packaging/phase5-inbound-check.mjs $app reports/reconnect.json --restart --memory-link --reconnect
node --experimental-transform-types packaging/phase5-inbound-check.mjs $app reports/review.json --review --restart
node --experimental-transform-types packaging/phase5-inbound-check.mjs $app reports/delegate.json --delegate
node --experimental-transform-types packaging/phase5-wizard-smoke.mjs --settings
node packaging/roost-settings-check.mjs
node packaging/roost-web-smoke.mjs reports/web-check "$app/resources/roost-qq/web"
node packaging/roost-embedded-check.mjs reports/embedded-check
```

最后两项分别验证独立网页和桌面内嵌面板。独立网页测试使用本地 Chromium，默认路径在脚本中，可以用第三个参数指定浏览器路径。内嵌测试要求输出目录尚不存在，会临时复制打包程序，用本机模拟插件索引检查导航、市场和刷新。

其中 `desktop-profile-check.mjs` 会分别用干净配置、旧版包、残留目录、同版本替代包和损坏包启动两次，确认实际加载安装包内的 Roost，同时检查第三方插件和用户文件。其他检查覆盖旧版目录复用、重启、内置扩展解释器、私聊和群 @、快捷重连、手机联动、审核改写、两种后台任务权限、向导和设置页。单独在测试机验证覆盖安装、真实 QQ 和模型请求。

## 许可证和第三方说明

本仓库保持各上游目录现有的许可证和版权声明。DeepSeek Harness 上游目录使用 MIT 许可证；dsh-roost 和 qq-bot-roost 使用 `AGPL-3.0-only`。DeepSeek Harness 中 vendored 第三方组件继续适用各自目录中的 `LICENSE`、`NOTICE` 和版权文件。

各组件的许可与本地集成修改索引见顶层 `THIRD_PARTY_NOTICES`。本 README 不把整个仓库概括为 MIT，也不替代任何组件许可证。桌面整合自有代码的总许可证由维护者在公开仓库中另行确定；本仓库不新增或替代许可证声明。
