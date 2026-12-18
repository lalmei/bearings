// Synthetic, file-only candidate evaluation. Never request microphone access or download assets.
import AVFoundation
import Foundation
import Speech

struct Sample: Decodable {
    let id: String
    let terms: [String]
}

struct Output: Encodable {
    let id: String
    let engine = "Apple"
    let enabled: Bool
    let text: String
}

@available(macOS 26.0, *)
func recognize(_ file: AVAudioFile, locale: Locale, terms: [String]) async throws -> String {
    let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                        reportingOptions: [], attributeOptions: [])
    let analyzer = SpeechAnalyzer(modules: [transcriber])
    if !terms.isEmpty {
        let context = AnalysisContext()
        context.contextualStrings[.general] = terms
        try await analyzer.setContext(context)
    }
    let transcript = Task {
        var parts = [String]()
        for try await result in transcriber.results where result.isFinal {
            parts.append(String(result.text.characters))
        }
        return parts.joined(separator: " ")
    }
    do {
        if let end = try await analyzer.analyzeSequence(from: file) {
            try await analyzer.finalizeAndFinish(through: end)
        } else {
            await analyzer.cancelAndFinishNow()
            transcript.cancel()
            return ""
        }
        return try await transcript.value
    } catch {
        transcript.cancel()
        await analyzer.cancelAndFinishNow()
        throw error
    }
}

guard #available(macOS 26.0, *), SpeechTranscriber.isAvailable,
      let locale = await SpeechTranscriber.installedLocales.first(where: {
          $0.language.languageCode == "en" && $0.region == "US"
      }) else {
    FileHandle.standardError.write(Data("Apple Speech requires installed en-US assets on macOS 26+.\n".utf8))
    exit(1)
}
let fixtures = try Data(contentsOf: URL(fileURLWithPath: "fixtures.json"))
for sample in try JSONDecoder().decode([Sample].self, from: fixtures) {
    guard sample.id.range(of: "^[a-z0-9_-]+$", options: .regularExpression) != nil else { exit(1) }
    let url = URL(fileURLWithPath: "audio/\(sample.id).wav")
    for enabled in [false, true] {
        let text = try await recognize(AVAudioFile(forReading: url), locale: locale,
                                       terms: enabled ? sample.terms : [])
        let result = Output(id: sample.id, enabled: enabled, text: text)
        print("BENCH " + String(decoding: try JSONEncoder().encode(result), as: UTF8.self))
    }
}
