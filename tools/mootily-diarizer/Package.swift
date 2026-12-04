// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "MootilyDiarizer",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "mootily-diarizer", targets: ["MootilyDiarizer"])],
    dependencies: [.package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.5", traits: ["Diarizer"])],
    targets: [.executableTarget(name: "MootilyDiarizer", dependencies: [
        .product(name: "FluidAudio", package: "FluidAudio"),
    ])]
)
