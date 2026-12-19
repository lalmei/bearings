import FluidAudio
import Foundation

private struct Turn: Encodable {
    let speaker: Int
    let start: Double
    let end: Double
}

private struct SpeakerWindow: Encodable {
    let end: Double
    let turns: [Turn]
}

@main
struct BearingsDiarizer {
    static func main() async {
        do {
            let args = CommandLine.arguments
            if args.count == 5, args[1] == "--cohere" {
                try await CohereRunner.run(modelName: args[2], directory: args[3], languageCode: args[4])
            } else if args.count == 3, args[1] == "--embed" {
                // A separate process keeps optional voice recognition off the caption path.
                let models = try CampPlusModels.load(from: URL(fileURLWithPath: args[2]))
                let audio = try samples(FileHandle.standardInput.readDataToEndOfFile())
                guard (64_000...128_000).contains(audio.count) else { throw CocoaError(.fileReadCorruptFile) }
                let vector = try await CampPlusEmbedder(models: models).embed(audio: audio)
                FileHandle.standardOutput.write(try JSONEncoder().encode(vector))
            } else if args.count == 3, args[1] == "--live" {
                let diarizer = try await makeDiarizer(.fast32, directory: args[2])
                try stream(diarizer)
            } else if args.count == 4 {
                let input = try Data(contentsOf: URL(fileURLWithPath: args[1]), options: .mappedIfSafe)
                let diarizer = try await makeDiarizer(.fast128, directory: args[2])
                let (probs, frames) = try diarizer.processComplete(samples(input))
                let turns = speakerTurns(probs, frames: frames)
                try JSONEncoder().encode(turns).write(to: URL(fileURLWithPath: args[3]), options: .atomic)
            } else {
                throw CocoaError(.fileReadInvalidFileName)
            }
        } catch {
            let message = CommandLine.arguments.dropFirst().first == "--cohere"
                ? "Cohere transcription failed.\n"
                : "Nemotron diarization failed.\n"
            FileHandle.standardError.write(Data(message.utf8))
            exit(1)
        }
    }

    private static func makeDiarizer(_ preset: Nemotron3Config, directory: String) async throws -> Nemotron3Diarizer {
        var config = preset
        config.modelFileName = "monolithic/v2/" + config.modelFileName
        let models = try await Nemotron3Models.load(config: config, directory: URL(fileURLWithPath: directory))
        return Nemotron3Diarizer(config: config, models: models)
    }

    static func samples(_ input: Data) throws -> [Float] {
        guard !input.isEmpty, input.count.isMultiple(of: 4) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return input.withUnsafeBytes { bytes in
            stride(from: 0, to: bytes.count, by: 4).map {
                Float(bitPattern: UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: $0, as: UInt32.self)))
            }
        }
    }

    private static func speakerTurns(
        _ probs: [Float], frames: Int, offsetFrames: Int = 0, minDuration: Float = 0.2
    ) -> [Turn] {
        Nemotron3Diarizer.segments(probabilities: probs, frameCount: frames, minDurationSeconds: minDuration).map {
            // Snap to the model's 10 ms frame clock before adding the stream offset.
            Turn(
                speaker: $0.speakerIndex,
                start: (Double(offsetFrames) + (Double($0.startSeconds) * 100).rounded()) / 100,
                end: (Double(offsetFrames) + (Double($0.endSeconds) * 100).rounded()) / 100
            )
        }
    }

    private static func stream(_ diarizer: Nemotron3Diarizer) throws {
        var pending = Data()
        var offsetFrames = 0
        let encoder = JSONEncoder()
        func publish(_ results: [Nemotron3ChunkResult]) throws {
            for result in results where result.frameCount > 0 {
                let turns = speakerTurns(
                    result.probabilities, frames: result.frameCount,
                    offsetFrames: offsetFrames, minDuration: 0
                )
                offsetFrames += result.frameCount
                let window = SpeakerWindow(end: Double(offsetFrames) / 100, turns: turns)
                var line = try encoder.encode(window)
                line.append(0x0A)
                try FileHandle.standardOutput.write(contentsOf: line)
            }
        }
        while let input = try FileHandle.standardInput.read(upToCount: 6400), !input.isEmpty {
            pending.append(input)
            let complete = pending.count - pending.count % 4
            if complete > 0 {
                diarizer.appendAudio(try samples(pending.prefix(complete)))
                pending.removeFirst(complete)
                try publish(diarizer.processBufferedAudio())
            }
        }
        guard pending.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        try publish(diarizer.finishStream())
    }
}
