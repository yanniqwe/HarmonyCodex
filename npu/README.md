# NpuLab 原生算力自检

[下载 NpuLab.hap](https://github.com/yanniqwe/HarmonyCodex/releases/download/v0.6.0/NpuLab.hap) · 独立助手 1.0.1 · `org.harmonycodex.nnrt`

面向 ARM64 鸿蒙手机、平板和二合一设备，最低 API 20。设备还要提供 NNRt 和可识别的加速器。应用无网络、文件或相册权限，使用合成输入，测试结果留在屏幕上。

## 签装与运行

1. 从发布页下载未签名的 `NpuLab.hap`。用 `Get-FileHash .\NpuLab.hap -Algorithm SHA256` 与同版 `SHA256SUMS.txt` 核对。
2. 使用自己信任的签名工具，为此包名和目标设备配置调试签名，再安装到自己的设备。也可以从下面的步骤重新构建，在 DevEco Studio 打开生成的 `project` 工程，选择设备，完成自己的签名配置后运行。不要把签名配置、私钥或设备信息提交到仓库。
3. 打开「原生算力自检」自动运行一次，或点「重新测试」。无需 Codex、联网或数据线。遇到能力不足时保留失败阶段和错误码。

程序查询设备类型与名称，只对可识别的非默认加速器调用 `SetDevice`。若算子表明确不支持，停止该项。若查询成功但返回零项，继续尝试真实编译。先试 ReLU，失败后再试 Abs；界面显示成功项或最后一项失败。每次运行两组 64 × 64 输入，逐项检查所有输出，未加入 CPU 代算路径。

| 屏幕文字 | 含义 |
|---|---|
| `PASS 设备 算子 4096 2 微秒数 加权和` | 所选设备完成两次同步运行，8192 个值全部匹配。耗时只统计两次同步执行 |
| `NO_NPU` 或 `ENUM` | 没找到符合条件的设备或设备枚举异常，不能据此判断芯片的全部能力 |
| `FAIL` | 结合最后的阶段和错误码查看查询、设备选择、编译、执行或数值比较失败的原因 |

## 用另一端复算

把实际 `PASS` 行原样存到 `receipt.txt`，用 Node.js 20+ 在 `exchange` 目录执行 `node jobs.cjs verify-npu receipt.txt`。这一步不需要配对或调用模型。可直接将单行通过标准输入传给 `node jobs.cjs verify-npu -`。

需要签名回执时，先按[配对说明](../exchange/README.md)连接两端。发送端写入 `check.txt`，第一行是 `【原生NPU验收】`，第二行是设备实际显示的完整 `PASS` 行。运行 `node jobs.cjs task 10.20.30.40:43500 check.txt`。这里及下文的地址是示例，需换成共享端地址。

接收端先用 `node jobs.cjs list Exchange` 核对，再执行 `node jobs.cjs run Exchange ID --verify-npu`。发送端用 `node jobs.cjs result 10.20.30.40:43500 ID` 查询。若任务已由允许接单的接收端处理，直接查结果。此路径不执行来信中的代码，也不创建模型会话。

`DUO3_CHECKED` 表示输入格式与加权和一致。`DUO3_REJECT` 表示拒绝。传输验签用于识别配对方，复算仅核对数值。二者均无法独立证明芯片内部实际调度，不能把单个算子通过当作完整模型加速或性能排名。

## 重新构建

在 Windows 安装 DevEco Studio（含 HarmonyOS SDK、NDK、Node、Hvigor 与 JBR）。在完整源码根目录执行，替换工具目录并选择不存在的输出目录。

```powershell
.\npu\build.ps1 -Studio "你的 DevEco Studio 安装目录" -Output .\npu-build
```

脚本用 NDK 编译 C11 模块，再离线打包到 `npu-build/NpuLab.hap`。只复制列出的源文件，拒绝带签名配置的项目。用 `node tests/jobs.cjs` 检查配对复算与拒绝分支。实机验收仍需在自己的设备上签装。
