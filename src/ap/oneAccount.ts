// What an invoice names beside its IBAN that is not that same account (src/lib/oneIban.ts), read as every check reads it.
import { besideIban } from "../lib/oneIban.js";
import { bankFromReading } from "./checkerCore.js";
import type { ApReading } from "./reading.js";

/** In words; null: the IBAN stands alone, or only its own number, bank code or BIC stands beside it. */
export function besideInReading(r: ApReading): string | null {
  const b = bankFromReading(r);
  return besideIban({ iban: b.iban, accountNumber: b.accountNumber, routingType: b.routingType || r.routing_type, routingValue: b.routingValue, bic: b.swiftCode });
}
