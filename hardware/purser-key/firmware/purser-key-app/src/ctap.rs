//! Command and status bytes (CTAP 2.2 section 6 and 8), and the Purser vendor statuses (0xF0..0xFF are reserved
//! for vendors, CTAP 2.2 section 8.2). Each refusal of the approval check has its own status, so the host (and the
//! tests) can tell a challenge mismatch from an unsafe payee name.

/// authenticatorMakeCredential.
pub const MAKE_CREDENTIAL: u8 = 0x01;
/// authenticatorGetAssertion.
pub const GET_ASSERTION: u8 = 0x02;
/// authenticatorGetInfo.
pub const GET_INFO: u8 = 0x04;
/// authenticatorClientPIN (a subset; see [`crate::authenticator`]).
pub const CLIENT_PIN: u8 = 0x06;

/// Success.
pub const OK: u8 = 0x00;
/// An unknown command.
pub const ERR_INVALID_COMMAND: u8 = 0x01;
/// A parameter of the wrong value.
pub const ERR_INVALID_PARAMETER: u8 = 0x02;
/// A CBOR item of the wrong type.
pub const ERR_CBOR_UNEXPECTED_TYPE: u8 = 0x11;
/// Not the CBOR the device reads.
pub const ERR_INVALID_CBOR: u8 = 0x12;
/// A required parameter is missing.
pub const ERR_MISSING_PARAMETER: u8 = 0x14;
/// No algorithm offered is supported.
pub const ERR_UNSUPPORTED_ALGORITHM: u8 = 0x26;
/// The person said no (cancel button).
pub const ERR_OPERATION_DENIED: u8 = 0x27;
/// No storage for the credential.
pub const ERR_KEY_STORE_FULL: u8 = 0x28;
/// An option the device does not support.
pub const ERR_UNSUPPORTED_OPTION: u8 = 0x2B;
/// No credential on the allow list belongs to this device and RP.
pub const ERR_NO_CREDENTIALS: u8 = 0x2E;
/// No press within the time.
pub const ERR_USER_ACTION_TIMEOUT: u8 = 0x2F;
/// Wrong PIN.
pub const ERR_PIN_INVALID: u8 = 0x31;
/// No PIN tries left.
pub const ERR_PIN_BLOCKED: u8 = 0x32;
/// pinUvAuthParam does not verify.
pub const ERR_PIN_AUTH_INVALID: u8 = 0x33;
/// No PIN is set.
pub const ERR_PIN_NOT_SET: u8 = 0x35;
/// The operation needs user verification (a PIN token).
pub const ERR_PUAT_REQUIRED: u8 = 0x36;
/// A PIN that breaks the policy (length).
pub const ERR_PIN_POLICY_VIOLATION: u8 = 0x37;
/// Anything else.
pub const ERR_OTHER: u8 = 0x7F;

/// Purser: the clientDataJSON's challenge is not SHA-256("purser/approve/v1" ‖ the hash of what the device shows).
pub const ERR_PURSER_CHALLENGE: u8 = 0xF1;
/// Purser: the terms cannot be shown (not canonical, unknown kind or member, bad amount, IBAN, too long).
pub const ERR_PURSER_CANNOT_SHOW: u8 = 0xF2;
/// Purser: untrusted text holds a control, bidi or invisible character.
pub const ERR_PURSER_UNSAFE_TEXT: u8 = 0xF3;
/// Purser: clientDataJSON is not a same-origin webauthn.get for an allowed origin.
pub const ERR_PURSER_CLIENT_DATA: u8 = 0xF4;
/// Purser: the press came before the screen had been up long enough to read.
pub const ERR_PURSER_TOO_FAST: u8 = 0xF5;
/// Purser: an approval credential asked to sign without terms to show (blind signing).
pub const ERR_PURSER_BLIND: u8 = 0xF6;
/// Purser: SHA-256(clientDataJSON) is not the clientDataHash.
pub const ERR_PURSER_CLIENT_DATA_HASH: u8 = 0xF7;
/// Purser: the request is for another RP than the device's approval RP.
pub const ERR_PURSER_RP: u8 = 0xF8;
/// Purser: the signature counter cannot move forward (unwritable or exhausted): nothing is signed.
pub const ERR_PURSER_COUNTER: u8 = 0xF9;
