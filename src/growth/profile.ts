// The ideal-customer profile the Growth desk's Fit agent works from (21 Dec 2026): the owner's editable file,
// docs/growth/ideal-customer-profile.json, checked here with zod when the bundle is built, so a broken edit fails the
// tests and the deploy, never the desk. The questions go to the model; the decision is code's (./fit.ts decideFit).
import { z } from "zod";
import raw from "../../docs/growth/ideal-customer-profile.json" with { type: "json" };

export const Profile = z.strictObject({
  about: z.string().min(1),
  criteria: z.array(z.strictObject({
    id: z.string().regex(/^[a-z][a-z-]{1,30}$/), weight: z.enum(["must", "should", "plus"]),
    label: z.string().min(3).max(80), ask: z.string().min(10).max(400),
  })).min(1).max(12).refine((c) => new Set(c.map((x) => x.id)).size === c.length, "each id once").refine((c) => c.some((x) => x.weight === "must"), "at least one must"),
});
export type Profile = z.infer<typeof Profile>;
export const PROFILE: Profile = Profile.parse(raw);
