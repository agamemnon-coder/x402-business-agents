// P06-023: a window onto something strange shares nothing unless a person asks for it, for that one window. Two kinds:
//   document         an untrusted file, opened in a throwaway VM (./dispvm.ts). It can share nothing at all: no clipboard,
//                    no folder of this machine, no network. There is no choice to make, and asking for one is refused.
//   remote_desktop   the owner's own server on the screen (../../workstation/src/vps.ts). Closed too, and the owner may
//                    ask for the clipboard, for that one connection; the next one is closed again.
// What starts is checked here as it stands: a word this does not know, or a device in the VM's file that is not one of
// its three disks, stops the start.
import { z } from "zod";

export class ShareError extends Error { override name = "ShareError"; }
export type WindowKind = "document" | "remote_desktop";
/** What this one window may share. Not kept anywhere: it is asked again for the next. */
export interface Shares { clipboard: boolean; folder: boolean; network: boolean }
export const CLOSED: Readonly<Shares> = { clipboard: false, folder: false, network: false };
const MAY: Readonly<Record<WindowKind, readonly (keyof Shares)[]>> = { document: [], remote_desktop: ["clipboard"] };
const Asked = z.strictObject({ clipboard: z.boolean().optional(), folder: z.boolean().optional(), network: z.boolean().optional() });

/** The person's choice for one window, or a refusal: an unknown word, or something this kind of window never shares. */
export function sharesFor(kind: WindowKind, asked: unknown = {}): Shares {
  if (!Object.hasOwn(MAY, kind)) throw new ShareError("this kind of window is not known: nothing is started");
  const a = Asked.safeParse(asked);
  if (!a.success) throw new ShareError("an option this window does not know: nothing is started");
  for (const k of ["clipboard", "folder", "network"] as const) if (a.data[k] && !MAY[kind].includes(k)) throw new ShareError(`a ${kind === "document" ? "throwaway document window" : "remote desktop"} never shares its ${k}: nothing is started`);
  return { ...CLOSED, ...(a.data.clipboard ? { clipboard: true } : {}) };
}

const Drive = (id: string, path: string, root: boolean, readOnly: boolean) => z.strictObject({ drive_id: z.literal(id), path_on_host: z.literal(path), is_root_device: z.literal(root), is_read_only: z.literal(readOnly) });
/** The throwaway VM's own file: three disks inside its jail and nothing else. No vsock, network, share or metadata service has a place in it. */
const ClosedVm = z.strictObject({
  "boot-source": z.strictObject({ kernel_image_path: z.literal("/vmlinux"), boot_args: z.string().regex(/^[\w=/. -]{1,300}$/).refine((s) => !/\b(ip|nfsroot|virtio_mmio\.device|root=\/dev\/nfs|9p|virtiofs)\b/.test(s), "no network or share on the kernel's line") }),
  drives: z.tuple([Drive("rootfs", "/rootfs.erofs", true, true), Drive("input", "/input.img", false, true), Drive("output", "/output.img", false, false)]),
  "machine-config": z.strictObject({ vcpu_count: z.number().int().min(1).max(4), mem_size_mib: z.number().int().min(128).max(4096), smt: z.literal(false) }),
  "network-interfaces": z.tuple([]),
});
/** The same file back when it is closed; anything else in it stops the start. */
export function closedVm<T>(spec: T): T {
  const r = ClosedVm.safeParse(spec);
  if (!r.success) throw new ShareError(`the throwaway window would not be closed (${r.error.issues[0]!.path.join(".") || r.error.issues[0]!.message}): it is not started`);
  return spec;
}

/** The lines of a .rdp file that say what goes over: each one off, but the clipboard when it was asked for this once. The
 *  ones a program turns on by itself when they are left out (smart cards, passkeys, cameras, USB) are written out too. */
export const rdpShares = (s: Shares): string[] => [
  `redirectclipboard:i:${s.clipboard ? 1 : 0}`, "redirectdrives:i:0", "drivestoredirect:s:", "redirectprinters:i:0", "redirectcomports:i:0", "redirectsmartcards:i:0",
  "redirectwebauthn:i:0", "redirectlocation:i:0", "usbdevicestoredirect:s:", "devicestoredirect:s:", "camerastoredirect:s:", "audiocapturemode:i:0", "audiomode:i:2",
];
