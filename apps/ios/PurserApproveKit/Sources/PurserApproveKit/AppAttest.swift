// Apple App Attest, the app's half (docs/security/app-enclave.md). Not built here: see Package.swift.
//
// Apple's API, as documented (read 4 Dec 2026), DeviceCheck:
//   DCAppAttestService.shared, .isSupported
//   func generateKey() async throws -> String                                       (the key id, base64)
//   func attestKey(_ keyId: String, clientDataHash: Data) async throws -> Data      (the attestation object)
//   func generateAssertion(_ keyId: String, clientDataHash: Data) async throws -> Data  (the assertion object)
// The app needs the App Attest entitlement (com.apple.developer.devicecheck.appattest-environment: "production" for
// the server's production policy). The server verifies the attestation against Apple's App Attest root, the App ID
// and the environment (src/passkey/appAttest.ts), and each assertion's counter.

import CryptoKit
import DeviceCheck
import Foundation

public enum AppAttestError: Error {
    case unsupported
    case malformedAssertion
}

public struct AppAttest {
    public let keyId: String

    /// Makes the App Attest key (in the Secure Enclave, by Apple's service). Keep `keyId` with the leg.
    public static func create() async throws -> AppAttest {
        guard DCAppAttestService.shared.isSupported else { throw AppAttestError.unsupported }
        return AppAttest(keyId: try await DCAppAttestService.shared.generateKey())
    }

    public init(keyId: String) { self.keyId = keyId }

    /// Asks Apple to attest the key over SHA-256 of `clientData` (the binding's client data, WireFormat.bindClientData).
    public func attest(clientData: Data) async throws -> Data {
        try await DCAppAttestService.shared.attestKey(keyId, clientDataHash: Data(SHA256.hash(data: clientData)))
    }

    /// An assertion over SHA-256 of `clientData` (the leg's clientDataJSON), and the counter inside it, which the leg
    /// must sign as its own counter.
    public func assertion(clientData: Data) async throws -> (assertion: Data, counter: UInt32) {
        let assertion = try await DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: Data(SHA256.hash(data: clientData)))
        guard let authData = MiniCBOR.byteString(named: "authenticatorData", in: assertion), authData.count >= 37 else {
            throw AppAttestError.malformedAssertion
        }
        let c = authData.subdata(in: (authData.startIndex + 33)..<(authData.startIndex + 37))
        let counter = c.reduce(UInt32(0)) { ($0 << 8) | UInt32($1) }
        return (assertion, counter)
    }
}

/// Just enough CBOR to read one byte string from App Attest's assertion map {"signature": bstr, "authenticatorData": bstr}.
enum MiniCBOR {
    static func byteString(named name: String, in data: Data) -> Data? {
        var i = data.startIndex
        func head() -> (major: UInt8, length: Int)? {
            guard i < data.endIndex else { return nil }
            let b = data[i]; i += 1
            let major = b >> 5, info = b & 0x1f
            var n: Int
            switch info {
            case 0..<24: n = Int(info)
            case 24, 25, 26:
                let size = info == 24 ? 1 : info == 25 ? 2 : 4
                guard i + size <= data.endIndex else { return nil }
                n = data[i..<(i + size)].reduce(0) { ($0 << 8) | Int($1) }
                i += size
            default: return nil
            }
            return (major, n)
        }
        guard let map = head(), map.major == 5 else { return nil }
        for _ in 0..<map.length {
            guard let k = head(), k.major == 3, i + k.length <= data.endIndex else { return nil }
            let key = String(data: data[i..<(i + k.length)], encoding: .utf8); i += k.length
            guard let v = head(), v.major == 2, i + v.length <= data.endIndex else { return nil }
            let value = data[i..<(i + v.length)]; i += v.length
            if key == name { return Data(value) }
        }
        return nil
    }
}
