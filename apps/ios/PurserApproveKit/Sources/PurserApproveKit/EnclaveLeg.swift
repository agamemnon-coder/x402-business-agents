// The post-quantum leg in the Secure Enclave (docs/security/app-enclave.md). Not built here: see Package.swift.
//
// Apple's API, as documented (read 4 Dec 2026):
//   SecureEnclave.MLDSA65.PrivateKey (CryptoKit, iOS 26.0+)
//     init(accessControl: SecAccessControl, authenticationContext: LAContext?) throws
//     init<D>(dataRepresentation: D, authenticationContext: LAContext?) throws
//     let dataRepresentation: Data            (an opaque handle to the Secure Enclave key, not the key itself)
//     let publicKey: MLDSA65.PublicKey        (.rawRepresentation: the FIPS 204 public key, 1952 bytes)
//     func signature<D>(for: D) throws -> Data
//   SecAccessControlCreateWithFlags(_:_:_:_:) with .privateKeyUsage and .biometryCurrentSet ("The item is invalidated
//   if fingers are added or removed for Touch ID, or if the user re-enrolls for Face ID").
// What the documentation does not say, and the owner must check on a device before relying on it:
//   - that .biometryCurrentSet is enforced for an ML-DSA Secure Enclave key at every signature(for:) (it is for P-256);
//   - that signature(for:) is pure ML-DSA-65 with the empty context and the FIPS 204 encoding (3309 bytes), which is
//     what the server verifies (RFC 9964). If not, the binding fails closed: the server verifies the binding signature.

import CryptoKit
import Foundation
import LocalAuthentication
import Security

public enum EnclaveLegError: Error {
    case secureEnclaveUnavailable
    case accessControl
    case keychain(OSStatus)
}

/// The leg: an ML-DSA-65 key that never leaves the Secure Enclave and signs only after Face ID or Touch ID.
public struct EnclaveLeg {
    let key: SecureEnclave.MLDSA65.PrivateKey

    /// Makes a new leg in the Secure Enclave, usable on this device only, after biometry of the currently enrolled person.
    public static func create() throws -> EnclaveLeg {
        guard SecureEnclave.isAvailable else { throw EnclaveLegError.secureEnclaveUnavailable }
        guard let access = SecAccessControlCreateWithFlags(
            nil,
            kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            [.privateKeyUsage, .biometryCurrentSet],
            nil
        ) else { throw EnclaveLegError.accessControl }
        let key = try SecureEnclave.MLDSA65.PrivateKey(accessControl: access, authenticationContext: nil)
        return EnclaveLeg(key: key)
    }

    /// Reopens a leg from its stored handle (`dataRepresentation`, kept in the keychain by `store`).
    public static func load(handle: Data) throws -> EnclaveLeg {
        EnclaveLeg(key: try SecureEnclave.MLDSA65.PrivateKey(dataRepresentation: handle, authenticationContext: nil))
    }

    /// The raw FIPS 204 public key (1952 bytes), what the server pins at binding.
    public var publicKey: Data { key.publicKey.rawRepresentation }

    /// The leg's credential id: base64url(SHA-256(public key)), as the server computes it (appLegId).
    public var credentialId: String { WireFormat.base64url(Data(SHA256.hash(data: publicKey))) }

    /// The handle to keep (the Secure Enclave key stays inside the Secure Enclave).
    public var handle: Data { key.dataRepresentation }

    /// Signs `message` in the Secure Enclave; the system asks for Face ID or Touch ID first.
    func sign(_ message: Data) throws -> Data {
        try key.signature(for: message)
    }

    /// Keeps the handle in the keychain, this device only.
    public func store(account: String) throws {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.purser.approve.leg",
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
            kSecValueData as String: handle,
        ]
        let status = SecItemAdd(query as CFDictionary, nil)
        guard status == errSecSuccess else { throw EnclaveLegError.keychain(status) }
    }
}
