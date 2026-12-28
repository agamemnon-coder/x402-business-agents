// The Purser OS guard's commands, as the workstation runs them. The appliance's guard locks the kiosk by ending the
// approver's session and drops the link by taking wg0 down; on the workstation the person's session is locked (not
// ended: unsaved work stays) and N2's link is cut by stopping the vault's relay. Both still only tighten.
const MAP: readonly [readonly string[], readonly string[]][] = [
  [["loginctl", "terminate-user", "approver"], ["loginctl", "lock-sessions"]],
  [["networkctl", "down", "wg0"], ["systemctl", "stop", "purser-vault-broker.service"]],
  // The appliance's settingsd is not here: the drift of this machine is purser-integrity's (src/drift.ts).
  [["/usr/libexec/purser/purser-settingsd", "--drift"], ["/usr/bin/node", "/usr/lib/purser/workstation/purser-integrity.mjs", "drift"]],
];
export function TIGHTEN(cmd: readonly string[]): string[] {
  const hit = MAP.find(([from]) => from.length === cmd.length && from.every((x, i) => x === cmd[i]));
  return [...(hit ? hit[1] : cmd)];
}
