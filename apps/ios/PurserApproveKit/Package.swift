// swift-tools-version:5.9
// PurserApproveKit: the reference for the post-quantum approval leg in Purser's iOS app (docs/security/app-enclave.md).
// CODE ONLY: it has never been built or run. It was written where no Xcode, iOS SDK or Apple device exists, against
// Apple's documentation as read on 4 Dec 2026; the owner builds it in the real app and runs it on a device before
// relying on any of it. It uses only API names Apple documents (CryptoKit SecureEnclave.MLDSA65, iOS 26; DeviceCheck
// DCAppAttestService; Security SecAccessControlCreateWithFlags). The server it talks to is src/passkey/appEnclave.ts;
// the exact bytes it must produce are test/fixtures/app-enclave/leg-signature.json.
import PackageDescription

let package = Package(
    name: "PurserApproveKit",
    platforms: [.iOS("26.0")],
    products: [.library(name: "PurserApproveKit", targets: ["PurserApproveKit"])],
    targets: [.target(name: "PurserApproveKit")]
)
