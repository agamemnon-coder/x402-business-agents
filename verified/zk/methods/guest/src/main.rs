// The zkVM guest: reads the private input (purser-zk-statement ZkIn, as JSON), runs the statement (SHA-256 over the
// canonical terms, the policy commitment, the verified guard core's verdict), and commits the journal as JSON.
// docs/security/zk-engine.md. Test money only.
use risc0_zkvm::guest::env;

fn main() {
    let input: Vec<u8> = env::read();
    let journal = match serde_json::from_slice::<purser_zk_statement::ZkIn>(&input) {
        Ok(z) => purser_zk_statement::prove_statement(&z),
        Err(_) => panic!("not a purser.zk-guard input"),
    };
    env::commit_slice(&serde_json::to_vec(&journal).expect("journal"));
}
