# Bearings

Bearings is an accessibility app that helps people who are deaf or hard of
hearing follow and participate in conversations. It turns speech into readable
text in real time.

- **Follow conversations in person and on calls.** Use the microphone for
  in-person chats and meetings, and system audio for phone or video calls
  routed through your computer.
- **Read along in real time.** Follow the live transcript and see when the
  microphone and system audio are active.
- **Participate with confidence.** Look back at a question or detail as the
  conversation moves on, so you can stay engaged and ask for fewer repeats.

## During a conversation

Start a recording with participants’ knowledge and consent to follow the live
transcript. Select Parakeet or Whisper in Settings for local transcription.

### Use Call Helper

Give Call Helper the notes and reference files you want at hand. It can
surface relevant excerpts or suggest a follow-up question as topics change.

1. Install a **Built-in AI** model in Settings.
2. Open **Call Helper** and paste your notes or add local TXT, Markdown, LaTeX,
   CSV, or TSV files. Use **Focus on** to prioritize one reference.
3. During the recording, enable the helper to get briefings based on finalized
   speech in the live transcript.
4. Use **Brief me now** to check recent speech on demand. Open **Local lookup
   history** to see what the helper searched and which sources matched.

## After a conversation

Bearings keeps the live transcript. With a compatible Whisper Large model
installed, you can also run a final local transcription pass on the saved
recording. On Apple silicon, you can label speakers after transcription is
complete.

Call Helper looks up references and generates briefings on your device. The
meeting database does not store those references or the helper’s lookup
history. Model setup may require downloads.

## Run from source

On Apple silicon, install the [build prerequisites and frontend dependencies](docs/BUILDING.md#bearings-desktop-setup-apple-silicon).
Quit the app, then run this from the repo root.

```bash
make reinstall
```

This rebuilds a local debug bundle with Metal and installs it in
`~/Applications/Bearings.app` after the build succeeds. The first run prepares
the speaker-labeling sidecar if it’s missing. Recordings and settings stay in
the app’s data directory. Set `INSTALL_DIR` to install the bundle elsewhere.
See [upgrading an existing installation](docs/BUILDING.md#upgrading-an-existing-installation)
for the macOS bundle and profile paths.

Try the [fictional reference notes](docs/examples/call-helper-demo.md) on a
sample call. See the [architecture guide](docs/architecture.md) for the
desktop app’s transcription, storage, and summary pipeline.

## Upstream and license

Bearings is based on [Meetily](https://github.com/Zackriya-Solutions/meetily)
by Zackriya Solutions. See the [MIT license](LICENSE.md) for source licensing
and copyright.
