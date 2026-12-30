# HarmonyCodex · 鸿蒙文件技能

在鸿蒙版 Codex 里，把这次对话生成的文件保存到系统下载目录，或在已经授权的文件夹里找文件、核对内容、撤销修改。两个技能可以单独安装。使用时无需连接 Windows，也不需要常驻服务。

| 技能 | 可以直接这样说 |
| --- | --- |
| matepad-save | “把刚生成的 PDF 存到鸿蒙下载，已有的同名文件保留。” |
| matepad-duo-files | “在文档里找名称含周报的文件，列出路径，先不要修改。” |
| matepad-duo-files | “把这份摘要复制到文档的归档文件夹，告诉我操作编号。” |

## 在鸿蒙端安装

适用于提供 Node.js、Codex 技能目录及本机文件访问能力的鸿蒙移植环境。请先确认终端能运行以下命令，平台应为 openharmony，建议使用 Node.js 20.18 或更新版本。

~~~sh
node -p "process.platform + ' ' + process.version"
~~~

1. 下载 Release 下的 HarmonyCodex-Skills.zip，对照 SHA256SUMS.txt 核对压缩包。在鸿蒙端解压，用 Codex 终端进入含 skills.cjs 的文件夹。
2. 安装两个技能并核对文件。只需要一个技能时，在 install 和 check 后面都加上技能名。
3. 重新打开 Codex 对话尝试上面的例子。若技能未出现，请在保存当前工作后正常重启客户端。通过系统目录选择器授权所需文件夹。

~~~sh
node skills.cjs install
node skills.cjs check
~~~

默认位置为当前用户 CODEX_HOME 的 skills 子目录。未设置 CODEX_HOME 时使用 ~/.codex/skills。安装器只增加缺少的技能，检测到同名不同内容会停止并保留原件。若中途中断，先用 check 核对已完成的部分，保留手动修改。两个技能分别处理。

## 日常使用与回退

- **导出成品**　来源限定为应用用户目录 Documents/Codex 下日期和会话目录内的 outputs。只保存指定成品，遇到同名自动编号，每份副本按 SHA-256 回读验证。
- **管理文件**　先查授权，按位置操作。文本预览上限为 128 KiB。编辑需提供原文摘要。修改、回收前保留原件，记录位于应用用户目录的 .matepad-duo-files/v1。回收不会放入系统回收站。遇到中断先看 history，需要时用 recover 另存，勿直接重复执行。仅能撤销此工具登记且未冲突的操作，不能代替独立备份。
- **保护隐私**　两个脚本均不自行联网。预览内容与路径可能进入当前对话。文件名与内容过滤只能覆盖部分敏感信息，请勿用它们处理密码、证书或聊天记录。
- **移除技能**　下列命令把对应的未修改版本移出技能目录，保留在 CODEX_HOME 下新建的备份文件夹中。原文件、导出成品和操作记录均保留。

~~~sh
node skills.cjs remove matepad-save
node skills.cjs remove matepad-duo-files
~~~

## 来源与验证

提取自自研 MatePad Save 1.0 和 MatePad Duo 4.6 的本机文件模块。独立版另用技能名和记录目录，收紧了敏感文件及链接限制。未打包双机配对、远程命令、媒体工程、客户端程序或签名材料。本包只安装 Codex 技能，不安装 .hap 应用。

在解压目录可用下列命令复测。测试使用临时目录和生成的样本。公开包在 Windows 的 Node.js 环境完成隔离测试，尚未在新的鸿蒙环境完成安装验收。

~~~sh
node check-install.cjs
node check-save.cjs
node check-files.cjs
~~~

[成品导出说明](matepad-save/SKILL.md) · [文件管理命令](matepad-duo-files/SKILL.md) · [MIT 许可](LICENSE)
