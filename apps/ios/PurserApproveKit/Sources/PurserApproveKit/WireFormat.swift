// The exact bytes Purser's server expects from the app (src/passkey/appEnclave.ts, src/passkey/appEnclaveCheck.ts;
// golden vector: test/fixtures/app-enclave/leg-signature.json). Not built here: see Package.swift.
//
// The leg signs like a WebAuthn assertion, so the server's verifiers and the execution guard check it unchanged:
//   challenge          = base64url(SHA-256("purser/approve/v1" ‖ the 32 bytes of terms_sha256))   (an approval)
//   clientDataJSON     = {"challenge":…,"crossOrigin":false,"origin":"ios:app-id:<TeamID>.<bundle id>","type":"webauthn.get"}
//   authenticatorData  = SHA-256(RP id) ‖ 0x85 (UP|UV|ED) ‖ counter (4 bytes, big-endian; App Attest's counter) ‖
//                        CBOR {"purser-uv": "secure-enclave"} (a1 69 7075727365722d7576 6e 7365637572652d656e636c617665)
//   signature          = ML-DSA-65 (Secure Enclave) over authenticatorData ‖ SHA-256(clientDataJSON)
//   App Attest         = an assertion over SHA-256(clientDataJSON), its counter the one in authenticatorData
// Sent as JSON: {"id","rawId": credential id, "type":"public-key", "response": {"clientDataJSON","authenticatorData",
// "signature"} (base64url), "clientExtensionResults": {"purserAppAttest": {"assertion": base64url}}}.
//
// Binding (once): the attested client data, JSON (any key order; the server hashes the bytes sent):
//   {"purser":"purser.app-enclave.bind/v1","challenge":<window>,"rp_id":…,"partner":<passkey id>,
//    "credential_id":<leg id>,"alg":-49,"public_key_sha256":<hex SHA-256 of the raw public key>}
// sent as {"key_id","attestation","client_data","public_key"} (base64url; key_id as Apple gives it), beside the leg's
// binding signature (counter 0, no App Attest assertion) over challenge(pqBindHash) and the hardware passkey's.

import CryptoKit
import Foundation

public enum WireFormat {
    /// Purser's app-enclave AAGUID (src/passkey/pqLegGuard.ts PQ_LEG_KINDS), for reference: the server assigns it.
    public static let aaguid = "d0bf99f4-c203-41ca-a9f4-e3fcb7d76f11"
    /// CBOR {"purser-uv": "secure-enclave"}.
    static let purserUV = Data([0xa1, 0x69] + Array("purser-uv".utf8) + [0x6e] + Array("secure-enclave".utf8))

    public static func base64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func hex(_ d: Data) -> String { d.map { String(format: "%02x", $0) }.joined() }

    /// The approval challenge for a terms hash (64 lowercase hex characters).
    public static func approvalChallenge(termsSha256: String) -> String {
        var bytes = Data("purser/approve/v1".utf8)
        var i = termsSha256.startIndex
        while i < termsSha256.endIndex {
            let j = termsSha256.index(i, offsetBy: 2)
            bytes.append(UInt8(termsSha256[i..<j], radix: 16)!)
            i = j
        }
        return base64url(Data(SHA256.hash(data: bytes)))
    }

    static func clientDataJSON(challenge: String, appId: String) throws -> Data {
        try JSONSerialization.data(withJSONObject: ["type": "webauthn.get", "challenge": challenge, "origin": "ios:app-id:\(appId)", "crossOrigin": false], options: [.sortedKeys])
    }

    static func authenticatorData(rpId: String, counter: UInt32) -> Data {
        var d = Data(SHA256.hash(data: Data(rpId.utf8)))
        d.append(0x85)
        d.append(contentsOf: [UInt8(counter >> 24), UInt8((counter >> 16) & 0xff), UInt8((counter >> 8) & 0xff), UInt8(counter & 0xff)])
        d.append(purserUV)
        return d
    }

    /// The leg's signature over `challenge`, as JSON for the server. With `appAttest`, an App Attest assertion over
    /// the same client data comes first and its counter is the one signed; without (binding, channel opening), 0.
    public static func legAssertion(leg: EnclaveLeg, challenge: String, rpId: String, appId: String, appAttest: AppAttest?) async throws -> [String: Any] {
        let client = try clientDataJSON(challenge: challenge, appId: appId)
        var counter: UInt32 = 0
        var extensions: [String: Any] = [:]
        if let appAttest {
            let a = try await appAttest.assertion(clientData: client)
            counter = a.counter
            extensions = ["purserAppAttest": ["assertion": base64url(a.assertion)]]
        }
        let auth = authenticatorData(rpId: rpId, counter: counter)
        var message = auth
        message.append(Data(SHA256.hash(data: client)))
        let signature = try leg.sign(message)
        return [
            "id": leg.credentialId, "rawId": leg.credentialId, "type": "public-key", "authenticatorAttachment": "platform",
            "clientExtensionResults": extensions,
            "response": ["clientDataJSON": base64url(client), "authenticatorData": base64url(auth), "signature": base64url(signature)],
        ]
    }

    /// The binding's attested client data.
    public static func bindClientData(challenge: String, rpId: String, partner: String, leg: EnclaveLeg) throws -> Data {
        try JSONSerialization.data(withJSONObject: [
            "purser": "purser.app-enclave.bind/v1", "challenge": challenge, "rp_id": rpId, "partner": partner,
            "credential_id": leg.credentialId, "alg": -49, "public_key_sha256": hex(Data(SHA256.hash(data: leg.publicKey))),
        ], options: [.sortedKeys])
    }

    /// What the app sends to bind its leg (beside the two binding signatures).
    public static func bindRequest(challenge: String, rpId: String, partner: String, leg: EnclaveLeg, appAttest: AppAttest) async throws -> [String: Any] {
        let clientData = try bindClientData(challenge: challenge, rpId: rpId, partner: partner, leg: leg)
        let attestation = try await appAttest.attest(clientData: clientData)
        return ["key_id": appAttest.keyId, "attestation": base64url(attestation), "client_data": base64url(clientData), "public_key": base64url(leg.publicKey)]
    }
}
