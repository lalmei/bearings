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

Start recording. Call Helper watches finalized captions for questions, decisions
that need clarification, and blockers. It can surface a relevant earlier remark
or suggest a question to ask next, even on a call with no linked files or
Built-in AI model.

Open **Linked materials** to add references for this call. If a Built-in AI
model is available, it can draft a reply from the conversation and matching
passages. Open a citation to read the excerpt, or use **Save to notes** to keep
a suggestion.

During a conversation, **Catch me up** shows recent caption excerpts about what
people are discussing now and what led up to it. It stays still while you read.
Choose **Update catch-up** for newer captions. When Bearings recognizes an answer
to an earlier question, Notes keeps the question and the reply with their times.
Both features work from captions alone.

For project questions, open **Linked materials → Choose a Codex project** and
select a local project. Leave **Chat** on **Project files only**, or select a
chat in that project to include matching messages. New live questions go to
your local Codex installation for this call. Its configured provider receives
the question, recent captions, and selected excerpts. Project and chat citations
appear in the reply. Choose **Off** to return to transcript-based help.

## After a conversation

After each recording, Bearings saves the live transcript and automatically runs
a final local pass on the saved audio with an installed Whisper Large model.
On Apple silicon, speaker labeling follows transcription.

Open a saved session to see which model and pass produced its current
transcript. Earlier sessions may have no model information.

On Apple silicon, open **Settings → Transcription → Cohere · Saved audio** to
download a local Cohere model. Choose the downloaded model when importing an
audio file or retranscribing a saved session.

In **Summary notes**, choose a template and preview its sections. **Copy Codex
prompt** writes a local snapshot of the saved transcript and copies a prompt
you can paste into Codex on the same Mac.

The default Call Helper looks up references and generates briefings on your device. Linked
files apply to the current call. Saving a suggestion to notes keeps its cited
excerpts with the meeting.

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

Bearings is based on Meetily. See the [MIT license](LICENSE.md) for source
licensing and copyright.
