# Local voice testing

## Browser microphone access

Microphone capture uses `getUserMedia` and is available on `http://localhost` or
HTTPS. For a manual check, run `npm run dev`, open `http://localhost:3000`, choose
the Whisper microphone mode, and allow microphone access in the browser prompt.
To reset a denied permission, use the browser site's permission controls and
reload. On a remote LAN address, use HTTPS; browsers normally reject microphone
access on plain HTTP outside localhost.

The Playwright suites use the package-pinned, downloaded Chromium. To install it
on a fresh machine, run `npm run test:browser:install`. Automated checks mock
browser speech recognition, microphone capture, and HTTP provider responses, so
they do not require a physical microphone or real provider credentials.
`scripts/test-p3.mjs` covers Web Speech behavior, blocked microphone fallback,
and the noisy draft confirmation gate. `scripts/test-provider-modes.mjs`
exercises Groq, Gemini, and OpenAI selection with mocked parse responses,
including timeout and recovery. `scripts/test-whisper-language.mjs` uses a fake
recorder and mocked Whisper response to check that the selected language reaches
the transcription upload. No provider key is stored in the repository or
required for these checks.

For a live provider smoke test, configure a key in the app's session-only key
field or in the local server environment. Do not put keys in fixtures, command
arguments, screenshots, or logs. Live provider behavior depends on network
availability, provider quota, and the supplied account.
