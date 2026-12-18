//! A snapshot belongs to one recording, never to the shared inference engine.
use std::sync::Arc;
use tokio::sync::watch;

#[derive(Default)]
pub struct Vocabulary {
    pub(crate) terms: Vec<String>,
    pub(crate) prompt: String,
    spellings: std::collections::HashMap<String, usize>,
}

impl Vocabulary {
    pub(crate) fn new(words: Vec<String>) -> Self {
        let terms = bounded_terms(words);
        let prompt = terms.join(", ");
        let mut spellings = std::collections::HashMap::new();
        for (i, term) in terms.iter().enumerate() {
            if term.chars().any(char::is_uppercase)
                && term.chars().all(|ch| ch.is_alphanumeric() || ch == ' ')
            {
                spellings
                    .entry(term.replace(' ', "").to_lowercase())
                    .or_insert(i);
            }
        }
        Self {
            terms,
            prompt,
            spellings,
        }
    }

    // Restore exact spelling and compound word boundaries only. Never turn
    // phonetic approximations into names or match part of another word.
    pub(crate) fn spell(&self, text: String) -> String {
        if self.spellings.is_empty() {
            return text;
        }
        static WORD: once_cell::sync::Lazy<regex::Regex> = once_cell::sync::Lazy::new(|| {
            regex::Regex::new(r"\w+").expect("constant word pattern")
        });
        let words: Vec<_> = WORD.find_iter(&text).collect();
        let mut output = String::new();
        let mut copied = 0;
        for (i, word) in words.iter().enumerate() {
            if word.start() < copied {
                continue;
            }
            let mut key = String::new();
            let mut end = word.start();
            let mut matched = None;
            for piece in words.iter().skip(i).take(8) {
                // Only join across spaces. Require a capitalized next word
                // for splits outside the user's own compound boundaries.
                if end != word.start() && &text[end..piece.start()] != " " {
                    break;
                }
                key.push_str(&piece.as_str().to_lowercase());
                end = piece.end();
                if let Some(&idx) = self.spellings.get(&key) {
                    let term = &self.terms[idx];
                    let raw = &text[word.start()..end];
                    let named_phrase = term.contains(' ')
                        && raw.split_whitespace().count() > term.split_whitespace().count()
                        && raw
                            .split_whitespace()
                            .all(|w| w.starts_with(char::is_uppercase))
                        && raw.split_whitespace().last() == term.split_whitespace().last();
                    if raw.to_lowercase() == term.to_lowercase()
                        || named_phrase
                        || camel_words(term).eq_ignore_ascii_case(raw)
                    {
                        matched = Some((term, end));
                    }
                }
                if key.len() > 200 {
                    break;
                }
            }
            if let Some((term, end)) = matched {
                output.push_str(&text[copied..word.start()]);
                output.push_str(term);
                copied = end;
            }
        }
        if copied == 0 {
            return text;
        }
        output.push_str(&text[copied..]);
        output
    }
}

fn camel_words(term: &str) -> String {
    let mut out = String::new();
    let mut lower = false;
    for ch in term.chars() {
        if lower && ch.is_uppercase() {
            out.push(' ');
        }
        lower = ch.is_lowercase();
        out.push(ch);
    }
    out
}

#[test]
fn spelling_is_literal_and_respects_word_boundaries() {
    let v = Vocabulary::new(
        [
            "FallSafe",
            "Bearings",
            "Northline Supply",
            "Jon",
            "Terreaux",
            "Another",
        ]
        .map(String::from)
        .to_vec(),
    );
    assert_eq!(
        v.spell("fall safe, bearings! North Line Supply.".into()),
        "FallSafe, Bearings! Northline Supply."
    );
    assert_eq!(
        v.spell("John may fall safely. Jonathon, Terreaux.".into()),
        "John may fall safely. Jonathon, Terreaux."
    );
    assert_eq!(
        v.spell("Fall. Safe. An Other".into()),
        "Fall. Safe. An Other"
    );
}

#[cfg(test)]
fn vocabulary_prompt(words: Vec<String>) -> String {
    Vocabulary::new(words).prompt
}

pub(crate) struct LiveVocabulary(watch::Sender<Arc<Vocabulary>>);

impl Default for LiveVocabulary {
    fn default() -> Self {
        Self(watch::channel(Arc::default()).0)
    }
}

impl LiveVocabulary {
    pub(crate) fn update(&self, words: Vec<String>) {
        self.0.send_replace(Arc::new(Vocabulary::new(words)));
    }

    pub(crate) fn subscribe(&self) -> watch::Receiver<Arc<Vocabulary>> {
        self.0.subscribe()
    }
}

#[test]
fn edits_affect_future_chunks_only_and_survive_shutdown_drain() {
    let recording = LiveVocabulary::default();
    recording.update(vec!["Terreaux".into()]);
    let worker = recording.subscribe();
    let first = worker.borrow().clone();
    recording.update(vec!["SureWerx".into()]);
    assert_eq!(first.prompt, "Terreaux");
    assert_eq!(worker.borrow().prompt, "SureWerx");
    recording.update(vec![]);
    assert!(worker.borrow().terms.is_empty());
    recording.update(vec!["Léa".into()]);
    drop(recording);
    assert_eq!(worker.borrow().prompt, "Léa");
    assert!(LiveVocabulary::default()
        .subscribe()
        .borrow()
        .terms
        .is_empty());
}

// Keep the prompt small even when invoked outside the vocabulary editor.
fn bounded_terms(words: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut terms = Vec::new();
    let mut bytes = 0;
    for word in words {
        let word = word.trim();
        if word.is_empty()
            || word.chars().any(char::is_control)
            || word.chars().count() > 50
            || !seen.insert(word.to_lowercase())
        {
            continue;
        }
        bytes += word.len() + if terms.is_empty() { 0 } else { 2 };
        if bytes > 384 || terms.len() == 40 {
            break;
        }
        terms.push(word.to_owned());
    }
    terms
}

#[test]
fn vocabulary_is_bounded_and_preserves_spelling() {
    assert_eq!(
        vocabulary_prompt(vec![
            "  Såra ".into(),
            "SÅRA".into(),
            "a\0b".into(),
            "Jon".into()
        ]),
        "Såra, Jon"
    );
    assert!(
        vocabulary_prompt(
            (0..100)
                .map(|i| format!("Test phrase number {i}"))
                .collect()
        )
        .len()
            <= 384
    );
}
