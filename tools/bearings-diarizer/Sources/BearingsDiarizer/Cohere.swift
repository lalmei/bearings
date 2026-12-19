import FluidAudio
import Foundation

enum CohereRunner {
    static func run(modelName: String, directory: String, languageCode: String) async throws {
        guard let model = CohereAsrConfig.Model(rawValue: modelName), model.detectsLanguage else {
            throw CocoaError(.fileReadCorruptFile)
        }
        let language = CohereAsrConfig.Language(rawValue: languageCode)
        guard language != nil || languageCode == "auto" else {
            throw CocoaError(.fileReadCorruptFile)
        }

        let root = URL(fileURLWithPath: directory, isDirectory: true)
        let pipeline = CoherePipeline()
        let models = try await CoherePipeline.loadModels(
            encoderDir: root, decoderDir: root, vocabDir: root, model: model, wordTimestamps: false)
        let reply = FileHandle.standardOutput
        try reply.write(contentsOf: Data("true\n".utf8))

        let input = FileHandle.standardInput
        let encoder = JSONEncoder()
        while let header = try readExactly(4, from: input) {
            let count = header.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
            guard (1...560_000).contains(count),
                  let audio = try readExactly(Int(count) * 4, from: input) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let result = try await pipeline.transcribe(audio: BearingsDiarizer.samples(audio), models: models, language: language)
            guard result.cappedWindows == 0 else { throw CocoaError(.fileReadCorruptFile) }
            var line = try encoder.encode(result.text)
            line.append(0x0A)
            try reply.write(contentsOf: line)
        }
    }

    private static func readExactly(_ count: Int, from input: FileHandle) throws -> Data? {
        var data = Data()
        while data.count < count {
            guard let chunk = try input.read(upToCount: count - data.count), !chunk.isEmpty else {
                if data.isEmpty { return nil }
                throw CocoaError(.fileReadCorruptFile)
            }
            data.append(chunk)
        }
        return data
    }
}
