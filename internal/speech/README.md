# Speech

Two things: dictation, which turns a recording into text for the message box, and calls, which are
spoken conversations in a chat.

## Dictation

Clients record until the owner taps stop, and send mono 16 kHz PCM WAV through the authenticated
Controller to the Host. Cancellation closes the microphone, aborts requests and ignores late text.
Kami keeps audio in memory and does not save it.

`GET/PUT /v1/speech/settings` selects the service:

- **Automatic** (`auto`, the default): the device's own recogniser where it is good. Where it is poor
  (Android) or missing (Electron, Firefox), ChatGPT if the owner is signed in, or else a downloaded model.
  The client knows its device, chooses in `sourceFor` (`frontend/src/chat/voiceStream.ts`) and names
  the source with each recording. The Host accepts only what Automatic stands for: a device cannot
  overrule an explicit choice, and an API key or whisper.cpp URL is never used without one.
- **ChatGPT**: the service behind the microphone button of the Codex app, with the login of the first
  signed-in Codex account in Agents. Codex gives its current token; Kami never reads the login file.
  This is not a documented API. Its answers say that recordings are kept for 30 days, and the settings
  tell the owner so.
- **Parakeet v3, SenseVoice, Whisper large v3 turbo**: run in the Host with sherpa-onnx, in a process
  of their own that ends after five idle minutes. The owner downloads them in the settings
  (`POST/DELETE /v1/speech/models/{id}`) to `.dsh/speech-models`; revisions and checksums are pinned in
  `models/catalog.go`. The runtime is in the image, from `build/speech`.
- **Device**, **whisper.cpp** and **OpenAI with a key**, as follows.

ChatGPT and the models hear a recording as a whole, up to ten minutes at a time, because cuts in the
middle of words cost accuracy; text appears after the owner stops. `POST /v1/speech/prepare` loads
the model or gets the token meanwhile. The other two services get independent four-second chunks and
show text during the recording.

A recording must not wait for ever. The Host writes an empty line every five seconds while it works, so
a client that hears nothing for 20 seconds knows that the connection is lost. It then sends the
recording once more, and after that shows a problem (`sendSpeech` in `voiceStream.ts`). The Host asks
ChatGPT a second time as well if an answer takes much longer than usual. The log has a line for each
recording with its source, size and time, also when the client gave up; never the words.

- **whisper.cpp:** a server on the computer running the Host, using its `/inference` multipart
  endpoint. The default is `http://host.docker.internal:8178/inference`, because each Host is a
  container and its loopback is not the computer's. On Linux, start the server on an address
  containers can reach, such as the Docker bridge address, because one listening on `127.0.0.1` is
  not reachable from a container. Loopback URLs also work when the server runs beside the Host process.
- **OpenAI:** the transcription endpoint with `gpt-4o-mini-transcribe`. The key is stored only in the
  Host's `speech.json`, never returned to clients. Text deltas are flushed as newline-delimited JSON.

No service has been chosen by an accuracy benchmark.

## Calls

With Automatic or ChatGPT selected and a ChatGPT login, the phone button opens a live call. Sound goes
over WebRTC straight between the device and ChatGPT. The Host (`live`) sets the call up through a
`codex app-server` of its own, whose thread has no tools and an empty folder, and only passes on:

1. `POST /v1/speech/calls` takes the device's offer and returns ChatGPT's answer.
2. The device follows `GET /v1/speech/calls/{id}?after=` for captions and requests. It puts each
   request into the open chat like a typed message, so all rules of the chat hold.
3. When the chat has an answer, the device sends it to `/speech` of the call, to be read aloud.

A call ends with `DELETE`, with a new call, or a minute after the device stops asking. Otherwise, or if
a live call cannot be set up, calls work in turns: record, send, read the answer with the device's voice.

The phone runs WebRTC in a WebView (`mobile/src/VoicePeer.tsx`), so it needs no native module. Codex marks
its realtime methods as experimental; `live/call_test.go` has what 0.180.0 sends.

Targeted checks:

```
GOTOOLCHAIN=go1.26.12 GOFLAGS=-p=4 go test -race ./internal/speech/...
node --experimental-strip-types --test frontend/tests/voiceStream.test.ts frontend/tests/liveCall.test.ts
node frontend/tests/voiceJourney.cjs
node --test desktop/tests/voice-permission.test.cjs
```

The journey uses the production settings component, speech HTTP handler and
real files in an automatically removed temporary directory. It never opens a
microphone or invokes a provider. Set `CHROME_PATH` if Playwright's own browser
is unavailable. Provider tests inspect multipart requests and parse text
responses in memory without sending audio.
