import FluidAudio
import Foundation

private struct Turn: Encodable {
    let speaker: Int
    let start: Double
    let end: Double
}

@main
struct BearingsDiarizer {
    static func main() async {
        do {
            let args = CommandLine.arguments
            guard args.count == 4 else { throw CocoaError(.fileReadInvalidFileName) }
            let input = try Data(contentsOf: URL(fileURLWithPath: args[1]), options: .mappedIfSafe)
            guard !input.isEmpty, input.count.isMultiple(of: 4) else {
                throw CocoaError(.fileReadCorruptFile)
            }
            let audio = input.withUnsafeBytes { bytes in
                stride(from: 0, to: bytes.count, by: 4).map {
                    Float(bitPattern: UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: $0, as: UInt32.self)))
                }
            }
            var config = Nemotron3Config.fast128
            config.modelFileName = "monolithic/v2/" + config.modelFileName
            let models = try await Nemotron3Models.load(config: config, directory: URL(fileURLWithPath: args[2]))
            let diarizer = Nemotron3Diarizer(config: config, models: models)
            let (probs, frames) = try diarizer.processComplete(audio)
            let segments = Nemotron3Diarizer.segments(probabilities: probs, frameCount: frames)
            let turns = segments.map { Turn(speaker: $0.speakerIndex, start: Double($0.startSeconds), end: Double($0.endSeconds)) }
            try JSONEncoder().encode(turns).write(to: URL(fileURLWithPath: args[3]), options: .atomic)
        } catch {
            // Don't emit audio data, local file paths, or underlying model diagnostics.
            FileHandle.standardError.write(Data("Nemotron diarization failed.\n".utf8))
            exit(1)
        }
    }
}
