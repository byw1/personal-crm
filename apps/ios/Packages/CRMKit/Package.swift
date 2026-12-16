// swift-tools-version:5.9
import PackageDescription

// Everything the iPhone app, its widgets, its share extension and Siri share:
// the data the phone keeps offline, the server API, the queue of writes made
// offline, and the answers Siri gives. Foundation only, so `swift test` runs
// anywhere (CI runs it on macOS; it also runs on Linux).
let package = Package(
    name: "CRMKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "CRMKit", targets: ["CRMKit"])],
    targets: [
        .target(name: "CRMKit"),
        .testTarget(name: "CRMKitTests", dependencies: ["CRMKit"], resources: [.copy("Fixtures")]),
    ]
)
