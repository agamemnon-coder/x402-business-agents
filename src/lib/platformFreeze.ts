// The platform freeze on kit11's side (cloud/src/platformFreeze.ts has the Cloud's): while the Worker's PLATFORM_FREEZE is
// "on", its bank gateways (worker/src/index.ts AwxGateway, AwxFx, AwxCards) send nothing to Airwallex but a read, and a
// card freeze (which only stops). It may only stop: nothing here approves, sends or lifts anything.

/** Whether the Worker's switch stands: exactly "on" (anything else, or none, is off). */
export const kitFrozen = (flag: string | undefined): boolean => flag === "on";

/** The words every refused call carries while it stands. */
export const KIT_FROZEN_WORDS = "the platform is frozen by its operator (PLATFORM_FREEZE): nothing is sent to the bank until it is lifted";

/** The card gateway's operations that pass a freeze: reads, and freezing cards. */
export const CARD_OPS_THROUGH_FREEZE: ReadonlySet<string> = new Set(["scope", "card", "list", "transactions", "freeze_many"]);
