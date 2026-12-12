# Local voice testing

## Browser microphone access

The built-in microphone is the primary voice path: it captures a transcript and
creates a reviewable draft; the user must still confirm it. Browser speech
recognition or microphone capture requires browser support and permission.
Microphone capture is available on `http://localhost` or HTTPS. For a manual
check, run `npm run dev`, open `http://localhost:3000`, tap the prominent mic,
and allow microphone access in the browser prompt. To recover from a denied
permission, use the browser site's permission controls and reload. On a remote
LAN address, use HTTPS; browsers normally reject microphone access on plain HTTP
outside localhost. Typing remains available if speech is unsupported or access
is denied.

Wispr Flow and device dictation work automatically when inserted into the focused
counter text field, auto-processing on utterance bursts/pauses without requiring
any setting toggle. Slow manual character-by-character typing uses the compact
`OK` button or Enter. Hands-free voice readback is opt-in.

The Playwright suites use the package-pinned, downloaded Chromium. To install it
on a fresh machine, run `npm run test:browser:install`. Automated checks mock
browser speech recognition, microphone capture, and HTTP provider responses, so
they do not require a physical microphone or real provider credentials.
`scripts/test-p3.mjs` covers direct Web Speech transcript-to-draft behavior,
blocked microphone recovery, typed fallback, and the draft confirmation gate.
`scripts/test-provider-modes.mjs`
exercises Groq, Gemini, and OpenAI selection with mocked parse responses,
including timeout and recovery. `scripts/test-whisper-language.mjs` uses a fake
recorder and mocked Whisper response to check that the selected language reaches
the transcription upload. No provider key is stored in the repository or
required for these checks.

For a live provider smoke test, configure a key only in the local server
environment. Do not put keys in fixtures, command arguments, screenshots, or
logs. Live provider behavior depends on network availability and provider quota.
