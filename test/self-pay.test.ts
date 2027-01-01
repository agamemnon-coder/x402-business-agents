import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { selfPayCloud, selfPayWorld, type SelfPayWorld } from "./support/selfPayWorld.js";
const c = selfPayCloud();
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now }); });
afterAll(() => { vi.useRealTimers(); c.close(); });
vi.setConfig({ testTimeout: 120_000 });
describe("x", () => {
  it("pays", async () => {
    const w: SelfPayWorld = await selfPayWorld(c, "eerste");
    console.log(await w.engine().selfPayState());
    console.log(await w.mail({ bills: [{ no: "BTX-2" }] }), await w.row("BTX-2"));
    const i = await w.invoice("BTX-2"); console.log(i.status, i.findings, i.self_paid);
    expect(i.status).toBe("paid");
  });
});
