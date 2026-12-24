// When the person who connected a folder or mailbox leaves (deactivated, another role, erased), or the company closes:
// Purser stops reading it in the same write (../people.ts endAccess, ../privacy.ts), and here, after it, ends the access at
// the provider where that takes nothing from anyone else (./store.ts letGo) and tells the owners who remain.

import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { SOURCES, type SourcesEnv } from "./providers.js";
import { heldGrants, letGo, type Held } from "./store.js";

export { heldGrants, letGo, type Held };

export async function sourcesLeft(env: OwnerNoticeEnv & { sources?: SourcesEnv }, tenantId: string, held: readonly Held[], actor: string, now: Date): Promise<void> {
  await letGo(env.sql, env.sources, held);
  for (const h of held) await tellEveryOwner(env, tenantId, { kind: "source.stopped", actor, detail: { source: SOURCES[h.provider].name, folder: h.folder, reason: "the person who connected it no longer has the owner's access; an owner connects it again. That person can also remove Purser from the apps in their own Google, Microsoft or Dropbox account" }, hook: "security.bill_source_stopped" }, now);
}
