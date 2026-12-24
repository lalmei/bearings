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
                try stream(diarizer, from: .standardInput, live: true)
            } else if args.count == 4 {
                // Accept the existing CLI file argument as well as the app's PCM pipe.
                let input = args[1] == "--final" ? FileHandle.standardInput
                    : try FileHandle(forReadingFrom: URL(fileURLWithPath: args[1]))
                let diarizer = try await makeDiarizer(.fast128, directory: args[2])
                let turns = try stream(diarizer, from: input, live: false)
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

    @discardableResult
    private static func stream(
        _ diarizer: Nemotron3Diarizer, from source: FileHandle, live: Bool
    ) throws -> [Turn] {
        var tracks = [[Turn]](repeating: [], count: 8)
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
                if !live {
                    // Each window can end mid-word. Join tracks before applying the
                    // batch 200 ms threshold, including overlapping speakers.
                    for turn in turns {
                        let i = turn.speaker
                        if let last = tracks[i].last, last.end == turn.start {
                            tracks[i].removeLast()
                            tracks[i].append(Turn(speaker: i, start: last.start, end: turn.end))
                        } else {
                            tracks[i].append(turn)
                        }
                    }
                    continue
                }
                let window = SpeakerWindow(end: Double(offsetFrames) / 100, turns: turns)
                var line = try encoder.encode(window)
                line.append(0x0A)
                try FileHandle.standardOutput.write(contentsOf: line)
            }
        }
        while try autoreleasepool(invoking: { () throws -> Bool in
            guard let input = try source.read(upToCount: live ? 6400 : 65536), !input.isEmpty else {
                return false
            }
            pending.append(input)
            let complete = pending.count - pending.count % 4
            if complete > 0 {
                diarizer.appendAudio(try samples(pending.prefix(complete)))
                // Data.removeFirst retains the consumed prefix. Copy only the
                // zero to three bytes of an incomplete float into fresh storage.
                pending = Data(pending.suffix(pending.count - complete))
                try publish(diarizer.processBufferedAudio())
            }
            return true
        }) {}
        guard pending.isEmpty else { throw CocoaError(.fileReadCorruptFile) }
        try publish(diarizer.finishStream())
        guard live || offsetFrames > 0 else { throw CocoaError(.fileReadCorruptFile) }
        return tracks.flatMap { $0 }.filter {
            (($0.end - $0.start) * 100).rounded() >= 20
        }.sorted { $0.start < $1.start }
    }
}
