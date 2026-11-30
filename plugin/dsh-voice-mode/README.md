# dsh-voice-mode

[![npm version](https://img.shields.io/npm/v/dsh-voice-mode?style=flat-square&color=cb3837)](https://www.npmjs.com/package/dsh-voice-mode)
[![npm downloads](https://img.shields.io/npm/dm/dsh-voice-mode?style=flat-square&color=blue)](https://www.npmjs.com/package/dsh-voice-mode)
[![Plugin Security Scan](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/hol-scanner.yml/badge.svg?branch=main)](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/hol-scanner.yml)
[![CI](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/qishuilalala/dsh-voice-mode?style=flat-square)](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/LICENSE)

面向 **DeepSeek Harness（DSH）** 网页端与官方桌面端的全双工语音对话插件：在宿主端本地完成流式语音识别并写入可编辑草稿，默认由模型调用 `speak` 工具选择要播报的内容，普通正文留在聊天中。开口打断会停止旧播报，转写后的新指令可追加到同一会话。默认路径无需额外配置语音识别密钥；宿主对话大模型按原有配置计费与联网。

**简体中文** · [English](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/README.en.md) · [版本记录](https://github.com/qishuilalala/dsh-voice-mode/blob/main/CHANGELOG.md) · [兼容契约](https://github.com/qishuilalala/dsh-voice-mode/blob/main/docs/compat-contract.md)

![dsh-voice-mode 全双工语音对话](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/assets/hero-banner.png)

---

## 核心功能

- **本地语音识别（ASR / STT）**：支持 Qwen3-ASR 1.7B 8-bit（默认）和 0.6B 8-bit，均边说边出字，转写写入可编辑草稿。断句静音默认 500 毫秒，定稿后默认等待 20 毫秒再自动发送，也可关闭自动发送，仅作语音听写。
- **三种收音交互模式**：支持「持续聆听（`toggle`）」「按住说话（`hold`，支持直接长按麦克风按钮或键盘 `Ctrl` / macOS `⌃ Control`）」「说完就关（`once`）」；可在设置页、桌面右键菜单或触屏 `⋯` 菜单即时切换。
- **桌面端后台语音**：开启「持续聆听」后，切到其他应用也能说话、打断和提交指令。退出语音模式或达到空闲超时后，麦克风停止采集。
- **语音退出**：对 Agent 说「结束语音对话」可关闭收音和播报，继续在原会话里打字或等待任务结果。
- **麦克风静音**：点语音按钮旁的「静音麦克风」暂停收音，仍可打字和收听 Agent 的播报。点「解除静音」继续说话。
- **三类逐句朗读引擎（TTS）**：本地模型（Kokoro FP32）、Edge 云端（默认小晓）和 OpenAI 兼容（内置预设和自定义端点）。
- **实时字幕浮层与紧凑模式**：朗读期间在右下角展示 4 档字号、3 档最大宽度的实时字幕（移动端避让底部安全区，播毕支持最近 8 句回看）；关闭状态条与字幕后，全部收音、朗读、计时与告警状态可收拢到输入框旁的单个麦克风按钮上。
- **自然打断与短词让位**：朗读期间开口即可终止当前音频与在途合成队列，并通过 2 秒预录环拼回刚开口的前半句语音（防吞字）；随口回应「嗯 / 对」等短词时自动暂停让位 1.5 秒后继续朗读；外放无回声消除环境下可自动切换或手动指定为按住打断。
- **口语纠错与可选唤醒词**：可在设置面板可视化维护识别纠错词表（修正人名、术语与中英混读听错写法），可选开启发送前大模型轻量纠错与待机唤醒词。

![语音模式实录：流式转写 → 停顿发送 → 按句朗读 + 实时字幕](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/demo-voice-flow.gif)

![紧凑形态：语音状态收拢到右下角麦克风按钮](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/demo-compact-ui.gif)

---

## 安装与快速开始

**环境要求**：DeepSeek Harness `>=0.1.1-rc.2 <0.3.0-0`（已实测覆盖 `0.1.1-rc.2` 至 `0.2.3-alpha.2` 的客户端注入锚点、双端类型检查与隔离运行态冒烟），Node.js `>=18.0.0`，支持 `getUserMedia` 与 Web Audio 的现代浏览器（Chrome / Edge / Firefox / Safari 16+）或 DSH 官方桌面客户端。

```sh
# 方式一：从 npm 安装（推荐；按实际环境替换 web 等 profile 名称）
dsh plugin --profile web add dsh-voice-mode

# 未全局安装 dsh CLI 时等价写法：
npx -y @deepseek-ai/dsh plugin --profile web add dsh-voice-mode

# 方式二：源码构建安装（使用 Node.js 22.18+ 的 22.x 版本与 pnpm 11）
git clone https://github.com/qishuilalala/dsh-voice-mode.git
cd dsh-voice-mode/plugin/dsh-voice-mode
pnpm install --frozen-lockfile
pnpm run build
dsh plugin --profile web add .
```

安装或升级插件后需重启一次 DSH 宿主。旧配置里的 Zipformer 会迁移到 1.7B，已选的 Qwen 型号和二次识别偏好会保留。

**在 Apple 芯片 Mac 上使用 Qwen3-ASR**。先在宿主机安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)。在「设置 → 语音模式 → 高级」选择 **Qwen3-ASR 0.6B 8-bit** 或 **1.7B 8-bit**，重新进入语音模式即可切换，无需重启 DeepSeek。首次使用会准备隔离的 Python 环境，权重会下载到 Hugging Face 本地缓存。也可以提前点「准备模型」。下载完成后可离线识别。两个型号共用实时字幕、断句、自动发送和唤醒词设置。

---

## 操作手势与快捷键（Windows / Linux 与 macOS 对照）

| 操作场景 | Windows / Linux | macOS | 行为说明 |
| --- | --- | --- | --- |
| 进入 / 退出语音模式 | `Ctrl+Shift+V` | `⌃ Control + ⇧ Shift + V` | 应用内全局切换（注意 macOS 默认使用 `Control` 而非 `⌘ Command`）；可在设置「快捷键」中点「录制」改键或留空停用 |
| 输入框内快速切换 | `Alt+Enter` | `⌥ Option + Return` | 光标在聊天输入框内时切换语音模式，不插入换行，不占用 `Ctrl/⌘ + Enter` 发送键 |
| 持续聆听（`toggle`，默认） | 直接说话；说话中按住 `Ctrl` 立即发 | 直接说话；说话中按住 `⌃ Control` 立即发 | 断句静音默认 500ms，定稿后等待 20ms 自动发送；说话时按住 `Ctrl` / `⌃ Control` ≥250ms 松开可立即发送 |
| 按住说话（`hold`）指针/触屏 | 按住麦克风按钮说话，松开发送 | 按住麦克风按钮说话，松开发送 | 未进入语音模式时**直接按住麦克风按钮即可开录**，松手发送并在本轮回复结束后自动退出；按住期间上滑或按 `Esc` 取消 |
| 按住说话（`hold`）键盘 | 进入后长按 `Ctrl`（≥220ms） | 进入后长按 `⌃ Control`（≥220ms） | 已进入语音模式时按住 `Ctrl` / `⌃ Control` 持续收音、松开即发；按 `Esc`、切走窗口或组合按其他键自动放弃本段 |
| 说完就关（`once`） | 说完一句自动停麦，播完自动退出 | 说完一句自动停麦，播完自动退出 | 适合单轮提问；朗读期长按麦克风或按 `Ctrl` / `⌃ Control` 打断后会恢复收音并留在语音模式 |
| 打断或停止朗读 | 开口说话 / 按住 `Ctrl` / `Esc` | 开口说话 / 按住 `⌃ Control` / `Esc` | 自动打断下开口即停；手动打断（`manual`）下朗读期按住麦克风或 `Ctrl` / `⌃ Control` 打断；按一次 `Esc` 停播，连按两次 `Esc` 退出 |
| 快捷菜单 | 右键点击麦克风按钮（或菜单键） | 右键 / 双指点按麦克风按钮 | 触屏端点击麦克风旁 `⋯` 按钮（或空闲非按住态长按 450ms），快速切换交互模式、朗读范围、字幕、状态条与自动发送 |

---

## 设置面板与全部配置项

**所有 dsh 版本通用入口：设置（Settings）→ 语音模式（Voice Mode）**。按宿主版本另有次要入口：

- `dsh <= 0.1.5`：设置 → Plugins → 插件配置 → 语音模式
- `dsh >= 0.1.6-alpha`：左侧 **Plugins** → 已安装的 `dsh-voice-mode` → 详情页「语音模式」卡片（`0.1.7+` 起设置保存在 `$DSH_HOME/voice-mode.settings.json`，权限 `0600`；如需恢复默认，请将文件内容改为 `{}` 而不要直接删除文件）

![四分段设置面板（语音输入 / 朗读 / 显示与交互 / 高级）](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/settings-panel.png)

### 完整设置项说明表（37 项）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `ttsEngine` | `edge` | 保存值为 `kokoro`（FP32）、`edge` 或 `openai`。即时生效 |
| `voice` | Edge 小晓 | 朗读音色。Kokoro 有 103 个音色。即时生效 |
| `rate` | `1.1` | 朗读语速倍率（`0.5` 慢速 ～ `2.0` 快速）；**即时生效** |
| `interruptLevel` | `0` | 发声打断灵敏度（服务端 VAD 帧检测 + 回声门控）：`0` 高门槛（3 帧）/ `1` 中（2 帧）/ `2` 低（1 帧） |
| `bargeInMode` | `detect` | 打断方式：`detect` 自动探测原生回声消除（未生效时朗读期自动切为长按打断）/ `auto` 强制开口即打断（耳机推荐）/ `manual` 手动长按麦克风或 `Ctrl` 打断（外放推荐） |
| `echoGateDb` | `6` | 无原生回声消除时的回声门控阈值（`3`–`12` dB）；原生回声消除生效时不参与门控 |
| `silenceMs` | `500` | 判定一句话说完的静音停顿毫秒数（`500`–`30000`） |
| `idleTimeoutMinutes` | `5` | 无活动自动退出语音模式的分钟数（`1`–`120`；朗读与回合运行计为活动，硬上限 2 小时） |
| `modelHost` | 空（官方源） | VAD 和本地 TTS 的下载源覆盖（中国大陆网络可填 `https://hf-mirror.com`）；下次下载即生效 |
| `autoSend` | `true` | 静音到点自动发送（连续多段拼为一条）；关闭后只写入输入框草稿（按住 `Ctrl` 或 `hold` 松手仍发送）；**即时生效** |
| `autoSendDelayMs` | `20` | 定稿后自动发送前额外等待的毫秒数（`0`–`5000`，`0` 跳过这段等待）；与断句静音阈值独立，**下次进入语音模式生效** |
| `autoResume` | `false` | 切换回上次语音会话时自动恢复进入语音模式（默认关） |
| `mode` | `toggle` | 交互模式：`toggle` 持续聆听 / `hold` 按住说话、松开发送 / `once` 说完一句、回复播完自动退出；**即时生效** |
| `readAloud` | `tool` | 朗读范围：`tool` 在语音会话中由模型调用 `speak` / `voice` 自动朗读语音模式下的回复 / `always` 自动朗读当前可见会话的所有回复 / `off` 不朗读；**即时生效** |
| `showStatusBar` | `true` | 输入框上方的语音状态条开关；关闭后状态收拢到麦克风按钮旁；**即时生效** |
| `showCaptions` | `true` | 朗读期间右下角实时字幕浮层开关；**即时生效** |
| `shortcut` | `Ctrl+Shift+V` | 进入 / 退出语音模式的全局快捷键（修饰键 + 字母/数字/Enter/Space/Tab，支持面板「录制」，留空停用）；**即时生效** |
| `composerShortcut` | `Alt+Enter` | 光标在聊天输入框内时的切换快捷键（macOS 为 `Option+Return`，不插入换行，留空停用）；**即时生效** |
| `wakeWord` | 空（关） | 待机唤醒词（如「你好小D」，建议 3–4 字）：仅在 `toggle` 模式空闲待机时生效，可与指令连说并自动剥离词头，每句断句或打断后回到待机 |
| `toolBeep` | `false` | 模型调用工具时是否播放轻提示音（默认关） |
| `spokenFormat` | `true` | 仅为当前活跃语音会话注入「口语化短句、不输出 Markdown 排版符号」提示词；**即时生效** |
| `asrModel` | `qwen3-asr-1.7b` | 可切换至 `qwen3-asr`（0.6B），重新进入语音模式生效 |
| `retranscribe` | `false` | 用当前 Qwen 型号在句末重新识别整段音频。失败或结果为空时保留流式定稿 |
| `openaiPreset` | 空（手动） | 在线 TTS 预设：`siliconflow-cosyvoice2` / `siliconflow-fish` / `openrouter-openai` / `openai-official` / `groq-playai` / `selfhosted-kokoro` / `selfhosted-vllm`（或 `custom` 自定义）；**即时生效** |
| `openaiBaseUrl` | 空（跟随预设/配置） | 在线 TTS 接口地址覆盖（优先级：设置面板 > 内置预设 > 宿主配置文件）；**即时生效** |
| `openaiModel` | 空（跟随预设/配置） | 在线 TTS 模型名覆盖（优先级同上）；**即时生效** |
| `openaiApiKey` | 空（回落配置） | 在线 TTS 全局备用密钥（仅以 `0600` 权限存宿主侧，接口永不回传明文）；**即时生效** |
| `openaiApiKeys` | `{}` | 按预设 ID 独立保存的在线 TTS 密钥表（优先级高于全局密钥，切换预设自动切换对应密钥，接口仅返回布尔状态）；**即时生效** |
| `mimoApiKey` | 空 | 旧版配置兼容字段。保留在本机，升级后不参与朗读 |
| `asrReplacements` | `[]` | 识别后替换词表 `[{from:[听错写法], to:目标写法}]`（上限 200 条 / 12KB，中间结果与定稿均改写，面板显示命中计数）；**即时生效** |
| `captionFontSize` | `0` | 字幕字号档位：`0`=12px / `1`=14px / `2`=18px / `3`=24px |
| `captionMaxWidth` | `1` | 字幕最大宽度档位：`0`=50vw / `1`=70vw / `2`=90vw |
| `backchannelYield` | `true` | 短应答让位：朗读期用户插话「嗯 / 对」自动暂停让位，继续说长句则升级为硬打断 |
| `yieldMs` | `1500` | 短应答让位等待窗口毫秒数（`500`–`3000`），窗口结束未继续说话则恢复朗读 |
| `bargeInSalvage` | `true` | 打断语音抢救：确认打断时将语音起点前 250ms 起的预录音频并入新识别段，防止起音被吞 |
| `llmCorrect` | `false` | 发送前大模型轻量纠错（复用宿主已配置模型修正同音错字与标点，失败或超时自动回退原文） |

自动发送会确认同一段音频里检测到了人声。未通过检测的转写不会进入自动发送的草稿。关闭自动发送时可以编辑草稿后手动提交，按住说话也支持显式发送。

**生效时机分四档**：① 即时生效（快捷键、交互模式、朗读范围、自动发送、字幕与状态条开关、朗读引擎/预设/密钥/音色/语速、纠错词表、口语化提示词、模型镜像）② 下次识别生效（二次识别）③ 下一段话生效（静音停顿阈值）④ 下次进入语音模式生效（语音识别模型、其余声学门控、唤醒词、字幕尺寸与空闲超时）。未立即生效的修改会在面板顶部提示其**当前生效值**。

### 本地音色与常用 Edge 音色

> **官方桌面端（Electron）说明**：本地 Kokoro 使用独立 Node.js（`>=18`）运行。插件会依次检查 `DSHVM_NODE` 指定的路径、DeepSeek 用户目录中的 `runtimes/node/bin/node` 和系统 `PATH`。

- **本地 VITS（纯中文，5 说话人）**：`suyingxue`（素映雪·女）、`gunian`（顾念·男）、`fushiyu`（傅斯遇·女）、`bingjiao`（冰娇·男）、`bazong`（霸总·男）
- **本地 Kokoro（中英混读，103 音色）**：置顶常用男声 `62`（深沉）、`68`（浑厚）、`75`（清亮）、`76`（磁性）；常用中文女声 `48`（小北）、`49`（小妮）、`50`（小小）、`51`（小艺）
- **常用 Edge 音色**（可在包目录运行 `node scripts/list-voices.mjs` 查看全部 322 个音色）：

| Edge ShortName | 说明 |
| --- | --- |
| `zh-CN-XiaoxiaoNeural` | 晓晓 · 普通话女声（默认） |
| `zh-CN-XiaoyiNeural` | 晓伊 · 普通话女声 |
| `zh-CN-YunxiNeural` | 云希 · 普通话男声 |
| `zh-CN-YunjianNeural` | 云健 · 普通话男声 |
| `zh-CN-YunyangNeural` | 云扬 · 普通话男声 |
| `zh-CN-liaoning-XiaobeiNeural` | 小北 · 东北话女声 |
| `zh-HK-HiuMaanNeural` | 晓曼 · 粤语女声 |
| `zh-TW-HsiaoYuNeural` | 小雨 · 台湾国语女声 |
| `en-US-AriaNeural` | Aria · 英语女声 |

---

## 进阶配置文件示例（`settings.yaml` / `cordis.patch.yml`）

除图形设置面板外，也可在宿主配置文件中为插件播种初始默认值（运行时以设置面板保存值为最高优先级，`enabled`、`cacheDir`、`allowLan` 等宿主级开关仅由配置文件控制）：

### OpenAI 兼容在线 TTS（`ttsEngine: openai`）

可在设置面板直接选择 7 家内置预设并填写各预设独立密钥，也可在宿主配置中接入自建 [vLLM-Omni](https://github.com/vllm-project/vllm-omni)、[Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI) 或 [OpenRouter](https://openrouter.ai/docs/guides/overview/multimodal/tts) 等兼容 `POST /v1/audio/speech` 的服务端：

```yaml
- id: voice-mode
  name: dsh-voice-mode
  config:
    enabled: true
    ttsEngine: openai
    voice: vivian
    openaiTts:
      baseUrl: http://127.0.0.1:8091/v1
      apiKey: ''
      apiKeys:
        siliconflow-cosyvoice2: ''
        openrouter-openai: ''
        openai-official: ''
      model: Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice
      voice: vivian
      responseFormat: mp3
      timeoutMs: 8000
      fallback: kokoro
      fallbackVoice: zf_xiaobei
      instructions: ''
```

### 本地朗读模型

在「设置 → 语音模式 → 朗读」选择「本地模型」即可使用 **Kokoro FP32**。下载模型后可离线使用。选择音色后点「测试朗读」试听。切换即时生效。升级时，旧 VITS、Kokoro INT8 或 MiMo 设置会迁移到 Kokoro FP32。曾选用 MOSS-TTS-Nano 的设置会切换到 Edge 小晓。

## 数据流架构与宿主路由

![dsh-voice-mode 数据流架构](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/architecture.svg)

- **单活会话隔离**：同一时刻仅 `activeVoiceSession` 指向的会话开启语音拦截与朗读，其余会话完全零开销直通。
- **无损流观察**：宿主通过 `llm/stream` 旁路观察最终文本增量并按句切分合成，不阻塞聊天流渲染，自动过滤推理思考块与代码块。
- **纪元（Epoch）打断**：每次打断立即递增队列纪元并终止在途合成，过时音频帧全部丢弃，不会出现残留尾音。

| 宿主 HTTP 路由 | 用途说明 |
| --- | --- |
| `GET /voice-mode` | 健康检查，返回 `{ok, name, enabled, active}` |
| `GET /voice-mode/stream` | SSE 事件流（下行音频分块帧、会话状态同步、模型下载进度与错误码通知） |
| `POST /voice-mode/toggle` | 进入或退出语音模式（校验会话存在性与单活所有权） |
| `POST /voice-mode/asr` | 上传 `16kHz` 单声道 `Float32` 增量 PCM 音频，返回流式识别、定稿或打断检测结果 |
| `POST /voice-mode/cancel` | 作废当前会话朗读队列并按需取消运行中回合 |
| `POST /voice-mode/preview` | 独立音色试听合成接口（不影响会话朗读队列） |
| `POST /voice-mode/correct` | 发送前轻量大模型文本纠错接口（失败或超时自动回退原文） |
| `GET /voice-mode/config` | 客户端启动运行参数快照 |
| `GET /voice-mode/voices` | 获取当前可用音色目录 |

---

## 权限、隐私与安全边界

| 能力类别 | 插件实际行为 | 数据去向 |
| --- | --- | --- |
| **network** | `edge` 将待朗读文本发往微软在线朗读服务；`openai` 将待朗读文本发往所选预设或配置的远程接口；本地 `kokoro` 在下载固定版本的权重后完全离线合成；宿主默认仅在本地回环地址监听 `/voice-mode/*` | 麦克风音频仅发往所连接的 DSH 宿主做本地识别，不上传第三方云 ASR；对话文本遵循宿主自身大模型配置 |
| **fs-read / fs-write** | 读写模型缓存目录（macOS/Linux `~/.cache/dsh-voice-mode/models/`，Windows `%LOCALAPPDATA%\dsh-voice-mode\models\`）与宿主侧 `0600` 权限设置文件 `$DSH_HOME/voice-mode.settings.json`；**不读写用户工作区文件** | 本机 |
| **shell（子进程）** | 本地 TTS 通过固定子进程运行；桌面端 Electron 下为 Kokoro 探测本机 Node.js 可执行文件；**不拼接外部命令、不执行用户输入** | 本机 |
| **env** | 读取 `DSH_HOME`、`LOCALAPPDATA`、`PATH` 与可选 `DSHVM_NODE` 等目录定位环境变量 | 本机 |

- 进入语音模式后，输入框上方状态条的「复制诊断」会复制构建哈希、运行状态、部分设置与可用的阶段耗时。若状态条已隐藏，可在「设置 → 语音模式 → 显示与交互」打开。插件没有遥测上报，诊断快照不含音频或转写。
- 远程 TTS 密钥只存宿主侧，读取接口仅返回布尔状态；内联第三方依赖版本与许可证清单见 [THIRD_PARTY_NOTICES.md](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/THIRD_PARTY_NOTICES.md)，安全披露政策见 [SECURITY.md](https://github.com/qishuilalala/dsh-voice-mode/blob/main/SECURITY.md)。
- 本地语音模型由各自上游作者授权（源自 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 生态），本插件的 MIT 许可证不覆盖外部模型权重；商用前请核对所选模型的上游许可证。

---

## 常见问题排查

| 现象 | 排查与处理方式 |
| --- | --- |
| 点击麦克风提示权限被拒 | 在浏览器地址栏权限图标（iOS Safari 为系统设置 → Safari → 麦克风）允许麦克风；非本机访问必须使用 `HTTPS` 或 `localhost` 安全上下文 |
| 模型下载缓慢或中断 | Qwen3-ASR 请在「高级」点击「准备模型」重试。VAD 和本地朗读模型可在「高级 → 模型镜像」设置镜像后重试 |
| 按住说话不知道按哪个键 | 未开语音模式可直接**长按界面麦克风按钮**说话；用键盘时先进入语音模式，再长按 **`Ctrl`（macOS 为左下角 `⌃ Control`，非 `⌘ Command`）** ≥0.22 秒，待状态条显示「正在收音，松开发送」后说话 |
| 默认 Edge 朗读无声或连续报错 | Edge 依赖微软在线服务；网络受限或服务波动时可在「设置 → 语音模式 → 朗读」一键切换为本地离线的 `kokoro` 或已配密钥的在线预设（注：`0.7.23` 及更早历史版本因上游握手变更已失效，请升级至最新版） |
| 桌面端选本地 Kokoro 提示需安装 Node.js | 在系统安装 Node.js `>=18`（或设置环境变量 `DSHVM_NODE` 指向 `node` 可执行文件）后重启桌面端，或改用免外部运行时的 `edge` |
| 外放扬声器回声导致误打断 | 默认 `detect` 会在未检测到原生回声消除时自动改用长按打断；也可将打断方式显式设为 `manual`（朗读期按住麦克风或 `Ctrl` 打断），或将打断灵敏度调为 `0` 高门槛 |
| 开启唤醒词后没反应 | 确认交互模式为 `toggle`（`hold` 模式下唤醒词不启用）；每次说完一句或打断后会自动回到待机态，可查看状态条实时转写确认识别字词（建议设置 3–4 字唤醒词） |

---

## 开发与许可证

本地开发使用 Node.js 22.18+ 的 22.x 版本和 pnpm 11，完整步骤见[贡献指南](https://github.com/qishuilalala/dsh-voice-mode/blob/main/CONTRIBUTING.md#本地开发)。

```sh
cd plugin/dsh-voice-mode
pnpm install --frozen-lockfile
pnpm run check:lib-drift  # 在 build 覆盖 lib 前校验已提交的产物
pnpm run build            # 生成 lib/index.js、lib/index.d.ts、lib/client.js 及 worker 产物
pnpm run typecheck        # 宿主与客户端双端 TypeScript 类型检查
pnpm test                 # 运行全部单元测试、结构守卫与文档一致性门禁
```

本项目基于 [MIT 许可证](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/LICENSE) 开源；早期基础实现部分派生自 [haoku123/dsh-voice](https://github.com/haoku123/dsh-voice)（MIT）。
