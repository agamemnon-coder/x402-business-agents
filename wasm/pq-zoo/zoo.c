// Purser's experimental post-quantum families (docs/security/pq-families-research.md, "The experimental families"):
// one small WebAssembly module per family, each a thin shell over ONE liboqs algorithm (Open Quantum Safe, MIT), built
// by scripts/pq-zoo-wasm.sh from a pinned liboqs commit with a pinned wasi-sdk. ZOO_ALG selects the algorithm at
// compile time; nothing else in liboqs is linked (wasm-ld --gc-sections).
//
// The module's whole interface (src/crypto/pqzoo/wasm.ts is its only caller):
//   zoo_size(i)          the algorithm's sizes: 0 public key, 1 secret key, 2 signature (max) or ciphertext,
//                        3 shared secret (KEM; 0 for a signature), 4 kind (1 signature, 2 KEM)
//   zoo_alloc(n)         n bytes of the module's heap (0 on failure)
//   zoo_free(p, n)       zeroes n bytes at p, then frees them: nothing of one call is left for the next
//   zoo_rng_seed(p)      randomness from now on is the NIST PQC KAT generator (AES-256 CTR_DRBG, SP 800-90A without
//                        derivation function) seeded with the 48 bytes at p: how the official known-answer files were
//                        made, and how a key is derived from its 48-byte seed
//   zoo_rng_host()       randomness from now on is the host's: the import purser.random (the OS CSPRNG in Node,
//                        crypto.getRandomValues in a Worker)
//   signature:  zoo_keypair(pk, sk), zoo_sign(sig, siglen_out, msg, mlen, sk), zoo_verify(msg, mlen, sig, siglen, pk)
//   KEM:        zoo_keypair(pk, sk), zoo_encaps(ct, ss, pk), zoo_decaps(ss, ct, sk)
// Every function returns 0 on success (liboqs's OQS_SUCCESS) and nonzero otherwise; zoo_verify returns 0 only when the
// signature verifies.
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <oqs/oqs.h>
#include <oqs/rand_nist.h>

#define EXPORT(name) __attribute__((export_name(#name))) 
__attribute__((import_module("purser"), import_name("random"))) extern void purser_random(uint8_t *buf, size_t n);

static void host_random(uint8_t *buf, size_t n) { purser_random(buf, n); }

#define CAT2(a, b) a##b
#define CAT(a, b) CAT2(a, b)

#if defined(ZOO_SIG)
#define F(suffix) CAT(CAT(OQS_SIG_, ZOO_ALG), suffix)
#define KIND 1
#define LEN_PK F(_length_public_key)
#define LEN_SK F(_length_secret_key)
#define LEN_3 F(_length_signature)
#define LEN_4 0
#elif defined(ZOO_KEM)
#define F(suffix) CAT(CAT(OQS_KEM_, ZOO_ALG), suffix)
#define KIND 2
#define LEN_PK F(_length_public_key)
#define LEN_SK F(_length_secret_key)
#define LEN_3 F(_length_ciphertext)
#define LEN_4 F(_length_shared_secret)
#else
#error "define ZOO_SIG or ZOO_KEM, and ZOO_ALG"
#endif

EXPORT(zoo_size) uint32_t zoo_size(uint32_t i) {
	switch (i) {
	case 0: return (uint32_t) LEN_PK;
	case 1: return (uint32_t) LEN_SK;
	case 2: return (uint32_t) LEN_3;
	case 3: return (uint32_t) LEN_4;
	case 4: return KIND;
	default: return 0;
	}
}

EXPORT(zoo_alloc) void *zoo_alloc(uint32_t n) { return malloc(n ? n : 1); }

EXPORT(zoo_free) void zoo_free(void *p, uint32_t n) {
	if (p == NULL) return;
	OQS_MEM_cleanse(p, n);
	free(p);
}

EXPORT(zoo_rng_seed) void zoo_rng_seed(const uint8_t *seed48) {
	OQS_randombytes_nist_kat_init_256bit(seed48, NULL);
	OQS_randombytes_custom_algorithm(OQS_randombytes_nist_kat);
}

EXPORT(zoo_rng_host) void zoo_rng_host(void) {
	// Forget the generator's state: a derived key's seed must not stay in memory after its keypair is made.
	static const uint8_t zero[48] = {0};
	OQS_randombytes_nist_kat_init_256bit(zero, NULL);
	OQS_randombytes_custom_algorithm(host_random);
}

EXPORT(zoo_keypair) int32_t zoo_keypair(uint8_t *pk, uint8_t *sk) { return F(_keypair)(pk, sk) == OQS_SUCCESS ? 0 : 1; }

#if defined(ZOO_SIG)
EXPORT(zoo_sign) int32_t zoo_sign(uint8_t *sig, uint32_t *siglen, const uint8_t *msg, uint32_t mlen, const uint8_t *sk) {
	size_t n = (size_t) LEN_3;
	if (F(_sign)(sig, &n, msg, mlen, sk) != OQS_SUCCESS) return 1;
	*siglen = (uint32_t) n;
	return 0;
}

EXPORT(zoo_verify) int32_t zoo_verify(const uint8_t *msg, uint32_t mlen, const uint8_t *sig, uint32_t siglen, const uint8_t *pk) {
	return F(_verify)(msg, mlen, sig, siglen, pk) == OQS_SUCCESS ? 0 : 1;
}
#else
EXPORT(zoo_encaps) int32_t zoo_encaps(uint8_t *ct, uint8_t *ss, const uint8_t *pk) { return F(_encaps)(ct, ss, pk) == OQS_SUCCESS ? 0 : 1; }
EXPORT(zoo_decaps) int32_t zoo_decaps(uint8_t *ss, const uint8_t *ct, const uint8_t *sk) { return F(_decaps)(ss, ct, sk) == OQS_SUCCESS ? 0 : 1; }
#endif
