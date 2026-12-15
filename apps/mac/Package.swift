// swift-tools-version:5.9
//
// The Mac app: a menu bar app and window that run the CRM on this Mac.
// Build the real, double-clickable app and disk image with scripts/build.sh;
// `swift build` alone compiles the executable without the bundled server.
import PackageDescription

let package = Package(
    name: "CRMMac",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "CRMMac",
            path: "Sources/CRMMac"
        ),
    ]
)
