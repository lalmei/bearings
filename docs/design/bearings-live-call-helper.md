# Bearings live Call Helper

Draft for review · December 4, 2026

## First milestone

During a normal call, a remote participant asks about the linked pilot brief. Bearings highlights the relevant clause and shows a short reply with an exact citation in the main recording window. Start by tracing that path in the running app. Fix the first boundary that drops or misroutes the utterance, then repeat the trace before adding a second window.

The accompanying mock uses fictional dialogue, names, and passages. Its layout follows the written brief. The referenced screenshots were not included with the attachment, so spacing, the responsive breakpoint, and caption dimensions are proposals for review.

## Mock walkthrough

Open the timing citation and return to the call. Pin the timing reply, play the next fictional question, and switch to Compact. Open the reply from the caption and use Next answer to see the Operations follow-up. Catch me up returns to the same compact reply. Save the timing suggestion, then open Notes to see it alongside the attributed decision and commitment. The preview menu exposes the listening, checking, missing-material, incomplete-evidence, and unavailable states.

Use **Preview audio** to switch between microphone-only, system-only, simultaneous input, quiet inputs, and an unavailable input. The same indicators are visible beside recording status in the live workspace and in Compact, including when Compact is collapsed.

## Sidebar visual reference

The [shared Sidebar](../../frontend/src/components/Sidebar/index.tsx) stays mounted across the main window's pages. The [interactive Call Helper prototype](bearings-call-helper-mock.html) illustrates the call workflow with fictional meetings and sample transcript matches. Use the layout below for the shared navigation.

| State | Visual target |
| --- | --- |
| Expanded desktop | 244 px wide with 12 px horizontal insets and a 1 px divider. Use a neutral surface, the 24 px Bearings mark beside the wordmark, a 36 px search field and navigation rows, and an indigo-tinted selected row. Order is brand, search, Home, **+ New Meeting**, Meeting Notes with Recent and Earlier, then the footer. |
| Footer | Anchor the footer beneath the scrollable meeting list. Show Import Audio when its feature is enabled, then Settings, Send Feedback, and the version. |
| New Meeting | Keep the plus action visible above search results. Use a near-black button with a white label in both appearances, including the plus-only rail button. Open meeting setup and use the floating microphone button to start recording. If a recording is active, show its current controls and let Back to call restore the prior view. |
| Recent and Earlier | Use the existing meeting list sorted newest first. Show the first three in Recent and the remainder in Earlier, with each meeting listed once. Search both groups and hide a group when it has no visible matches. |
| Meeting row | Show the file icon, title, current-page treatment, and an active-recording dot where applicable. Reserve space for Rename and Delete so the title stays in place when actions appear on hover, keyboard focus, or touch. Show a transcript excerpt only for a matching query. Include the empty-search state. |
| Toggle | Center a 34 px circular button on the sidebar's right edge. The panel icon's divider slides left as the sidebar closes and returns as it opens. Move the button with the edge over the same 270 ms. Honor reduced motion. Use **Hide sidebar** and **Show sidebar** for the accessible labels. |
| Collapsed | Use a 64 px rail. Keep About, Search, Home, New Meeting, Meeting Notes, and footer actions reachable through labeled icon controls. Search and Meeting Notes reopen the full sidebar. |
| Narrow | At 580 px or less, start with a 56 px rail. Expand over the workspace and allow Escape or a click outside the sidebar to close it. Measure the reply breakpoint from the available workspace width. |

The main window starts at the page content. Keep Bearings branding in the sidebar, **Compact** beside the meeting title, and **Appearance** in Settings.

Check the built app against the mock at the same sidebar width and recording state. Compare expanded recording, expanded idle, keyboard focus on a meeting row, title and transcript matches, an empty search, the rail, and narrow open/closed states. Verify that sidebar navigation leaves the active recording running and that opening or closing navigation preserves the call controls.

## Floating recording control

Center the control near the bottom of the entire meeting pane, excluding the sidebar. Keep the same anchor across Transcript, Notes, and changes in Call Helper width. Reserve bottom space so the control cannot cover the last transcript line. When idle, show a 68 × 52 px pill with a microphone and the accessible label Start recording. In Light, use a black pill with a white microphone. In Dark, use a white pill with a deep indigo microphone inside a 42 px soft indigo circle. As the circle moves left, deepen its fill and switch to a white Stop icon. When recording starts, animate the same pill to a width of up to 382 px. Keep the original button mounted and focused as the pill stretches. Slide it toward the left edge and crossfade from the microphone to a square stop icon in a contrasting circular button. Fade in the waveform and elapsed time after the pill begins widening. When the user presses Stop recording, shrink the same pill back to the microphone. Keep the completed transcript on screen and let the microphone start a fresh recording. Constrain the pill to the available width and disable morph motion when reduced motion is requested.

Keep Pause recording and Resume recording in the meeting header. Capture pause freezes elapsed time while the expanded pill continues to offer Stop recording. Keep **Pause suggestions** independent. Reuse the existing recording lifecycle and elapsed time. Drive the waveform from recording signal and keep the separate Microphone and System audio indicators visible. The preview uses a simulated waveform.

## Appearance

Provide System, Light, and Dark appearance choices. Default to System and follow system changes while it is selected. Apply a single choice across the main meeting window, sidebar, Compact, and dialogs. Allow changes during a call and preserve the recording, transcript position, and current view.

Light uses a white meeting surface with a cool neutral sidebar. Dark uses graphite surfaces with subtle tonal steps between the meeting, chrome, and controls. Use indigo for interaction, transcript highlights, and Call Helper replies. Reserve soft coral for recording and error states and muted green for incoming audio. Use semantic colors for actively receiving audio, capture errors, recording status, and focus across both themes. Use a black recording pill in Light and a white pill in Dark. In Dark, use graphite tones for the empty transcript surface and a light foreground for the Bearings mark. Verify text, links, focus, selection, and native form controls in both appearances.

## Empty transcript visual reference

When the current meeting has no transcript text, show a centered document icon in a dashed ring on a subtly shaded panel. In Light, use the near-black surface from the screenshot. In Dark, use charcoal shades from the workspace palette. Use the heading **No transcript yet** and the text “The words appear here once the recording has been transcribed.” The panel is approximately 132 px tall on desktop and can grow when the text wraps. Replace it as soon as the first transcript turn is visible. Keep the audio input indicators and Call Helper state available while the transcript area is empty.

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

- Require separate **Microphone** and **System audio** indicators on every supported Tauri desktop build, in both the main recording window and Compact. Keep them visible near recording status, including when Compact is collapsed. If a desktop platform or session cannot capture an input, show **Unavailable** for that input. Show a small level bar and a text state for each. **Receiving** means recent audio signal, **Quiet** means the stream is connected without recent signal, **Unavailable** means capture could not start or the stream is unhealthy, **Paused** means capture is paused, and **Off** means recording has ended. Both inputs can show Receiving at once.
- Sample the actual microphone and system recording chunks by role before mixing or silence padding. Publish throttled levels and stream health with the active recording-session ID. Use stream startup, permission and device errors, and callback freshness to determine availability. Keep audio and transcript content out of the indicators. Level bars describe current capture activity. Assign source labels to transcript turns only when trustworthy per-turn provenance is available.

- Key a logical request by meeting, recording session, and originating turn. Track a revision, selected word span, and resolved source scope on that request. Deduplicate repeated partials and duplicate finals. A material correction advances the revision and replaces the obsolete highlight or pending result. Check meeting, session, revision, and pause epoch before publishing an async completion. Retire pending work at stop or meeting switch.
- Maintain one visible reply, an ordered queue, and one independently pinned reply. While a reply is open, later results update the queue count. Use a persistent “Next answer” control so changes leave scroll, selection, and focus intact. Navigating to the next result can leave a pinned reply accessible. Save to notes is idempotent and keeps the suggestion label and citation.
- Give pause its own control. Pause invalidates in-flight suggestion display, suppresses new requests, and leaves the transcript and note capture running. Resume evaluates new stable speech. The proposed default preserves already-visible replies and queued results from before the pause.
- Distinguish empty, listening, checking a named source, linked material needed, evidence incomplete, and technical failure. Derive unavailable audio from input or permission status. A connected stream with no recent speech is quiet.

### 3. Add compact, Notes, and Catch me up

- Keep the calls sidebar collapsible. In the wide recording view, put the reply to the right of the transcript. At narrow widths, collapse navigation and place the reply below its originating turn. Keep Stop recording visually and functionally separate from Pause suggestions.
- Keep one authoritative meeting session. Prefer a Tauri-managed snapshot for cross-window reads and actions, with the proven retrieval path reused through one designated consumer if it stays in the frontend. Compare that handoff with a frontend-owned coordinator before moving the retrieval index. Either way, the floating view subscribes to snapshots and never starts its own lookup. Use existing Tauri window conventions and test the new floating window's resize behavior and focus. An answer updates the already-open compact window quietly. Explicit actions reveal it, collapse it, or open the meeting.
- Capture decisions, commitments, explicitly stated owners, and open questions into the existing meeting persistence path where it fits. Link notes to the evidence turn and recording-relative timestamp. Keep resaves idempotent. Use “Still to cover” for one actual open item. Catch me up shows a labeled recent interval, settled items, open items, and one grounded next question where useful. Closing it restores the answer and reading position.
- Keep help audio-first and visual. The design uses a source linker and ordinary recording controls. Typed assistance, camera, screen reading, meeting bots, spoken replies, and audio scrubbing are outside this iteration.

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
