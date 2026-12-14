# M08A & M08B Preparation Specification

> **Honest Scope Notice**: Both **M08A** (Dynamic Notch) and **M08B** (Early Voice Preview) are implemented in this AI Studio copy strictly as **in-browser previews and architecture/compatibility specifications**. Native Windows desktop integration requires the future **Tauri + Rust** host shell, and production offline voice requires local Whisper / Kokoro-or-Piper runtimes (M17).

---

## 1. M08A — Bloom Dynamic Notch (Tauri + Rust Windows Specification)

### Current Browser Preview (`src/components/DynamicNotchPreview.tsx`)
- GPU-composited (`transform`/`opacity`) collapsed capsule and expanded companion card.
- Live 5-state `BloomMascot` (`idle`, `listening`, `thinking`, `replying`, `error`), quick prompt handoff to Bloom chat, voice preview jump, and open synthetic project task count.
- Explicitly labelled as an in-browser preview (cannot float above OS windows or register OS-wide hotkeys in a browser tab).

### Target Native Windows Architecture (Tauri v2 + Rust)
- **Window Contract**: Borderless, transparent, always-on-top (`set_always_on_top(true)`), skip-taskbar (`set_skip_taskbar(true)`), click-through outside active capsule hit-box (`set_ignore_cursor_events`), top-center multi-monitor aware positioning (`primary_monitor` safe top inset).
- **Global Shortcut**: Configurable OS-wide toggle (`Alt+Space` or `Ctrl+Shift+B`) via `tauri-plugin-global-shortcut` — never blocks fullscreen exclusive DirectX/Vulkan games (auto-pauses hover expansion on fullscreen detection).
- **IPC Bridge**: Narrow typed Rust commands (`notch_toggle`, `notch_set_state`, `notch_submit_prompt`) talking exclusively to local Bloom session — zero raw shell execution before M10 Permission Gateway.
- **Performance Budget (Lenovo LOQ i7-13650HX / RTX 4050 6GB / 24GB RAM)**:
  - Idle RAM overhead: `<= 45 MB` WebView2 + Rust shell (shared runtime).
  - Idle CPU usage: `< 0.5%` (zero polling loops; event-driven wake only).
  - Expand/collapse animation: `60–120 FPS` CSS `transform`/`opacity` only, respecting `prefers-reduced-motion`.
- **Security**: Inherits owner lock state — when Bloom is locked, Dynamic Notch collapses to locked status and displays zero conversations, memories, or notifications.

---

## 2. M08B — Early Voice Preview & Zero-Cost Browser STT/TTS Evaluation

### Current Browser Preview (`src/components/VoiceCallPreview.tsx`)
- Uses **only genuine browser Web Speech APIs** (`SpeechRecognition`/`webkitSpeechRecognition` and `speechSynthesis`) when supported by the host browser.
- Checks real microphone capability/permission (`navigator.mediaDevices`), lets owner choose language (`en-IN`, `hi-IN`, `mr-IN`, `hinglish` mapped to `en-IN`) and natural female browser voice when available, provides Mute/End Call controls, streams real Bloom gateway responses, and displays live transcript.
- Shows an explicit unsupported notice on browsers lacking Web Speech STT/TTS — **zero simulated voice calls and zero paid realtime voice APIs**.

### Zero-Cost Browser Compatibility Matrix
| Browser / Platform | Web Speech STT (`SpeechRecognition`) | Web Speech TTS (`speechSynthesis`) | Multilingual (`en-IN`/`hi-IN`/`mr-IN`) | Notes |
|---|---|---|---|---|
| Windows Chrome / Edge | Supported (browser cloud STT) | Supported (Edge Neural / Windows voices) | Strong `en-IN` & `hi-IN`; `mr-IN` varies by OS voice pack | Best zero-cost preview experience; Edge provides natural neural female voices |
| Android Chrome | Supported | Supported (Google TTS voices) | Strong `en-IN`, `hi-IN`, `mr-IN` | Requires user gesture to start audio playback |
| iPhone Safari / iOS PWA | Partial / intermittent (`webkitSpeechRecognition` gated by Siri/Dictation) | Supported (Apple Siri/Samantha/Lekha voices) | `en-IN` & `hi-IN` good; `mr-IN` limited | Continuous mic sessions pause on screen lock |
| Firefox Desktop | Not supported by default | Supported | Depends on OS speech engine | Shows honest STT-unavailable notice |

### Privacy & Future M17 Upgrade Path
- **Privacy Notice**: Browser `SpeechRecognition` routes audio through the browser vendor's speech engine (Google/Apple/Microsoft). Sensitive/private chats should stay text-only until M17 local voice is active.
- **M17 Local Zero-Cost Target**: Local `faster-whisper` / `whisper.cpp` STT + local Kokoro/Piper neural TTS with barge-in VAD on Lenovo LOQ RTX 4050 (6GB VRAM) for fully private, low-latency, offline-capable voice.
