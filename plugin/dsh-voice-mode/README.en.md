# dsh-voice-mode

[![npm version](https://img.shields.io/npm/v/dsh-voice-mode?style=flat-square&color=cb3837)](https://www.npmjs.com/package/dsh-voice-mode)
[![npm downloads](https://img.shields.io/npm/dm/dsh-voice-mode?style=flat-square&color=blue)](https://www.npmjs.com/package/dsh-voice-mode)
[![Plugin Security Scan](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/hol-scanner.yml/badge.svg?branch=main)](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/hol-scanner.yml)
[![CI](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/qishuilalala/dsh-voice-mode/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/github/license/qishuilalala/dsh-voice-mode?style=flat-square)](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/LICENSE)

Full-duplex voice conversation plugin for **DeepSeek Harness (DSH)** across Web and official Desktop: local host-side streaming speech recognition (ASR / STT) into an editable draft, model-invoked speech via the `speak` tool with live captions, and voice or keyboard barge-in. Regular response text stays in the chat. No extra speech-service API key is required on the default path; the host LLM uses its own configured model and billing.

[简体中文](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/README.md) · **English** · [Changelog](https://github.com/qishuilalala/dsh-voice-mode/blob/main/CHANGELOG.md) · [Compatibility Contract](https://github.com/qishuilalala/dsh-voice-mode/blob/main/docs/compat-contract.md)

![dsh-voice-mode full-duplex voice conversation](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/assets/hero-banner.png)

---

## Key Capabilities

- **Local speech recognition (ASR / STT)**. Choose Qwen3-ASR 1.7B 8-bit (default) or 0.6B 8-bit. Both stream text into the editable draft as you speak. The default silence threshold is 500 ms and the default auto-send delay is 20 ms.
- **Three interaction modes**: **Continuous listening (`toggle`)**, **Push-to-talk (`hold`, via pointer/touch on the mic button or holding `Ctrl` / macOS `⌃ Control`)**, and **One-shot (`once`)** — switchable live from Settings, right-click menu, or touch `⋯` menu.
- **Desktop voice in the background**: once continuous listening is active, switching apps still allows you to speak, interrupt playback, and submit voice instructions. Leaving voice mode or reaching the idle timeout stops microphone capture.
- **End voice mode by speaking**: say “End the voice conversation” to stop microphone capture and playback. The chat remains available for typing and receiving job results.
- **Microphone mute**: select “Mute microphone” beside the voice button to suspend capture while you type or listen to spoken replies. Select “Unmute” to speak again.
- **Three read-aloud engine options**. Local Models (Kokoro FP32), Edge Cloud (Xiaoxiao by default), and OpenAI Compatible (built-in presets and custom endpoints).
- **Live caption overlay & compact button UI**: bottom-right caption overlay with 4 font-size tiers, 3 width tiers, mobile safe-area inset handling, and recent 8-sentence history; turning off both the status bar and captions folds all voice indicators, timers, and error badges onto the single mic button.
- **True barge-in & backchannel yielding**: speaking during playback cancels queued audio and keeps the agent turn running while salvaging the 250 ms pre-onset speech buffer so initial syllables are not swallowed; short backchannels (`right`, `嗯`, `对`) pause playback for 1.5 s instead of aborting the reply; loudspeaker setups without native echo cancellation automatically degrade to hold-to-interrupt.
- **Editable post-ASR replacements & wake word**: maintain custom post-recognition replacement rules with hit counters right inside the Settings panel, with optional pre-send LLM typo correction and standby wake-word activation.

![Real recording: streaming transcription → pause auto-send → sentence read-aloud with live captions](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/demo-voice-flow.gif)

![Compact UI: all voice states folded into the mic button](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/demo-compact-ui.gif)

---

## Installation & Quick Start

**Requirements**: DeepSeek Harness `>=0.1.1-rc.2 <0.3.0-0` (verified across client injection anchors, dual host/client typechecks, and isolated runtime smoke tests from `0.1.1-rc.2` through `0.2.3-alpha.2`), Node.js `>=18.0.0`, and a modern browser supporting `getUserMedia` + Web Audio (Chrome / Edge / Firefox / Safari 16+) or the official DSH Desktop app.

```sh
# Option 1: Install from npm (recommended; replace "web" with your target profile if needed)
dsh plugin --profile web add dsh-voice-mode

# Equivalent via npx when the dsh CLI is not installed globally:
npx -y @deepseek-ai/dsh plugin --profile web add dsh-voice-mode

# Option 2: Build and install from source (Node.js 22.18+ on the 22.x line and pnpm 11)
git clone https://github.com/qishuilalala/dsh-voice-mode.git
cd dsh-voice-mode/plugin/dsh-voice-mode
pnpm install --frozen-lockfile
pnpm run build
dsh plugin --profile web add .
```

Restart the DSH host once after installing or updating the bundle. Previous Zipformer settings migrate to 1.7B. Existing Qwen selections and second-pass preferences are preserved.

**Qwen3-ASR on Apple Silicon**. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) on the host Mac. Under **Settings → Voice Mode → Advanced**, choose **Qwen3-ASR 0.6B 8-bit** or **1.7B 8-bit** and re-enter voice mode. DeepSeek can stay open. The first use prepares an isolated Python environment and downloads the chosen weights to the local Hugging Face cache. Use **Prepare model** to download ahead of time. Both models work offline after download and share the existing captions, endpointing, auto-send, and wake word settings.

---

## Gestures & Shortcuts (Windows / Linux vs macOS)

| Action | Windows / Linux | macOS | Behaviour |
| --- | --- | --- | --- |
| Enter / exit voice mode | `Ctrl+Shift+V` | `⌃ Control + ⇧ Shift + V` | App-wide toggle (uses `Control` on macOS by default, not `⌘ Command`; customizable or clearable in Settings → Shortcuts) |
| Toggle from composer | `Alt+Enter` | `⌥ Option + Return` | Toggles voice mode while focused in the chat composer without inserting a newline; leaves `Ctrl/⌘ + Enter` intact for sending |
| Continuous listening (`toggle`) | Speak directly; hold `Ctrl` to send now | Speak directly; hold `⌃ Control` to send now | Uses a 500 ms silence threshold and auto-sends 20 ms after finalization by default; hold `Ctrl` / `⌃ Control` ≥250 ms while speaking to send immediately on release |
| Push-to-talk (`hold`) — pointer/touch | Hold the mic button, release to send | Hold the mic button, release to send | From idle, **hold the mic button directly to start recording**, release to send, and voice mode auto-exits once the reply finishes; swipe up or press `Esc` to cancel |
| Push-to-talk (`hold`) — keyboard | Hold `Ctrl` (≥220 ms) | Hold `⌃ Control` (≥220 ms) | While voice mode is active, hold `Ctrl` / `⌃ Control` to record continuously and release to send; `Esc`, window blur, or pressing another key combo cancels the segment |
| One-shot (`once`) | Speak one turn; auto-exits after reply | Speak one turn; auto-exits after reply | Turns off the mic after sending and exits once read-aloud finishes; holding mic or `Ctrl` / `⌃ Control` during playback interrupts and resumes listening |
| Interrupt / stop reading | Speak / hold `Ctrl` / `Esc` | Speak / hold `⌃ Control` / `Esc` | Under `auto`, speaking interrupts immediately; under `manual` (or `detect` without native AEC), hold mic or `Ctrl` / `⌃ Control` during playback; `Esc` stops reading, double-`Esc` exits |
| Quick settings menu | Right-click mic button (or Menu key) | Right-click / two-finger click mic | On touch devices, tap `⋯` next to the mic (or 450 ms idle long-press outside `hold` mode) to switch modes, read-aloud scope, captions, status bar, and auto-send |

---

## Settings Panel & Full 36-Key Reference

**Universal entry on every DSH version: Settings → Voice Mode**. Secondary entry points by host version:

- `dsh <= 0.1.5`: Settings → Plugins → Plugin config → Voice Mode
- `dsh >= 0.1.6-alpha`: Left sidebar **Plugins** → installed `dsh-voice-mode` → "Voice Mode" card on its detail page (on `0.1.7+`, values persist in `$DSH_HOME/voice-mode.settings.json` with `0600` permissions; to reset to defaults, replace its content with `{}` rather than deleting the file)

![Redesigned 4-tab Settings Panel](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/settings-panel.png)

### Settings Reference (37 Keys)

| Key | Default | Description |
| --- | --- | --- |
| `ttsEngine` | `edge` | Stored values are `kokoro` (FP32), `edge`, and `openai`. Applies live |
| `voice` | Edge Xiaoxiao | Voice selected for the active engine. Kokoro has 103 voices. Applies live |
| `rate` | `1.1` | Playback speed multiplier (`0.5` slow – `2.0` fast); **applies live** |
| `interruptLevel` | `0` | Barge-in sensitivity (host VAD frame count + echo gate): `0` high threshold (3 frames) / `1` medium (2 frames) / `2` low (1 frame) |
| `bargeInMode` | `detect` | Barge-in mode: `detect` probes native browser echo cancellation (falls back to hold-to-interrupt during playback when inactive) / `auto` speak-to-interrupt (headphones) / `manual` hold mic or `Ctrl` to interrupt (loudspeakers) |
| `echoGateDb` | `6` | Fallback echo-gate threshold (`3`–`12` dB) used only when native AEC is unavailable |
| `silenceMs` | `500` | Silence duration in milliseconds (`500`–`30000`) that ends a spoken sentence |
| `idleTimeoutMinutes` | `5` | Minutes of inactivity before auto-exiting voice mode (`1`–`120`; playback and running turns renew activity, capped at 2 hours) |
| `modelHost` | empty (official) | Download mirror for VAD and local TTS (e.g. `https://hf-mirror.com` for mainland China); applies on the next download attempt |
| `autoSend` | `true` | Auto-send after silence (consecutive segments join into one message); when off, transcripts stay in the draft (holding `Ctrl` or releasing in `hold` still sends); **applies live** |
| `autoSendDelayMs` | `20` | Extra delay after transcript finalization before auto-send, in milliseconds (`0`–`5000`; `0` skips this wait). Independent of the silence threshold. **Applies the next time voice mode is entered.** |
| `autoResume` | `false` | Automatically re-enter voice mode when switching back to your last active voice session (off by default) |
| `mode` | `toggle` | Interaction mode: `toggle` continuous listening / `hold` push-to-talk / `once` single turn then auto-exit; **applies live** |
| `readAloud` | `tool` | Read-aloud scope: `tool` the model calls `speak` in an active voice session / `voice` automatically read voice-mode replies / `always` automatically read all visible-session replies / `off` never; **applies live** |
| `showStatusBar` | `true` | Show the voice status bar above the composer; when off, indicators fold onto the mic button; **applies live** |
| `showCaptions` | `true` | Show the floating live caption overlay during playback; **applies live** |
| `shortcut` | `Ctrl+Shift+V` | App-wide shortcut to enter/exit voice mode (modifier + letter/digit/Enter/Space/Tab; supports live recording in Settings, empty = disabled); **applies live** |
| `composerShortcut` | `Alt+Enter` | Shortcut to toggle voice mode while focused in the composer (`Option+Return` on macOS, no newline inserted, empty = disabled); **applies live** |
| `wakeWord` | empty (off) | Standby wake word (e.g. `你好小D`, 3–4 chars recommended): active in `toggle` standby only, can be spoken continuously with the command (prefix stripped), resets to standby after each utterance or barge-in |
| `toolBeep` | `false` | Play a short subtle beep when the agent invokes a tool (off by default) |
| `spokenFormat` | `true` | Inject a spoken-style prompt ("short natural sentences, no Markdown formatting") into active voice-mode replies only; **applies live** |
| `asrModel` | `qwen3-asr-1.7b` | Select `qwen3-asr` for the 0.6B model. Applies on the next voice-mode entry |
| `retranscribe` | `false` | Run a second pass over the complete utterance with the selected Qwen checkpoint. An empty or failed second pass falls back to the streaming result |
| `openaiPreset` | empty (manual) | Built-in online TTS preset: `siliconflow-cosyvoice2` / `siliconflow-fish` / `openrouter-openai` / `openai-official` / `groq-playai` / `selfhosted-kokoro` / `selfhosted-vllm` (or `custom`); **applies live** |
| `openaiBaseUrl` | empty (preset/config) | Online TTS base URL override (priority: settings panel > preset > bundle config); **applies live** |
| `openaiModel` | empty (preset/config) | Online TTS model override (same priority as `openaiBaseUrl`); **applies live** |
| `openaiApiKey` | empty (config fallback) | Global fallback API key for OpenAI-compatible TTS (`0600` host-only storage, never returned to the browser); **applies live** |
| `openaiApiKeys` | `{}` | Per-preset API key map (`{presetId: key}` stored host-side; switching presets automatically switches keys without 401 mismatches; API exposes booleans only); **applies live** |
| `mimoApiKey` | empty | Legacy compatibility field. Kept locally during upgrades and unused for synthesis |
| `asrReplacements` | `[]` | Post-ASR replacement rules `[{from:[misheard], to:target}]` (up to 200 rules / 12 KB, rewrites partials and finals with hit counters); **applies live** |
| `captionFontSize` | `0` | Caption font-size tier: `0`=12px / `1`=14px / `2`=18px / `3`=24px |
| `captionMaxWidth` | `1` | Caption max-width tier: `0`=50vw / `1`=70vw / `2`=90vw |
| `backchannelYield` | `true` | Backchannel yielding: short acknowledgements during playback pause TTS briefly instead of triggering a hard barge-in |
| `yieldMs` | `1500` | Backchannel yield window in milliseconds (`500`–`3000`) before playback resumes automatically |
| `bargeInSalvage` | `true` | Barge-in speech salvage: merges 250 ms pre-onset audio from the playback ring buffer into the new ASR segment so initial words are preserved |
| `llmCorrect` | `false` | Optional pre-send LLM pass to fix homophones/typos/punctuation using the host's configured model (falls back to raw transcript on error or timeout) |

Auto-send requires the voice activity detector to confirm speech in the same segment. Unconfirmed transcripts stay out of the auto-send draft. With auto-send off, you can edit and submit the draft yourself. Push-to-talk also supports explicit submission.

**Four effect-timing tiers**: ① **Immediate** (shortcuts, interaction mode, read-aloud scope, auto-send, caption/status-bar toggles, TTS engine/preset/keys/voice/rate, replacement rules, spoken-format prompt, model mirror) ② **Next recognition** (second-pass recognition) ③ **Next utterance** (silence threshold) ④ **Next voice-mode entry** (recognition model, barge-in sensitivity/mode, echo gate, wake word, caption dimensions, idle timeout). Pending changes display a banner at the top of the settings card showing their **current effective values**.

### Local Voices & Common Edge Voices

> **Official Desktop (Electron) note**: local Kokoro runs in a standalone Node.js process (`>=18`). The plugin checks `DSHVM_NODE`, `runtimes/node/bin/node` under the DeepSeek user directory, then system `PATH`.

- **Local VITS (Chinese, 5 speakers)**: `suyingxue`, `gunian`, `fushiyu`, `bingjiao`, `bazong`
- **Local Kokoro (zh+en bilingual, 103 voices)**: pinned male voices `62`, `68`, `75`, `76`; common Mandarin female voices `48` (`zf_xiaobei`), `49` (`zf_xiaoni`), `50` (`zf_xiaoxiao`), `51` (`zf_xiaoyi`)
- **Common Edge ShortNames** (run `node scripts/list-voices.mjs` in the package directory to list all 322 voices):

| Edge ShortName | Description |
| --- | --- |
| `zh-CN-XiaoxiaoNeural` | Xiaoxiao · Mandarin Female (default) |
| `zh-CN-XiaoyiNeural` | Xiaoyi · Mandarin Female |
| `zh-CN-YunxiNeural` | Yunxi · Mandarin Male |
| `zh-CN-YunjianNeural` | Yunjian · Mandarin Male |
| `zh-CN-YunyangNeural` | Yunyang · Mandarin Male |
| `zh-CN-liaoning-XiaobeiNeural` | Xiaobei · Northeastern Mandarin Female |
| `zh-HK-HiuMaanNeural` | HiuMaan · Cantonese Female |
| `zh-TW-HsiaoYuNeural` | HsiaoYu · Taiwanese Mandarin Female |
| `en-US-AriaNeural` | Aria · English Female |
| `en-US-GuyNeural` | Guy · English Male |

---

## Advanced YAML Configuration (`settings.yaml` / `cordis.patch.yml`)

In addition to configuring everything in the GUI Settings panel, you can seed defaults in your host configuration (`enabled`, `cacheDir`, and `allowLan` are host-config-only; runtime settings prioritize the GUI Settings file):

### OpenAI-Compatible TTS (`ttsEngine: openai`)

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

### Local read-aloud models

Under Settings → Voice Mode → Read Aloud, select Local Models to use **Kokoro FP32**. It works offline after the model files are downloaded. Choose a voice and select Test Read Aloud to hear a sample. Switching applies immediately. Upgrades migrate VITS, Kokoro INT8, and MiMo selections to Kokoro FP32. A previous MOSS-TTS-Nano selection switches to Edge Xiaoxiao.

## Architecture & Host HTTP Routes

![dsh-voice-mode architecture diagram](https://raw.githubusercontent.com/qishuilalala/dsh-voice-mode/HEAD/plugin/dsh-voice-mode/assets/architecture.svg)

- **Single-active session isolation**: only the session referenced by `activeVoiceSession` engages ASR/TTS; all other sessions pass through `llm/stream` with zero overhead.
- **Lossless stream tap**: observes final answer `text-delta` chunks without blocking chat rendering, skipping reasoning blocks, tool calls, and fenced code blocks.
- **Epoch invalidation**: every barge-in increments the per-session queue epoch and aborts in-flight synthesis so stale audio frames never play.

| Host HTTP Route | Description |
| --- | --- |
| `GET /voice-mode` | Health check returning `{ok, name, enabled, active}` |
| `GET /voice-mode/stream` | SSE stream for audio chunks, session mode sync, model download progress, and error codes |
| `POST /voice-mode/toggle` | Enter or exit voice mode (validates session existence and tab ownership) |
| `POST /voice-mode/asr` | Accepts `16kHz` mono `Float32` PCM deltas and returns streaming transcripts, finals, or VAD speech flags |
| `POST /voice-mode/cancel` | Invalidates the TTS queue and optionally cancels the running agent turn |
| `POST /voice-mode/preview` | Isolated one-shot voice synthesis preview |
| `POST /voice-mode/correct` | Pre-send LLM transcript correction (falls back to original text on failure/timeout) |
| `GET /voice-mode/config` | Client bootstrap configuration snapshot |
| `GET /voice-mode/voices` | Available voice catalog |

---

## Permissions, Privacy & Security

| Capability | Plugin Behaviour | Data Destination |
| --- | --- | --- |
| **network** | `edge` sends spoken reply text to Microsoft's Read Aloud service; `openai` send spoken text to your selected preset or custom endpoint; local `kokoro` synthesizes completely offline after downloading the pinned model revision; `/voice-mode/*` binds to host loopback by default | Microphone audio goes only to your connected DSH host for local ASR (no cloud ASR). Chat prompts follow your host LLM setup |
| **fs-read / fs-write** | Reads/writes the model cache (`~/.cache/dsh-voice-mode/models/` on macOS/Linux, `%LOCALAPPDATA%\dsh-voice-mode\models\` on Windows) and `$DSH_HOME/voice-mode.settings.json` (`0600`); **never accesses workspace files** | Local machine |
| **shell (child process)** | Runs local TTS in dedicated worker processes; under Electron desktop, probes system Node.js for Kokoro; **never interpolates shell strings or user input** | Local machine |
| **env** | Reads path/runtime environment variables (`DSH_HOME`, `LOCALAPPDATA`, `PATH`, optional `DSHVM_NODE`) | Local machine |

- In Voice Mode, select **Copy diagnostics** in the status bar above the chat input. To show the bar, use **Settings → Voice Mode → Display & interaction**. The snapshot includes a build hash, runtime state, selected settings, and any available stage timings. It contains no audio or transcript text. The plugin sends no telemetry.
- API keys are stored host-only (`0600`) and never returned to browsers; third-party notices for bundled code are listed in [THIRD_PARTY_NOTICES.md](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/THIRD_PARTY_NOTICES.md), and vulnerability reporting is documented in [SECURITY.md](https://github.com/qishuilalala/dsh-voice-mode/blob/main/SECURITY.md).
- Downloaded speech models from the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) ecosystem remain under their upstream model licenses (not covered by this package's MIT license).

---

## Troubleshooting

| Symptom | Resolution |
| --- | --- |
| Clicking mic shows permission denied | Allow microphone access in the browser address bar (or iOS Settings → Safari → Microphone); non-loopback origins require `HTTPS` |
| Model download is slow or stalls | For Qwen3-ASR, click **Prepare model** to retry. For VAD and local TTS, you can set a download mirror under **Advanced** before retrying |
| Unsure how to trigger push-to-talk | From idle, **hold the mic button directly**; for keyboard push-to-talk, enter voice mode first and hold **`Ctrl` (bottom-left `⌃ Control` on macOS, not `⌘ Command`)** for ≥220 ms until the status bar shows recording |
| Default Edge TTS has no audio | Edge relies on Microsoft's online service; switch to offline local `kokoro` or a configured online preset in Settings → Read-aloud (`0.7.23` and earlier are deprecated due to an upstream handshake change — upgrade to latest) |
| Desktop Kokoro asks for Node.js | Install Node.js `>=18` on system `PATH` (or set `DSHVM_NODE`) and restart the desktop app, or switch to `edge` |
| Loudspeaker echo interrupts playback | Default `detect` switches to hold-to-interrupt when native AEC is absent; you can also set `bargeInMode` to `manual` or `interruptLevel` to `0` |
| Wake word does not trigger | Ensure interaction mode is `toggle` (`hold` disables wake word); after each utterance or barge-in the session returns to standby — check the live standby transcript in the status bar |

---

## Development & License

Use Node.js 22.18+ on the 22.x line and pnpm 11 for local development. See the [contribution guide](https://github.com/qishuilalala/dsh-voice-mode/blob/main/CONTRIBUTING.md#本地开发) for the full workflow.

```sh
cd plugin/dsh-voice-mode
pnpm install --frozen-lockfile
pnpm run check:lib-drift  # check committed bundles before build overwrites lib
pnpm run build            # builds lib/index.js, lib/index.d.ts, lib/client.js, and workers
pnpm run typecheck        # dual host + browser TypeScript checks
pnpm test                 # unit tests, structure guards, and doc-consistency gates
```

Released under the [MIT License](https://github.com/qishuilalala/dsh-voice-mode/blob/main/plugin/dsh-voice-mode/LICENSE), with early foundations derived from [haoku123/dsh-voice](https://github.com/haoku123/dsh-voice) (MIT).
