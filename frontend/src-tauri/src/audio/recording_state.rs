use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use anyhow::Result;

use super::devices::AudioDevice;
use super::buffer_pool::AudioBufferPool;

/// Device type for audio chunks
#[derive(Debug, Clone, PartialEq)]
pub enum DeviceType {
    Microphone,
    System,
}

/// Audio chunk with metadata for processing
#[derive(Debug, Clone)]
pub struct AudioChunk {
    pub data: Vec<f32>,
    pub sample_rate: u32,
    pub timestamp: f64,
    pub chunk_id: u64,
    pub device_type: DeviceType,
}

/// Processed audio chunk (post-VAD) for recording
#[derive(Debug, Clone)]
pub struct ProcessedAudioChunk {
    pub data: Vec<f32>,
    pub sample_rate: u32,
    pub timestamp: f64,
    pub device_type: DeviceType,
}

/// Comprehensive error types for audio system
#[derive(Debug, Clone)]
pub enum AudioError {
    DeviceDisconnected,
    StreamFailed,
    #[cfg(target_os = "linux")]
    LinuxCapture(String),
    ProcessingFailed,
    TranscriptionFailed,
    ChannelClosed,
    InitializationFailed,
    ConfigurationError,
    PermissionDenied,
    BufferOverflow,
    SampleRateUnsupported,
}

impl AudioError {
    /// Check if error is recoverable (can attempt reconnection)
    pub fn is_recoverable(&self) -> bool {
        match self {
            // Device disconnect is now recoverable - we can attempt reconnection
            AudioError::DeviceDisconnected => true,
            AudioError::StreamFailed => true,
            #[cfg(target_os = "linux")]
            AudioError::LinuxCapture(_) => true,
            AudioError::ProcessingFailed => true,
            AudioError::TranscriptionFailed => true,
            AudioError::ChannelClosed => false,
            AudioError::InitializationFailed => false,
            AudioError::ConfigurationError => false,
            AudioError::PermissionDenied => false,
            AudioError::BufferOverflow => true,
            AudioError::SampleRateUnsupported => false,
        }
    }

    /// Get user-friendly error message
    pub fn user_message(&self) -> &str {
        match self {
            AudioError::DeviceDisconnected => "Audio device was disconnected",
            AudioError::StreamFailed => "Audio stream encountered an error",
            #[cfg(target_os = "linux")]
            AudioError::LinuxCapture(message) => message,
            AudioError::ProcessingFailed => "Audio processing failed",
            AudioError::TranscriptionFailed => "Speech transcription failed",
            AudioError::ChannelClosed => "Audio channel was closed unexpectedly",
            AudioError::InitializationFailed => "Failed to initialize audio system",
            AudioError::ConfigurationError => "Audio configuration error",
            AudioError::PermissionDenied => "Microphone permission denied",
            AudioError::BufferOverflow => "Audio buffer overflow",
            AudioError::SampleRateUnsupported => "Audio sample rate not supported",
        }
    }
}

/// Recording statistics
#[derive(Debug, Default)]
pub struct RecordingStats {
    pub chunks_processed: u64,
    pub total_duration: f64,
    pub last_activity: Option<Instant>,
}

#[derive(Default)]
struct InputActivity {
    last_chunk: Option<Instant>,
    monitoring_since: Option<Instant>,
    recovering: bool,
    attempted: bool,
    last_signal: Option<(Instant, f32)>,
}

#[derive(serde::Serialize)]
pub(crate) struct InputLevel {
    status: &'static str,
    level: f32,
    device: Option<String>,
    interrupted: bool,
    interrupted_for: Option<f64>,
    recovering: bool,
}

#[derive(serde::Serialize)]
pub(crate) struct RecordingInputLevels {
    microphone: InputLevel,
    system: InputLevel,
}

impl InputActivity {
    fn observe(&mut self, now: Instant, samples: &[f32]) {
        self.last_chunk = Some(now);
        self.attempted = false;
        let rms = (samples.iter().map(|sample| sample * sample).sum::<f32>()
            / samples.len() as f32)
            .sqrt();
        if rms >= 0.003 {
            // A log scale keeps ordinary speech visible without clipping the meter.
            let level = ((20.0 * rms.log10() + 52.0) / 52.0).clamp(0.05, 1.0);
            self.last_signal = Some((now, level));
        }
    }

    fn snapshot(&self, now: Instant, inactive: Option<&'static str>) -> InputLevel {
        let (status, level) = if let Some(status) = inactive {
            (status, 0.0)
        } else if self.last_chunk.map_or(true, |time| {
            now.duration_since(time) > Duration::from_secs(2)
        }) {
            ("unavailable", 0.0)
        } else if let Some((_, level)) = self
            .last_signal
            .filter(|(time, _)| now.duration_since(*time) <= Duration::from_millis(750))
        {
            ("receiving", level)
        } else {
            ("quiet", 0.0)
        };
        InputLevel {
            status,
            level,
            device: None,
            recovering: self.recovering,
            interrupted: inactive.is_none() && self.stalled(now),
            interrupted_for: self
                .last_chunk
                .max(self.monitoring_since)
                .filter(|_| inactive.is_none() && self.stalled(now))
                .map(|last| now.saturating_duration_since(last).as_secs_f64()),
        }
    }

    // Quiet buffers are still proof that capture is alive.
    fn stalled(&self, now: Instant) -> bool {
        self.last_chunk
            .max(self.monitoring_since)
            .is_some_and(|last| now.saturating_duration_since(last) >= Duration::from_secs(6))
    }

    fn begin_retry(&mut self, now: Instant, manual: bool) -> bool {
        if !self.stalled(now) || self.recovering || (self.attempted && !manual) {
            return false;
        }
        self.attempted = true;
        self.recovering = true;
        true
    }
}

/// Unified state management for audio recording
pub struct RecordingState {
    #[cfg(target_os = "linux")]
    pub(crate) capture_cancel: Mutex<Arc<AtomicBool>>,
    // Core recording state
    is_recording: AtomicBool,
    is_paused: AtomicBool,

    // Audio devices
    microphone_device: Mutex<Option<Arc<AudioDevice>>>,
    system_device: Mutex<Option<Arc<AudioDevice>>>,

    input_activity: Mutex<[InputActivity; 2]>,
    pub(super) vocabulary: super::transcription::vocabulary::LiveVocabulary,
    pub(super) tracks: super::tracks::Tracks,
    pub(super) replay: super::playback::Replay,
    pub(super) transcript_provenance: Mutex<Option<crate::database::models::TranscriptProvenance>>,

    // Audio pipeline
    audio_sender: Mutex<Option<mpsc::UnboundedSender<AudioChunk>>>,

    // Memory optimization
    buffer_pool: AudioBufferPool,

    // Error handling
    error_count: AtomicU32,
    recoverable_error_count: AtomicU32,
    last_error: Mutex<Option<AudioError>>,
    error_callback: Mutex<Option<Box<dyn Fn(&AudioError) + Send + Sync>>>,

    // Statistics
    stats: Mutex<RecordingStats>,

    // Recording start time for accurate timestamps
    recording_start: Mutex<Option<Instant>>,
    // Pause time tracking
    pause_start: Mutex<Option<Instant>>,
    total_pause_duration: Mutex<std::time::Duration>,
}

impl RecordingState {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            #[cfg(target_os = "linux")]
            capture_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            is_recording: AtomicBool::new(false),
            is_paused: AtomicBool::new(false),
            microphone_device: Mutex::new(None),
            system_device: Mutex::new(None),
            input_activity: Mutex::default(),
            vocabulary: Default::default(),
            tracks: Default::default(),
            replay: Default::default(),
            transcript_provenance: Mutex::default(),
            audio_sender: Mutex::new(None),
            buffer_pool: AudioBufferPool::new(16, 48000), // Pool of 16 buffers with 48kHz samples capacity
            error_count: AtomicU32::new(0),
            recoverable_error_count: AtomicU32::new(0),
            last_error: Mutex::new(None),
            error_callback: Mutex::new(None),
            stats: Mutex::new(RecordingStats::default()),
            recording_start: Mutex::new(None),
            pause_start: Mutex::new(None),
            total_pause_duration: Mutex::new(std::time::Duration::ZERO),
        })
    }

    // Recording control
    pub fn start_recording(&self) -> Result<()> {
        *self.input_activity.lock().unwrap() = Default::default();
        self.is_recording.store(true, Ordering::SeqCst);
        *self.recording_start.lock().unwrap() = Some(Instant::now());
        self.error_count.store(0, Ordering::SeqCst);
        self.recoverable_error_count.store(0, Ordering::SeqCst);
        *self.last_error.lock().unwrap() = None;
        Ok(())
    }

    pub fn stop_recording(&self) {
        self.is_recording.store(false, Ordering::SeqCst);
        self.is_paused.store(false, Ordering::SeqCst);
        // Clear pause tracking when stopping
        *self.pause_start.lock().unwrap() = None;
        // CRITICAL: Clear audio sender to close the pipeline channel
        // This ensures the pipeline loop exits properly after processing all chunks
        *self.audio_sender.lock().unwrap() = None;
        // CRITICAL: Clear device references to release microphone/speaker
        // Without this, Arc<AudioDevice> references persist and keep the mic active
        *self.microphone_device.lock().unwrap() = None;
        *self.system_device.lock().unwrap() = None;
        log::info!("Recording stopped, device references cleared");
    }

    pub fn pause_recording(&self) -> Result<()> {
        if !self.is_recording() {
            return Err(anyhow::anyhow!("Cannot pause when not recording"));
        }
        if self.is_paused() {
            return Err(anyhow::anyhow!("Recording is already paused"));
        }

        self.is_paused.store(true, Ordering::SeqCst);
        *self.pause_start.lock().unwrap() = Some(Instant::now());
        log::info!("Recording paused");
        Ok(())
    }

    pub fn resume_recording(&self) -> Result<()> {
        if !self.is_recording() {
            return Err(anyhow::anyhow!("Cannot resume when not recording"));
        }
        if !self.is_paused() {
            return Err(anyhow::anyhow!("Recording is not paused"));
        }

        // Calculate pause duration and add to total
        if let Some(pause_start) = self.pause_start.lock().unwrap().take() {
            let pause_duration = pause_start.elapsed();
            *self.total_pause_duration.lock().unwrap() += pause_duration;
            log::info!("Recording resumed after pause of {:.2}s", pause_duration.as_secs_f64());
        }

        self.monitor_inputs();
        self.is_paused.store(false, Ordering::SeqCst);
        Ok(())
    }

    pub(crate) fn observe_input(&self, chunk: &AudioChunk) {
        if !self.is_active() || chunk.data.is_empty() {
            return;
        }
        let index = match chunk.device_type {
            DeviceType::Microphone => 0,
            DeviceType::System => 1,
        };
        self.input_activity.lock().unwrap()[index].observe(Instant::now(), &chunk.data);
    }

    pub(super) fn monitor_inputs(&self) {
        for input in self.input_activity.lock().unwrap().iter_mut() {
            input.monitoring_since = Some(Instant::now());
            input.attempted = false;
        }
    }

    pub(super) fn input_stalled(&self, microphone: bool) -> bool {
        self.input_activity.lock().unwrap()[usize::from(!microphone)].stalled(Instant::now())
    }

    #[cfg(not(target_os = "linux"))]
    pub(super) fn needs_input_retry(&self, microphone: bool) -> bool {
        let enabled = if microphone {
            self.get_microphone_device().is_some()
        } else {
            self.get_system_device().is_some()
        };
        if !enabled || !self.is_active() {
            return false;
        }
        let inputs = self.input_activity.lock().unwrap();
        let input = &inputs[usize::from(!microphone)];
        !input.attempted && !input.recovering && input.stalled(Instant::now())
    }

    pub(super) fn begin_input_retry(&self, microphone: bool, manual: bool) -> bool {
        self.is_active()
            && self.input_activity.lock().unwrap()[usize::from(!microphone)]
                .begin_retry(Instant::now(), manual)
    }

    pub(super) fn end_input_retry(&self, microphone: bool) {
        self.input_activity.lock().unwrap()[usize::from(!microphone)].recovering = false;
    }

    pub(crate) fn input_levels(&self) -> RecordingInputLevels {
        let inactive = if !self.is_recording() {
            Some("off")
        } else if self.is_paused() {
            Some("paused")
        } else {
            None
        };
        let devices = [self.get_microphone_device(), self.get_system_device()];
        let inputs = self.input_activity.lock().unwrap();
        let now = Instant::now();
        let level = |index: usize| {
            let device = devices[index].as_ref();
            let mut value =
                inputs[index].snapshot(now, inactive.or_else(|| device.is_none().then_some("off")));
            value.device = device.map(|d| super::devices::device_label(&d.name));
            value
        };
        RecordingInputLevels {
            microphone: level(0),
            system: level(1),
        }
    }

    pub fn is_recording(&self) -> bool {
        self.is_recording.load(Ordering::SeqCst)
    }

    pub fn is_paused(&self) -> bool {
        self.is_paused.load(Ordering::SeqCst)
    }

    pub fn is_active(&self) -> bool {
        self.is_recording() && !self.is_paused()
    }

    // Device management
    pub fn set_microphone_device(&self, device: Arc<AudioDevice>) {
        *self.microphone_device.lock().unwrap() = Some(device);
    }

    pub fn set_system_device(&self, device: Arc<AudioDevice>) {
        *self.system_device.lock().unwrap() = Some(device);
    }

    pub fn get_microphone_device(&self) -> Option<Arc<AudioDevice>> {
        self.microphone_device.lock().unwrap().clone()
    }

    pub fn get_system_device(&self) -> Option<Arc<AudioDevice>> {
        self.system_device.lock().unwrap().clone()
    }

    // Audio pipeline management
    pub fn set_audio_sender(&self, sender: mpsc::UnboundedSender<AudioChunk>) {
        *self.audio_sender.lock().unwrap() = Some(sender);
    }

    pub fn send_audio_chunk(&self, chunk: AudioChunk) -> Result<()> {
        // Don't send audio chunks when paused
        if self.is_paused() {
            return Ok(()); // Silently discard chunks while paused
        }

        if let Some(sender) = self.audio_sender.lock().unwrap().as_ref() {
            sender.send(chunk).map_err(|_| anyhow::anyhow!("Failed to send audio chunk"))?;

            // Update statistics
            let mut stats = self.stats.lock().unwrap();
            stats.chunks_processed += 1;
            stats.last_activity = Some(Instant::now());
            Ok(())
        } else {
            // Return an error when no sender is available (pipeline not ready)
            Err(anyhow::anyhow!("Audio pipeline not ready - no sender available"))
        }
    }

    // Error handling
    pub fn set_error_callback<F>(&self, callback: F)
    where
        F: Fn(&AudioError) + Send + Sync + 'static,
    {
        *self.error_callback.lock().unwrap() = Some(Box::new(callback));
    }

    pub fn report_error(&self, error: AudioError) {
        #[cfg(target_os = "linux")]
        let supervisor_managed = matches!(&error, AudioError::LinuxCapture(_));
        #[cfg(not(target_os = "linux"))]
        let supervisor_managed = false;

        let count = if supervisor_managed {
            // Native recovery and total-loss shutdown belong to the Linux supervisor.
            log::warn!("Supervisor-managed audio error: {:?}", error);
            0
        } else {
            let count = self.error_count.fetch_add(1, Ordering::SeqCst) + 1;

            // Track recoverable vs non-recoverable errors separately
            if error.is_recoverable() {
                let recoverable_count = self.recoverable_error_count.fetch_add(1, Ordering::SeqCst) + 1;
                log::warn!("Recoverable audio error ({}): {:?}", recoverable_count, error);

                // Allow more recoverable errors before stopping
                if recoverable_count >= 10 {
                    log::error!("Too many recoverable errors ({}), stopping recording", recoverable_count);
                    self.stop_recording();
                }
            } else {
                log::error!("Non-recoverable audio error: {:?}", error);
                // Stop immediately for non-recoverable errors
                self.stop_recording();
            }
            count
        };

        *self.last_error.lock().unwrap() = Some(error.clone());

        // Call error callback if set
        if let Some(callback) = self.error_callback.lock().unwrap().as_ref() {
            callback(&error);
        }

        // Fallback: stop recording after too many total errors
        if count >= 15 {
            log::error!("Too many total audio errors ({}), stopping recording", count);
            self.stop_recording();
        }
    }

    pub fn get_error_count(&self) -> u32 {
        self.error_count.load(Ordering::SeqCst)
    }

    pub fn get_recoverable_error_count(&self) -> u32 {
        self.recoverable_error_count.load(Ordering::SeqCst)
    }

    pub fn get_last_error(&self) -> Option<AudioError> {
        self.last_error.lock().unwrap().clone()
    }

    pub fn has_fatal_error(&self) -> bool {
        if let Some(error) = &*self.last_error.lock().unwrap() {
            !error.is_recoverable() && self.error_count.load(Ordering::SeqCst) > 0
        } else {
            false
        }
    }

    // Statistics
    pub fn get_stats(&self) -> RecordingStats {
        self.stats.lock().unwrap().clone()
    }

    pub fn get_recording_duration(&self) -> Option<f64> {
        self.recording_start
            .lock()
            .unwrap()
            .map(|start| start.elapsed().as_secs_f64())
    }

    pub fn get_active_recording_duration(&self) -> Option<f64> {
        self.recording_start.lock().unwrap().map(|start| {
            let total_duration = start.elapsed().as_secs_f64();
            let pause_duration = self.get_total_pause_duration();
            let current_pause = if self.is_paused() {
                self.pause_start
                    .lock()
                    .unwrap()
                    .map(|p| p.elapsed().as_secs_f64())
                    .unwrap_or(0.0)
            } else {
                0.0
            };
            total_duration - pause_duration - current_pause
        })
    }

    pub fn get_total_pause_duration(&self) -> f64 {
        self.total_pause_duration.lock().unwrap().as_secs_f64()
    }

    pub fn get_current_pause_duration(&self) -> Option<f64> {
        if self.is_paused() {
            self.pause_start
                .lock()
                .unwrap()
                .map(|start| start.elapsed().as_secs_f64())
        } else {
            None
        }
    }

    // Memory management
    pub fn get_buffer_pool(&self) -> AudioBufferPool {
        self.buffer_pool.clone()
    }

    // Cleanup
    pub fn cleanup(&self) {
        self.stop_recording();
        *self.microphone_device.lock().unwrap() = None;
        *self.system_device.lock().unwrap() = None;
        *self.audio_sender.lock().unwrap() = None;
        *self.last_error.lock().unwrap() = None;
        *self.error_callback.lock().unwrap() = None;
        *self.stats.lock().unwrap() = RecordingStats::default();
        *self.recording_start.lock().unwrap() = None;
        *self.pause_start.lock().unwrap() = None;
        *self.total_pause_duration.lock().unwrap() = std::time::Duration::ZERO;
        self.error_count.store(0, Ordering::SeqCst);
        self.recoverable_error_count.store(0, Ordering::SeqCst);

        // Clear buffer pool to free memory
        self.buffer_pool.clear();
    }
}

impl Default for RecordingState {
    fn default() -> Self {
        Self {
            #[cfg(target_os = "linux")]
            capture_cancel: Mutex::new(Arc::new(AtomicBool::new(false))),
            is_recording: AtomicBool::new(false),
            is_paused: AtomicBool::new(false),
            microphone_device: Mutex::new(None),
            system_device: Mutex::new(None),
            input_activity: Mutex::default(),
            vocabulary: Default::default(),
            tracks: Default::default(),
            replay: Default::default(),
            transcript_provenance: Mutex::default(),
            audio_sender: Mutex::new(None),
            buffer_pool: AudioBufferPool::new(16, 48000), // Pool of 16 buffers with 48kHz samples capacity
            error_count: AtomicU32::new(0),
            recoverable_error_count: AtomicU32::new(0),
            last_error: Mutex::new(None),
            error_callback: Mutex::new(None),
            stats: Mutex::new(RecordingStats::default()),
            recording_start: Mutex::new(None),
            pause_start: Mutex::new(None),
            total_pause_duration: Mutex::new(std::time::Duration::ZERO),
        }
    }
}

// Thread-safe cloning for RecordingStats
impl Clone for RecordingStats {
    fn clone(&self) -> Self {
        Self {
            chunks_processed: self.chunks_processed,
            total_duration: self.total_duration,
            last_activity: self.last_activity,
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_capture_error_tests {
    use super::*;

    fn audio_chunk() -> AudioChunk {
        AudioChunk {
            data: vec![0.25, -0.25],
            sample_rate: 48_000,
            timestamp: 1.0,
            chunk_id: 1,
            device_type: DeviceType::Microphone,
        }
    }

    #[test]
    fn native_errors_preserve_recording_audio_and_diagnostics() {
        let state = RecordingState::new();
        let (sender, mut receiver) = mpsc::unbounded_channel();
        state.set_audio_sender(sender);
        state.start_recording().unwrap();
        let callbacks = Arc::new(AtomicU32::new(0));
        let callback_count = callbacks.clone();
        state.set_error_callback(move |error| {
            assert!(matches!(error, AudioError::LinuxCapture(_)));
            callback_count.fetch_add(1, Ordering::SeqCst);
        });

        for index in 0..20 {
            let message = format!("Native capture failed {index}");
            state.report_error(AudioError::LinuxCapture(message.clone()));

            assert!(state.is_active());
            assert_eq!(state.get_error_count(), 0);
            assert_eq!(state.get_recoverable_error_count(), 0);
            assert!(!state.has_fatal_error());
            assert!(matches!(
                state.get_last_error(),
                Some(AudioError::LinuxCapture(actual)) if actual == message
            ));
            assert_eq!(callbacks.load(Ordering::SeqCst), index + 1);
            state.send_audio_chunk(audio_chunk()).unwrap();
            assert_eq!(receiver.try_recv().unwrap().data, vec![0.25, -0.25]);
        }
    }

    #[test]
    fn native_errors_do_not_consume_or_reset_ordinary_error_budget() {
        let state = RecordingState::new();
        let (sender, mut receiver) = mpsc::unbounded_channel();
        state.set_audio_sender(sender);
        state.start_recording().unwrap();
        let callbacks = Arc::new(AtomicU32::new(0));
        let callback_count = callbacks.clone();
        state.set_error_callback(move |_| {
            callback_count.fetch_add(1, Ordering::SeqCst);
        });

        for count in 1..=9 {
            state.report_error(AudioError::ProcessingFailed);
            state.report_error(AudioError::LinuxCapture("Native capture failed".to_owned()));

            assert!(state.is_active());
            assert_eq!(state.get_error_count(), count);
            assert_eq!(state.get_recoverable_error_count(), count);
            assert_eq!(callbacks.load(Ordering::SeqCst), count * 2);
            assert!(matches!(
                state.get_last_error(),
                Some(AudioError::LinuxCapture(_))
            ));
            state.send_audio_chunk(audio_chunk()).unwrap();
            assert_eq!(receiver.try_recv().unwrap().data, vec![0.25, -0.25]);
        }

        state.report_error(AudioError::ProcessingFailed);

        assert!(!state.is_recording());
        assert_eq!(state.get_error_count(), 10);
        assert_eq!(state.get_recoverable_error_count(), 10);
        assert_eq!(callbacks.load(Ordering::SeqCst), 19);
        assert!(matches!(
            state.get_last_error(),
            Some(AudioError::ProcessingFailed)
        ));
        assert!(state.send_audio_chunk(audio_chunk()).is_err());
        assert!(matches!(
            receiver.try_recv(),
            Err(mpsc::error::TryRecvError::Disconnected)
        ));
    }
}
#[cfg(test)]
mod input_activity_tests {
    use super::*;

    #[test]
    fn stall_recovery_requires_missing_buffers_and_rearms_after_flow() {
        let start = Instant::now();
        let mut input = InputActivity { monitoring_since: Some(start), ..Default::default() };
        let later = start + Duration::from_secs(10);
        input.observe(later, &[0.; 128]);
        assert!(!input.begin_retry(later, true));
        let stalled = later + Duration::from_secs(7);
        assert_eq!(input.snapshot(stalled, None).interrupted_for, Some(7.0));
        assert!(!input.snapshot(stalled, Some("paused")).interrupted);
        assert!(input.begin_retry(stalled, false));
        assert!(!input.begin_retry(stalled, true));
        input.recovering = false;
        assert!(!input.begin_retry(stalled, false));
        assert!(input.begin_retry(stalled, true));
        input.recovering = false;
        input.observe(stalled, &[0.; 128]);
        assert!(input.begin_retry(stalled + Duration::from_secs(8), false));
    }

    #[test]
    fn recording_inputs_report_signal_silence_and_stale_streams_independently() {
        let mut microphone = InputActivity::default();
        let mut system = InputActivity::default();
        let start = Instant::now();

        microphone.observe(start, &[0.08; 64]);
        system.observe(start, &[0.0; 64]);
        assert_eq!(microphone.snapshot(start, None).status, "receiving");
        assert_eq!(system.snapshot(start, None).status, "quiet");

        let later = start + Duration::from_secs(1);
        microphone.observe(later, &[0.0; 64]);
        system.observe(later, &[0.06; 64]);
        assert_eq!(microphone.snapshot(later, None).status, "quiet");
        assert_eq!(system.snapshot(later, None).status, "receiving");

        let stale = later + Duration::from_secs(3);
        assert_eq!(system.snapshot(stale, None).status, "unavailable");
        assert_eq!(system.snapshot(later, Some("paused")).level, 0.0);
        assert_eq!(system.snapshot(later, Some("off")).status, "off");
    }
}
