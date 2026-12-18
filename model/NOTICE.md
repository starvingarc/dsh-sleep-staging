# Models, signal processing and verification

This independent Node.js implementation converts four pretrained LightGBM models from [YASA 0.7.0](https://pypi.org/project/yasa/0.7.0/). The stage features and interval detection implement methods from YASA, modified for offline JavaScript and our handling of gaps. Preserve [YASA copyright and BSD 3-Clause terms](LICENSE-YASA). No upstream endorsement is implied.

The build script checks SHA-256 before opening each upstream classifier. Each converted file contains numeric data for 2,000 trees, the feature and label orders and the MNE 1.13.2 FIR coefficients for 0.4–30 Hz, 100 Hz sampling. Age and sex are unused. The runtime never loads Python pickles. `engine/model.js` pins the converted checksums.

| Input | Original YASA classifier SHA-256 |
| --- | --- |
| EEG | `330c1afdc86396e0b6d9f1294d4c4796beb5f7e7cd38be424c10feae98867e31` |
| EEG + EOG | `86d726a3e6aa6195197ffbc9765f5e194c74358295ef331998c21f8badcebcc3` |
| EEG + EMG | `9771995bcf7d1c90456986fbf9f991a5b5e8fe68cf0a8c410ec38ad3615a3c78` |
| EEG + EOG + EMG | `3d27d440c94c61d8013c81c91693ad88810af2ddae85b62f4bc797f6e2464beb` |

`events.json` holds coefficients for candidate [spindles](https://yasa-sleep.org/generated/yasa.spindles_detect.html) and [slow waves](https://yasa-sleep.org/generated/yasa.sw_detect.html). Detection uses continuous valid signal before selection by phase or time. The event anchor is the maximum moving RMS for spindles and the negative peak for slow waves. Temporal quantization is 0.01 s. Other event features and clinical validation are outside this implementation.

`hmc.json` contains numeric coefficients for an optional research model trained on 24 HMC 1.1 development recordings (22,159 usable epochs). It converts the five primary YASA scores and four neighbouring summaries into a new distribution. For the specified HMC profile only, the combined scores use two thirds of the average across synchronized C4-M1, C3-M2 and F4-M1 EEG and one third of this temporal model. Other sources must not be assumed to follow HMC scoring or acquisition practices. The generic fusion route does not use the fitted HMC parameters. No personal model is trained at runtime.

## Deep stager (default automatic scheme since 0.4.0)

`deep.f32.gz` holds 968,993 little-endian float32 weights (3,875,972 bytes before compression) of a network trained for this project on public data: Sleep-EDF SC and ST, HMC 1.1, the BOAS headband and PSG recordings, CAP and 192 MGH nights from the PhysioNet/CinC Challenge 2018 training set. `deep.json` gives the layer shapes, the band edges and reference probabilities. Three members are averaged: two spectral networks (one with a waveform branch) with a whole-night N3 readout adjustment, and one with per-band standardisation and a longer training context. Each uses 2 s Hann log band powers centred per night, so a constant amplitude gain does not change the output; convolutions, mean and max pooling and a two-layer bidirectional GRU (80 units per direction) give five-class probabilities. It needs the whole run and is for offline analysis only.

`deep.json` also records the probabilities of the NumPy reference implementation for a fixed synthetic signal; `test/engine.mjs` requires the JavaScript port to reproduce them. The training code is not part of this repository. `engine/deep.js` pins the SHA-256 of the weights. Development used leave-one-dataset-out validation; accuracy on recordings outside the training set is reported in the [evaluation notes](https://github.com/starvingarc/dsh-sleep-staging/blob/main/docs/evaluation.md). Like YASA, it is not validated for clinical use, and its N3 and N1 estimates in particular need human review.

References include the [YASA staging implementation](https://github.com/raphaelvallat/yasa/blob/master/src/yasa/staging.py)
and Vallat & Walker, [An open-source, high-performance tool for automated sleep staging](https://doi.org/10.7554/eLife.70092), eLife 10:e70092 (2021).

## Numerical check

[validation.json](validation.json) compares this port to the Python YASA implementation on the same
100 Hz float32 EEG inputs in microvolts. It covers 69 Sleep-EDF development files,
112 contiguous runs and 89,075 complete 30-second epochs. Nine epochs belonging
to runs shorter than five minutes were excluded. The top class agreed in all
tested epochs. The largest absolute class score difference was 0.013921 or less.
In 130 epochs at least one class differed by more than 0.000001. Floating point
filtering and zero crossings can affect both individual and rolling features.

This is a software parity check, not an accuracy study against expert labels.
It does not validate the input format conversion, unseen data, short recordings,
devices, signal quality, suitability for individual populations or clinical use.
The included synthetic examples are solely for learning the interface.

## Extended checks

[Machine-readable results](validation-extra.json) compare preprocessed 100 Hz float32 arrays fed identically to both classifiers. The strict parity test requires zero missing or different top labels and a maximum absolute score difference at most 0.05.

- HMC 1.1, 24 records. All four input combinations agreed on 22,160 labels each. The largest score difference was below 0.018. This comparison isolates inference on the resampled arrays. End-to-end routing detects flat intervals on native samples before resampling, which can produce additional unscored epochs.
- Sleep Telemetry, 22 placebo records with signal plateaus. Across matched channels, 1,438 fully flat or short epochs were excluded. On 21,491 remaining epochs, the EEG+EOG, EEG+EMG and EEG+EOG+EMG implementations respectively had 14, 16 and 17 different or unavailable top labels, including two unavailable epochs per comparison. Maximum score differences among available outputs were 0.23008, 0.18282 and 0.12699 or less. **These checks failed the strict test.** The subset of runs with no plateau longer than one second was empty. No equivalence claim can be based on that subset.
- One synthetic and six contiguous development runs were checked against the unmasked YASA interval detectors. All 3,196 spindle and 3,321 slow-wave start/end pairs matched. Event precision against human annotations was not tested.

## Data credits

No recordings, subject identifiers or reference labels are included. The authors of these datasets do not endorse the plugin.

| Dataset | Used for | License | Reference |
| --- | --- | --- | --- |
| [Sleep-EDF Expanded 1.0.0](https://physionet.org/content/sleep-edfx/1.0.0/) | training, numerical checks | ODC-By 1.0 | Kemp et al., [IEEE TBME 47(9), 2000](https://doi.org/10.1109/10.867928) |
| [HMC sleep staging database 1.1](https://doi.org/10.13026/t79q-fr32) | training, optional calibration, numerical checks | CC BY 4.0 | Alvarez-Estevez & Rijsman, [PLOS ONE 16(8), 2021](https://doi.org/10.1371/journal.pone.0256111) |
| [BOAS](https://doi.org/10.18112/openneuro.ds005555.v1.1.3) | training | CC0 | López-Larraz et al., OpenNeuro ds005555 |
| [CAP Sleep Database 1.0.0](https://physionet.org/content/capslpdb/1.0.0/) | training | ODC-By 1.0 | Terzano et al., [Sleep Medicine 2(6), 2001](https://doi.org/10.1016/s1389-9457(01)00149-6) |
| [PhysioNet/CinC Challenge 2018](https://physionet.org/content/challenge-2018/1.0.0/) (MGH) | training | ODC-By 1.0 | Ghassemi et al., [CinC 2018](https://doi.org/10.22489/CinC.2018.049) |
| DCSM | evaluation only | see source | Danish Center for Sleep Medicine |
| DOD-H | evaluation only | see source | Guillot et al., [IEEE TNSRE 28(9), 2020](https://doi.org/10.1109/TNSRE.2020.3011181) |

PhysioNet: Goldberger et al., [Circulation 101(23), 2000](https://doi.org/10.1161/01.CIR.101.23.e215).
