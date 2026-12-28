# HarmonyCodex 0.5.0

**沿用已有鸿蒙客户端，在平板和电脑之间继续写代码。**

这个非官方项目从第三方提供的 `ChatGPT_0.4.21.hap` 起步。我们参考了已有安装包、先前的适配脚本、键鼠程序，以及平板端的复测记录。应用的界面、图标、应用名、包名和 Codex 核心都来自原包。我们主要做了鸿蒙运行环境修复、跨屏键鼠、文件交换和双向派单。具体文件和贡献边界见 [参考文件与改动记录](SOURCES.md)。

本版新增离线图形与视频自检、独立原生硬件检查和两端坐标自动分配。客户端仍为 0.4.21。先看[新增、修复和出处](SOURCES.md)及[两端使用方法](exchange/README.md)。

| 你想做的事 | 从这里开始 | 已验证到哪一步 |
|---|---|---|
| 测图形、H.264 和画布录放 | [打开本机自检页](media/check.html) | 电脑浏览器合成样本通过。平板研发环境另有实测 |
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

[MIT 许可](LICENSE) 只覆盖本项目贡献者有权许可的源码与文档。用户提供的 HAP、原客户端及其中的界面、图标、商标、原生组件、第三方程序和生成的整包不在此授权范围内。没有核实整包的再分发权。项目与 OpenAI、华为及第三方移植作者无官方隶属关系。
