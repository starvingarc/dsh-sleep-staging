# 开发说明

## 目录

| 路径 | 内容 |
| --- | --- |
| `index.js`、`runtime.js` | 挂载 `/sleep` 页面，在工作线程中处理请求 |
| `tools.js`、`registry.js`、`policy.js` | 注册 10 个睡眠工具、按会话状态控制可见工具、领域指引 |
| `client.js` | 把工作台嵌入当前 dsh 会话 |
| `engine/` | 文件解析、重采样、特征、分期模型、频谱、事件检测和导出 |
| `ui/` | 图表、导入和复核界面 |
| `model/` | 模型权重、校验值和来源说明 |
| `samples/` | 程序生成的合成信号 |
| `build/` | 生成样例、转换 YASA 模型、核对数值的 Python 脚本 |
| `test/` | 引擎测试和浏览器测试 |

运行时没有第三方依赖，也没有构建步骤，仓库根目录就是可安装的插件。

## 工具如何出现

标准会话在导入记录前只提供 `sleep_import`，是否调用由模型按对话判断。记录通过校验后，换成其余 9 个工具：

`sleep_info` · `sleep_stage` · `sleep_quality` · `sleep_spectrum` · `sleep_events` · `sleep_queue` · `sleep_epoch` · `sleep_window` · `sleep_export`

工具只返回数值摘要。改判没有对应的工具，只能在界面上完成。

## 测试

需要 Node.js 24.24、Python 3.12 和 npm。测试只用合成信号，不连接模型服务。

```bash
python -m pip install numpy==2.5.5 scipy==1.18.1
npm test
```

浏览器测试会在临时目录安装 dsh 与打包后的插件，用本地模拟的模型接口走完导入、分期、复核、导出和卸载：

```bash
npm pack --pack-destination dist
npm install --prefix test/e2e
npx --prefix test/e2e playwright-core install chromium
node test/e2e/run.mjs                  # 安装、离线计算、专用预设
node test/e2e/run.mjs --standard-only  # 标准会话
node test/e2e/run.mjs --analysis       # 质量、频谱与事件
node test/e2e/run.mjs --gui-only       # 在插件页安装
node test/e2e/run.mjs --motion         # 长记录与动效
```

CI 在每次推送时运行以上全部测试。

## 本地安装

```bash
dsh plugin --profile web add /path/to/dsh-sleep-staging
```

建议先设置一个临时的 `DSH_HOME`，避免影响日常配置。

## 重新生成模型与样例

```bash
python -m pip install -r build/requirements.txt
python build/export_model.py
python build/examples.py samples
npm test
```

`export_model.py` 先核对 YASA 上游分类器的 SHA-256 再转换，输出须与 `engine/model.js` 中的校验值一致。`check_parity.py`、`check_auxiliary.py` 和 `check_events.py` 用于与 Python YASA 比较，`hmc_inputs.py` 从 HMC 1.1 重建校准参数。深度模型只提供训练好的权重，训练代码不在本仓库。

## 发布

1. 更新 `package.json` 的版本和 `CHANGELOG.md`。
2. 推送标签 `v<版本>`。Release 工作流会重跑测试，生成 TGZ、ZIP 和 `SHA256SUMS`。
