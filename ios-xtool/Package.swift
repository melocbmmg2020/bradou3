// swift-tools-version: 6.0
// Bradou — app da guarnição para iPhone, instalado SEM App Store (xtool / SideStore).
import PackageDescription

let package = Package(
    name: "Bradou",
    platforms: [
        .iOS(.v17),
    ],
    products: [
        // Projeto xtool: exatamente uma biblioteca, que é o app.
        .library(name: "Bradou", targets: ["Bradou"]),
    ],
    targets: [
        .target(name: "Bradou"),
    ],
    swiftLanguageModes: [.v5]
)
