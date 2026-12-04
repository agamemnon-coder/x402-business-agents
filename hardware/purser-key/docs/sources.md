# Purser Key: sources

Every source below was opened on 4 December 2026 for this design; what was taken from it is beside it. "Excerpt"
means only the page's search excerpt or abstract was read, not the full document.

## Standards and specifications

| Source | Used for |
|---|---|
| [RFC 9964](https://www.rfc-editor.org/rfc/rfc9964.html), ML-DSA for JOSE and COSE (Prorock, Steele) | AKP key type, ML-DSA-44/65/87 COSE algorithms; the repository's `src/passkey/mlDsa.ts` gives the labels and sizes used here |
| [CTAP 2.2, Proposed Standard, 14 July 2025](https://fidoalliance.org/specs/fido-v2.2-ps-20250714/fido-client-to-authenticator-protocol-v2.2-ps-20250714.html) | CTAPHID maximum message 7609 bytes (section 11.2.4); `maxMsgSize` in authenticatorGetInfo; vendor command range 0x40 to 0xBF that "the FIDO client will never generate"; PIN retries "no more than 8" (section 6.5.2.3) |
| [FIDO Authenticator Certification Levels](https://fidoalliance.org/certification/authenticator-certification-levels/) | L1, L1+, L2, L3, L3+; who evaluates each; which requirement versions are active |
| [FIDO Authenticator Allowed Cryptography List v1.7](https://fidoalliance.org/specs/fido-security-requirements/fido-authenticator-allowed-cryptography-list-v1.7-rd-20260506.html) | ML-DSA-44, -65, -87 listed among allowed signature algorithms |
| [Commission Implementing Regulation (EU) 2024/482](https://eur-lex.europa.eu/eli/reg_impl/2024/482/oj/eng) and [ENISA's EUCC page](https://certification.enisa.europa.eu/certification-library/eucc-certification-scheme_en) (excerpts) | EUCC builds on the SOG-IS MRA; amended by 2024/3144 |

## Benchmarks, implementations, research

| Source | Used for |
|---|---|
| [pqm4 benchmarks.md](https://github.com/mupq/pqm4/blob/master/benchmarks.md) and [pqm4 README](https://github.com/mupq/pqm4) | ML-DSA-44/65/87 cycles (clean, m4f, m4fstack), stack, code size and hashing share on Cortex-M4; SPHINCS+-SHA2-192s verification cycles and stack |
| [libcrux](https://github.com/cryspen/libcrux) and [libcrux-ml-dsa](https://github.com/cryspen/libcrux/tree/main/libcrux-ml-dsa) | Formally verified (hax, F*) field arithmetic, NTT and serialization for portable and AVX2 ML-DSA; `no_std`; side-channel resistance best effort, not guaranteed; pre-release |
| [Ghinea et al., Hybrid Post-Quantum Signatures in Hardware Security Keys, ePrint 2022/1225](https://eprint.iacr.org/2022/1225) | OpenSK hybrid ECDSA + Dilithium on the nRF52840; release tag `hybrid-pqc` |
| [Google OpenSK](https://github.com/google/OpenSK) (summary) | Rust, FIDO U2F and FIDO2, Wasefire applet or library, nRF52840 DK and dongle, "not officially supported by Google" |
| [Nitrokey 3 firmware](https://github.com/Nitrokey/nitrokey-3-firmware) and [its hardware page](https://github.com/Nitrokey/nitrokey-3-firmware/blob/main/docs/hardware.md) (excerpts) | Rust on Trussed, with SoloKeys; nRF52840 (NK3AM) and LPC55S69 (NK3xN) |
| [Nitrokey forum: open-source secure element](https://support.nitrokey.com/t/future-nitrokey-products-with-open-source-secure-element/7667) (excerpt) | Nitrokey 3 uses the SE050 for OpenPGP; FIDO2 material in the LPC55's flash, software-encrypted |
| [Migliore, Gérard, Tibouchi, Fouque, Masking Dilithium, ePrint 2019/394](https://eprint.iacr.org/2019/394) (excerpt) | Masked Dilithium and its side-channel evaluation |
| [Hermelink, Ning, Petri, ePrint 2025/276](https://eprint.iacr.org/2025/276) (abstract) | Side-channel attacks on y in masked ML-DSA, validated on devices; a low-overhead countermeasure |
| [ePrint 2025/582](https://eprint.iacr.org/2025/582.pdf) (excerpt) | Rejected signatures leak; protect them |
| [ePrint 2025/009](https://eprint.iacr.org/2025/009.pdf) (excerpt) | CPA attack on an industry-grade hardware ML-DSA |

## Vendors

| Source | Used for |
|---|---|
| [Infineon, SLC27 PQC-certified security controller, 14 Oct 2025](https://www.infineon.com/technology-news/2025/INFCSS202510-004) (excerpt) | SLC27 (TEGRION, Integrity Guard 32) with a CC-certified library featuring ML-KEM and ML-DSA |
| [Infineon at TRUSTECH 2025](https://www.infineon.com/technology-news/2025/infcss202511-026) (excerpt) | SLC27's CC EAL6+ certification includes ML-KEM and ML-DSA |
| [Infineon, Post-quantum cryptography](https://www.infineon.com/technology/post-quantum-cryptography) (excerpt) | First CC EAL6+ certificate for a security controller with ML-KEM (January 2025); PQC across TPMs, security controllers, MCUs; LMS/XMSS for firmware on constrained secure elements |
| [NXP, Securing Tomorrow: NXP's PQC Strategy](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SECURING-TOMORROW-PQC-STRATEGY) | PQC in i.MX 94/95, S32N, S32K5, higher-end MCX; next-generation secure elements with dedicated PQC hardware; ML-DSA keys for secure boot; LMS option; EdgeLock 2GO. Its related-articles list gave the CRA reporting date (11 Sep 2026) |
| [Microchip, MEC175xB press release, 15 May 2025](https://ir.microchip.com/news-events/press-releases/detail/1312/microchip-brings-hardware-quantum-resistance-to-embedded-controllers) (excerpt) | ML-DSA, LMS verification and ML-KEM in immutable hardware, in embedded controllers |
| [Yubico PQC beta program](https://www.yubico.com/pqc-beta-program/) (summary) | A YubiKey secure element with ML-DSA and ML-KEM, beta from 3 Nov 2026 |
| [Nordic nRF54L15 product page](https://www.nordicsemi.com/Products/nRF54L15) | nRF54L series table: 128 MHz Cortex-M33, RAM and NVM per part, TrustZone, tamper detection, crypto engine with side-channel leakage protection, high-speed USB on nRF54LM20A/B only |
| [Nordic nRF52840](https://www.nordicsemi.com/Products/nRF52840), [nRF52840 Dongle](https://www.nordicsemi.com/Products/Development-hardware/nRF52840-Dongle), [nRF52840 DK](https://www.nordicsemi.com/Products/Development-hardware/nRF52840-DK) (excerpts) | 64 MHz Cortex-M4 with FPU, 1 MB flash, 256 KB RAM, USB 2.0, NFC, CryptoCell-310 |
| [ST eStore, STM32U585](https://estore.st.com/en/stm32u585cit3-cpn.html) and the STM32U5 series brochure (excerpts) | Cortex-M33 160 MHz with TrustZone, SESIP3 and PSA Level 3 certified (target); up to 4 MB flash |
| [Espressif ESP32-P4 datasheet](https://documentation.espressif.com/esp32-p4_datasheet_en.pdf) and [Hackster](https://www.hackster.io/news/espressif-s-new-high-performance-risc-v-esp32-p4-soc-packs-in-tons-of-io-and-security-features-12272d4b067e) (excerpts) | Dual RISC-V up to 400 MHz, 768 KB SRAM, no Wi-Fi or Bluetooth; secure boot, ECDSA peripheral, key manager (SRAM PUF), permission control |
| [Waveshare 2.7-inch e-Paper HAT](https://www.waveshare.com/2.7inch-e-paper-hat.htm) (excerpt) | 264 x 176, SPI |

## In this repository

`src/lib/terms.ts` (JCS terms, v2 payee_check), `src/lib/challengeDomain.ts` (the approval tag), `src/passkey/mlDsa.ts`
(RFC 9964 in Purser), `src/ap/payerCore.ts` (payment terms fields), `src/approve/client.ts` (what the phone shows),
`docs/security/post-quantum.md`; docs/security/pq-passkey.md in the working tree of branch `pq-native-passkey` (the leg,
the PQ Authenticator, `purser.pq-key-host/v1`; work in progress, not yet committed when read); on branch `security-appliance`, `appliance/mkosi.conf` (the ThinkPad X1
Carbon appliance image this device succeeds).
