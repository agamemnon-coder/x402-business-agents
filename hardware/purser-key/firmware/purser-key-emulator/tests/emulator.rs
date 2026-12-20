//! The Purser Key firmware, run whole (the authenticator on Trussed with the ML-DSA backend), driven as a host
//! would drive it over CTAP, with a scripted finger at the button. Refusals first: each test of a refusal checks
//! that no signature came out and that the counter did not move.
//!
//! Test money only: every term here is fictional.

use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::mpsc;

use p256::ecdsa::signature::Verifier;
use purser_key_app::authenticator::{Authenticator, Config, ALL_ALGORITHMS, MAX_MSG};
use purser_key_app::ctap::*;
use purser_key_core::approval::{approval_challenge, b64url, b64url_32, bind_sha256, pair_sha256, terms_sha256};
use purser_key_core::cbor::{Item, Reader, Writer};
use purser_key_core::mldsa;
use purser_key_core::render::{Footer, EPAPER_213, TFT_240X135};
use purser_key_core::webauthn::{self, ES256, ML_DSA_65, ML_DSA_87};
use purser_key_emulator::{png, with_client, EmuPanel, Finger, Refresh, AAGUID};
use sha2::{Digest, Sha256};

const RP: &str = "purser.example";
const ORIGIN: &str = "https://purser.example";
const PIN: &str = "4071";
/// Fictional test terms (test money only): the payee, invoice and IBAN are examples, not accounts.
const TERMS: &str = r#"{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000","invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":"kit11.approval-terms/v2"}"#;

/// What the scripted person does when the device asks for a press, and every screen the device drew.
#[derive(Default)]
struct World {
    fingers: VecDeque<Option<Finger>>,
    screens: Vec<(&'static str, Footer, Option<String>, Vec<u8>)>,
}

type Dev<'a> = Authenticator<'static, purser_key_emulator::Client<'a>, EmuPanel<Box<dyn FnMut(&Refresh<'_>) + 'a>>>;

/// Runs `f` with a fresh device: no credentials, no PIN, counter 0.
fn device(f: impl FnOnce(&mut Dev<'_>, &Rc<RefCell<World>>)) {
    device_with(ALL_ALGORITHMS, f)
}

/// [`device`], making keys only for `algorithms` (a board's subset).
fn device_with(algorithms: &'static [i32], f: impl FnOnce(&mut Dev<'_>, &Rc<RefCell<World>>)) {
    device_in(algorithms, None, f)
}

/// [`device_with`], its internal store kept in `state_dir` between calls (a power cycle), else in RAM.
fn device_in(
    algorithms: &'static [i32],
    state_dir: Option<std::path::PathBuf>,
    f: impl FnOnce(&mut Dev<'_>, &Rc<RefCell<World>>),
) {
    with_client(state_dir, |client| {
        let world = Rc::new(RefCell::new(World::default()));
        let (tx, rx) = mpsc::channel();
        let w = world.clone();
        let sink: Box<dyn FnMut(&Refresh<'_>)> = Box::new(move |r: &Refresh<'_>| {
            let mut w = w.borrow_mut();
            w.screens.push((r.kind, r.footer, r.reason.map(str::to_string), png::encode(r.frame, 1)));
            if matches!(r.footer, Footer::PressToSign | Footer::PressToConfirm) {
                // The person reads the screen, then presses (or not).
                if let Some(Some(finger)) = w.fingers.pop_front() {
                    tx.send(finger).unwrap();
                }
            }
        });
        let cfg = Config { algorithms, aaguid: AAGUID, rp_id: RP, origins: &[ORIGIN], press_timeout_ms: 200 };
        let mut dev = Authenticator::new(client, EmuPanel::new(EPAPER_213, rx, sink), cfg);
        f(&mut dev, &world);
    });
}

const READ: Option<Finger> = Some(Finger::Press { after_ms: Some(2400) });

fn press(world: &Rc<RefCell<World>>, f: Option<Finger>) {
    world.borrow_mut().fingers.push_back(f);
}

fn call(dev: &mut Dev<'_>, cmd: u8, body: impl FnOnce(&mut Writer<'_>)) -> (u8, Vec<u8>) {
    let mut req = vec![0u8; MAX_MSG];
    req[0] = cmd;
    let mut w = Writer::new(&mut req[1..]);
    body(&mut w);
    let n = w.finish().unwrap();
    let mut out = vec![0u8; MAX_MSG + 1];
    let m = dev.call(&req[..1 + n], &mut out);
    (out[0], out[1..m].to_vec())
}

fn map(b: &[u8]) -> Item<'_> {
    Reader::new(b).only().unwrap()
}

fn set_pin(dev: &mut Dev<'_>) {
    let (s, _) = call(dev, CLIENT_PIN, |w| {
        w.map(3).int(1).uint(2).int(2).uint(3).int(5).bytes(PIN.as_bytes());
    });
    assert_eq!(s, OK);
}

/// A PIN token, and the pinUvAuthParam it gives over `cdh`.
fn pin_auth(dev: &mut Dev<'_>, cdh: &[u8; 32]) -> [u8; 32] {
    let h: [u8; 32] = Sha256::digest(PIN.as_bytes()).into();
    let (s, a) = call(dev, CLIENT_PIN, |w| {
        w.map(3).int(1).uint(2).int(2).uint(5).int(6).bytes(&h);
    });
    assert_eq!(s, OK);
    let token: [u8; 32] = map(&a).get_int(2).unwrap().unwrap().as_bytes().unwrap().try_into().unwrap();
    hmac(&token, cdh)
}

fn hmac(key: &[u8; 32], m: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 64];
    k[..32].copy_from_slice(key);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = Sha256::new().chain_update(&ipad).chain_update(m).finalize();
    Sha256::new().chain_update(&opad).chain_update(inner).finalize().into()
}

struct Made {
    id: Vec<u8>,
    alg: i32,
    pk: Vec<u8>,
}

/// makeCredential of an approval credential (PIN-verified, one press).
fn make(dev: &mut Dev<'_>, world: &Rc<RefCell<World>>, alg: i32) -> Made {
    let (made, a) = make_attested(dev, world, alg, &[]);
    assert_eq!(map(&a).get_int(1).unwrap(), Some(Item::Text("none")));
    made
}

/// [`make`], with attestationFormatsPreference (0x0B) when `formats` is not empty; also the device's whole answer.
fn make_attested(dev: &mut Dev<'_>, world: &Rc<RefCell<World>>, alg: i32, formats: &[&str]) -> (Made, Vec<u8>) {
    let cdh = [0x33u8; 32];
    let auth = pin_auth(dev, &cdh);
    press(world, READ);
    let (s, a) = call(dev, MAKE_CREDENTIAL, |w| {
        w.map(if formats.is_empty() { 6 } else { 7 }).int(1).bytes(&cdh);
        w.int(2).map(1).text("id").text(RP);
        w.int(3).map(1).text("id").bytes(b"cfo");
        w.int(4).array(1).map(2).text("alg").int(alg.into()).text("type").text("public-key");
        w.int(6).map(1).text("purser-approval").bool(true);
        w.int(8).bytes(&auth);
        if !formats.is_empty() {
            w.int(0x0B).array(formats.len());
            for f in formats {
                w.text(f);
            }
        }
    });
    assert_eq!(s, OK, "makeCredential");
    let m = map(&a);
    let ad = m.get_int(2).unwrap().unwrap().as_bytes().unwrap();
    assert_eq!(ad[32] & 0x45, 0x45, "UP, UV and AT");
    assert_eq!(&ad[37..53], &AAGUID);
    let id_len = usize::from(u16::from_be_bytes([ad[53], ad[54]]));
    let id = ad[55..55 + id_len].to_vec();
    let mut r = Reader::new(&ad[55 + id_len..]);
    let cose = r.item().unwrap();
    let pk = match alg {
        ES256 => [
            cose.get_int(-2).unwrap().unwrap().as_bytes().unwrap(),
            cose.get_int(-3).unwrap().unwrap().as_bytes().unwrap(),
        ]
        .concat(),
        _ => {
            assert_eq!(cose.get_int(1).unwrap(), Some(Item::Int(7)), "kty AKP (RFC 9964)");
            cose.get_int(-1).unwrap().unwrap().as_bytes().unwrap().to_vec()
        }
    };
    assert_eq!(count(ad), 0, "a new credential's counter starts at 0");
    (Made { id, alg, pk }, a)
}

fn client_data(challenge: &[u8; 32]) -> String {
    let mut c = [0u8; 43];
    b64url_32(challenge, &mut c);
    format!(
        r#"{{"type":"webauthn.get","challenge":"{}","origin":"{ORIGIN}","crossOrigin":false}}"#,
        std::str::from_utf8(&c).unwrap()
    )
}

enum What<'t> {
    Terms(&'t str),
    Bind,
}

/// The Purser approval: getAssertion with the ES256 credential, the `purser` extension (terms or bind, the full
/// clientDataJSON, the ML-DSA credential), PIN-verified.
fn approve(dev: &mut Dev<'_>, hw: &Made, pq: &Made, what: What<'_>, cdj: &str, pin: bool) -> (u8, Vec<u8>) {
    let cdh: [u8; 32] = Sha256::digest(cdj.as_bytes()).into();
    let auth = if pin { Some(pin_auth(dev, &cdh)) } else { None };
    call(dev, GET_ASSERTION, |w| {
        w.map(if pin { 6 } else { 5 }).int(1).text(RP).int(2).bytes(&cdh);
        w.int(3).array(1).map(2).text("id").bytes(&hw.id).text("type").text("public-key");
        w.int(4).map(1).text("purser");
        match what {
            What::Terms(t) => {
                w.map(3)
                    .text("pq")
                    .bytes(&pq.id)
                    .text("terms")
                    .bytes(t.as_bytes())
                    .text("clientDataJSON")
                    .bytes(cdj.as_bytes());
            }
            What::Bind => {
                w.map(2).text("bind").bytes(&pq.id).text("clientDataJSON").bytes(cdj.as_bytes());
            }
        }
        w.int(5).map(1).text("up").bool(true);
        if let Some(a) = auth {
            w.int(6).bytes(&a);
        }
    })
}

/// Both legs from an approval answer: (authData, signature) for ES256 and for ML-DSA.
/// (authenticatorData, signature).
type Signed = (Vec<u8>, Vec<u8>);

fn legs(a: &[u8]) -> (Signed, Signed) {
    let m = map(a);
    let b = |i: &Item<'_>, k: &str| i.get_text(k).unwrap().unwrap().as_bytes().unwrap().to_vec();
    let ext = m.get_int(8).unwrap().unwrap().get_text("purser").unwrap().unwrap();
    (
        (
            m.get_int(2).unwrap().unwrap().as_bytes().unwrap().to_vec(),
            m.get_int(3).unwrap().unwrap().as_bytes().unwrap().to_vec(),
        ),
        (b(&ext, "authData"), b(&ext, "signature")),
    )
}

fn count(ad: &[u8]) -> u32 {
    u32::from_be_bytes([ad[33], ad[34], ad[35], ad[36]])
}

fn verify_es256(pk: &[u8], msg: &[u8], der: &[u8]) -> bool {
    let vk = p256::ecdsa::VerifyingKey::from_sec1_bytes(&[&[4u8][..], pk].concat()).unwrap();
    // Not a DER ECDSA signature (an ML-DSA one offered in its place): does not verify.
    p256::ecdsa::Signature::from_der(der).is_ok_and(|sig| vk.verify(msg, &sig).is_ok())
}

/// A device with a PIN, an ES256 approval passkey and an ML-DSA leg.
fn enrolled(dev: &mut Dev<'_>, world: &Rc<RefCell<World>>, pq_alg: i32) -> (Made, Made) {
    set_pin(dev);
    (make(dev, world, ES256), make(dev, world, pq_alg))
}

fn last_screen(world: &Rc<RefCell<World>>) -> (&'static str, Footer, Option<String>) {
    let w = world.borrow();
    let s = w.screens.last().unwrap();
    (s.0, s.1, s.2.clone())
}

#[test]
fn refuses_terms_whose_hash_is_not_the_challenge() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_87);
        // The browser was asked for other terms (another proposal); the host sends these.
        let other = approval_challenge(&terms_sha256(TERMS.replace("P-0042", "P-0043").as_bytes()));
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &client_data(&other), true);
        assert_eq!((s, a.len()), (ERR_PURSER_CHALLENGE, 0), "no signature");
        assert_eq!(
            last_screen(world),
            ("refused", Footer::Refused, Some("The request is not for the terms on this screen.".into()))
        );
        // The terms' raw hash (no "purser/approve/v1" tag) is not the challenge either.
        let raw = terms_sha256(TERMS.as_bytes());
        assert_eq!(approve(dev, &hw, &pq, What::Terms(TERMS), &client_data(&raw), true).0, ERR_PURSER_CHALLENGE);
    });
}

#[test]
fn refuses_a_bidi_override_in_the_payee_name() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_65);
        // "Demo Supplier GmbH" written backwards after U+202E: a screen would show it the right way round.
        let forged = TERMS.replace("Demo Supplier GmbH", "Demo \u{202E}HbmG reilppuS");
        let ch = approval_challenge(&terms_sha256(forged.as_bytes()));
        let (s, a) = approve(dev, &hw, &pq, What::Terms(&forged), &client_data(&ch), true);
        assert_eq!((s, a.len()), (ERR_PURSER_UNSAFE_TEXT, 0));
        assert_eq!(last_screen(world).2.as_deref(), Some("The payee holds a text-direction control."));
        // A zero-width space and a control character are refused the same way.
        for bad in ["Demo\u{200B}Supplier GmbH", "Demo Supplier\u{0085}GmbH"] {
            let t = TERMS.replace("Demo Supplier GmbH", bad);
            let ch = approval_challenge(&terms_sha256(t.as_bytes()));
            assert_eq!(
                approve(dev, &hw, &pq, What::Terms(&t), &client_data(&ch), true).0,
                ERR_PURSER_UNSAFE_TEXT,
                "{bad:?}"
            );
        }
    });
}

#[test]
fn refuses_a_cent_changed_after_the_display() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_87);
        // The browser holds the challenge of EUR 1,850.00; the host shows the device 1,850.01.
        let ch = approval_challenge(&terms_sha256(TERMS.as_bytes()));
        let cent = TERMS.replace("1850.00", "1850.01");
        let (s, a) = approve(dev, &hw, &pq, What::Terms(&cent), &client_data(&ch), true);
        assert_eq!((s, a.len()), (ERR_PURSER_CHALLENGE, 0));
        // And a signature over 1,850.00 is no signature over 1,850.01: the bytes signed carry the client data hash
        // of the 1,850.00 challenge only.
        press(world, READ);
        let cdj = client_data(&ch);
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        assert_eq!(s, OK);
        let ((ad, sig), _) = legs(&a);
        let cdj_cent = client_data(&approval_challenge(&terms_sha256(cent.as_bytes())));
        let signed_cent = [ad.as_slice(), &Sha256::digest(cdj_cent.as_bytes())].concat();
        assert!(!verify_es256(&hw.pk, &signed_cent, &sig));
    });
}

#[test]
fn no_user_presence_means_no_signature() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_87);
        let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
        // Nobody presses: the device times out.
        press(world, None);
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        assert_eq!((s, a.len()), (ERR_USER_ACTION_TIMEOUT, 0));
        assert_eq!(last_screen(world).1, Footer::Cancelled);
        // The person presses cancel.
        press(world, Some(Finger::Cancel));
        assert_eq!(approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true).0, ERR_OPERATION_DENIED);
        // A press before the screen could be read.
        press(world, Some(Finger::Press { after_ms: Some(300) }));
        assert_eq!(approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true).0, ERR_PURSER_TOO_FAST);
        // A host asking for no user presence.
        let cdh: [u8; 32] = Sha256::digest(cdj.as_bytes()).into();
        let (s, _) = call(dev, GET_ASSERTION, |w| {
            w.map(5).int(1).text(RP).int(2).bytes(&cdh);
            w.int(3).array(1).map(2).text("id").bytes(&hw.id).text("type").text("public-key");
            w.int(4)
                .map(1)
                .text("purser")
                .map(3)
                .text("pq")
                .bytes(&pq.id)
                .text("terms")
                .bytes(TERMS.as_bytes())
                .text("clientDataJSON")
                .bytes(cdj.as_bytes());
            w.int(5).map(1).text("up").bool(false);
        });
        assert_eq!(s, ERR_UNSUPPORTED_OPTION);
        // No PIN token: no user verification, no signature.
        assert_eq!(approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, false).0, ERR_PUAT_REQUIRED);
        // None of these moved a counter: the first signature that does come out carries 1 on each credential.
        press(world, READ);
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        assert_eq!(s, OK);
        let ((ad1, _), (ad2, _)) = legs(&a);
        assert_eq!((count(&ad1), count(&ad2)), (1, 1));
    });
}

#[test]
fn a_replayed_challenge_gets_a_new_counter_every_time() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_65);
        let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
        let (mut es, mut ml) = (Vec::new(), Vec::new());
        for _ in 0..3 {
            // The same request again: it needs a new PIN token and a new press, and its counters are new.
            press(world, READ);
            let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
            assert_eq!(s, OK);
            let ((ad1, _), (ad2, _)) = legs(&a);
            es.push(count(&ad1));
            ml.push(count(&ad2));
        }
        // Strictly increasing on each credential: a server that stored n for a credential refuses any replay of n.
        assert_eq!((es, ml), (vec![1, 2, 3], vec![1, 2, 3]));
        // A used PIN token is gone: the same pinUvAuthParam a second time is refused.
        let cdh: [u8; 32] = Sha256::digest(cdj.as_bytes()).into();
        let auth = pin_auth(dev, &cdh);
        let ask = |dev: &mut Dev<'_>| {
            call(dev, GET_ASSERTION, |w| {
                w.map(5).int(1).text(RP).int(2).bytes(&cdh);
                w.int(3).array(1).map(2).text("id").bytes(&hw.id).text("type").text("public-key");
                w.int(4)
                    .map(1)
                    .text("purser")
                    .map(3)
                    .text("pq")
                    .bytes(&pq.id)
                    .text("terms")
                    .bytes(TERMS.as_bytes())
                    .text("clientDataJSON")
                    .bytes(cdj.as_bytes());
                w.int(6).bytes(&auth);
            })
            .0
        };
        press(world, READ);
        assert_eq!(ask(dev), OK);
        assert_eq!(ask(dev), ERR_PIN_AUTH_INVALID);
    });
}

#[test]
fn refuses_to_sign_blind_and_other_misuse() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_87);
        let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
        let cdh: [u8; 32] = Sha256::digest(cdj.as_bytes()).into();
        // A bare clientDataHash for an approval credential (what a browser's own WebAuthn would send): refused.
        let auth = pin_auth(dev, &cdh);
        let (s, a) = call(dev, GET_ASSERTION, |w| {
            w.map(4).int(1).text(RP).int(2).bytes(&cdh);
            w.int(3).array(1).map(2).text("id").bytes(&hw.id).text("type").text("public-key");
            w.int(6).bytes(&auth);
        });
        assert_eq!((s, a.len()), (ERR_PURSER_BLIND, 0));
        // clientDataJSON that is not the one whose hash is signed.
        let (s, _) = call(dev, GET_ASSERTION, |w| {
            w.map(4).int(1).text(RP).int(2).bytes(&[0u8; 32]);
            w.int(3).array(1).map(2).text("id").bytes(&hw.id).text("type").text("public-key");
            w.int(4)
                .map(1)
                .text("purser")
                .map(3)
                .text("pq")
                .bytes(&pq.id)
                .text("terms")
                .bytes(TERMS.as_bytes())
                .text("clientDataJSON")
                .bytes(cdj.as_bytes());
        });
        assert_eq!(s, ERR_PURSER_CLIENT_DATA_HASH);
        // Another origin, a cross-origin frame.
        for bad in [cdj.replace(ORIGIN, "https://purser.example.evil"), cdj.replace("false", "true")] {
            assert_eq!(approve(dev, &hw, &pq, What::Terms(TERMS), &bad, true).0, ERR_PURSER_CLIENT_DATA);
        }
        // Terms the device cannot show in full (an unknown member).
        let extra = TERMS.replace(r#""amount""#, r#""a_new_rule":"x","amount""#);
        let ch = approval_challenge(&terms_sha256(extra.as_bytes()));
        assert_eq!(approve(dev, &hw, &pq, What::Terms(&extra), &client_data(&ch), true).0, ERR_PURSER_CANNOT_SHOW);
        // An ML-DSA credential the device does not hold.
        let stranger = Made { id: vec![7; 32], alg: ML_DSA_87, pk: vec![] };
        assert_eq!(approve(dev, &hw, &stranger, What::Terms(TERMS), &cdj, true).0, ERR_NO_CREDENTIALS);
        // A wrong PIN costs a try.
        let (s, _) = call(dev, CLIENT_PIN, |w| {
            w.map(3).int(1).uint(2).int(2).uint(5).int(6).bytes(&[0u8; 32]);
        });
        assert_eq!(s, ERR_PIN_INVALID);
        let (_, a) = call(dev, CLIENT_PIN, |w| {
            w.map(2).int(1).uint(2).int(2).uint(1);
        });
        assert_eq!(map(&a).get_int(3).unwrap(), Some(Item::Int(7)));
    });
}

#[test]
fn signs_both_legs_over_exactly_the_terms_it_shows() {
    for pq_alg in [ML_DSA_65, ML_DSA_87] {
        device(|dev, world| {
            let (hw, pq) = enrolled(dev, world, pq_alg);
            assert_eq!(pq.pk.len(), webauthn::ml_dsa_public_key_len(pq_alg).unwrap());
            let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
            press(world, READ);
            let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
            assert_eq!(s, OK);
            let m = map(&a);
            let cred = m.get_int(1).unwrap().unwrap();
            assert_eq!(cred.get_text("id").unwrap().unwrap().as_bytes().unwrap(), hw.id.as_slice());
            let ((ad1, sig1), (ad2, sig2)) = legs(&a);
            let cdh = Sha256::digest(cdj.as_bytes());
            let pair = pair_sha256(&cdh.into(), &hw.id, count(&ad1), &pq.id, count(&ad2));
            for ad in [&ad1, &ad2] {
                assert_eq!(&ad[..32], Sha256::digest(RP.as_bytes()).as_slice());
                assert_eq!(ad[32], 0x85, "UP, UV, ED");
                assert_eq!(&ad[37..52], b"\xa2\x69purser-uv\x63pin");
                assert_eq!(&ad[52..66], b"\x6bpurser-pair\x58\x20");
                assert_eq!(&ad[66..], &pair, "each leg names both");
            }
            assert!(verify_es256(&hw.pk, &[ad1.as_slice(), &cdh].concat(), &sig1), "the ES256 leg verifies");
            assert_eq!(sig2.len(), webauthn::ml_dsa_signature_len(pq_alg).unwrap());
            assert!(
                mldsa::verify(pq.alg, &pq.pk, &[ad2.as_slice(), &cdh].concat(), &sig2).is_ok(),
                "the ML-DSA leg verifies"
            );
            // One bit changed: the ML-DSA leg does not verify.
            let mut bad = [ad2.as_slice(), &cdh].concat();
            bad[40] ^= 1;
            assert!(mldsa::verify(pq.alg, &pq.pk, &bad, &sig2).is_err());
            // The screen the person confirmed is the screen it shows signed.
            let w = world.borrow();
            let kinds: Vec<_> = w.screens.iter().rev().take(2).map(|s| (s.0, s.1)).collect();
            assert_eq!(kinds, vec![("payment", Footer::Signed(1)), ("payment", Footer::PressToSign)]);
        });
    }
}

#[test]
fn binds_its_own_two_keys_as_purser_expects() {
    device(|dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_87);
        let spki = webauthn::spki_sha256(ML_DSA_87, &pq.pk).unwrap();
        let bind = bind_sha256(&hw.id, &pq.id, &spki);
        let cdj = client_data(&approval_challenge(&bind));
        press(world, READ);
        let (s, a) = approve(dev, &hw, &pq, What::Bind, &cdj, true);
        assert_eq!(s, OK);
        assert_eq!(world.borrow().screens.iter().rev().nth(1).map(|s| s.0), Some("binding"));
        let ((ad1, sig1), (ad2, sig2)) = legs(&a);
        let cdh = Sha256::digest(cdj.as_bytes());
        assert!(verify_es256(&hw.pk, &[ad1.as_slice(), &cdh].concat(), &sig1));
        assert!(mldsa::verify(ML_DSA_87, &pq.pk, &[ad2.as_slice(), &cdh].concat(), &sig2).is_ok());
        // The binding of another leg (a key the host made elsewhere) is refused.
        let other = bind_sha256(&hw.id, &[9u8; 32], &spki);
        assert_eq!(
            approve(dev, &hw, &pq, What::Bind, &client_data(&approval_challenge(&other)), true).0,
            ERR_PURSER_CHALLENGE
        );
    });
}

#[test]
fn signs_in_with_a_login_credential_on_the_standard_path() {
    device(|dev, world| {
        // No PIN: a login credential with user presence only (UP, not UV).
        press(world, READ);
        let (s, a) = call(dev, MAKE_CREDENTIAL, |w| {
            w.map(4).int(1).bytes(&[1u8; 32]);
            w.int(2).map(1).text("id").text("other.example");
            w.int(3).map(1).text("id").bytes(b"u");
            w.int(4)
                .array(2)
                .map(2)
                .text("alg")
                .int(-8)
                .text("type")
                .text("public-key")
                .map(2)
                .text("alg")
                .int(-49)
                .text("type")
                .text("public-key");
        });
        assert_eq!(s, OK);
        let ad = map(&a).get_int(2).unwrap().unwrap().as_bytes().unwrap().to_vec();
        assert_eq!(ad[32] & 0x05, 0x01, "user present, not verified");
        let id_len = usize::from(u16::from_be_bytes([ad[53], ad[54]]));
        let id = ad[55..55 + id_len].to_vec();
        press(world, READ);
        let (s, a) = call(dev, GET_ASSERTION, |w| {
            w.map(3).int(1).text("other.example").int(2).bytes(&[2u8; 32]);
            w.int(3).array(1).map(2).text("id").bytes(&id).text("type").text("public-key");
        });
        assert_eq!(s, OK);
        assert_eq!(
            map(&a).get_int(3).unwrap().unwrap().as_bytes().unwrap().len(),
            3309,
            "ML-DSA-65, the RP's first supported choice"
        );
        // An approval credential cannot be made for another RP than the device's Purser account.
        set_pin(dev);
        let cdh = [3u8; 32];
        let auth = pin_auth(dev, &cdh);
        let (s, _) = call(dev, MAKE_CREDENTIAL, |w| {
            w.map(6).int(1).bytes(&cdh);
            w.int(2).map(1).text("id").text("evil.example");
            w.int(3).map(1).text("id").bytes(b"u");
            w.int(4).array(1).map(2).text("alg").int(-7).text("type").text("public-key");
            w.int(6).map(1).text("purser-approval").bool(true);
            w.int(8).bytes(&auth);
        });
        assert_eq!(s, ERR_PURSER_RP);
    });
}

/// The Solo 2 builds its authenticator inside RTIC's `init`, where a Trussed syscall never returns; the first
/// flashed key hung there (19 Dec 2026). `new_without_idle` must neither touch storage nor draw (the idle screen
/// is what reads the counter), and the device must still answer its first command.
#[test]
fn the_start_up_constructor_draws_nothing_and_still_answers() {
    with_client(None, |client| {
        let world = Rc::new(RefCell::new(World::default()));
        let (_tx, rx) = mpsc::channel::<Finger>();
        let w = world.clone();
        let sink: Box<dyn FnMut(&Refresh<'_>)> = Box::new(move |r: &Refresh<'_>| {
            w.borrow_mut().screens.push((r.kind, r.footer, r.reason.map(str::to_string), Vec::new()));
        });
        let cfg = Config {
            algorithms: &[ML_DSA_65, ES256],
            aaguid: AAGUID,
            rp_id: RP,
            origins: &[ORIGIN],
            press_timeout_ms: 200,
        };
        let mut dev: Dev<'_> = Authenticator::new_without_idle(client, EmuPanel::new(EPAPER_213, rx, sink), cfg);
        assert!(world.borrow().screens.is_empty(), "nothing is drawn (no counter read) while the key starts");
        let (s, _) = call(&mut dev, GET_INFO, |_| {});
        assert_eq!(s, OK, "the first command is answered");
    });
    // The emulator's own constructor still draws its idle screen at once.
    device(|_dev, world| {
        assert!(world.borrow().screens.iter().any(|s| s.1 == Footer::Idle), "Authenticator::new shows the idle screen");
    });
}

/// The rendered screen of the sample terms, byte for byte (`PURSER_KEY_UPDATE_SNAPSHOTS=1` rewrites them).
#[test]
fn a_board_without_ml_dsa_87_neither_offers_nor_makes_it() {
    // The Solo 2 runner's set: its RAM holds ML-DSA-65 signing, not -87 (measurements.json, cortex_m33_qemu).
    device_with(&[ML_DSA_65, ES256], |dev, world| {
        let (s, info) = call(dev, GET_INFO, |_| {});
        assert_eq!(s, OK);
        let mut algs = Vec::new();
        map(&info)
            .get_int(10)
            .unwrap()
            .unwrap()
            .each(|p| {
                algs.push(p.get_text("alg")?.unwrap().as_int()?);
                Ok(())
            })
            .unwrap();
        assert_eq!(algs, vec![-49, -7], "getInfo offers only what the board signs");
        set_pin(dev);
        // An RP asking only for ML-DSA-87 is refused before any press, and no key is made.
        let cdh = [0x33u8; 32];
        let auth = pin_auth(dev, &cdh);
        let screens = world.borrow().screens.len();
        let (s, a) = call(dev, MAKE_CREDENTIAL, |w| {
            w.map(6).int(1).bytes(&cdh);
            w.int(2).map(1).text("id").text(RP);
            w.int(3).map(1).text("id").bytes(b"cfo");
            w.int(4).array(1).map(2).text("alg").int(ML_DSA_87.into()).text("type").text("public-key");
            w.int(6).map(1).text("purser-approval").bool(true);
            w.int(8).bytes(&auth);
        });
        assert_eq!((s, a.len()), (ERR_UNSUPPORTED_ALGORITHM, 0));
        assert_eq!(world.borrow().screens.len(), screens, "nothing asked of the person");
        // ML-DSA-65 is made and signs both legs as on any target.
        let (hw, pq) = (make(dev, world, ES256), make(dev, world, ML_DSA_65));
        let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
        press(world, READ);
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        assert_eq!(s, OK);
        let (_, (ad2, sig2)) = legs(&a);
        let mut m = ad2.clone();
        m.extend_from_slice(&Sha256::digest(cdj.as_bytes()));
        assert!(mldsa::verify(ML_DSA_65, &pq.pk, &m, &sig2).is_ok());
    });
}

#[test]
fn display_snapshots() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/snapshots");
    let flagged = TERMS
        .replace("Demo Supplier GmbH", "Demo Supplіer GmbН & Associated International Trading Holdings Europe Limited");
    let cases = [
        ("approval-epaper.png", TERMS.to_string(), EPAPER_213),
        ("approval-tft.png", TERMS.to_string(), TFT_240X135),
        ("payee-flagged-epaper.png", flagged, EPAPER_213),
    ];
    for (name, terms, g) in cases {
        let got = purser_key_emulator::approval_png(terms.as_bytes(), g, 1).unwrap();
        let path = dir.join(name);
        if std::env::var_os("PURSER_KEY_UPDATE_SNAPSHOTS").is_some() {
            std::fs::write(&path, &got).unwrap();
        }
        let want =
            std::fs::read(&path).unwrap_or_else(|_| panic!("{name}: run with PURSER_KEY_UPDATE_SNAPSHOTS=1 once"));
        assert!(got == want, "{name}: the screen changed (PURSER_KEY_UPDATE_SNAPSHOTS=1 to accept it after looking)");
    }
}

fn b64u(b: &[u8]) -> String {
    let mut out = vec![0u8; b.len().div_ceil(3) * 4];
    let n = b64url(b, &mut out);
    String::from_utf8(out[..n].to_vec()).unwrap()
}

fn un_b64u(s: &str) -> Vec<u8> {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut bits = 0u32;
    let mut n = 0;
    let mut out = Vec::new();
    for c in s.bytes() {
        bits = (bits << 6) | A.iter().position(|&a| a == c).expect("base64url") as u32;
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((bits >> n) as u8);
        }
    }
    out
}

/// What a host verifier of a two-leg approval checks (src/passkey/purserKeyPair.ts does the same in TypeScript):
/// both legs, the same client data, each leg's own key, and in each leg's signed bytes the pair hash of both.
fn verify_pair(hw: &Made, pq: &Made, cdj: (&str, &str), es: &Signed, ml: &Signed) -> Result<(), &'static str> {
    if cdj.0 != cdj.1 {
        return Err("the two legs signed different client data");
    }
    let cdh: [u8; 32] = Sha256::digest(cdj.0.as_bytes()).into();
    let pair = pair_sha256(&cdh, &hw.id, count(&es.0), &pq.id, count(&ml.0));
    for (ad, _) in [es, ml] {
        if ad.len() != 98 || &ad[52..66] != b"\x6bpurser-pair\x58\x20" || ad[66..] != pair {
            return Err("a leg does not name the other");
        }
    }
    if !verify_es256(&hw.pk, &[es.0.as_slice(), &cdh].concat(), &es.1) {
        return Err("the ES256 leg does not verify");
    }
    if mldsa::verify(pq.alg, &pq.pk, &[ml.0.as_slice(), &cdh].concat(), &ml.1).is_err() {
        return Err("the ML-DSA leg does not verify");
    }
    Ok(())
}

/// #378: one approval, two signatures bound to each other. Neither leg can be paired with a leg of another
/// approval, nor with the same device's leg swapped in, nor with another device's key.
#[test]
fn the_two_legs_of_an_approval_are_bound_to_each_other() {
    device_with(&[ML_DSA_65, ES256], |dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_65);
        let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
        press(world, READ);
        let (s, a) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        assert_eq!(s, OK);
        let (es, ml) = legs(&a);
        assert_eq!(verify_pair(&hw, &pq, (&cdj, &cdj), &es, &ml), Ok(()));

        // A second approval, of other terms: its legs are fine together, but never with the first's.
        let other_terms = TERMS.replace("P-0042", "P-0043");
        let cdj2 = client_data(&approval_challenge(&terms_sha256(other_terms.as_bytes())));
        press(world, READ);
        let (s, a2) = approve(dev, &hw, &pq, What::Terms(&other_terms), &cdj2, true);
        assert_eq!(s, OK);
        let (es2, ml2) = legs(&a2);
        assert_eq!(verify_pair(&hw, &pq, (&cdj2, &cdj2), &es2, &ml2), Ok(()));
        assert_eq!(verify_pair(&hw, &pq, (&cdj, &cdj2), &es, &ml2), Err("the two legs signed different client data"));
        assert_eq!(verify_pair(&hw, &pq, (&cdj, &cdj), &es, &ml2), Err("a leg does not name the other"));
        // The same approval again (same challenge, new press): the old ML-DSA leg does not pair with the new ES256.
        press(world, READ);
        let (_, a3) = approve(dev, &hw, &pq, What::Terms(TERMS), &cdj, true);
        let (es3, _) = legs(&a3);
        assert_eq!(verify_pair(&hw, &pq, (&cdj, &cdj), &es3, &ml), Err("a leg does not name the other"));
        // Swapped: the ML-DSA leg offered as the ES256 one and the other way round, or the two credential ids
        // swapped in the roles: refused either way.
        assert_eq!(verify_pair(&hw, &pq, (&cdj, &cdj), &ml, &es), Err("the ES256 leg does not verify"));
        let hw_as_pq = Made { id: hw.id.clone(), alg: pq.alg, pk: pq.pk.clone() };
        let pq_as_hw = Made { id: pq.id.clone(), alg: hw.alg, pk: hw.pk.clone() };
        assert_eq!(verify_pair(&pq_as_hw, &hw_as_pq, (&cdj, &cdj), &es, &ml), Err("a leg does not name the other"));
        // Another device's ML-DSA key under this device's credential id: the pair holds, the signature does not.
        let stranger = Made { id: pq.id.clone(), alg: pq.alg, pk: vec![0x11; pq.pk.len()] };
        assert_eq!(verify_pair(&hw, &stranger, (&cdj, &cdj), &es, &ml), Err("the ML-DSA leg does not verify"));

        // A recorded device output for the TypeScript verifier (test/purser-key-binding.test.ts), with the ES256
        // credential's packed self attestation. PURSER_KEY_UPDATE_VECTORS=1 rewrites it; otherwise the committed
        // one must still be a valid output of this firmware's format.
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/vectors/paired-approval.json");
        if std::env::var_os("PURSER_KEY_UPDATE_VECTORS").is_some() {
            let (att_hw, att) = make_attested(dev, world, ES256, &["packed", "none"]);
            let m = map(&att);
            let st = m.get_int(3).unwrap().unwrap();
            let mut obj = vec![0u8; 1024];
            let mut w = Writer::new(&mut obj);
            w.map(3).text("fmt").text("packed").text("attStmt").map(2);
            w.text("alg").int(-7).text("sig").bytes(st.get_text("sig").unwrap().unwrap().as_bytes().unwrap());
            w.text("authData").bytes(m.get_int(2).unwrap().unwrap().as_bytes().unwrap());
            let n = w.finish().unwrap();
            let json = format!(
                "{{\n  \"_\": \"Recorded by purser-key-emulator's the_two_legs_of_an_approval_are_bound_to_each_other: one \
                 approval of fictional terms (test money only), both legs, from the firmware run whole; and a packed \
                 self attestation. Keys made for this record only.\",\n  \"rpId\": \"{RP}\",\n  \"origin\": \
                 \"{ORIGIN}\",\n  \"terms\": {terms:?},\n  \"classical_id\": \"{}\",\n  \"classical_publicKey\": \
                 \"{}\",\n  \"classical_authenticatorData\": \"{}\",\n  \"classical_signature\": \"{}\",\n  \
                 \"pq_id\": \"{}\",\n  \"pq_publicKey\": \"{}\",\n  \"pq_authenticatorData\": \"{}\",\n  \
                 \"pq_signature\": \"{}\",\n  \"clientDataJSON\": \"{}\",\n  \"attestation_clientDataHash\": \
                 \"{}\",\n  \"attestation_attestationObject\": \"{}\",\n  \"attestation_publicKey\": \"{}\"\n}}\n",
                b64u(&hw.id),
                b64u(&hw.pk),
                b64u(&es.0),
                b64u(&es.1),
                b64u(&pq.id),
                b64u(&pq.pk),
                b64u(&ml.0),
                b64u(&ml.1),
                b64u(cdj.as_bytes()),
                b64u(&[0x33u8; 32]),
                b64u(&obj[..n]),
                b64u(&att_hw.pk),
                terms = TERMS,
            );
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, json).unwrap();
        }
        let v =
            std::fs::read_to_string(&path).expect("tests/vectors/paired-approval.json: PURSER_KEY_UPDATE_VECTORS=1");
        let f = |k: &str| {
            let at = v.find(&format!("\"{k}\": \"")).unwrap_or_else(|| panic!("{k}")) + k.len() + 5;
            v[at..at + v[at..].find('"').unwrap()].to_string()
        };
        let rec = |p: &str, alg| Made {
            id: un_b64u(&f(&format!("{p}_id"))),
            alg,
            pk: un_b64u(&f(&format!("{p}_publicKey"))),
        };
        let leg = |p: &str| (un_b64u(&f(&format!("{p}_authenticatorData"))), un_b64u(&f(&format!("{p}_signature"))));
        let cdj = String::from_utf8(un_b64u(&f("clientDataJSON"))).unwrap();
        let (rhw, rpq) = (rec("classical", ES256), rec("pq", ML_DSA_65));
        assert_eq!(verify_pair(&rhw, &rpq, (&cdj, &cdj), &leg("classical"), &leg("pq")), Ok(()), "the recorded vector");
    });
}

/// #322: each credential has its own counter, stored before use; it persists across a power cycle, a new credential
/// starts at 0, and a credential made by earlier firmware (one device-wide counter) continues above that counter.
#[test]
fn each_credential_has_its_own_counter_and_none_goes_back() {
    let dir = std::env::temp_dir().join(format!("purser-key-counters-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let algs: &'static [i32] = &[ML_DSA_65, ES256];
    let cdj = client_data(&approval_challenge(&terms_sha256(TERMS.as_bytes())));
    let approve_counts = |dev: &mut Dev<'_>, world: &Rc<RefCell<World>>, hw: &Made, pq: &Made| {
        press(world, READ);
        let (s, a) = approve(dev, hw, pq, What::Terms(TERMS), &cdj, true);
        assert_eq!(s, OK);
        let ((ad1, _), (ad2, _)) = legs(&a);
        (count(&ad1), count(&ad2))
    };
    let mut keys = None;
    device_in(algs, Some(dir.clone()), |dev, world| {
        let (hw, pq) = enrolled(dev, world, ML_DSA_65);
        assert_eq!(approve_counts(dev, world, &hw, &pq), (1, 1));
        assert_eq!(approve_counts(dev, world, &hw, &pq), (2, 2));
        // A second ML-DSA credential: its own counter, from 1; the ES256 one goes on from 2.
        let pq2 = make(dev, world, ML_DSA_65);
        assert_eq!(approve_counts(dev, world, &hw, &pq2), (3, 1));
        keys = Some((hw, pq, pq2));
    });
    let (hw, pq, pq2) = keys.unwrap();
    // Power cycle: the counters are where they were.
    device_in(algs, Some(dir.clone()), |dev, world| {
        assert_eq!(approve_counts(dev, world, &hw, &pq), (4, 3));
        assert_eq!(approve_counts(dev, world, &hw, &pq2), (5, 2));
    });
    // Earlier firmware: one device-wide counter (`ctr`), no file per credential. Simulate a key that signed 40
    // times with it: the first leg of pq after the update continues above 40, never below what a server stored.
    with_client(Some(dir.clone()), |mut c| {
        use trussed_core::types::{Location, Message, PathBuf};
        use trussed_core::FilesystemClient;
        let hex: String = pq.id[..16].iter().map(|b| format!("{b:02x}")).collect();
        macro_rules! run {
            ($e:expr) => {{
                let mut f = $e.unwrap();
                loop {
                    if let core::task::Poll::Ready(x) = f.poll() {
                        break x.unwrap();
                    }
                }
            }};
        }
        run!(c.remove_file(Location::Internal, PathBuf::try_from(format!("ct/{hex}").as_str()).unwrap()));
        let ctr = Message::try_from(&40u32.to_be_bytes()[..]).unwrap();
        run!(c.write_file(Location::Internal, PathBuf::try_from("ctr").unwrap(), ctr, None));
    });
    device_in(algs, Some(dir.clone()), |dev, world| {
        assert_eq!(approve_counts(dev, world, &hw, &pq), (6, 41));
        assert_eq!(approve_counts(dev, world, &hw, &pq), (7, 42));
    });
    let _ = std::fs::remove_dir_all(&dir);
}

/// #322: the attestation statement: "none" by default; "packed" self attestation for an ES256 credential when the
/// host asks for it first; never for an ML-DSA credential (its authenticatorData does not fit a Trussed message).
#[test]
fn attests_itself_only_when_asked_and_only_for_es256() {
    device(|dev, world| {
        set_pin(dev);
        let (hw, a) = make_attested(dev, world, ES256, &["packed", "none"]);
        let m = map(&a);
        assert_eq!(m.get_int(1).unwrap(), Some(Item::Text("packed")));
        let ad = m.get_int(2).unwrap().unwrap().as_bytes().unwrap();
        let st = m.get_int(3).unwrap().unwrap();
        assert_eq!(st.get_text("alg").unwrap(), Some(Item::Int(-7)));
        assert_eq!(st.get_text("x5c").unwrap(), None, "self attestation: no certificate, no claim about the device");
        let sig = st.get_text("sig").unwrap().unwrap().as_bytes().unwrap();
        // The new key signed authenticatorData ‖ clientDataHash (the helper's 0x33 × 32).
        assert!(verify_es256(&hw.pk, &[ad, &[0x33u8; 32]].concat(), sig));
        assert!(!verify_es256(&hw.pk, &[ad, &[0x34u8; 32]].concat(), sig));
        // "none" first, or a format the device does not know before it: "none" (an unknown name is skipped).
        let (_, a) = make_attested(dev, world, ES256, &["none", "packed"]);
        assert_eq!(map(&a).get_int(1).unwrap(), Some(Item::Text("none")));
        let (_, a) = make_attested(dev, world, ES256, &["tpm", "packed"]);
        assert_eq!(map(&a).get_int(1).unwrap(), Some(Item::Text("packed")));
        let (_, a) = make_attested(dev, world, ES256, &["tpm"]);
        assert_eq!(map(&a).get_int(1).unwrap(), Some(Item::Text("none")));
        // An ML-DSA credential is never self-attested: "none".
        let (_, a) = make_attested(dev, world, ML_DSA_65, &["packed"]);
        let m = map(&a);
        assert_eq!(m.get_int(1).unwrap(), Some(Item::Text("none")));
        assert_eq!(m.get_int(3).unwrap().map(|i| matches!(i, Item::Map(..))), Some(true));
    });
}
