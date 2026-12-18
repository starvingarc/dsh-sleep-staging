<div align="center">

<img src="icon.svg" width="72" alt="dsh-sleep-staging icon">

# dsh-sleep-staging

**Analyse sleep EEG inside a DeepSeek Harness chat**

[简体中文](README.md) · English

[Features](#features) · [Install](#install) · [Quick start](#quick-start) · [Accuracy](#accuracy) · [Data and privacy](#data-and-privacy)

[![CI](https://github.com/starvingarc/dsh-sleep-staging/actions/workflows/ci.yml/badge.svg)](https://github.com/starvingarc/dsh-sleep-staging/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![DSH Web Plugin](https://img.shields.io/badge/DSH%20Web-Plugin-0f766e.svg)](#install)
[![DSH 0.3.x](https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.3-2563eb.svg)](#install)

</div>

Attach a sleep EEG file to a [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) chat and ask your question. The plugin opens an interactive chart on the left while the conversation continues on the right. The workbench interface is in Chinese; you can ask in any language your model supports.

[![Demo: attach an EEG file, check signal quality, stage it, open the flat epoch, defer it and export](docs/images/demo.gif)](docs/demo.mp4)

<p align="center"><sub>26-second screen recording of a synthetic signal. <a href="docs/demo.mp4">Full-quality video</a></sub></p>

## Features

| Task | What the plugin does |
| --- | --- |
| Sleep staging | Labels every 30-second epoch as W, N1, N2, N3 or R and draws the hypnogram |
| Signal quality | Flags abrupt jumps and flat intervals with their exact time and amplitude |
| Spectral power | Delta, theta, alpha, sigma and beta power, by stage or by half of the night |
| Spindles and slow waves | Candidate counts, density per minute, start and end times |
| Human review | Lists the epochs the model is least sure about. Only you can relabel them, the agent cannot |
| Export | Per-epoch CSV, HTML report, Markdown and JSON, keeping automatic and reviewed labels |

Everything is computed in JavaScript on the machine that runs dsh. No Python, GPU or extra service is needed. Screenshots show the bundled synthetic signal, not human data.

## Install

Requires dsh Web `0.3.0-rc.3` or a later 0.3.x release, Node.js `24.22.3`–`24.x` or `26.13.1`+, and a model that supports tool calls.

```bash
dsh plugin --profile web add https://github.com/starvingarc/dsh-sleep-staging/releases/latest/download/dsh-sleep-staging.tgz
```

Restart `dsh web` afterwards. To install from the Plugins page instead, unpack the ZIP from [Releases](https://github.com/starvingarc/dsh-sleep-staging/releases/latest) and enter the folder's absolute path.

Uninstall with `dsh plugin --profile web remove dsh-sleep-staging`. Results live in memory only, so export them first.

## Quick start

Open a new chat in the standard preset and say:

> Check the signal quality of the built-in synthetic example and open the largest jump. Do not stage it yet.

Then:

> Stage it with the deep model. How long was the signal flat? Open that epoch and export the table.

For your own recording, attach one file of 5 minutes to 24 hours, up to 256 MiB:

| Format | Requirements |
| --- | --- |
| EDF / EDF+C | At least one EEG channel, optionally synchronous EOG and chin EMG |
| CSV | Header `eeg_uv` or `time_s,eeg_uv`, in µV, with a stated sampling rate |
| NPZ | `fs=100`, `nd_uv` shaped epochs × 3000, in µV |

## Accuracy

Agreement with human scoring on 85 polysomnography nights (60 DCSM, 25 DOD-H) that were not used to train the default model, averaged per night:

| Method | Agreement |
| --- | ---: |
| **Default model in this plugin** | **85.7%** |
| YASA inside this plugin | 80.2% |
| dsh without the plugin, writing its own code | 79.9% |

The default model misses more deep sleep: it finds 67.9% of epochs scored N3 by humans, against 79.2% for dsh without the plugin. Review N3 before relying on its duration. See the [evaluation notes](docs/evaluation.md) (Chinese) for conditions and limits.

## Data and privacy

- Staging, spectra and event detection run locally. The plugin's tools never send the raw waveform to the model.
- File names, your questions, numeric summaries returned by the tools and any image you attach go to the model provider configured in dsh.
- Files attached to a chat are stored by dsh. Upload directly in the workbench and choose compute only (仅算) to keep the model out.
- Use only authorised, de-identified recordings.

**For research and education only. Not for clinical diagnosis.**

## License

Code is released under [MIT](LICENSE). The converted YASA classifiers keep their [BSD 3-Clause](model/LICENSE-YASA) terms. Model sources, training data and citations are in [NOTICE](model/NOTICE.md).

This is a community plugin and is not affiliated with DeepSeek.
