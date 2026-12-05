# Bearings desktop app

This directory houses the Bearings desktop app. Its Next.js interface
displays live transcripts to help people who are deaf or hard of hearing
follow and participate in conversations. The Rust/Tauri core handles
microphone and system audio, local transcription, storage, and model inference.

Follow the [Bearings desktop setup](../docs/BUILDING.md#bearings-desktop-setup-apple-silicon)
to install dependencies and stage sidecars before launching. Open the Tauri app
when testing recording, permissions, transcription, and Call Helper.

- `src/` contains the Next.js interface, including Call Helper.
- `src-tauri/` contains the native core and the Bearings Tauri configuration.
- `tests/` contains frontend tests.

See the [architecture guide](../docs/architecture.md) for the frontend/native
boundary and the [GPU acceleration guide](../docs/GPU_ACCELERATION.md) for
shared build options.
