//! Decode off the async runtime. A single sinc filter carries its history
//! across packet boundaries, so no overlap buffers or parallel joins are needed.
use super::{audio_to_mono, decode_packets};
use crate::audio::audio_processing::sinc_resampler;
use anyhow::{ensure, Result};
use rubato::{Resampler, SincFixedIn};
use std::path::Path;

const RATE: u32 = 16_000;
const BLOCK: usize = 8192;

struct Converter {
    rate: u32,
    filter: Option<SincFixedIn<f32>>,
    pending: Vec<f32>,
    received: u64,
    delivered: u64,
}

impl Converter {
    fn new(rate: u32) -> Result<Self> {
        ensure!(rate != 0, "Invalid audio rate");
        let filter = if rate == RATE {
            None
        } else {
            Some(sinc_resampler(rate, RATE, BLOCK)?)
        };
        Ok(Self {
            rate,
            filter,
            pending: Vec::with_capacity(BLOCK),
            received: 0,
            delivered: 0,
        })
    }

    fn push(
        &mut self,
        mut samples: &[f32],
        mut send: impl FnMut(&[f32]) -> Result<()>,
    ) -> Result<()> {
        while !samples.is_empty() {
            let count = samples.len().min(BLOCK - self.pending.len());
            self.pending.extend_from_slice(&samples[..count]);
            self.received += count as u64;
            samples = &samples[count..];
            if self.pending.len() == BLOCK {
                self.process(&mut send)?;
            }
        }
        Ok(())
    }

    fn process(&mut self, send: &mut impl FnMut(&[f32]) -> Result<()>) -> Result<()> {
        for sample in &mut self.pending {
            if !sample.is_finite() {
                *sample = 0.0;
            }
        }
        let mut output;
        let mono = if let Some(filter) = &mut self.filter {
            self.pending.resize(BLOCK, 0.);
            output = filter.process(&[&self.pending], None)?;
            &mut output[0]
        } else {
            &mut self.pending
        };
        // Limit the padded tail to the actual duration. The first call produces
        // fewer frames due to sinc lookahead, including for exact block multiples.
        let wanted = self.received * RATE as u64 / self.rate as u64;
        mono.truncate((wanted - self.delivered) as usize);
        for sample in mono.iter_mut() {
            *sample = sample.clamp(-1., 1.);
        }
        if !mono.is_empty() {
            send(mono)?;
            self.delivered += mono.len() as u64;
        }
        self.pending.clear();
        Ok(())
    }

    fn finish(mut self, mut send: impl FnMut(&[f32]) -> Result<()>) -> Result<()> {
        while self.delivered < self.received * RATE as u64 / self.rate as u64 {
            let before = self.delivered;
            self.process(&mut send)?;
            ensure!(self.delivered > before, "Audio conversion stalled");
        }
        Ok(())
    }
}

/// The duration hint is for progress only. Return the true decoded duration.
pub(in crate::audio) fn stream_audio(
    path: &Path,
    mut send: impl FnMut(&[f32], Option<f64>) -> Result<()>,
) -> Result<f64> {
    let mut converter = None;
    let (_, _, duration) = decode_packets(path, None, true, |packet, rate, channels, hint| {
        if converter.is_none() {
            converter = Some(Converter::new(rate)?);
        }
        let converter = converter.as_mut().unwrap();
        let mono;
        let samples = if channels == 1 {
            packet
        } else {
            mono = audio_to_mono(packet, channels);
            &mono
        };
        converter.push(samples, |block| send(block, hint))
    })?;
    if let Some(converter) = converter {
        converter.finish(|block| send(block, Some(duration)))?;
    }
    Ok(duration)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn irregular_packets_and_sinc_tail_preserve_duration() {
        for rate in [8_000, 16_000, 24_000, 44_100, 48_000] {
            for len in [1, BLOCK - 1, BLOCK, BLOCK * 3 + 13] {
                let mut converter = Converter::new(rate).unwrap();
                let input = vec![0.3; len];
                let mut output = Vec::new();
                let mut write = |samples: &[f32]| {
                    output.extend_from_slice(samples);
                    Ok(())
                };
                for packet in input.chunks(731) {
                    converter.push(packet, &mut write).unwrap();
                }
                converter.finish(write).unwrap();
                assert_eq!(output.len(), len * 16000 / rate as usize);
                if output.len() > 1024 {
                    assert!(output[512..output.len() - 512]
                        .iter()
                        .all(|v| (v - 0.3).abs() < 0.001));
                }
            }
        }
    }

    #[test]
    fn stream_uses_decoded_he_aac_rate_and_stops_on_consumer_error() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/he_aac_48k_5s.m4a");
        let mut count = 0;
        let seconds = stream_audio(&path, |block, _| {
            count += block.len();
            Ok(())
        })
        .unwrap();
        assert!((seconds - 5.16).abs() < 0.5);
        assert!((seconds * 16000. - count as f64).abs() < 1.);
        let mut calls = 0;
        assert!(stream_audio(&path, |_, _| {
            calls += 1;
            anyhow::bail!("consumer stopped")
        })
        .is_err());
        assert_eq!(calls, 1);
    }

    #[test]
    fn two_hours_do_not_expand_the_conversion_buffer() {
        let mut converter = Converter::new(RATE).unwrap();
        let mut count = 0;
        let mut consume = |block: &[f32]| {
            assert!(block.len() <= BLOCK);
            count += block.len();
            Ok(())
        };
        for _ in 0..7200 {
            converter.push(&[0.; 16000], &mut consume).unwrap();
            assert_eq!(converter.pending.capacity(), BLOCK);
        }
        converter.finish(consume).unwrap();
        assert_eq!(count, 7200 * 16000);
    }
}
