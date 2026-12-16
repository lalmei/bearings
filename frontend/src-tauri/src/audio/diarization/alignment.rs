#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Turn {
    pub(super) speaker: usize,
    pub(super) start: f64,
    pub(super) end: f64,
}

pub struct Timeline {
    speakers: [Vec<(f64, f64)>; 8],
}

impl Timeline {
    pub fn new(turns: &[Turn]) -> Self {
        let mut speakers: [Vec<(f64, f64)>; 8] = Default::default();
        for t in turns {
            if t.speaker < 8
                && t.start.is_finite()
                && t.end.is_finite()
                && t.start >= 0.0
                && t.end > t.start
            {
                speakers[t.speaker].push((t.start, t.end));
            }
        }
        for track in &mut speakers {
            track.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
            let mut merged: Vec<(f64, f64)> = Vec::with_capacity(track.len());
            for (start, end) in track.drain(..) {
                if let Some(last) = merged.last_mut() {
                    if start <= last.1 {
                        last.1 = last.1.max(end);
                        continue;
                    }
                }
                merged.push((start, end));
            }
            *track = merged;
        }
        Self { speakers }
    }

    // Distinguish silence (an earlier label may still be useful) from competing voices.
    pub fn has_speech(&self, start: f64, end: f64) -> bool {
        self.speakers.iter().any(|track| {
            let first = track.partition_point(|&(_, e)| e <= start);
            track.get(first).is_some_and(|&(s, _)| s < end)
        })
    }

    pub fn speaker(&self, start: f64, end: f64) -> Option<usize> {
        if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
            return None;
        }
        let span = end - start;
        let mut best = (0, 0.0_f64);
        let mut runner_up = 0.0_f64;
        for (speaker, track) in self.speakers.iter().enumerate() {
            let first = track.partition_point(|&(_, e)| e <= start);
            let covered: f64 = track[first..]
                .iter()
                .take_while(|&&(s, _)| s < end)
                .map(|&(s, e)| end.min(e) - start.max(s))
                .sum();
            if covered > best.1 {
                runner_up = best.1;
                best = (speaker, covered);
            } else {
                runner_up = runner_up.max(covered);
            }
        }
        // Reject short coincidences, ties and segments with substantial cross-talk.
        (best.1 >= span * 0.55 && best.1 - runner_up >= span * 0.2).then_some(best.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn turn(speaker: usize, start: f64, end: f64) -> Turn {
        Turn {
            speaker,
            start,
            end,
        }
    }
    #[test]
    fn labels_clear_segments_but_not_split_or_silent_ones() {
        let t = Timeline::new(&[turn(0, 1., 4.), turn(1, 4., 9.), turn(1, 7., 9.)]);
        assert_eq!(t.speaker(1., 3.), Some(0));
        assert_eq!(t.speaker(5., 8.), Some(1));
        assert_eq!(t.speaker(3., 5.), None);
        assert_eq!(t.speaker(10., 11.), None);
        assert_eq!(t.speaker(1., 1.), None);
        assert_eq!(t.speaker(f64::NAN, 8.), None);
    }
    #[test]
    fn duplicates_and_overlapping_voices_are_not_false_evidence() {
        let t = Timeline::new(&[
            turn(0, 1., 3.),
            turn(0, 1., 3.),
            turn(1, 1., 3.),
            turn(8, 4., 8.),
        ]);
        assert_eq!(t.speaker(1., 3.), None);
        assert_eq!(t.speaker(1., 5.), None);
        assert_eq!(t.speaker(4., 7.), None);
    }
}
