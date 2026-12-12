/**
 * Labs (Settings, "Labs"): what is new in Purser OS and still in beta, and the test environment that has all of it on.
 * The test environment is the same apps with every beta, on a home of their own: a second purser-desk on 127.0.0.1:8471
 * (purser-desk-test) with HOME set to ~/.local/state/purser-test-home, no credential, no network beyond the loopback and
 * no Unix socket (its unit allows only AF_INET), so nothing reaches the owner's vault, Office, keys or purser-gated. It
 * starts only when the owner asks. The sample data never ships in the image; the test environment uses none.
 */
export const TEST_PORT = 8471;
/** The test environment's own home (under ~/.local/state); the program refuses to start with any other. */
export const TEST_HOME = "purser-test-home";
export const testHomeOk = (home: string) => new RegExp(`/\\.local/state/${TEST_HOME}/?$`).test(home) && !home.includes("..");
export const TEST_UNIT = "purser-desk-test.service";
export type Stage = "beta" | "preview";
export interface Lab { id: string; label: string; stage: Stage; app: string; what: string }
export const LABS: readonly Lab[] = [
  { id: "brain-flow", label: "Flow: which agent does what", stage: "beta", app: "brain", what: "The agents in their lanes, the money path's gates, a walk-through of one invoice and of one cent changed" },
  { id: "brain-space", label: "Space: the brain's vectors", stage: "beta", app: "brain", what: "Every note embedded on the device, in 3-D, clustered, with its nearest notes" },
  { id: "brain-agent", label: "Purser's agent", stage: "beta", app: "brain", what: "Claude with read-only tools over the machine; it proposes, you act" },
  { id: "brain-health", label: "Weak spots and dead zones", stage: "beta", app: "brain", what: "Every weak spot from a record, pinned where it is; what nothing reaches" },
  { id: "office", label: "Purser Office", stage: "beta", app: "office", what: "Documents, sheets and slides, kept in the sealed home" },
  { id: "brain-history", label: "Note history", stage: "preview", app: "brain", what: "Each note's versions from the vault's git, with what changed" },
];
