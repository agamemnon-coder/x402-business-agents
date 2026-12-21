// The platform freeze on kit11's side (cloud/src/platformFreeze.ts has the Cloud's): while the Worker's PLATFORM_FREEZE is
// "on", its bank gateways (worker/src/index.ts AwxGateway, AwxFx, AwxCards) send nothing to Airwallex but a read, and a
// card freeze (which only stops). It may only stop: nothing here approves, sends or lifts anything.

/** Whether the Worker's switch stands: exactly "on" (anything else, or none, is off). */
export const kitFrozen = (flag: string | undefined): boolean => flag === "on";

/** The words every refused call carries while it stands. */
/** How every freeze refusal on the way to the bank begins (kit11's and the Cloud's guard's): what marks one as "not sent". */
export const FROZEN_PREFIX = "the platform is frozen by its operator";
export const KIT_FROZEN_WORDS = `${FROZEN_PREFIX} (PLATFORM_FREEZE): nothing is sent to the bank until it is lifted`;

/** Whether an error is a freeze's definite refusal before the bank was called (nothing was sent). */
export const frozenBeforeSend = (e: unknown): boolean => {
  const name = (e as { name?: string } | null)?.name;
  return (name === "GatewayRefused" || name === "ActOff") && String((e as Error).message).includes(FROZEN_PREFIX);
};

/** The card gateway's operations that pass a freeze: reads, and freezing cards. */
export const CARD_OPS_THROUGH_FREEZE: ReadonlySet<string> = new Set(["scope", "card", "list", "transactions", "freeze_many"]);
