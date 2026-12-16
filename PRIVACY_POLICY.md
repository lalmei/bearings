# Bearings Privacy Policy

*Last updated December 16, 2026*

## Our Privacy-First Commitment

Bearings is built on the principle that your meeting data should remain private and under your control. This privacy policy explains how we handle data in Bearings, our accessibility app for following and participating in conversations with real-time transcription.

## Data Processing Philosophy

### Local-First Processing
- **Meeting transcription**: Processed entirely on your device using local Parakeet or Whisper models
- **Audio recordings**: Never transmitted to external servers
- **Meeting content**: Stored locally, with optional processing by services you select
- **AI summaries**: The Bearings Mac build uses Built-in AI on your device. In builds that support cloud summaries, a selected cloud provider receives the content needed to generate the summary.

By default, Call Helper searches linked materials and captions on your device. Links last for the call. Saving a suggestion to notes also saves its cited excerpts with the meeting.

Choosing a Codex project enables Codex for that call. Bearings searches the selected project and optional chat locally. For each suggestion, Codex sends the triggering speech, recent captions, and matching excerpts from the conversation, linked materials, project files or selected chat to its configured model provider. That provider may process them online. Choose **Off** under **Linked materials → Codex project** to stop using Codex.

### Speaker names and voice recognition

On supported Macs, Bearings analyzes short samples of speech locally to suggest names during a session. Suggestions use voiceprints you previously chose to remember. A question mark indicates an unconfirmed match. Confirming a person lets Call Helper show excerpts from their earlier sessions, including possible commitments. This lookup stays on the device.

Names you assign are saved with the transcript. Only **Remember voice on this Mac** or **Add this voice sample** saves a voiceprint in the local meeting database. Ask the speaker before saving their voiceprint. **Settings → General → Remembered voices** lets you remove a person's saved voiceprints while keeping transcript names. Deleting a meeting also removes the voiceprints saved from that meeting.

### Your Data Ownership
- You own all meeting data, transcripts, and recordings
- Data is stored locally on your device
- No vendor lock-in - export your data anytime
- Complete control over data retention and deletion

## Usage Analytics

Bearings does not collect or send usage analytics.

## Third-Party Services

Model setup may download files from model hosts. When you enable an external provider for summaries or Codex, that provider’s privacy and retention terms apply to the content it receives.

## Your Privacy Rights

### Data Control
- **Access**: View all data stored locally on your device
- **Export**: Export your data in standard formats
- **Delete**: Remove all data from your device


## Data Security

### Local Security
- Data encrypted at rest using your device's security features
- Voiceprints and speaker history lookups stay on your device
- Standard file system permissions protect your data

### Open Source Transparency
- Full source code available for security review
- Community-audited privacy implementations
- No hidden data collection or tracking

## Changes to This Policy

We will notify users of any material changes to this privacy policy through:
- Updates to this document in the [Bearings repository](https://github.com/lalmei/bearings)
- Release notes for application updates
- In-app notifications for significant privacy changes

## Contact Us

Bearings feedback and support options are coming soon.

## Open Source Commitment

As an open-source project under MIT license, you can:
- Review our complete privacy implementation
- Modify data handling to meet your requirements
- Deploy entirely on your own infrastructure
- Contribute to privacy improvements

---

*This privacy policy applies to this Bearings build. For enterprise deployments, additional privacy controls may be available.*
