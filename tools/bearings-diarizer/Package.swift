// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "BearingsDiarizer",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "bearings-diarizer", targets: ["BearingsDiarizer"])],
    dependencies: [.package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.5", traits: ["Diarizer"])],
    targets: [.executableTarget(name: "BearingsDiarizer", dependencies: [
        .product(name: "FluidAudio", package: "FluidAudio"),
    ])]
)
