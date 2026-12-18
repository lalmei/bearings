//! AVAudioEngine voice processing follows the system default microphone.
//! An explicit selection that differs from that default must stay on CPAL.
use super::{pipeline::AudioCapture, recording_state::DeviceType, AudioDevice, RecordingState};
use cidre::{av::audio, ns, objc};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

pub struct VoiceCapture {
    cancel: Arc<AtomicBool>,
    done: Option<oneshot::Receiver<()>>,
}

impl Drop for VoiceCapture {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::Release);
    }
}

impl VoiceCapture {
    pub(super) async fn open(device: Arc<AudioDevice>, state: Arc<RecordingState>) -> Option<Self> {
        let (ready, started) = oneshot::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let stop = cancel.clone();
        // A malfunctioning device can block inside CoreAudio itself. Don't
        // let that stall the async runtime or wait indefinitely at shutdown.
        let (finished, done) = oneshot::channel();
        std::thread::Builder::new()
            .name("voice-capture".into())
            .spawn(move || {
                // Keep all AVAudioEngine objects on this thread for setup and teardown.
                objc::ar_pool(|| {
                    let _ = ns::try_catch(|| run(device, &state, stop, ready));
                });
                state.tracks.processing.store(false, Ordering::Release);
                let _ = finished.send(());
            })
            .ok()?;
        let mut handle = Self {
            cancel,
            done: Some(done),
        };
        if matches!(
            tokio::time::timeout(Duration::from_secs(3), started).await,
            Ok(Ok(()))
        ) {
            Some(handle)
        } else {
            handle.stop().await;
            None
        }
    }

    pub(super) async fn stop(&mut self) {
        self.cancel.store(true, Ordering::Release);
        if let Some(done) = self.done.take() {
            let _ = tokio::time::timeout(Duration::from_secs(1), done).await;
        }
    }
}

fn run(
    device: Arc<AudioDevice>,
    state: &Arc<RecordingState>,
    stop: Arc<AtomicBool>,
    ready: oneshot::Sender<()>,
) -> Option<()> {
    let selected = || super::default_input_device().is_ok_and(|d| d.name == device.name);
    if !selected() || stop.load(Ordering::Acquire) {
        return None;
    }
    let mut engine = audio::Engine::new();
    let mut input = engine.input_node();
    input.set_vp_enabled(true).ok()?;
    if !input.is_vp_enabled() || !selected() || stop.load(Ordering::Acquire) {
        return None;
    }
    let format = input.output_format_for_bus(0);
    let rate = format.absd().sample_rate;
    if format.common_format() != audio::CommonFormat::PcmF32
        || format.channel_count() == 0
        || format.is_interleaved()
        || !(8000.0..=192000.0).contains(&rate)
    {
        return None;
    }
    let capture = AudioCapture::new(
        device.clone(),
        state.clone(),
        rate as u32,
        1,
        DeviceType::Microphone,
        None,
    );

    // The tap only copies PCM into preallocated buffers and hands them off.
    // Never allocate, resample, run DSP, or block waiting for the consumer here.
    let (free, mut available) = mpsc::channel(8);
    let (push, mut audio_rx) = mpsc::channel(8);
    let pool = state.get_buffer_pool();
    for _ in 0..8 {
        free.try_send(pool.get_buffer()).ok()?;
    }
    let active = state.clone();
    let cancelled = stop.clone();
    let overrun = Arc::new(AtomicBool::new(false));
    let dropped = overrun.clone();
    input
        .install_tap_on_bus(0, 1024, None, move |pcm, _| {
            if cancelled.load(Ordering::Acquire) || !active.is_active() {
                return;
            }
            let Some(samples) = pcm.data_f32_at(0) else {
                return;
            };
            let Ok(mut buffer) = available.try_recv() else {
                dropped.store(true, Ordering::Release);
                return;
            };
            if samples.len() > buffer.capacity() {
                dropped.store(true, Ordering::Release);
                return;
            }
            buffer.clear();
            buffer.extend_from_slice(samples);
            let _ = push.try_send(buffer);
        })
        .ok()?;
    engine.prepare();
    if stop.load(Ordering::Acquire)
        || engine.start().is_err()
        || !selected()
        || stop.load(Ordering::Acquire)
    {
        engine.stop();
        let _ = input.remove_tap_on_bus(0);
        return None;
    }
    state.tracks.processing.store(true, Ordering::Release);
    if ready.send(()).is_ok() {
        let mut route_check = Instant::now();
        while !stop.load(Ordering::Acquire)
            && state.is_recording()
            && !overrun.load(Ordering::Acquire)
        {
            // Voice processing follows system routing. On a route change or
            // an overrun, let the existing input monitor reopen the originally
            // selected microphone with the device-specific capture backend.
            if route_check.elapsed() >= Duration::from_millis(500) {
                if !selected() || stop.load(Ordering::Acquire) {
                    break;
                }
                route_check = Instant::now();
            }
            match audio_rx.try_recv() {
                Ok(buffer) => {
                    if state.is_active() {
                        capture.process_audio_data(&buffer);
                    }
                    let _ = free.try_send(buffer);
                }
                Err(mpsc::error::TryRecvError::Empty) => {
                    std::thread::sleep(Duration::from_millis(5))
                }
                Err(mpsc::error::TryRecvError::Disconnected) => break,
            }
        }
    }
    engine.stop();
    let _ = input.remove_tap_on_bus(0);
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancelling_voice_capture_does_not_wait_forever_on_a_stuck_device() {
        let (worker, done) = oneshot::channel();
        let cancel = Arc::new(AtomicBool::new(false));
        let mut capture = VoiceCapture {
            cancel: cancel.clone(),
            done: Some(done),
        };
        tokio::time::timeout(Duration::from_secs(2), capture.stop())
            .await
            .unwrap();
        assert!(cancel.load(Ordering::Acquire));
        assert!(worker.send(()).is_err());
    }
}
