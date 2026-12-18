//! Sparse, word-boundary-aware contextual bias for the greedy TDT decoder.
//! The token index belongs to the model. User terms and prefix state live only
//! for this utterance and cannot affect imports or another recording.
use std::collections::HashMap;

pub(super) type TokenIndex = HashMap<String, usize>;

pub(super) fn index(vocab: &[String]) -> TokenIndex {
    vocab
        .iter()
        .enumerate()
        .filter(|(_, piece)| !piece.is_empty() && !piece.starts_with('<'))
        .map(|(id, piece)| (piece.clone(), id))
        .collect()
}

struct Edge {
    id: usize,
    next: usize,
    bonus: f32,
}

#[derive(Default)]
pub(super) struct Bias {
    edges: Vec<Vec<Edge>>,
    active: Vec<usize>,
    next: Vec<usize>,
}

impl Bias {
    pub(super) fn new(terms: &[String], index: &TokenIndex) -> Self {
        let mut bias = Self::default();
        if terms.is_empty() {
            return bias;
        }
        bias.edges.push(Vec::new());
        for term in terms {
            // SentencePiece's word marker has already been converted to a space.
            let word = format!(" {term}");
            bias.add(&word, index);
            let lower = word.to_lowercase();
            if word != lower {
                bias.add(&lower, index);
            }
        }
        bias
    }

    fn add(&mut self, word: &str, index: &TokenIndex) {
        // Work backwards so every offered token has a valid path to the end.
        // Multiple segmentations can share the same remaining suffix.
        let base = self.edges.len();
        self.edges.resize_with(base + word.len(), Vec::new);
        for (start, _) in word.char_indices().rev() {
            let node = if start == 0 { 0 } else { base + start };
            for (pos, ch) in word[start..].char_indices() {
                let end = start + pos + ch.len_utf8();
                let finished = end == word.len();
                if !finished && self.edges[base + end].is_empty() {
                    continue;
                }
                let Some(&id) = index.get(&word[start..end]) else {
                    continue;
                };
                let bonus = if word[start..end].trim().is_empty() {
                    0.0
                } else if start == 0 {
                    0.35
                } else if finished {
                    1.1
                } else {
                    1.0
                };
                self.edges[node].push(Edge {
                    id,
                    next: if finished { 0 } else { base + end },
                    bonus,
                });
            }
        }
    }

    fn candidates(&self) -> impl Iterator<Item = &Edge> {
        std::iter::once(&0)
            .chain(self.active.iter())
            .flat_map(|&node| self.edges[node].iter())
    }

    pub(super) fn choose(&mut self, logits: &[f32], greedy: i32, blank: i32) -> i32 {
        // Never turn a blank frame into speech. Skip duration logits entirely.
        if greedy == blank || self.edges.is_empty() {
            return greedy;
        }
        let mut best = greedy;
        let mut score = logits[greedy as usize];
        for edge in self.candidates() {
            // Compare against the original logit so overlapping terms cannot stack bonuses.
            let Some(&raw) = logits.get(edge.id) else {
                continue;
            };
            let candidate = raw + edge.bonus;
            if candidate > score {
                best = edge.id as i32;
                score = candidate;
            }
        }
        let mut next = std::mem::take(&mut self.next);
        next.clear();
        for edge in self.candidates() {
            if edge.id == best as usize && edge.next != 0 && !next.contains(&edge.next) {
                next.push(edge.next);
            }
        }
        self.next = std::mem::replace(&mut self.active, next);
        best
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hints() -> Bias {
        let vocab = [
            "<blk>", " Sure", "Werx", " works", "S", "ure", " ", " other",
        ]
        .map(String::from);
        Bias::new(&["SureWerx".into(), "SureWerx".into()], &index(&vocab))
    }

    #[test]
    fn only_close_scores_can_change_and_blanks_keep_context() {
        let mut bias = hints();
        let scores = [0., 1., 0., 1.6, 0., 0., 0., 0.];
        assert_eq!(bias.choose(&scores, 3, 0), 3);
        assert_eq!(bias.choose(&[0., 1.4, 0., 1.6, 0., 0., 0., 0.], 3, 0), 1);
        assert_eq!(bias.choose(&[1.; 8], 0, 0), 0);
        let close = [0., 0., 1., 1.9, 0., 0., 0., 0.];
        assert_eq!(bias.choose(&close, 3, 0), 2);
        assert_eq!(bias.choose(&close, 3, 0), 3);
        assert_eq!(Bias::default().choose(&close, 3, 0), 3);
    }

    #[test]
    fn split_tokens_need_a_word_boundary_and_a_matching_prefix() {
        let mut bias = hints();
        let mut logits = [0.; 8];
        for id in [6, 4, 5] {
            logits.fill(0.);
            logits[id] = 10.;
            assert_eq!(bias.choose(&logits, id as i32, 0), id as i32);
        }
        let close = [0., 0., 1., 1.9, 0., 0., 0., 0.];
        assert_eq!(bias.choose(&close, 3, 0), 2);
        assert_eq!(bias.choose(&[0., 10., 0., 0., 0., 0., 0., 0.], 1, 0), 1);
        assert_eq!(bias.choose(&[0., 0., 0., 0., 0., 0., 0., 10.], 7, 0), 7);
        assert_eq!(bias.choose(&close, 3, 0), 3);
    }
}
