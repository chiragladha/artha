// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "ArthaKit",
    platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "ArthaKit", targets: ["ArthaKit"])],
    targets: [
        .target(name: "ArthaKit"),
        .testTarget(name: "ArthaKitTests", dependencies: ["ArthaKit"]),
    ]
)
