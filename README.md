<div align="center">

<img src="icon.svg" width="72" alt="dsh-sleep-staging 图标">

# dsh-sleep-staging

**在 DeepSeek Harness 的对话里分析睡眠脑电**

简体中文 · [English](README.en.md)

[功能](#功能) · [安装](#安装) · [快速上手](#快速上手) · [准确率](#准确率) · [数据与隐私](#数据与隐私) · [文档](#文档)

[![CI](https://github.com/starvingarc/dsh-sleep-staging/actions/workflows/ci.yml/badge.svg)](https://github.com/starvingarc/dsh-sleep-staging/actions/workflows/ci.yml)
[![许可证 MIT](https://img.shields.io/badge/许可证-MIT-blue.svg)](LICENSE)
[![DeepSeek Harness 插件](https://img.shields.io/badge/DeepSeek%20Harness-Plugin-0f766e.svg)](#安装)
[![DSH 0.3.x](https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.3-2563eb.svg)](#安装)

</div>

把一份睡眠脑电（EEG）文件附到 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的会话里，说出想了解的问题。插件在左侧打开交互图表，右侧继续对话。信号质量检查、睡眠分期、频谱、纺锤波与慢波筛查、人工复核都在同一份记录上完成。

> A DeepSeek Harness plugin for sleep EEG: quality checks, automatic staging, spectra, event candidates and human review, inside the chat.

[![演示：附上脑电文件，检查信号质量，完成分期，打开平坦的片段，暂缓并导出](docs/images/demo.gif)](docs/demo.mp4)

<p align="center"><sub>26 秒实录，使用合成信号。<a href="docs/demo.mp4">高清视频</a></sub></p>

## 功能

| 你想做的 | 插件怎么帮你 |
| --- | --- |
| 看一晚睡了多久、各期多长 | 每 30 秒一段，自动判为清醒（W）、N1、N2、N3 或快速眼动（R），画出整晚分期图 |
| 先确认信号能不能用 | 标出急跳和平坦的片段，给出段内的准确时刻和幅度 |
| 分析频谱 | 计算 δ、θ、α、σ、β 五个频带的功率，可按睡眠期和前后半夜比较 |
| 找纺锤波和慢波 | 检测候选事件，给出次数、每分钟密度和起止时刻 |
| 人工复核 | 列出模型最没把握的片段。保留、改判或暂缓由你决定，Agent 不能代改 |
| 导出结果 | 逐段 CSV、HTML 报告、Markdown 和 JSON，同时保留原判与人工决定 |

计算全部在运行 dsh 的主机上完成，由 JavaScript 实现，无需 Python、GPU 或其他服务。

| 信号质量 | 频带功率 |
| :---: | :---: |
| ![信号质量图，橙色柱标出急跳和平坦的片段](docs/images/quality.png) | ![整晚 δ 相对功率曲线](docs/images/spectrum.png) |
| **慢波候选** | **逐段复核** |
| ![N3 期慢波候选计数与波形标注](docs/images/slow-waves.png) | ![低置信度片段与前后邻段对照](docs/images/review.png) |

截图均为随包附带的合成信号，不含真人数据。

## 安装

适用于 DeepSeek Harness `0.3.0-rc.3` 及更高的 0.3.x 版本。桌面 App 和命令行启动的网页版（`dsh web`）界面相同，插件分开安装。模型需支持工具调用。

**桌面 App**

1. 打开 **插件 → 添加插件**，粘贴下面的地址：

   ```text
   https://github.com/starvingarc/dsh-sleep-staging/releases/latest/download/dsh-sleep-staging.tgz
   ```

2. 点 **安装 → 立即启用**。

**网页版（`dsh web`）**

也可以按上面的步骤安装，或者运行下面的命令，然后重启 `dsh web`。需要 Node.js `24.22.3`–`24.x` 或 `26.13.1` 以上。

```bash
dsh plugin --profile web add https://github.com/starvingarc/dsh-sleep-staging/releases/latest/download/dsh-sleep-staging.tgz
```

这条命令只装到网页版，桌面 App 里不会出现。自动测试在网页版上运行，桌面 App 在 macOS 上手动测试过安装、分析、分期和导出。

<details>
<summary>卸载</summary>

在 **插件** 页打开本插件并卸载。网页版也可以运行：

```bash
dsh plugin --profile web remove dsh-sleep-staging
```

分析结果只存在内存里，卸载或重启前请先导出。

</details>

## 快速上手

在 **标准模式** 的新会话里直接说：

> 用内置合成示例检查脑电质量，打开突变最大的一段，暂不分期。

图表会打开并定位到 #10。接着问：

> 用深度模型分期。信号平了多久？打开那段，导出表格。

换成自己的记录时，把文件附到消息里即可。支持的格式：

| 格式 | 要求 |
| --- | --- |
| EDF / EDF+C | 至少一条 EEG，可带同步眼电（EOG）和颏肌电（EMG） |
| CSV | 首行 `eeg_uv` 或 `time_s,eeg_uv`，单位 µV，需说明采样率 |
| NPZ | `fs=100`，`nd_uv` 形状为段数 × 3000，单位 µV |

每次分析一份 5 分钟至 24 小时的连续记录，最大 256 MiB。更多用法见[使用指南](docs/guide.md)。

## 准确率

在 85 晚多导睡眠记录（DCSM 60 晚、DOD-H 25 晚）上与人工分期逐段比较，按晚平均。这些记录未参与默认模型的训练。

| 方法 | 与人工分期一致 |
| --- | ---: |
| **本插件默认模型** | **85.7%** |
| 本插件内的 YASA | 80.2% |
| dsh 不装插件，自行写代码分期 | 79.9% |

默认模型会漏掉较多深睡：人工标为 N3 的片段找回 67.9%，不装插件时为 79.2%。分析 N3 时长时请重点复核。测试条件、分期别结果和局限见[评测说明](docs/evaluation.md)。

## 数据与隐私

- 分期、频谱和事件检测在本机计算，原始波形不会由插件的工具发给模型。
- 文件名、提问、工具返回的数值摘要，以及你主动附上的图，会随对话发给你在 dsh 中配置的模型服务商。
- 通过会话附件上传的文件由 dsh 保存。在工作台直接上传并选择“仅算”，可以不经过模型。
- 请只使用已获授权并去除身份信息的数据。

**仅供研究与教学，不能用于临床诊断。**

## 文档

- [使用指南](docs/guide.md)：提问示例、导联与分期方案、导出字段
- [评测说明](docs/evaluation.md)：准确率、对照方法与局限
- [开发说明](docs/development.md)：代码结构、测试与发布
- [更新日志](CHANGELOG.md)

问题和建议请提 [Issue](https://github.com/starvingarc/dsh-sleep-staging/issues)。请勿上传真人脑电文件。

## 致谢与许可

代码以 [MIT](LICENSE) 许可发布。YASA 分类器的转换版本沿用 [BSD 3-Clause](model/LICENSE-YASA)。模型来源、训练数据和引用见 [NOTICE](model/NOTICE.md)。

本项目是社区插件，与 DeepSeek 官方无隶属关系。
