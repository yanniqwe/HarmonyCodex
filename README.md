# HarmonyCodex 0.6.0

**在鸿蒙电脑或平板上打开项目、运行终端和使用 Git。** 装好后可以关掉 Windows，在鸿蒙端独立使用 Codex。在线模型需要联网和自己的账号。两端都在线时，还可以互相派任务、收回结果，共用一套键鼠。

> 非官方预览版。主客户端沿用第三方 ChatGPT 0.4.21，本次更新协作工具与独立自检助手，主客户端继续使用 v0.5.0 的两份安装包。**主包未签名，需要用自己的华为开发者账号签名安装。** 安装现成主包无需在 Windows 上装 Python、Node.js 或编译源码。

## v0.6.0 更新

由 [@yanniqwe](https://github.com/yanniqwe) 发布 · [新版下载](https://github.com/yanniqwe/HarmonyCodex/releases/tag/v0.6.0) · [与 v0.5.0 对比](https://github.com/yanniqwe/HarmonyCodex/compare/v0.5.0...v0.6.0) · [参考与修复](SOURCES.md)

| 想做什么 | 下载与使用 |
|---|---|
| 用鸿蒙设备派单，让 Windows 编译并返回结果 | [Windows 工具包](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/HarmonyCodex-Windows.zip) · [两端操作示例](exchange/README.md#跨设备编译)。在接收端确认具体任务，独立目录内执行 |
| 看鸿蒙端能否实际跑通 NPU | [NpuLab.hap](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/NpuLab.hap) · [签名安装和结果解读](npu/README.md)。可独立运行，无需登录 Codex 或连接电脑 |
| 用另一端核对 NPU 结果 | [完整源码包](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/HarmonyCodex.zip) · 两端使用新版 `exchange` 脚本，签名回传并复算 8192 个合成输入的加权和 |

**从 v0.5.0 升级**　无需重装主客户端。把新版工具解压到新目录，两端使用同一版 `exchange`。保留旧版及各自的配对资料，不要把私钥复制给另一端。已在运行的接收程序仍用原代码，等在途任务完成后从新版目录启动。自动启动脚本和主包的版本校验见[升级说明](exchange/README.md#跨设备编译)。

## 1. 下载主客户端

**点下表文件名直接下载，只选一份，约 1 GB。** 也可在 [v0.5.0 发布页](https://github.com/yanniqwe/HarmonyCodex/releases/tag/v0.5.0) 底部展开 **Assets（附件）** 找到同名文件。下载到 Windows 就用下方方法 A，下载到鸿蒙平板就用方法 B。

| 目标设备 | 点击下载 | 怎么判断 |
|---|---|---|
| 鸿蒙电脑、系统识别为 `2in1` 的二合一设备 | [`ChatGPT-Desktop.hap`](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.5.0/ChatGPT-Desktop.hap) | 保持原设备声明，二合一优先选这份 |
| 系统识别为 `tablet` 的鸿蒙平板 | [`ChatGPT-Tablet.hap`](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.5.0/ChatGPT-Tablet.hap) | 增加平板设备声明，普通平板的桌面运行能力仍需实测 |

两份均要求 **ARM64、API 26 及相应桌面运行能力**，包名同为 `com.example.codex4hmpc`，不能并排安装。`Pointer.hap` 只辅助键鼠，`MediaLab.hap` 只做图形与视频自检。`Source code` 和 `HarmonyCodex.zip` 是源码。

**下载现成主包后跳过源码构建。** 请在签名前核对下面的校验值。

<details>
<summary><strong>下载后如何核对文件？展开查看主包 SHA-256</strong></summary>

在 Windows 打开下载文件夹，地址栏输入 `powershell` 并回车。只运行与所选文件对应的一行。请在签名前比较全部 64 位字符，大小写不限。结果不同请先停下，确认下载已经完成、版本和文件名正确。

```powershell
Get-FileHash -Algorithm SHA256 .\ChatGPT-Desktop.hap
Get-FileHash -Algorithm SHA256 .\ChatGPT-Tablet.hap
```

```text
52c5b650aef49fa1591bbe688d6764e388b44c63e639a70d7322b5dddc8cfd56  ChatGPT-Desktop.hap
aa410d7f61c92d6c82bc0619a60c46521b73ed74dba05aef1b4cb573dbfddeab  ChatGPT-Tablet.hap
```

摘要用于核对本次构建的文件内容。签名会改变文件摘要。

</details>

## 2. 签名安装

如果设备上已有同名应用，先备份项目和未保存的内容，确认版本及原签名身份。**遇到签名冲突、要求卸载或提示降级时，先停下，保留原应用和数据。** 下面两种方法选一种。签名工具为第三方工具，请自行核实来源，只在华为官方授权页面登录。请勿把验证码、私钥或证书口令发给他人。

### A. 从 Windows 安装到鸿蒙设备

1. 从 [HoKit 下载与图文教程](https://www.sydxky.cn/hokit.php#hokit-tutorial) 取得 Windows x64 版。打开「一键签装」，使用本人的华为开发者账号完成授权。
2. 在鸿蒙设备开启开发者模式和 USB 调试，用数据线连接并在解锁状态下确认调试授权。也可在同一局域网用无线调试，填写设备当前显示的地址和端口。
3. 回到 HoKit，刷新设备列表，选中自己的鸿蒙设备，等状态变为在线。将下载的 `ChatGPT-*.hap` 拖入安装包区域，核对目标设备、包名与版本。
4. 按提示完成初始化，检查账号、签名材料、设备和安装包。点击「开始一键签装」，等到**设备安装成功**再断开。仅显示签名成功时，仍需完成安装。

### B. 已有 HAP STORE 的鸿蒙平板

1. 打开 [HAP STORE](https://www.sydxky.cn/detail.php?id=786)，在系统开发者选项中开启无线调试，选择「连接本机」。如需手填端口，使用系统当前显示的调试端口。
2. 进入「一键签名安装」，核对本人华为开发者账号、调试证书与设备授权。选择**导入本地安装包**，在下载目录选刚才从 GitHub 取得的 HAP。商店搜索到的同名应用可能是其他版本。
3. 选择签名并安装，核对安装结果中的包名和版本。看不到本机连接选项时，可改用方法 A。结束后按需关闭调试。

## 3. 第一次打开与验证

1. 在鸿蒙设备上打开 **ChatGPT**，用自己的账号登录，切换到 **Codex**。Windows 的登录状态不会自动迁移。
2. 在「新聊天」点「选择项目」，新建或选择一个空测试文件夹，只授权这个目录。等模型列表加载后，先发一句「请只回复你好」，确认模型能回复。
3. 在项目终端逐行执行下面两条命令，或让 Codex 在当前项目实际执行并查看工具输出。

```sh
node -p "6*7"
git --version
```

第一条应输出 `42`，第二条应显示 Git 版本。再请 Codex「在当前测试目录新建 hello.txt，写入 hello，读回并告诉我内容」。在文件管理器中确认文件存在。三步分别验证模型回复、本地命令和目录读写。

<details>
<summary><strong>安装失败、看不到模型或只能聊天怎么办？</strong></summary>

| 现象 | 先检查什么 |
|---|---|
| 设备不在线或显示 `unauthorized` | 解锁设备确认调试授权。无线连接重新核对当前端口，刷新设备列表 |
| 报设备类型或 API 不匹配 | 核对 ARM64、API 26 和设备类型。平板版仍需系统提供桌面能力 |
| 装完只看见助手 | 回到 Assets，核对文件名是否以 `ChatGPT-` 开头，主客户端桌面名称为 ChatGPT |
| 登录后没有模型 | 检查鸿蒙端网络、账号和模型访问权限。等待列表加载，再完全退出应用并重新打开 |
| 能聊天但找不到命令 | 确认打开了 Codex 项目和项目终端。首次登录后重开一次，再按[运行自检](#运行自检)分项检查 |
| 能执行命令却不能写文件 | 用「选择项目」重新授权测试目录，检查系统目录权限，先用空文件夹复测 |

主包已完成离线复建和逐文件比对。此前适配版有真机记录，本次两份通用版的签装、普通平板兼容性及全程双机实测仍待复核。

</details>

## 4. 连接 Windows（可选）

**只在鸿蒙端写代码，到上一步就可以开始。** 想让两台设备一起工作，再按需要下载下面的工具。

- **用一套键鼠**　支持 BLE 外设模式的 Windows x64 电脑下载 [Pointer.exe](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/Pointer.exe)。填入平板当前分辨率，需要键盘跟随时点「选择键盘」并在外接键盘上按 F6。点「配对平板」，在平板蓝牙设置里选这台电脑。持续推向电脑屏幕左右边缘约 1.6 秒进入平板，按 F8 回到电脑。基础键鼠不要求平板另装助手。
- **互传文件或双向派任务**　下载 [HarmonyCodex-Windows.zip](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/HarmonyCodex-Windows.zip) 并完整解压，先看 `QuickStart.txt`。双击 `Control.cmd` 打开协作工具，需要带 Tk 的 Python 3.11+、Node.js 20+，首次配对还需 `cryptography`。打开窗口不会自动配对或接单。
- **先收发，再试模型**　两端在各自终端运行 `node -v`，均需 20 或更高版本。按[发布页](https://github.com/yanniqwe/HarmonyCodex/releases/tag/v0.5.0)的「从配对到第一张任务」完成文件配对、互认派单公钥，先发 `hello` 留言，查到 `received` 再发模型任务。接收模型任务的一端还需能运行已登录的 Codex `app-server`。只装 Windows 端 Codex 时，鸿蒙端有 Node.js 和配套脚本也可以向电脑派单。

<details>
<summary><strong>想让 Windows 上的 Codex 帮忙下载和核对？复制这段话</strong></summary>

```text
请帮我准备 HarmonyCodex 主客户端，沿用 0.5.0 的主包。查看 https://github.com/yanniqwe/HarmonyCodex/releases/tag/v0.5.0
这里只需要主客户端，协作工具单独使用 v0.6.0。先确认目标设备类型。系统识别为 2in1 的下载 ChatGPT-Desktop.hap，普通 tablet 下载 ChatGPT-Tablet.hap。
如果设备类型不明，先问我。只从该版本 Assets 选择一份，放在当前文件夹。若无对应附件请停下，不要改下助手、源码或其他版本。
在本机计算 SHA-256，同时对照附件摘要和发布说明中的完整校验值。文件已存在时先核对，不覆盖。任何一项不符请停下。
告诉我文件路径、核对结果和下一步如何用本人华为开发者账号签名安装。不要替我登录、签名、安装、卸载或上传本机文件。
```

</details>

**我们做了什么**　基于第三方鸿蒙移植包修复启动卡在组织设置、Git 后台通信异常和 Node 子进程退出等问题。将 10 个工具整理到应用私有工具包，加入 Bash 终端回退、跨屏键鼠、文件交换与双向派单。[参考来源、新增与修复](SOURCES.md)

<details>
<summary><strong>查看第三方来源、其他终端方案与离线构建条件</strong></summary>

本项目基于已有鸿蒙移植包，保留原界面、图标、包名和权限。[HAP Store 条目](https://www.sydxky.cn/detail.php?id=1831)将开发者和投稿者列为 CHSY，并说明参考了 Cinyu 的 [Codex4HMPC](https://gitcode.com/cinyu/Codex4hmpc) 和 LiquidStudio/ZCode。条目有学习交流及下载后 24 小时内删除提示，另见[站点条款](https://www.sydxky.cn/terms.php)和[免责协议](https://www.sydxky.cn/disclaimer.php)。原客户端和第三方资源保留各自权利，项目 MIT 许可仅覆盖有权许可的贡献。没有确认覆盖整个客户端的再分发许可。

**自行构建才需要原包。** 已有获授权的匹配原件时，按[离线构建](#离线构建)检查 `ChatGPT_0.4.21.hap` 的 SHA-256。在 Windows 准备 Python 3.11+、Node.js 20+ 和超过 4 GiB 可用空间，解压 [HarmonyCodex.zip](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/HarmonyCodex.zip)，把原件拖到 `build.cmd`。从 `dist` 选择一份未签名 HAP，按上文安装。请勿将适配后的主包或其他版本改名作为输入。

只需要命令行也可以参考 [OHcodex](https://github.com/HanversionOvO/OHcodex) 及其[发布页](https://github.com/HanversionOvO/OHcodex/releases/tag/v1.0.0)，或 [codexforohos](https://gitcode.com/zyh990312/codexforohos)。这些项目各自独立，和本项目双向派单的兼容性仍待测试。

</details>

## 你还可以做什么

此前已有离线图形与视频自检、独立原生硬件检查和两端坐标自动分配。客户端仍为 0.4.21。先看[新增、修复和出处](SOURCES.md)及[两端使用方法](exchange/README.md)。

| 你想做的事 | 从这里开始 | 已验证到哪一步 |
|---|---|---|
| 测图形、H.264 和画布录放 | [解压源码包](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/HarmonyCodex.zip)后在浏览器打开 `media/check.html` | 电脑浏览器合成样本通过。平板研发环境另有实测 |
| 区分硬件编码、硬件解码和完整回环 | [独立原生工程](media/README.md) | ARM64 未签名构建通过，真机硬件类别待核实 |
| 自动选择坐标计算端、复用回执 | [自动分配](exchange/README.md#先选要计算的内容) | 本机双端回环及配额边界通过，真实加速效果待测 |
| 局域网直连、断线恢复与可选续期 | [长期计划](exchange/README.md#建立长期计划) | 本机双向回环，120 天模拟。实际系统启动接续待测 |
| 查看两端进度、查回执、恢复指定单 | [独立控制工具](exchange/README.md#进度回执和计算) | 签名读写和隐藏窗口已测 |
| 让另一端计算字幕坐标或制作无声短片预览 | [计算示例](exchange/README.md#坐标统计示例) | 双向坐标复算和 12 帧合成视频像素摘要对照通过 |
| 保留原界面，恢复本地命令、Git 和 Node | [离线构建](#离线构建) | 两种设备声明均已构建并逐文件比对。此前的自用版有真机记录 |
| 从 Windows 推鼠标到鸿蒙，外接键盘跟着走 | [跨屏鼠标](pointer/README.md) | 已编译，356 项切屏和连接检查、221 项键盘检查通过 |
| 用独立窗口浏览配对设备，收发普通文件 | [跨屏协作](exchange/README.md#跨屏协作窗口) | 两套临时身份测试只读、读写、中文文件和同名拒绝 |
| 电脑与平板互传文件，发一条带回执的消息 | [文件与信箱](exchange/README.md) | 独立双向认证，在同一台电脑上用两套身份跑通 |
| 在另一端开独立对话、派发任务、等结果 | [签名任务](exchange/README.md#签名任务) | 模拟模型与真实双向回环已测。原研发环境有实机记录 |
| 把一段文字交给另一台设备 | [跨屏文字](pointer/README.md#跨屏文字) | 已测双向传输、超时和重复领取，实际键盘和系统剪贴板待测 |
| 切屏同步新复制的文字、平板端辅助蓝牙回连 | [可选助手](pointer/README.md) | Windows 与助手协议互测，鸿蒙助手已离线编译，通用版真机权限待测 |
| 暂存、撤回任务或取回生成文件 | [取回文件](exchange/README.md#带回生成文件) | 两端互取、校验失败、断线重试及取消已在本机测试 |
| 分开检查两端的网络 | [网络对照](network/README.md) | 已做离线测试，需要主动指定 `--probe` 才会访问站点 |
| 区分 Node 能启动、能派生子进程和终端可用 | [运行自检](#运行自检) | Windows 已测，鸿蒙端要在目标设备上运行 |

各模块可以分开用。键鼠程序运行在 Windows 上。两份客户端 HAP 和选装的独立助手都面向鸿蒙。文件交换需要两端能运行 Node.js。工具不会附送登录账号、开发者证书、配对资料或原始安装包。

## 离线构建

已有 `ChatGPT-Desktop.hap` 或 `ChatGPT-Tablet.hap` 时，直接按上方第 2 步安装。以下只适用于准备从原件自行生成 HAP 的开发者。

准备 Python 3.11 或更高版本、Node.js 20 或更高版本，以及 4 GiB 可用空间。使用自己有权使用且信任的第三方原包。Windows 可以把原始 HAP 拖到 `build.cmd`。也可以在源码根目录运行下列命令。

```powershell
python -I -B -X utf8 adapt.py ".\ChatGPT_0.4.21.hap" -o dist
```

只支持一个经过核对的构建。运行前可用 `Get-FileHash -Algorithm SHA256` 检查文件。散列只用于识别输入版本，不能证明作者身份。

```text
a0604aa35117aa403b4c6099a731e0e6cd7a388bf6350a7c0ce097719daa9d28
```

| 输出 | 用在哪 | 注意事项 |
|---|---|---|
| `ChatGPT-Desktop.hap` | 鸿蒙电脑及系统归为 `2in1` 的二合一设备 | 保持原设备声明，优先测试这份 |
| `ChatGPT-Tablet.hap` | `2in1` 与 `tablet` | 同步扩展两处清单，普通平板兼容性尚待验证 |

两份包的包名都是 `com.example.codex4hmpc`，版本都是 `0.4.21`，使用原包 ARM64 组件，保留 API 26 要求。不能作为两个不同应用同时安装。仅增加设备声明不能补齐系统缺少的桌面能力、Electron 运行支持、私有工具包或 PTY 权限。设备含义见[华为模块配置文档](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/module-configuration-file/)。

工具不会替你签名或安装。离线检查通过后，每份包旁边有一份 JSON 核对报告。目标目录已存在时，换一个空闲的新目录名。遇到新的原包散列，程序会停止，需要先核对新版本的源文件布局。不要仅修改散列继续构建。

### 单独复核

```powershell
python -I -B -X utf8 adapt.py ".\ChatGPT_0.4.21.hap" --profile desktop --verify dist\ChatGPT-Desktop.hap
python -I -B -X utf8 adapt.py ".\ChatGPT_0.4.21.hap" --profile dual --verify dist\ChatGPT-Tablet.hap
```

复核以原件重新推导期望值，逐文件比对变更、私有工具内容和未改资源。适用于签名前的输出。已有设备先保留原包、旧可用版本和工程备份。只有确认签名身份及系统允许该安装方式后再测试。若要求卸载、清空数据或签名不匹配，停止覆盖。无需为了试用键鼠或信箱重装应用。

## 终端与安装包暂存

保留原生终端路径。需要回退时，仅对匹配条件的鸿蒙交互式 Bash 启用管道适配。终端输出、调整尺寸、中断及退出状态已做模拟检查。依赖真实 PTY 的全屏应用、作业控制和输入法仍需实机确认。

可在本机运行 `node tools/staging.cjs prepare 本人已有的文件.hap`。它先登记再复制到当前用户的 `.harmony-stage` 目录。用 `list` 查看编号，用 `check 编号` 核对。确认所有使用该副本的操作均已结束后才使用 `clean 编号 --confirm`。只清理登记进程已退出且摘要一致的本工具副本，原件保留。中断后如记录缺失或内容不同请人工核对。工具不验证发布者身份，不签名或调用安装器。

## 运行自检

把 `tools/doctor.cjs` 单独复制到目标设备已授权的测试工程。在该工程中运行 `node doctor.cjs`。它只输出工具状态，子进程执行固定算式，检查结束后退出。请在可信终端里操作。

- `node` 表示能通过命令路径启动 Node。`fork` 检验默认的 Node 子进程和 IPC。`explicitFork` 使用私有工具路径，便于区分路径故障和执行权限故障。
- `pipe` 是 Bash 管道测试。交互式 PTY 还需单独实测。
- `wasmAvailable` 记录运行环境的能力。在禁用 JIT 的环境中，该项可能是 `false`。

## 测试与源码打包

```powershell
python -I -B -X utf8 tests\test_adapter.py
node tests\runtime.cjs
node --jitless tests\runtime.cjs
.\pointer\build.ps1
python -I -B -X utf8 tests\exchange.py
python -I -B -X utf8 tests\inbox.py
node tests\jobs.cjs
node --jitless tests\jobs.cjs
node tests\windows.cjs
node --jitless tests\schedule.cjs
node --jitless tests\continuity.cjs
python -I -B -X utf8 tests\session.py
node --jitless tests\rounds.cjs
python -I -B -X utf8 tests\motion.py
python -I -B -X utf8 network\test_check.py
python -I -B -X utf8 tools\package.py HarmonyCodex.zip
```

`tests/session.py` 使用本机回环和临时身份。已安装 FFmpeg 时还会生成自制无声样本并检查预览视频。可选助手源码位于 `pointer/harmony`，另有四组 [测试](pointer/README.md#复核调试助手协议)。文件交换测试需要 Python 的 `cryptography`。信箱窗口测试需要 Tk 和桌面环境。键鼠构建需要 Windows。测试用临时身份和回环地址，不会连接真实平板。打包脚本只写入列明的源文件，重新读取各项校验。公开前仍需人工检查版权、隐藏信息和实际要提交的 Git 差异。

## 授权范围

[MIT 许可](LICENSE) 只覆盖本项目贡献者有权许可的源码与文档。用户提供的 HAP、原客户端及其中的界面、图标、商标、原生组件、第三方程序和生成的整包不在此授权范围内。项目与 OpenAI、华为及第三方移植作者无官方隶属关系。
