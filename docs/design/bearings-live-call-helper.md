# Bearings live Call Helper

Draft for review · December 4, 2026

## First milestone

During a normal call, a remote participant asks about the linked pilot brief. Bearings highlights the relevant clause and shows a short reply with an exact citation in the main recording window. Start by tracing that path in the running app. Fix the first boundary that drops or misroutes the utterance, then repeat the trace before adding a second window.

The accompanying mock uses fictional dialogue, names, and passages. Its layout follows the written brief. The referenced screenshots were not included with the attachment, so spacing, the responsive breakpoint, and caption dimensions are proposals for review.

## Mock walkthrough

Open the timing citation and return to the call. Pin the timing reply, play the next fictional question, and switch to Compact. Open the reply from the caption and use Next answer to see the Operations follow-up. Catch me up returns to the same compact reply. Save the timing suggestion, then open Notes to see it alongside the attributed decision and commitment. The preview menu exposes the listening, checking, missing-material, incomplete-evidence, and unavailable states.

Use **Preview audio** to switch between microphone-only, system-only, simultaneous input, quiet inputs, and an unavailable input. The same indicators are visible beside recording status in the live workspace and in Compact, including when Compact is collapsed.

## What the current code gives us

| Boundary | Current code | What to check first |
| --- | --- | --- |
| Capture and VAD | [Recording commands](../../frontend/src-tauri/src/audio/recording_commands.rs) and [pipeline](../../frontend/src-tauri/src/audio/pipeline.rs) handle microphone and system capture, mixed recording, and VAD-selected speech. | Trace levels and stream status independently, then find the remote phrase in the transcript. Use the existing permissions flow if a stream cannot start. The [settings meter](../../frontend/src-tauri/src/audio/level_monitor.rs) opens separate monitor streams. Feed the live indicators from the active recording streams so they reflect the audio Bearings is capturing. Preserve resampling, mixed recordings, and shutdown drain. |
| Transcript delivery | The [worker](../../frontend/src-tauri/src/audio/transcription/worker.rs) emits timestamps and sequence IDs with the generic source label “Audio.” [TranscriptContext](../../frontend/src/contexts/TranscriptContext.tsx) buffers and orders updates. | Confirm recording identity and whether upstream identity can support revisions. Use neutral speaker labels when live attribution is unavailable. Existing post-call speaker labeling can remain independent. |
| Trigger and evidence | [CallHelper](../../frontend/src/app/_components/CallHelper.tsx) is a collapsible panel enabled manually and gated on local captions. It batches finalized transcript text and keeps references in component state. [Retrieval helpers](../../frontend/src/lib/call-helper.ts) index text passages with heading and line metadata. | Replay a short reference followed by an indirect question. Confirm the exact turn survives lookup, restrict candidates before ranking, and open the supporting passage from the reply. |
| Answer generation | The [live command](../../frontend/src-tauri/src/summary/call_helper.rs) uses built-in AI and bounded evidence. The app has separate [provider settings](../../frontend/src/contexts/ConfigContext.tsx) for summaries. | Check which configured provider is intended for live assistance and what existing disclosure permits. Reuse explicit provider configuration and credentials. Start with the existing built-in path where configured and keep network use explicit. |
| Presentation | [TranscriptPanel](../../frontend/src/app/_components/TranscriptPanel.tsx) embeds Call Helper. The current result is component-local. | Move request ownership above the views and keep presentation state stable when another result arrives. |

## Delivery sequence

### 1. Prove the main recording path

- In Tauri, record a synthetic local call with distinct microphone and remote test phrases. Trace capture health, VAD output, the emitted transcript event, its current meeting, trigger evaluation, scoped retrieval, validated evidence, and the displayed reply. Use IDs, counts, timings, and status for ordinary diagnostics. Capture text only in the synthetic acceptance trace.
- Bind a minimal reference picker to the active meeting and show the active project and linked materials next to the call heading. Start with the indexer's supported text formats. Repository inspection did not reveal a reusable project data model, so verify storage before adding a small meeting-to-material association. Keep stable source and revision IDs so an old citation still resolves when a brief changes. Add page anchors only for sources that provide them.
- Evaluate a stable utterance with a short recent dialogue window. Keep the exact display span separate from the enriched query. A relevant reference or indirect question can trigger a lookup. Chitchat and partial updates stay quiet. Highlight activation opens that request.
- Show the first reply automatically. Cite the retrieved passage or timestamped transcript turn. If the call later agrees on different timing, label the brief and the later agreement with separate evidence. Use one or two speakable sentences. An incomplete search can cite what is known and give one natural follow-up.

### 2. Show both capture inputs and keep answers stable

- Require separate **Microphone** and **System audio** indicators on every supported Tauri desktop build, in both the main recording window and Compact. Keep them visible near recording status, including when Compact is collapsed. If a desktop platform or session cannot capture an input, show **Unavailable** for that input. Show a small level bar and a text state for each. **Receiving** means recent audio signal, **Quiet** means the stream is connected without recent signal, **Unavailable** means capture could not start or the stream is unhealthy, and **Off** means recording has ended. Both inputs can show Receiving at once.
- Sample the actual microphone and system recording chunks by role before mixing or silence padding. Publish throttled levels and stream health with the active recording-session ID. Use stream startup, permission and device errors, and callback freshness to determine availability. Keep audio and transcript content out of the indicators. Level bars describe current capture activity. Assign source labels to transcript turns only when trustworthy per-turn provenance is available.

- Key a logical request by meeting, recording session, and originating turn. Track a revision, selected word span, and resolved source scope on that request. Deduplicate repeated partials and duplicate finals. A material correction advances the revision and replaces the obsolete highlight or pending result. Check meeting, session, revision, and pause epoch before publishing an async completion. Retire pending work at stop or meeting switch.
- Maintain one visible reply, an ordered queue, and one independently pinned reply. While a reply is open, later results update the queue count. Use a persistent “Next answer” control so changes leave scroll, selection, and focus intact. Navigating to the next result can leave a pinned reply accessible. Save to notes is idempotent and keeps the suggestion label and citation.
- Give pause its own control. Pause invalidates in-flight suggestion display, suppresses new requests, and leaves the transcript and note capture running. Resume evaluates new stable speech. The proposed default preserves already-visible replies and queued results from before the pause.
- Distinguish empty, listening, checking a named source, linked material needed, evidence incomplete, and technical failure. Derive unavailable audio from input or permission status. A connected stream with no recent speech is quiet.

### 3. Add compact, Notes, and Catch me up

- Keep the calls sidebar collapsible. In the wide recording view, put the reply to the right of the transcript. At narrow widths, collapse navigation and place the reply below its originating turn. Keep Stop recording visually and functionally separate from Pause suggestions.
- Keep one authoritative meeting session. Prefer a Tauri-managed snapshot for cross-window reads and actions, with the proven retrieval path reused through one designated consumer if it stays in the frontend. Compare that handoff with a frontend-owned coordinator before moving the retrieval index. Either way, the floating view subscribes to snapshots and never starts its own lookup. Use existing Tauri window conventions and test the new floating window's resize behavior and focus. An answer updates the already-open compact window quietly. Explicit actions reveal it, collapse it, or open the meeting.
- Capture decisions, commitments, explicitly stated owners, and open questions into the existing meeting persistence path where it fits. Link notes to the evidence turn and recording-relative timestamp. Keep resaves idempotent. Use “Still to cover” for one actual open item. Catch me up shows a labeled recent interval, settled items, open items, and one grounded next question where useful. Closing it restores the answer and reading position.
- Keep help audio-first and visual. The design uses a source linker and ordinary recording controls. Typed assistance, camera, screen reading, meeting bots, spoken replies, audio scrubbing, and theme changes are outside this iteration.

## Acceptance

| Scenario | Evidence to capture |
| --- | --- |
| Reference followed by the kickoff question | “Is that from kickoff, or from when we receive the sample export?” is highlighted within Maya's turn. Record the actual query and scoped candidates. The first reply appears without a click, and its citation opens the receipt passage. |
| Source swap and scope isolation | Replay in a fresh meeting with the brief changed to “on written approval.” Both displayed reply and opened passage change. Seed an unlinked contradictory brief and verify its passage is excluded from the candidate set. |
| Partials, correction, duplicate final, and chatter | Drive the same event handler that accepts live recording events. Confirm one logical request, highlight, and result for the corrected meaning. Force a late obsolete completion and verify it is ignored. Chatter leaves the helper quiet. |
| Pinned timing and Operations follow-up | Queue the new answer while timing is open, then pin timing. Both windows expose the same queue and pin. The new answer names Operations, says the person is unspecified, and asks who will own it. Verify selection, reading position, and call-app focus through background delivery. |
| Decision, action, pause, and isolation | Agree on timing, then say “I'll send Maya the field list.” Verify timestamped decision and commitment in Notes and recap. Continue speaking during suggestion pause. End or switch with a request pending and confirm the next meeting receives no stale result. |

### Verification boundaries

Report platform, command, observed behavior, and passed, failed, or unverified for each. For device capture, report microphone and system audio evidence for each supported desktop platform exercised. Mark untested desktop platforms unverified.

1. **Transcript-event replay** through the normal handler, current meeting lookup, and scoped retrieval.
2. **Two-speaker audio-file replay** through transcription and the helper. Record fixture format and whether it used the import or a capture-fed test path.
3. **Actual microphone plus remote/system capture** in Tauri. Exercise microphone-only speech, system-only speech, and simultaneous input with distinct phrases. Check that the corresponding indicators move independently in both views, remain visible in collapsed Compact, and keep updating during suggestion pause. Leave both inputs connected and quiet, then deny permission or disconnect an input and verify the difference between Quiet and Unavailable. Stop recording and verify both indicators turn Off.
4. **Configured live provider request** through the real generation path. Use synthetic evidence and verify returned citation IDs against candidates.

Run the existing focused frontend suite with `node --test tests/lib/call-helper.test.mjs` from `frontend/` on a Node runtime that supports TypeScript stripping. Run targeted Rust tests for the changed native subsystems and build the Bearings Tauri profile. After the [sidecar setup](../BUILDING.md#first-run-sidecar-setup) and [Bearings sidecar preparation](../BUILDING.md#bearings-desktop-setup-apple-silicon), launch from `frontend/` with `pnpm exec tauri dev --config src-tauri/tauri.bearings.conf.json`. Exercise meeting history, recordings, audio import, transcript playback, settings, and credentials under the existing profile and legacy migration. Handoff includes screenshots from runnable implemented states and the synthetic trigger-to-citation trace.


## Desktop implementation notes

In the recording workspace, use **Linked materials** to attach individual text files or a project folder. The folder name shows the active project. Links are scoped to the current recording. Call Helper uses the selected Built-in AI model, or the available local Built-in AI model when summary settings use another provider.

On the Apple silicon verification host, Whisper's bundled bindings were needed for the current SDK. From `frontend/` with pnpm 9.15.9 and the sidecars staged:

```sh
WHISPER_DONT_GENERATE_BINDINGS=1 pnpm exec tauri dev --config src-tauri/tauri.bearings.conf.json
```

For a short capture check, start a synthetic recording, read a line into the microphone, then play a different spoken line through the system output. Check the corresponding meters while each input is active, during suggestion pause, and with Compact collapsed. Play a linked-source question through the system output and check the highlighted words, reply, and opened citation. Some macOS Core Audio taps can deliver zero-filled buffers when permission is denied. With that behavior the meter cannot distinguish permission denial from a connected quiet stream using samples alone.
