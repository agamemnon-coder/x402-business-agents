// Which company is the guest demo: one id, on its own, so that the money path's core can ask without loading the demo's
// pages (test/money-core-boundary.test.ts). The demo itself: ./guest/guest.ts.
export const DEMO_TENANT = "t_demo_company";
export const isDemoTenant = (tenantId: string): boolean => tenantId === DEMO_TENANT;
