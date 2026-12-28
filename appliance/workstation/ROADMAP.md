# Purser OS Workstation: the roadmap (1000 points)

Purser OS Workstation is a signed bootc image of Fedora Silverblue 45 with Purser layered on top: a GNOME desktop for a company's owner or CFO, Purser's own apps over a local service at 127.0.0.1:8470, a vault microVM and a trusted prompt on VT 9 ([README](README.md), [IDEAS.md](IDEAS.md), [the design](../../docs/security/purser-os-workstation.md), [INSTALL.md, part W](../INSTALL.md#part-w-purser-os-workstation)).
The 1000 points run from the top priority down: P0 fixes what broke on the first boot on a ThinkPad X1 Carbon Gen 12, P1 to P3 are what people see and use, P4 is platform work and P5 is later or experimental. "Exists, improve" marks a point that builds on something already in the image, including the first fixes from the hardware boot (commit 45a7b17c).
Nothing here approves money. Above the CFO's limit only the CFO's passkey signature over the exact terms does; no fingerprint, face, model, agent or button on this desktop stands in for it. Test money only: the Airwallex sandbox and the Alta testnet.

## P0: fix what broke on the hardware (now)

### Boot and disk unlock

1. **Wrap the disk prompt inside its panel.** Exists, improve: since commit 45a7b17c the installer's passphrase gets its own panel and any other prompt is cut to 56 characters. Next, measure each text image in pixels and wrap it to two lines or ellipsize it at the panel's inner width, so no future prompt can overflow. ([Plymouth](https://gitlab.freedesktop.org/plymouth/plymouth))
2. **Re-centre after the display mode changes.** Exists, improve: the splash now lays out again when the GPU driver changes the screen size (commit 45a7b17c). Prove it on the X1 by recording the handover, and keep a render test that resizes the window mid-prompt. ([Arch wiki: Plymouth](https://wiki.archlinux.org/title/Plymouth))
3. **Say it in Purser's words.** Exists, improve: the passphrase prompt is now a short bilingual line; do the same for every known prompt shape (PIN, retry, token, recovery key) and show the raw text only as a small second line, still treated as data.
4. **Draw the splash once, on the real driver.** Check whether Plymouth starts on simpledrm and then jumps to the Intel driver; if it does, turn simpledrm off for Plymouth (`plymouth.use-simpledrm=0`) or raise its device timeout, so the splash appears once at the panel's real size (2880 x 1800 at 120 Hz on the OLED model). ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
5. **Caps Lock and keyboard layout beside the PIN.** A wrong layout looks like a wrong PIN. Show Caps Lock and the active layout next to the field, as Plymouth's own built-in themes do in recent releases.
6. **Render every prompt at every size in CI.** Render the splash and each prompt state at 1920 x 1200, 2880 x 1800, 3840 x 2160 and a portrait screen, and commit the pictures beside the theme, so an overflow is caught before it reaches hardware.
7. **A recovery key panel that fits.** The LUKS recovery key is long and grouped: give it its own panel with group spacing and a group counter, not the PIN panel stretched.
8. **Purser, not Fedora, during boot.** Check every line the boot shows (the boot menu title, Plymouth's messages, the emergency shell banner) and fix whatever still reads the old name. os-release already says Purser OS Workstation.

### The local service (the apps said "Could not connect to 127.0.0.1")

9. **Keep `node` from going missing again.** Exists, improve: Fedora's `nodejs24` ships only `/usr/bin/node-24`, the unversioned link is the weak dependency `nodejs24-bin`, and its absence was why every app said "Could not connect to 127.0.0.1"; commit 45a7b17c installs it and fails the build without it. Add a test that reads every unit's `ExecStart=` and checks the binary is named in the Containerfile. ([Fedora: Node.js alternatives](https://fedoraproject.org/wiki/Changes/NodejsAlternativesSystem), [nodejs24-bin](https://packages.fedoraproject.org/pkgs/nodejs24/nodejs24-bin))
10. **Fail the build when a program cannot start.** After the copy step, check with `test -x` every binary an `ExecStart=` names and run `node --check` on every bundled `.mjs` the units call, so a missing runtime breaks the build, not the owner's morning.
11. **Boot the image in CI and open an app.** Start the built image under systemd in a VM, log in a test user, wait for `purser-desk.socket`, fetch `http://127.0.0.1:8470/` and check that the Security Center page comes back, before any publish.
12. **A real "starting" screen in every app.** When the service does not answer, purser-app shows a Purser page (what it waits for, seconds so far, a calm animation) instead of WebKit's raw error, and retries with backoff.
13. **"Fix it" buttons on that screen.** After a few seconds, offer: restart the service (`systemctl --user restart purser-desk`), show its last journal lines, copy a diagnostic bundle with secrets removed.
14. **Check the bundle at start.** purser-desk checks that `dist/` holds every file each app needs, and names a missing file in the error screen and in Status.
15. **A health endpoint.** `GET /healthz` on 127.0.0.1:8470 answers with versions and which back ends answer; the indicator, the apps and `purser doctor` read it.
16. **`purser doctor`.** One command, and one Settings page, that checks every Purser unit, socket, credential and folder, says what is wrong in plain words and offers the fix, in the spirit of Bluefin's `ujust` helpers. ([Bluefin administration](https://docs.projectbluefin.io/administration/))
17. **A first-boot self-test.** purser-firstboot runs the doctor once and Welcome shows the result, so a broken service is seen on day one with its fix.
18. **Restart on failure, keep the socket.** Give purser-desk `Restart=on-failure` with a start limit, and keep the socket listening so the next click on an app starts it again. ([systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html))

### The screen lock

19. **Stop locking every few minutes.** The image set `idle-delay` 300 with `lock-delay` 0 and locks both keys, so the screen went off and locked after 5 idle minutes; the design pull request makes it 10. Next: dim at 5 minutes, blank at 10 and lock at 15 by default, and let the owner choose 5 to 30 under a locked maximum, so it can never be turned off.
20. **Do not lock while he is watching.** Hold the idle timer while a meeting runs in Meet, a video plays full screen or slides are presenting, and show that hold in the top bar.
21. **Lock at once where it matters.** Keep the instant lock on lid close, suspend, removal of the security key and Super+L.
22. **Make unlocking quick.** Pair the calmer timer with fingerprint unlock inside a session (P2), so a lock costs a second, not a password.
23. **Explain the lock.** Purser Settings, Privacy and lock, shows the current timers, which ones policy locks, and why.

### Colour banding

24. **Wallpaper without bands.** Exists, improve: the design pull request redraws the wallpaper at 3840 x 2400 with grain dithering (still 8-bit JPEG). Next: render them as 16-bit PNG or AVIF with blue-noise dithering; Mutter can draw wallpapers at 16 bits per channel since GNOME 49. ([GNOME 49](https://release.gnome.org/49/))
25. **The login background too.** Build the GDM background in `purser-gdm-background` from the same 16-bit, dithered source.
26. **Dither the gradients in the apps.** Gradients in `desk.css` on dark navy band on an OLED panel: add a fixed fine noise layer at low opacity, or use solid fills with at most one gentle gradient per view.
27. **A banding test.** `branding/render.ts` counts the distinct levels along each gradient and fails when one flat step is wider than a set number of pixels at 2880 x 1800.

### Stock apps and icons in the grid

28. **Remove the Fedora Flatpaks, everywhere.** Exists, improve: first boot now uninstalls Media Writer, Contacts, Weather, Maps, Characters and others once (commit 45a7b17c). Also run it on machines whose first boot already happened, after each update, and delete the `fedora` remote, as Universal Blue's images do. ([Universal Blue](https://universal-blue.org/), [Bluefin](https://docs.projectbluefin.io/))
29. **Remove the RPM leftovers.** Exists, improve: the image hides the RPM launchers of Help, Extensions and Media Writer with `NoDisplay`; remove the packages outright with `dnf remove` where nothing depends on them, as `gnome-tour` already is, and fail the build if any comes back.
30. **Hide what must stay.** Exists, improve: the Containerfile sets `NoDisplay=true` on a list of GNOME and Fedora launchers; generate that list from the grid test below, so a launcher a new Fedora release adds is caught.
31. **Lay out the app grid.** Exists, improve: dconf now gives the grid four folders (Security, Work, Build, System) with Purser's apps first; add a Tools folder for the kept GNOME utilities and pin the order of the top level with `app-picker-layout`.
32. **Keep the useful tools, in Purser's look.** Calculator, Calendar, Clocks, Camera and Text Editor stay; give each a Purser-styled icon through the icon theme, or replace it with Purser's own (P3).
33. **A grid test.** CI lists every visible launcher in the built image and fails on any entry that is not on an allowlist.
34. **One store, Flathub's verified apps only.** Exists, improve: first boot already limits Flathub to its verified subset; show it in a curated store page (Bazaar or Purser's own) with no Fedora source left. ([Bazaar](https://apps.gnome.org/Bazaar/), [Flathub verification](https://docs.flathub.org/docs/for-users/verification))

### Firmware boot entry and boot menu

35. **Rename the firmware entry.** Exists, improve: `purser-efi-label` makes a "Purser OS" entry, checks it and only then removes "Fedora", never touching Windows' entry (commit 45a7b17c). Show the result in Devices and check it again at each boot, since a Windows or firmware update can bring the old label back. The `\EFI\fedora` folder stays, because shim and its fallback expect it. ([efibootmgr](https://github.com/rhboot/efibootmgr), [shim](https://github.com/rhboot/shim))
36. **A quiet, branded boot menu.** Hide the boot menu unless Esc or Shift is held, and give it Purser's colours and large text, so a normal boot goes straight to the splash.
37. **Windows in the menu, by name.** Make sure the boot menu offers "Windows 11" by name and that it starts BitLocker's normal path. ([Arch wiki: dual boot with Windows](https://wiki.archlinux.org/title/Dual_boot_with_Windows))

### Display

38. **The right scale on first boot.** On the 2880 x 1800 panel set 175 % or 200 % by default, check that the shell and Purser's apps are sharp, and set the cursor size to match. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
39. **120 Hz on by default.** Exists, improve: VRR is enabled in dconf; also check that the panel runs at 120 Hz after first login and after each resume, and show the live rate in Devices.
40. **A display check page.** One page in Devices shows the panel, its rate, the scale, the GPU driver in use (i915 or xe) and whether fractional scaling renders natively, so a blurry or slow screen is explained.

## P1: the flagship look and feel

### Design system

41. **One set of design tokens.** One file holds Purser's colours, radii, spacing, shadows, type sizes and motion timings, and it feeds `desk.css`, the GTK CSS of Purser's windows, the Shell extension's stylesheet and the renders of the splash and login.
42. **Navy and one accent, with measured contrast.** Keep the deep navy and one blue, and pick every text and status colour by measured contrast, as Stripe describes for its own colour system. ([Stripe: accessible colour systems](https://stripe.com/blog/accessible-color-systems))
43. **A light mode as good as the dark one.** Design and test both, not dark first with light as an afterthought; follow the system's choice by default.
44. **Four levels of elevation.** One shadow and border per level (page, card, popover, dialog), the same in every app and the shell.
45. **An 8-point spacing grid.** Every margin and padding is a multiple of 4 or 8, so dense finance tables and calm pages line up.
46. **Radii that match GNOME's windows.** Use libadwaita's window radius for windows and a smaller one for cards and fields, so Purser's views sit naturally in their frames. ([libadwaita](https://gnome.pages.gitlab.gnome.org/libadwaita/))
47. **Glass, used with care.** A translucent, blurred material for the top bar, popovers and the palette, inspired by Apple's Liquid Glass, but solid wherever text must be read at a glance. ([Apple: the new design](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/), [Apple HIG: materials](https://developer.apple.com/design/human-interface-guidelines/materials))
48. **Motion tokens.** Three durations (about 120, 200 and 320 ms) and two spring curves, named and reused, so every movement feels part of one system. ([Apple HIG: motion](https://developer.apple.com/design/human-interface-guidelines/motion), [Material motion](https://m3.material.io/styles/motion/overview))
49. **Reduced motion, everywhere.** Honour GNOME's Reduced Motion setting and `prefers-reduced-motion` in every app, the extension and the companion. ([GNOME 50](https://release.gnome.org/50/), [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion))
50. **Status that never relies on colour alone.** Exists, improve: green only on a live, good answer; add a shape and a word to every state (check, triangle, cross, dash) so it reads without colour. ([WCAG 2.2](https://www.w3.org/WAI/WCAG22/quickref/))
51. **A living component gallery.** One page in the preview (`npm run os:preview`) shows every button, field, table, chip, toast and dialog in both themes and at both scales.
52. **Tables like a finance console.** Tabular figures, right-aligned amounts, sticky headers, row hover, and a quiet zebra, in the style of the Airwallex and Stripe dashboards. ([Airwallex](https://www.airwallex.com/))
53. **Money shown one way.** Integer cents rendered with the currency's own decimals and ISO code, never rounded in the view, and a "TEST" tag beside every amount.
54. **Empty states that teach.** Each empty list says what will appear there, why it is empty and the one action that fills it.
55. **Skeletons instead of spinners.** Lists and cards show their shape while loading, so the layout never jumps.
56. **Errors with a cause and a next step.** Every error names what failed, in plain words, and offers one button that helps.
57. **Visible, good-looking focus.** A two-pixel focus ring in the accent colour on every focusable control, never hidden.
58. **Four states for every control.** Rest, hover, pressed and disabled are designed for every button and row; a control without them is a dead zone.
59. **Hit targets that fit a finger and a pointer.** At least 32 pixels in dense views and 44 in touch layouts, with the whole row clickable, not only its label.
60. **Icon drawing rules.** One grid, one stroke weight and one corner style for app icons and symbolic icons, written down beside the tokens.
61. **One illustration style.** Simple line drawings in navy and accent for empty states, Welcome and errors, generated from code like the rest of the branding.
62. **A chart palette.** Colours for Pulse, Net and Brain charts that stay apart for the common kinds of colour blindness and work in both themes.
63. **A voice for the interface.** Short, plain sentences that say what happened and what to do; the same words for the same thing in every app.
64. **A design check in review.** Pull requests that touch the interface include screenshots at 100 % and 200 % in both themes, checked against a short list in CONTRIBUTING.
65. **Pictures made from code.** Exists, improve: `branding/render.ts` already renders icons, wallpaper and screenshots; render every new asset the same way so the look never drifts from the tokens.

### Boot, splash and login

66. **One picture from power-on to desktop.** The splash fades into the login background, the login card into the desktop, with the same globe and mark throughout.
67. **The Purser mark from power-on, if the firmware allows.** Check whether this model's firmware tool accepts a custom startup logo; if it does, show the Purser mark before the splash, and never two logos one after the other. ([Lenovo PSREF: X1 Carbon Gen 12](https://psref.lenovo.com/Product/ThinkPad/ThinkPad_X1_Carbon_Gen_12))
68. **Slow motion that reads smooth.** Plymouth's script plugin redraws at its own fixed rate, so keep the comet and glow slow and soft; fast motion there looks choppy on a 120 Hz panel.
69. **Honest boot steps.** Exists, improve: the splash already shows TPM, integrity and update states as pictures; add a small icon per step and keep each on screen long enough to read.
70. **Say how the disk opened.** After unlock, show one line: opened with the TPM and PIN, or with the recovery key, so a change is noticed.
71. **A Purser login card.** A large clock, the owner's picture, his name, and one field that changes shape for password, key touch and fingerprint.
72. **"Touch your key" that looks the part.** Style pam_u2f's prompt with an animated key icon and a clear line, not a bare text field. ([pam-u2f](https://developers.yubico.com/pam-u2f/))
73. **A fingerprint prompt with feedback.** Animate the reader icon, say "try again" or "lift and touch" from fprintd's answers, and fall back to password and key without a dead end. ([fprint](https://fprint.freedesktop.org/))
74. **No Fedora mark on the login screen.** Exists, improve: the logo is Purser's; check every corner of GDM (logo, banner, shield) after each GNOME update.
75. **Accessibility on the login screen.** Keep GNOME's more prominent accessibility menu on the login screen, styled to match. ([GNOME 49](https://release.gnome.org/49/))
76. **Restart and shut down from the lock screen.** Turn on GNOME's lock screen power options (`restart-enabled`), so the owner can restart or shut down without unlocking. ([GNOME 49](https://release.gnome.org/49/))
77. **"Restart to Windows" on the login and lock screens.** Add it to the power menu there, through the same one-shot firmware boot as in P3.
78. **A calm lock screen.** Large clock and date, no amounts, no approval counts and no notification text by default; an approval count only if the owner turns it on.
79. **Media controls on the lock screen.** GNOME shows them since 49; keep them, in Purser's style. ([GNOME 49](https://release.gnome.org/49/))
80. **A tuned lock screen background.** The globe, dimmed and softly blurred, from the same 16-bit source as the wallpaper.
81. **A shutdown screen in the same style.** Exists, improve: the splash has a shutdown message; add "update staged, it starts on next boot" when one is.
82. **A clear update restart.** When restarting into a new image, the splash says "Starting the new signed image" and shows its short version.
83. **A boot time goal, shown.** Exists, improve: Devices shows the boot phases from `systemd-analyze`; set a target, show it beside the result and flag the slowest unit. Built (24 Dec 2026): 20 seconds from the kernel to the login, shown with the result; to be measured on the ThinkPad. ([systemd-analyze](https://www.freedesktop.org/software/systemd/man/latest/systemd-analyze.html))
84. **A silent boot.** Quiet kernel and udev logging and no cursor flash, so nothing but the splash is seen unless Esc is pressed.
85. **Login sound off, a soft chime optional.** No sound by default; one short, quiet chime in Settings for those who want it.
86. **A default avatar.** A Purser monogram on navy until the owner picks a picture.
87. **No session chooser.** Only the GNOME Wayland session exists, so hide the gear that offers others.
88. **Status on the greeter.** Network, battery and keyboard layout at the top of the login screen, in Purser's icons.
89. **A note after an update.** On the first login after a new image, a small card says what changed and links to the release notes, once.
90. **No flash of the desktop on wake.** After suspend, the lock card is the first thing drawn; test it on the X1 at 120 Hz.

### Shell, top bar and dock

91. **A Purser menu at the top left.** Exists, improve: the Purser menu now has lock, restart, shut down and "Restart into Windows"; add About this computer and Purser Settings, so it works like the Apple menu. Done (22 Dec 2026): the indicator menu has "About this computer" and "Keyboard shortcuts · Super+/", each opening its Purser Settings page.
92. **A top bar laid out with intent.** Purser menu and the active app on the left, clock in the centre, Purser's indicator, network, sound and battery on the right.
93. **A dock that is always there.** A dock at the bottom with running indicators, pinned Purser apps and a trash, as Bluefin ships with Dash to Dock; styled with Purser's tokens. ([Bluefin](https://docs.projectbluefin.io/))
94. **Badges on the dock.** Exists, improve: the indicator shows approvals waiting; show the same count on Approvals in the dock, and a dot on Security Center when something needs attention.
95. **Purser tiles in Quick Settings.** Guard, VPN, kill switch, camera, microphone and Focus as tiles beside Wi-Fi and Bluetooth.
96. **A richer indicator menu.** Exists, improve: the indicator lists the guard, the vault, the N1 link and approvals; add a small live graph of refusals and the time of the last check.
97. **A sharper companion.** Exists, improve: redraw the companion's frames at 2x and 3x and let it move at the panel's rate when Reduced Motion is off; still and quiet when it is on.
98. **Notification cards in Purser's style.** Grouped by app, with up to two actions each, and a severity edge colour for security alerts.
99. **A notification centre with filters.** Security, Approvals, System and Apps as filter chips, with "clear all" per group.
100. **Gestures instead of hot corners.** Exists, improve: hot corners are off; document three- and four-finger touchpad gestures for workspaces and the overview, and let the owner pick.
101. **Named workspaces.** Show workspace names in the top bar (Finance, Build, Personal) and switch with Super+number.
102. **Purser in the overview search.** Search providers for Purser apps, Knowledge notes, settings and approvals (read-only), shown above other results.
103. **A system-wide launcher on Super+Space.** The palette, outside any app: apps, actions, settings and notes, as Bluefin's Search Light and Raycast do. ([Bluefin](https://docs.projectbluefin.io/), [Raycast](https://www.raycast.com/))
104. **Window tiling.** Quarter tiling and saved layouts by keyboard and drag, inspired by COSMIC's tiling and KDE Plasma's. ([COSMIC](https://system76.com/cosmic), [KDE Plasma](https://kde.org/plasma-desktop/))
105. **Snap layouts on the maximise button.** Hover the maximise button to choose a half, third or quarter, as Windows 11 does.
106. **The same rounded corners on every window.** Purser's apps, Purser Browser, Ptyxis and Flatpaks all match.
107. **Blur behind the top bar and overview.** The glass material, as Blur my Shell does, off on battery saver. ([Blur my Shell](https://extensions.gnome.org/extension/3193/blur-my-shell/))
108. **A better Alt+Tab.** Window previews, app names and Purser's styling; Alt+` cycles windows of one app.
109. **Tray icons for apps that need them.** AppIndicator support for VPN clients and similar apps, in Purser's icon style, as Bluefin ships. ([Bluefin](https://docs.projectbluefin.io/))
110. **Battery percentage and time left.** Shown in the top bar, with GNOME's "plugged in, not charging" state when the charge limit holds. Partly built (24 Dec 2026): Devices says it in words; the top bar still shows the percentage. ([GNOME 49](https://release.gnome.org/49/))
111. **A world clock in the clock menu.** Exists, improve: the opening screen has five cities; put them in the clock's popover too.
112. **A calendar popover with events.** Local calendar events in the clock menu, with a join button for meetings Meet knows.
113. **A shortcut overlay.** Done (22 Dec 2026): Super+/ opens Settings, Keyboard with every shortcut; ? or Ctrl+/ inside any Purser app shows the same list, grouped and searchable. One list (`src/shortcuts.ts`), each row held to its source (the extension schema, dconf, GNOME's defaults, the app's own code) by `test/purser-os-ws-shortcuts.test.ts`. Next: the shortcuts of the app in front first.
114. **A clear recording indicator.** A red pill in the top bar whenever the screen is recorded or shared, with a stop button.
115. **Do Not Disturb linked to Focus.** Do Not Disturb sits in Quick Settings since GNOME 49; turning on Focus turns it on and shows what waited at the end. ([GNOME 49](https://release.gnome.org/49/))
116. **Glanceable widgets on the desktop, optional.** A clock, the next approval (read-only), the guard state and battery on the wallpaper layer, in the spirit of KDE Plasma's widgets. ([KDE Plasma](https://kde.org/plasma-desktop/))
117. **A top bar that adapts.** Glass over the wallpaper, solid when a window is maximised, so text always reads.
118. **The extension pinned and tested per GNOME version.** Declare the exact Shell versions in `metadata.json`, run its tests on each, and keep no synchronous file reads in the Shell. ([GJS extensions guide](https://gjs.guide/extensions/))
119. **A shell you can drive by keyboard.** Every top bar menu, Quick Settings tile and notification opens and moves by keyboard, with the keys shown in the shortcut overlay.
120. **Session power choices in one place.** Lock, log out, restart, restart to Windows, shut down and suspend in one menu with icons, not spread over two.

### Icons and branding: every Fedora trace gone

121. **A full Purser icon theme.** Exists, improve: the design pull request adds a `Purser` icon theme for GNOME's and Fedora's apps (16 apps, 8 aliases); finish it so it inherits Adwaita only for symbolic icons it does not draw, with every app icon in one style.
122. **Purser-styled icons for kept apps.** Files, Terminal, Settings, Software, Image Viewer and Document Viewer get Purser-styled icons through launcher overrides; no project's trademarked logo is used (Purser Browser is a Purser globe, not Chromium's).
123. **A symbolic icon set.** Purser's own symbolic icons for the top bar, Quick Settings and the apps' toolbars, matching the app icons.
124. **A Purser cursor theme.** Scalable cursors in Purser's style, sharp at any scale now that GNOME draws cursors from SVG. ([GNOME 51](https://release.gnome.org/51/))
125. **Folder icons in Purser's colours.** Home, Documents, Downloads and the sealed Purser folders, each with a clear glyph.
126. **Icons for Purser's file types.** Office documents, sheets, slides, sealed files and signed scans get their own type icons.
127. **One mark everywhere.** The same mark and wordmark on the splash, login, lock screen, About page, dock and docs, from one SVG source.
128. **An About page worth opening.** Exists, improve: os-release names `purser-logo`; make About show the Purser mark, the image version and digest, its signature state and a short hardware summary.
129. **Swap Fedora's logo package.** Replace `fedora-logos` with Fedora's trademark-free `generic-logos` plus Purser's own files, so no Fedora artwork remains under `/usr/share`.
130. **Hide `ID=fedora` from people.** Exists, improve: `ID` stays `fedora` so toolbox, Flatpak and dnf work; make sure every place a person reads (Settings, the terminal greeting, `hostnamectl`) shows Purser.
131. **Boot entries titled Purser.** Check that the boot entries ostree writes take their title from Purser's `PRETTY_NAME`, after install and after each update. ([Boot Loader Specification](https://uapi-group.org/specifications/specs/boot_loader_specification/))
132. **Purser Browser instead of Firefox.** Exists, improve: Firefox is removed from the image; Purser Browser (the image's Chromium, `/usr/libexec/purser/purser-browser`, under `/etc/chromium/policies/managed/purser.json`) opens Purser's local start page with Purser's bookmarks and is the default for the web; check the start page and Safe Browsing on the first ThinkPad. ([Chrome Enterprise policy list](https://chromeenterprise.google/policies/))
133. **No Fedora sources in Software.** With the Fedora remote gone, check Software and Bazaar show no "Fedora" source label anywhere.
134. **Purser in the terminal and console.** Replace `/etc/issue` and any login greeting with Purser's, and keep the prompt's guard, vault and N1 segment.
135. **A friendly machine name.** Exists, improve: the default hostname is `purser`; offer "Purser-ThinkPad" style names in Welcome.
136. **Help links that lead to Purser.** Exists, improve: os-release points to Purser's docs; also route `help:` links to Purser Docs so no Fedora help page opens.
137. **Purser Docs replaces Help.** The Docs app opens for F1 and for "Help" in any Purser menu, offline.
138. **A Purser start page.** A local page with search, the owner's bookmarks, the guard state and the time, served by purser-desk, as the browser's new tab.
139. **A Purser sound theme.** A small set of soft sounds that replaces the default ones, named in the freedesktop sound theme layout.
140. **The mark at every size.** SVG and pixel-hinted PNG at 16, 24, 32, 48, 64, 128 and 256 pixels, plus a favicon for local pages.
141. **A brand page in the docs.** The mark, wordmark, colours, type and do's and don'ts on one page, generated from the tokens.
142. **Purser's exact blue.** GNOME's accent colours are a fixed set; use its blue for GNOME's own widgets and Purser's exact value in Purser's windows and the extension.
143. **Names that match.** "Purser Security Center", "Purser Approvals" and so on, the same in launchers, window titles, docs and the palette.
144. **One version string.** "Purser OS 1.x" plus the short image digest, the same in About, Status, `purser status` and bug reports.
145. **Inter's display cut for headings.** Use Inter's optical sizes for large headings and tight text for tables. ([Inter](https://github.com/rsms/inter))
146. **One logo after the firmware logo.** Decide what follows the firmware's own logo: draw Purser's mark alone, never the firmware logo and Purser's together.
147. **Turn off Fedora's third-party repository prompt.** Disable `fedora-third-party` so no Fedora-branded "enable third-party repositories" offer appears.
148. **No Fedora pages at first login.** Keep GNOME Initial Setup off and let Purser's Welcome do every first-login step.
149. **A "no Fedora on screen" test.** CI searches launchers, gschema overrides, boot entries, the splash and the rendered screenshots for "Fedora" and fails on any visible hit.
150. **Icon renders checked at 1x, 2x and 3x.** Every icon renders crisp at the three scales; CI compares them to committed pictures.

### Wallpaper and motion

151. **More frames for the timed globe.** Exists, improve: four stills cross-fade through the day; render 24, one per hour, so the light moves gently, still at no runtime cost.
152. **An HDR and Display P3 variant.** GNOME 49 added HDR wallpapers in Display P3; offer a Purser globe made for that pipeline. ([GNOME 49](https://release.gnome.org/49/))
153. **Light and dark wallpapers.** Use `picture-uri` and `picture-uri-dark` for a daylight and a night globe that follow the theme.
154. **A small Purser wallpaper set.** Eight wallpapers in the brand (the globe, ledger lines, a quiet mesh, plain navy), all rendered from code.
155. **An optional security tint.** A faint warm edge on the wallpaper while an incident is open, off by default and never the only signal.
156. **Page transitions in the apps.** 200 ms slide and fade between views, from the motion tokens.
157. **Spring panels.** Side panels and sheets open on a short spring, not a linear slide.
158. **Shared-element transitions.** A row grows into its detail view, where WebKitGTK supports the View Transitions API. ([WebKitGTK](https://webkitgtk.org/))
159. **Counters that roll.** Approval counts and scores roll to their new value instead of jumping.
160. **A sharp globe without WebGL.** WebGL is off in purser-app on purpose; draw the Security Center globe with a 2D canvas at the device pixel ratio and cache its layers.
161. **Charts that move at 120 Hz.** Pulse, Net and Brain charts animate with `requestAnimationFrame`, transform and opacity only, no layout per frame.
162. **Press feedback.** Buttons scale down a touch on press and spring back, in about 80 ms.
163. **Toasts for confirmation.** A small toast with Undo after any local change, never a modal for routine work.
164. **Shimmer while loading.** A soft shimmer across skeletons, stopped under Reduced Motion.
165. **Icons that animate on state change.** The guard shield fills when protection is back, the vault lock closes when sealed; once, briefly.
166. **No animation runtime in the image.** Motion is CSS and SVG; tools such as Rive inspire but are not shipped, keeping the image free of a third-party runtime. ([Rive](https://rive.app/))
167. **An idle look.** When idle before the screen blanks, dim the screen and let the globe drift slowly, then blank.
168. **Smooth workspace switches.** Keep up with Mutter's frame scheduling work so workspace and overview animations hold 120 Hz under load. ([GNOME 51](https://release.gnome.org/51/))
169. **Less motion on battery saver.** Battery saver turns off blur and long animations by itself.
170. **A frame overlay for developers.** Exists, improve: Pulse measures frames painted; add an on-screen overlay (Ctrl+Shift+F) that shows frame times of the app in front.
171. **A focused window that stands out.** A slightly deeper shadow on the focused window, nothing more.
172. **Unlock that unblurs.** Going from lock to desktop, the blur on the wallpaper clears as the card slides away.
173. **A first-login entrance.** After login the dock and top bar slide in once; later logins skip it.
174. **Wallpaper sources in the repo.** Every wallpaper is generated by `render.ts` with its parameters committed, so it can be rebuilt at any size.
175. **A wallpaper picker.** Purser Settings, Appearance, shows the set with live previews in both themes.

### App windows and layout

176. **Navigation inside the header bar.** Exists, improve: each app has a libadwaita header bar over the page; move each app's tabs and sidebar toggle into it, so there is one bar, not two.
177. **One sidebar pattern.** All apps use the same collapsible sidebar, as libadwaita's split views do, with the same icons and widths. ([GNOME HIG](https://developer.gnome.org/hig/))
178. **Layouts from a half tile to 4K.** Every app lays out well at half of a 1440-wide screen and at full 3840 x 2160, with no wasted bands and no squeezed tables.
179. **An inspector pane.** Select a row and its details open in a right-hand pane, resizable and remembered.
180. **Toolbars full of working buttons.** Exists, improve: every action already comes from one registry (`actions.ts`); give each app a toolbar of its most used actions, grouped, all wired, none decorative.
181. **Right-click menus.** purser-app now swallows the context menu; give Purser's pages their own right-click menus built from the same registry.
182. **A shortcut for every action.** Every registry action has a key binding, shown in its tooltip and in the palette.
183. **Tooltips everywhere.** Every icon button has a tooltip after half a second, with its shortcut.
184. **Breadcrumbs in deep views.** Knowledge, Files and Brain show where you are and let you jump back.
185. **Tabs where they help.** Office and Files open several documents or folders in tabs.
186. **A record in its own window.** Open an approval, a note or a scan in a separate window to compare side by side.
187. **Windows that remember.** Size, position, pane widths and the last view are saved per app.
188. **Drag and drop between apps.** Drag a file into Files, a note into Brain, a scan into Print; refused drops say why.
189. **A status bar in data apps.** Counts, last refresh and whether the data is sample or live, at the bottom of each data view.
190. **A clear sample-data chip.** Exists, improve: sample data is labelled in the top bar; make it a bright chip that cannot be missed in screenshots.
191. **A live badge with its age.** Live data shows "live, 12 s ago" and turns grey when stale.
192. **Search and filter chips in every list.** A search field and filter chips at the top of every list, with counts per chip.
193. **Saved views.** Save a filter and sort as a named view, shown in the sidebar.
194. **Column choice and sort.** Every table lets you choose columns and sort by any of them, remembered.
195. **Keyboard multi-select.** Shift and Ctrl selection, select all, and bulk actions in lists where they are safe.
196. **Undo for local changes.** Every local, reversible change offers Undo in a toast for a few seconds.
197. **Inline edit where safe.** Rename a note or tag a file in place; nothing on the money path is editable here.
198. **Copy buttons on hashes and ids.** One click copies the full value, with a short "copied" confirmation.
199. **An offline QR code for a hash.** Show a hash as a QR code to compare on the phone, made locally. ([IDEAS.md](IDEAS.md))
200. **Print or export every view.** Exists, improve: Print turns reports into PDFs; add "Export" to every view's menu.
201. **Zoom per app.** Ctrl+plus and Ctrl+minus per window, and GNOME's text scaling honoured.
202. **A controlled file chooser where it is needed.** purser-app refuses file choosers by design; give Files and Office a native, portal-based chooser limited to the owner's folders, and keep it refused elsewhere. ([xdg-desktop-portal](https://github.com/flatpak/xdg-desktop-portal))
203. **First paint fast.** Each app paints its frame and skeleton in under 300 ms from the click.
204. **One window per app.** A second launch brings the open window forward instead of opening a twin (the launcher is non-unique today).
205. **Window titles that mean something.** "Approvals: 3 waiting" or "Knowledge: Supplier notes", for Alt+Tab and screen readers.

### Purser Settings for everything

206. **One Purser Settings app for the whole machine.** Exists, improve: Purser Settings holds Claude, integrations and egress; grow it to cover the whole machine, hide GNOME Settings from the grid and keep it reachable as "Advanced system settings".
207. **Wi-Fi.** Networks, hidden networks, forget, share by QR, metered, driven over NetworkManager's D-Bus API.
208. **Bluetooth.** Pair, trust, rename, remove and battery levels, over BlueZ.
209. **Displays.** Resolution, scale, refresh rate, VRR, night light and arrangement, over Mutter's display API.
210. **Sound.** Output, input, levels, balance and per-app volume, over PipeWire. ([PipeWire](https://docs.pipewire.org/))
211. **Power.** Power profiles, battery charge limit (exists in Devices), lid action, idle times, in one place.
212. **Keyboard, touchpad and TrackPoint.** Layouts, repeat, tap to click, scroll direction, TrackPoint speed.
213. **Appearance.** Light or dark, accent, wallpaper, density (compact or comfortable) and the glass effect.
214. **Notifications per app.** Allow, banner, sound and lock screen visibility for each app.
215. **Privacy and lock.** Lock timers, camera, microphone, location, recent files, trash and temp cleanup, with what policy locks.
216. **Users and sign-in.** Password, security keys, fingerprints (enrol and remove over fprintd), and the history of sign-ins.
217. **Date and time.** Time zone, 24-hour clock, first day of the week, and secure time (NTS) on or off. ([chrony](https://chrony-project.org/))
218. **Region and language.** Language, formats for numbers, money and dates, keyboard input sources.
219. **Accessibility.** Every GNOME accessibility option, plus Purser's own (larger hashes, calmer motion).
220. **Default apps.** Browser, mail, documents, PDF and images, limited to what is installed and allowed.
221. **Printers.** Exists, improve: add, remove and test printers, linked to Purser Print.
222. **Updates.** The booted and staged image, its signature, the schedule, the channel and rollback.
223. **Security.** The guard, the USB policy, the firewall zone and links into Security Center, read-only where policy decides.
224. **Storage.** Disk use by area, cleanup of caches and old Flatpak runtimes, and the size of rollback deployments.
225. **About.** Model, image version and digest, signature, firmware version, and a button for a support bundle; the serial number hidden until asked.
226. **Search across settings.** One field that finds any setting by name or by what it does.
227. **Show what policy locks.** Each setting that dconf or the guard locks shows a lock and a one-line reason.
228. **A history of changes.** A list of what setting changed when, kept in the audit log.
229. **Carry settings to another Purser device.** Export and import settings sealed with the device identity, using the existing sync library. ([README: e2e](README.md))
230. **Reset a section.** Every section has "Reset to Purser defaults", with a summary first.
231. **Deep links.** `purser-settings://wifi` and the like, used by notifications, the palette and docs.
232. **Settings in the palette.** Exists, improve: the palette lists actions; add every settings page and toggle.
233. **Admin changes clearly marked.** Changes that need `run0` show a lock and ask through polkit, never by the gate meant for outward actions. ([run0](https://www.freedesktop.org/software/systemd/man/latest/run0.html))
234. **Labs inside Settings.** Exists, improve: Labs lists betas and the test environment at 127.0.0.1:8471; give each beta a description and a one-click way back.
235. **Tests for every panel.** Each panel round-trips against a fake D-Bus service in `test/fakes`, so a setting that does nothing fails in CI.

### Sound and feel

236. **A small sound set.** Distinct, soft sounds for "approval waiting", "incident", "touch your key" and "done".
237. **Quiet by default.** Only security alerts make a sound out of the box; the rest is opt-in.
238. **Styled volume and brightness pop-ups.** The on-screen displays for volume, brightness and keyboard light in Purser's style.
239. **Keyboard light off when idle.** The keyboard backlight turns off after a short idle and on with the first key.
240. **An optional start chime.** One short sound after login, off by default.
241. **Silent screenshots.** No shutter sound unless asked.
242. **A sound for the trusted prompt.** A distinct tone when VT 9 takes the screen, so the owner knows the vault, not the desktop, is asking.
243. **Tuned TrackPoint scrolling.** Middle-button scroll speed and acceleration set for the X1's TrackPoint out of the box.
244. **Spoken alerts, optional.** Critical alerts can be read aloud through the speech service.
245. **Quiet hours.** No sounds and no banners at night, except the vault's prompt.

### Typography and text

246. **Tabular figures for every number.** Inter with `tnum` in every table, counter and amount, so digits line up.
247. **Optical sizes for big text.** Inter's display optical size for headings above 20 pixels. ([Inter](https://github.com/rsms/inter))
248. **Mono for hashes and code.** Exists, improve: JetBrains Mono is the monospace font; use it for every hash, id and command. ([JetBrains Mono](https://www.jetbrains.com/lp/mono/))
249. **A type scale.** About seven sizes from 12 to 34 pixels with fixed line heights, nothing in between.
250. **Readable line length.** Long text stops at about 75 characters per line, even on a 4K screen.
251. **Antialiasing for OLED.** Use greyscale antialiasing on the OLED panel, whose subpixels do not sit in the usual stripe order.
252. **Text scaling honoured.** Purser's pages follow GNOME's text scaling factor, not only page zoom.
253. **Hashes that read.** Grouped in fours, middle-ellipsized in lists, shown in full on hover and copied in full.
254. **Amounts never wrap.** An amount and its currency code stay on one line; columns size to the widest amount.
255. **A plain-English pass over every string.** Each app's text checked for short words, one idea per sentence and no jargon.
256. **Dates both ways.** "2 hours ago" in lists with the exact date on hover; ISO dates in exports.
257. **Ellipsis with a tooltip, everywhere.** Long text truncates with "..." and shows in full on hover, so nothing overflows its box as the disk prompt did.
258. **No text baked into pictures.** Except the splash messages, every string is text, so it can be translated and read aloud.
259. **Fallback fonts for every script.** Noto fonts behind Inter for scripts Inter does not cover.
260. **Tested on an external 4K screen.** Check legibility at 100 % on a 27-inch 4K monitor and at 150 % on a 4K laptop panel.

## P2: security features people notice

### Security Center

261. **One verdict at the top.** Exists, improve: the Security Center's home shows the globe and tiles; put one large verdict above them ("Protected" or "Needs attention: 2"), built only from live answers, grey when nothing answered.
262. **One fix per tile.** Each tile names its state and offers one button that fixes it or explains why it cannot, in the spirit of Windows Security's dashboard.
263. **A security timeline.** Every security event (USB refusals, firewall refusals, failed logins, integrity changes, updates) on one scrollable timeline with filters.
264. **A weekly report without asking.** Exists, improve: Scan makes a signed report on demand; run it weekly by itself and leave the signed PDF in the owner's folder.
265. **One line per protection.** Each protection says in one sentence what it stops and links to the part of the design page that explains it. ([design](../../docs/security/purser-os-workstation.md))
266. **What changed since last week.** A short list of protections that went off, on or changed since the last report.
267. **Guided fixes.** For each red item, a few plain steps with a "check again" button at the end.
268. **A score over time.** A small chart of the scan score per week, with the reason for each drop.
269. **Security in Quick Settings.** A Quick Settings tile with the verdict and a link to the Security Center.
270. **Hardware security at a glance.** Secure Boot, TPM, IOMMU and DMA protection, firmware version and Intel ME state on one card, using fwupd's Host Security ID checks as GNOME's Device Security panel does. ([fwupd](https://fwupd.org/))
271. **Show the HSI level.** fwupd rates platform security in levels; show the level, what each failed check means and how to fix it in the firmware. ([fwupd](https://fwupd.org/))
272. **Firmware updates with their signature.** List firmware updates from LVFS with vendor, version and signature state; apply them only with the owner's consent. ([LVFS](https://lvfs.readthedocs.io/))
273. **An app permission audit.** For each Flatpak, its file, device and network permissions in plain words, as GNOME Software now lists in more detail. ([GNOME 51](https://release.gnome.org/51/))
274. **Who holds the camera, microphone and screen.** Exists, improve: Meet shows who holds the camera; extend it to the microphone, screen capture and location, live.
275. **Exposure at a glance.** Exists, improve: Net lists listening ports; summarise on the home page as "0 ports open to the network" or name them.
276. **USB history.** Exists, improve: Devices shows USBGuard's verdicts; keep a history of every device seen, allowed or refused.
277. **Login history.** Successful and failed logins and unlocks, with the factor used (password, key, fingerprint) and the time.
278. **Lockout after failed tries, shown.** Lock the account after repeated failed logins with faillock, as secureblue does, and show the counter and the unlock time. ([secureblue](https://secureblue.dev/features))
279. **Integrity results in plain words.** Exists, improve: AIDE and `ostree fsck` already alert; show which file changed, when, and whether it only restored an image default.
280. **Update freshness.** Show the image's age and warn when it is older than a set number of days.
281. **Browser hardening state.** Show which browser policies are in force and whether each browser is current.
282. **An optional malware scan.** ClamAV for Downloads and removable media, its signatures fetched through the egress proxy; the report says plainly what it can and cannot find. ([IDEAS.md](IDEAS.md))
283. **Mark files from the web.** Files downloaded from the web are marked; opening an executable or script from them warns first, as Gatekeeper and SmartScreen do. ([Apple: Gatekeeper](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web), [SmartScreen](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/))
284. **What Purser cannot protect.** A page that says plainly where the workstation is weaker than the appliance: one kernel, no verified `/usr` yet, root on the host. ([design: limits](../../docs/security/purser-os-workstation.md#limits-said-plainly))
285. **A posture report as PDF.** Exists, improve: Print makes PDFs; add a one-page posture summary fit to hand to an auditor.
286. **Calm notifications.** Security notifications have a severity, are grouped and rate-limited, so a burst of refusals is one card, not fifty.
287. **Test it yourself.** A safe "try it" for some protections (plug in an unknown USB stick and see it refused) with the result shown.
288. **The kill switch on the home page.** Exists, improve: the panic action exists; give it a clear red button on the home page with a confirmation.
289. **The same answers on the command line.** Exists, improve: `purser status` mirrors the panel; keep both reading the same checks.
290. **A Security Center screen readers can use.** Each state has a text label and role, so Orca reads "Firewall: on, Purser zone" instead of a colour. ([Orca](https://wiki.gnome.org/Projects/Orca))

### Unlock and identity

291. **Fingerprint unlock for the screen.** The X1's reader works with fprintd, already in Fedora: enrol in Purser Settings with an animated guide and use it to unlock the screen. ([fprint](https://fprint.freedesktop.org/), [Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
292. **A fingerprint never moves money.** The fingerprint unlocks the screen only: it never approves a payment, never opens the vault and never replaces the key for outward actions; the enrol screen says so.
293. **Touch ID's rules for when the key is needed.** After a restart, after a set number of hours, after several failed reads and when a new fingerprint is added, the password and key are required, as Apple's Touch ID does. ([Apple: Touch ID security](https://support.apple.com/guide/security/touch-id-and-face-id-security-sec067eb0c9e/web))
294. **Decide and write the unlock policy.** Today unlock is password plus key touch; document the options (fingerprint while the enrolled key stays plugged in, or fingerprint after a key login within the same boot) with their trade-offs, and never fingerprint alone at the first login after boot.
295. **Named fingerprints.** Enrol several fingers, name them, and see when each was last used.
296. **Fingerprint for local admin prompts.** Optionally use the fingerprint for polkit prompts on this machine; never for the gate's outward actions.
297. **Key enrolment in a window.** Exists, improve: `purser-unlock-enrol` works from a terminal; give it a guided window with the touch animation and a test step.
298. **A nudge to enrol a spare key.** Until a second key is enrolled, Security Center shows a gentle reminder and why it matters.
299. **A lost-key path.** One flow to revoke a lost key, log in with the spare or the recovery path, and enrol a new one, all audited.
300. **A daily key for websites.** Exists, improve: the vault's key belongs to the prompt; guide the owner to enrol a second key for websites' passkeys, by vendor, product and serial. ([FIDO passkeys](https://fidoalliance.org/passkeys/))
301. **Smartcards.** Support PIV smartcards for login and for websites where a company issues them, as GNOME's browser and remote desktop now do. ([GNOME 49](https://release.gnome.org/49/), [GNOME 51](https://release.gnome.org/51/))
302. **Face unlock, honestly.** Howdy is not in Fedora's repositories, can be fooled without infrared liveness, and the X1 Gen 12's camera sits behind Intel's IPU6 with partial Linux support; so face unlock is not in this tier (see P5). ([Arch wiki: Howdy](https://wiki.archlinux.org/title/Howdy), [Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
303. **Walk-away lock.** Lock the screen when the owner's paired phone drops out of Bluetooth range; it only ever locks, never unlocks.
304. **Lock on key removal.** Exists, improve: removing the key locks today; show this in Settings and in the login history.
305. **Short-lived grants.** Exists, improve: the gate issues grants; show each live grant and its time left in the top bar, with "end now".
306. **Password strength, offline.** Check new passwords with pwquality and a local list of common passwords; nothing sent anywhere.
307. **Failed-login lockout with a clear screen.** When locked out, the login screen says for how long and offers the key and recovery paths.
308. **An emergency lock code.** A separate code that, typed at the lock screen, locks the vault and ends all grants at once; it never wipes data.
309. **Reboot after a long lock.** After a set number of hours locked, restart so the disk key leaves memory and the disk is back at rest, as GrapheneOS does with its auto-reboot. ([GrapheneOS features](https://grapheneos.org/features))
310. **Lock the home on suspend.** Study systemd-homed, which can lock a user's encrypted home on suspend, for the owner's account. ([systemd-homed](https://systemd.io/HOME_DIRECTORY/))
311. **An identity card.** Purser Settings shows who you are on this machine: your role (operator, approver or auditor), your keys and fingerprints.
312. **Role switch behind the gate.** Exists, improve: switching role is an outward action; show the current role in the top bar.
313. **Biometric data stays on the sensor.** Prefer readers that match on the sensor itself, the model Windows Hello's Enhanced Sign-in Security relies on, and state where templates live. ([Windows Hello ESS](https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/windows-hello-enhanced-sign-in-security))
314. **Which factor unlocked, in the history.** Every unlock entry names its factor, so an unexpected fingerprint unlock stands out.
315. **Presenter mode.** Hides notifications, amounts and the approval badge while sharing the screen, on with one tile.

### Boot integrity and attestation

316. **The boot as a timeline.** Exists, improve: Devices shows boot phases; add the TPM event log as a timeline that marks what changed since the last boot. ([IDEAS.md](IDEAS.md))
317. **A code that proves the boot.** Show a six-digit code at boot from tpm2-totp that matches the owner's phone, proving the firmware and boot chain did not change, an idea from Heads. ([tpm2-totp](https://github.com/tpm2-software/tpm2-totp), [Heads](https://osresearch.net/))
318. **Measured boot in the Security Center.** Show which PCRs the disk and vault seals depend on, and whether they matched this boot.
319. **A better PCR policy.** Move from PCR 7 alone to a policy built with systemd-pcrlock, so updates do not break the seal and real changes do. ([systemd-pcrlock](https://www.freedesktop.org/software/systemd/man/latest/systemd-pcrlock.html))
320. **Signed PCR policies for updates.** Sign the expected measurements of each image with systemd-measure, so a new signed image unseals and an unknown one does not. ([systemd-measure](https://www.freedesktop.org/software/systemd/man/latest/systemd-measure.html))
321. **The tamper seal in a window.** Exists, improve: `purser-seal` records PCRs and the screw photos; show the record, the last check and a guided re-seal.
322. **Health checks and rollback after update.** Count boots and roll back by itself when a new deployment fails its checks, as greenboot does for rpm-ostree. ([bootc](https://bootc-dev.github.io/bootc/))
323. **Firmware password state.** Remind the owner, in Welcome and Security Center, to set the supervisor password (W0) and show whether he confirmed it.
324. **Kernel lockdown shown.** Exists, improve: the panel reads the lockdown mode; explain "integrity" in one line and why not "confidentiality".
325. **Sealed images when they are stable.** Exists, improve: the design plans composefs sealed images; track them and switch when they are signed and supported. ([composefs](https://github.com/composefs/composefs))
326. **Attestation to Purser Cloud.** Exists, improve: planned as a TPM quote of the vault's PCR 15 checked by N1; show "this laptop proved its state at 09:12" when done.
327. **A boot-chain diagram.** Firmware, shim, kernel, initrd, image, vault: each link green or red, in the spirit of ChromeOS's verified boot. ([ChromeOS verified boot](https://www.chromium.org/chromium-os/chromiumos-design-docs/verified-boot/))
328. **Firmware tamper settings in the checklist.** Add the firmware's tamper and boot settings (bottom cover tamper detection where offered, boot order lock) to W0 and to Welcome's checklist.
329. **USB boot behind the supervisor password.** Recommend booting from USB only with the firmware's password and show the owner how.
330. **Intel ME and AMT state.** Show whether AMT is provisioned; on a laptop that does not need it, recommend it stays unprovisioned.
331. **Thunderbolt security level.** Show the Thunderbolt security level and Kernel DMA Protection, and list authorised devices.
332. **The last image check.** Exists, improve: `ostree fsck` runs weekly; show its last result and date on the home page.
333. **No downgrades.** Refuse to switch to an image older than the booted one unless the owner chooses rollback with the PIN and key.
334. **Clock sanity at boot.** Check the clock at boot against NTS time and warn when it jumps, since a wrong clock weakens signatures and logs. ([Kicksecure: boot clock randomisation](https://www.kicksecure.com/wiki/Boot_Clock_Randomization), [chrony](https://chrony-project.org/))
335. **A printable recovery sheet.** The disk recovery key and spare-key steps on one page to print and keep offline, never stored in plain text on the laptop.
336. **Sealed system logs.** Turn on journald's forward-secure sealing so a later change to old log lines can be detected, and verify it in Journal. ([IDEAS.md](IDEAS.md))
337. **TPM health.** Show the TPM's version, lockout state and the dictionary-attack setting already applied.
338. **Secure Boot keys shown.** Show which keys are enrolled (Microsoft, shim's, any machine owner key) and warn on an unexpected one.
339. **Boot entries checked.** At each boot, check the firmware's boot order still starts Purser OS and Windows as configured, and say so when Windows changed it.
340. **Measured vault image.** Exists, improve: the vault is measured into PCR 15; show the measurement and the expected value side by side.

### Privacy indicators and controls

341. **Clear camera, microphone and screen indicators.** Orange for the microphone, green for the camera and red for screen capture in the top bar, always visible, as macOS does.
342. **The camera shutter explained.** The X1 has a physical camera shutter that software cannot read; say so in Meet and Settings rather than show a false state.
343. **Location off and locked.** Mask geoclue unless the owner turns it on, as secureblue does. ([secureblue](https://secureblue.dev/features))
344. **Clipboard that forgets secrets.** Copies from Passwords clear after 30 seconds and never enter clipboard history. ([IDEAS.md](IDEAS.md))
345. **Screenshots with a redaction brush.** Blur amounts, names and hashes before saving or sharing. ([IDEAS.md](IDEAS.md))
346. **Hide amounts with one switch.** A privacy toggle masks every amount in Purser's apps for screen sharing or a café.
347. **Know what you share.** The screen share picker shows the exact window and warns when it is a Purser app with amounts.
348. **No recent files for sealed folders.** Exclude Purser's sealed folders from recent files and search indexes.
349. **No telemetry, and proof of it.** Exists, improve: the egress table lists what Purser's programs may reach; show it as a "what leaves this laptop" page.
350. **Per-program network view.** Exists, improve: the egress proxy limits Purser's programs; show each program's allowed hosts and its last connection.
351. **A new MAC address per network.** Randomise the Wi-Fi MAC per network, as secureblue does. ([secureblue](https://secureblue.dev/features))
352. **A generic hostname on the network.** Do not send the machine's name in DHCP on untrusted networks.
353. **Encrypted DNS with validation.** DNS over TLS with DNSSEC validation through systemd-resolved, on by default with a known resolver the owner picks. ([systemd-resolved](https://www.freedesktop.org/software/systemd/man/latest/systemd-resolved.service.html))
354. **Secure time.** chrony with Network Time Security, as secureblue configures. ([secureblue](https://secureblue.dev/features), [chrony](https://chrony-project.org/))
355. **Bluetooth off until needed.** Off by default, never discoverable, on with a tile.
356. **Known networks only.** Join only known Wi-Fi by itself and warn before joining an open network.
357. **No thumbnails for untrusted files.** Do not thumbnail files in Downloads or on removable media, a hole secureblue also closes. ([secureblue](https://secureblue.dev/features))
358. **Strip metadata on export.** Remove EXIF, author and editing history when exporting or sharing a file.
359. **A private profile for outside links.** Links from Purser's apps open in a private browser profile with no history.
360. **A weekly privacy report.** Which apps used the camera, microphone, location and network this week.
361. **The privacy screen, where the panel has one.** If the panel supports ThinkPad PrivacyGuard, offer its switch through the kernel's privacy-screen support. ([thinkpad-acpi](https://docs.kernel.org/admin-guide/laptops/thinkpad-acpi.html))
362. **Nothing on the lock screen.** Exists, improve: notifications are hidden on the lock screen (locked); show this in Settings with the reason.
363. **Temp and trash cleanup.** Exists, improve: old temp and trash files go after 14 days; show the next cleanup and its size.
364. **Search indexing with limits.** Index only folders the owner picks; never the sealed ones.
365. **The mute light follows the microphone.** The Fn+F4 microphone LED follows Purser's microphone switch. ([thinkpad-acpi](https://docs.kernel.org/admin-guide/laptops/thinkpad-acpi.html))

### Network defence

366. **A live connections map.** Exists, improve: Net already lists sockets and processes; draw them as flows on the globe, coloured by encrypted or plain.
367. **Ask about new outbound programs.** An alert when a program that never connected before opens a connection, with allow once, always or block.
368. **Refusals on the globe.** Exists, improve: the firewall's refusals per minute are shown; place them on the globe by country. ([IDEAS.md](IDEAS.md))
369. **Rogue access point warning.** Exists, improve: the Wi-Fi radar lists networks; warn when a known name appears with a different security type or an unknown access point.
370. **Captive portals in a cage.** Open hotel and café login pages in an isolated browser window with no cookies.
371. **The kill switch in plain view.** Exists, improve: the VPN kill switch exists; show its state in the top bar and in Net.
372. **Post-quantum tunnels.** Exists, improve: tunnels show post-quantum or "classical only"; consider Rosenpass and providers' post-quantum WireGuard modes. ([Rosenpass](https://rosenpass.eu/), [Mullvad](https://mullvad.net/en/help/quantum-resistant-tunnels-with-wireguard))
373. **A mesh to the owner's own machines.** An optional WireGuard or Tailscale mesh to the appliance and servers, as Bluefin ships Tailscale. ([Tailscale](https://tailscale.com/kb/1151/what-is-tailscale), [Bluefin](https://docs.projectbluefin.io/))
374. **SSH's post-quantum state.** Exists, improve: SSH prefers post-quantum key exchange; show it per known host. ([OpenSSH](https://openssh.com/pq.html))
375. **The Cloud's certificate, pinned and shown.** Show the certificate of the Purser Cloud connection and alert if it changes unexpectedly.
376. **Optional blocklists.** Tracker and malware domain blocklists in the local resolver, off by default, with a count of blocks.
377. **Network profiles.** Home, Office and Public, each with its firewall zone, VPN rule and discovery setting.
378. **Public Wi-Fi mode.** On an open or unknown network: VPN on, discovery off, stricter firewall, by itself.
379. **Data per program.** Bytes sent and received per program in Net.
380. **No LAN discovery in public.** Turn off mDNS and LLMNR on public networks.
381. **IPv6 privacy addresses.** On by default, shown in Net.
382. **Edit the egress list behind the gate.** Exists, improve: Purser's programs reach only listed hosts; edit that list in a window, each change behind the PIN and key.
383. **Alert on a new listening port.** A notification when any program starts listening beyond the loopback.
384. **A packet capture for support.** A short, filtered capture saved sealed, only after the PIN and key, for diagnosing a problem.
385. **An offline switch.** One switch that turns off every radio and outward connection, leaving the desktop and vault working.

### Devices and ports

386. **Allow a USB device in a window.** Exists, improve: `purser-usb-enrol` works in a terminal; show a prompt when a device is refused, with allow once or always behind the PIN and key. ([USBGuard](https://usbguard.github.io/))
387. **Teach USB-C data off.** The X1's firmware offers Fn+U and Fn+S to turn USB-C data off while charging; explain it in Devices. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
388. **No new USB while locked.** Refuse every new USB device while the screen is locked, as GrapheneOS's USB-C port control does for phones. ([GrapheneOS features](https://grapheneos.org/features))
389. **Thunderbolt approval.** Approve Thunderbolt devices one by one in Devices, with the security level shown.
390. **Trusted Bluetooth devices.** A list of paired devices with last seen and a "forget" button.
391. **Charge-only mode.** A switch that allows power but no data on every port, for public chargers.
392. **BadUSB caught and named.** Exists, improve: a device that is both keyboard and storage is refused; say so in a notification with the device's name.
393. **Printers and scanners trusted one by one.** New printers need the owner's consent before they are added.
394. **A camera access log.** When and by which app the camera was used.
395. **Dock profiles.** Recognise the owner's dock and apply its display layout and audio choice.
396. **Phone pairing, with care.** Optional phone integration like GSConnect in Bluefin, off by default and limited to notifications and files. ([Bluefin](https://docs.projectbluefin.io/))
397. **Export device history.** The device history as a signed file for an audit.
398. **Removable media read-only by default.** USB sticks mount read-only until the owner unlocks writing for that stick.
399. **Encrypt a USB stick.** A wizard that formats a stick with LUKS and a passphrase, for carrying files.
400. **Wipe a USB stick.** Overwrite or discard a stick before giving it away, with a check.

### The vault and the trusted prompt

401. **A redesigned VT 9 prompt.** Exists, improve: the trusted prompt shows the terms, the hash and the three words; give it the same design language, large type and grouped hash.
402. **The three words, large.** Exists, improve: show the owner's three words at the top in large type so a fake screen stands out.
403. **A clear switch to the vault.** The VT switch is abrupt; add a tone and a fixed frame colour that only VT 9 uses.
404. **Vault state in the top bar.** Exists, improve: the indicator shows the vault; add "last used" and "measured" to its menu.
405. **A vault health page.** Measured state, seed sealed, last request, last error, uptime, in Security Center.
406. **Build the vault image in CI.** The published image ships a placeholder because the vault needs KVM to build; add a KVM runner so the published image carries the vault. ([INSTALL.md](../INSTALL.md#part-w-purser-os-workstation))
407. **N2 inside the vault.** Exists, improve: planned; wire N2's bundle and sealed keys into the vault image.
408. **The Purser Key's screen.** Exists, improve: planned; the terms on the key's own display close the root-on-host gap. ([hardware/purser-key](../../hardware/purser-key/README.md))
409. **A guided practice approval.** Exists, improve: W8 sends a test approval; guide the owner through it step by step, with test money only.
410. **"The desktop cannot draw this."** A line on the prompt that says the desktop cannot draw on this screen, and how to tell.
411. **Show what changed in the terms.** If terms changed since the owner last saw them, show the difference; one changed cent is refused anyway.
412. **Timeout and cancel that are clear.** A visible countdown and an Esc hint; a cancel is final and audited.
413. **A touch animation on the prompt.** The key icon pulses until touched and turns to a check when the vault verifies it.
414. **An accessible trusted prompt.** Large text, high contrast and Braille display support (brltty) on VT 9.
415. **The prompt in the owner's language.** Dutch and English, chosen at setup, never by the request.
416. **Memory guard state.** Exists, improve: ptrace attaches are audited; show the count and any attach to Firecracker as red.
417. **Vault logs in the audit.** Exists, improve: show the vault's own signed log beside the desktop's audit.
418. **Vault recovery documented.** The seed is sealed to the TPM; a plain recovery path after a board swap or TPM clear (redo W5, enrol the new key, revoke the old).
419. **Pinned Firecracker, shown.** Exists, improve: Firecracker is pinned by SHA-256; show the version and hash in the vault page. ([Firecracker](https://firecracker-microvm.github.io/))
420. **Restart the vault behind the gate.** A vault restart button that needs the PIN and key.

### Threat response and panic

421. **Panic on a key combination.** Exists, improve: `panic.now` blocks radios and locks; bind it to a key combination, a Quick Settings tile and the Purser menu.
422. **Panic stops the vault's relay.** Exists, improve: planned; add the relay stop to the kill switch.
423. **Incident mode.** A red edge on the top bar and a short checklist while an incident is open.
424. **Remote lock that only asks.** Purser Cloud may ask the laptop to lock, never to unlock or approve, in the same way a webhook only asks.
425. **A honeyfile page.** Exists, improve: decoy credentials are planted and watched; show them and every read of them. ([IDEAS.md](IDEAS.md))
426. **Canary entries in the browser profile.** Decoy logins that raise the guard if something reads them.
427. **Alerts on suspicious process access.** Exists, improve: ptrace attaches are audited; raise a notification when one targets Purser's or the vault's processes.
428. **Quarantine a file.** Move a suspicious file into a sealed folder where it cannot run.
429. **An evidence snapshot.** One press collects logs, audit and state into a signed bundle.
430. **Reboot to a clean state.** A button that restarts into the signed image and clears memory.
431. **Revoke tokens in one press.** Remove every sealed token (Claude, GitHub, Cloud, Cloudflare) at once, behind the PIN and key.
432. **A key rotation wizard.** Rotate sealed tokens and keys one by one with a checklist.
433. **Incident contacts.** A list of who to call, kept sealed on the laptop, never in the repository.
434. **Practice drills.** A monthly reminder to run the panic flow on test data.
435. **A post-incident report.** A template that pulls the timeline and evidence into a report.

### Lockdown mode and profiles

436. **Purser Lockdown Mode.** One switch, as on Apple devices: no attachment previews, no JIT in the browser, no new USB or Bluetooth devices, no new apps, until turned off. ([Apple: Lockdown Mode](https://support.apple.com/en-us/105120))
437. **No JIT in lockdown.** Turn off the JavaScript JIT in the browsers while lockdown is on, as Apple's Lockdown Mode does for Safari. ([Apple: Lockdown Mode](https://support.apple.com/en-us/105120))
438. **Travel mode.** Hides chosen apps and folders and asks for the key for everything, inspired by Tails' amnesic approach. ([Tails](https://tails.net/about/))
439. **Presentation mode.** Do Not Disturb, amounts hidden, the badge off and the screen awake, with one tile.
440. **Focus mode.** Notifications held, radios off if wanted, a timer and a summary at the end. ([IDEAS.md](IDEAS.md))
441. **The auditor profile.** Exists, improve: the auditor role sees fewer apps and changes nothing; make it a profile with its own wallpaper so it is obvious.
442. **An airplane profile.** Every radio off, the vault and local apps still working.
443. **Profile changes audited.** Every profile switch is in the audit log.
444. **The profile in the top bar.** A small label shows the active profile.
445. **Lockdown survives reboot.** Lockdown stays on across restarts until turned off with the PIN and key.

### Audit and evidence

446. **A better audit log app.** Exists, improve: the audit log is hash-chained and signed; add search, filters and export.
447. **Verify the chain, visibly.** A button that walks the hash chain and shows each link checked.
448. **A signed export for an auditor.** Export a date range as a signed file with a verification guide.
449. **Who, how and when.** Every entry shows the role, the factor used and the time source.
450. **Links to the Cloud's records.** Entries that concern Purser Cloud link to its record, read-only.
451. **A retention policy.** How long entries are kept, shown and set behind the gate.
452. **Settings changes in the audit.** Every setting change is an audit entry.
453. **The journal's seal verified.** Exists, improve: Journal shows logs; add the sealed-journal verify result. ([IDEAS.md](IDEAS.md))
454. **One merged timeline.** Audit, journal and guard events on one timeline for an investigation.
455. **A polished auditor view.** Exists, improve: the auditor role works; give it a dashboard of what changed.
456. **Print the audit.** Exists, improve: Print makes PDFs; add an audit report layout.
457. **Link to the evidence wall.** Link the workstation's evidence into the repository's generated evidence pages (`npm run evidence:wall`).
458. **Alerts on gaps.** A missing or out-of-order entry raises an alert.
459. **Time source with each entry.** Each entry records whether the clock was NTS-synced.
460. **A daily digest.** One quiet notification each evening: what the audit recorded today.

## P3: functions and apps

### Windows dual boot

461. **"Restart to Windows" everywhere.** Exists, improve: the Purser menu restarts into Windows after a confirm, by setting the firmware's one-time `BootNext` to Windows Boot Manager (`purser-boot-windows`), so BitLocker sees a plain Windows start. Offer the same in the power menu, on the lock and login screens and in the palette. ([efibootmgr](https://github.com/rhboot/efibootmgr), [systemctl](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html))
462. **A confirm sheet before leaving.** It lists open apps and unsaved documents and offers to save them before restarting into Windows.
463. **"Restart to Purser OS" from Windows.** A small, signed PowerShell script for the Windows side that sets the firmware's one-time boot to Purser OS with `bcdedit` and restarts.
464. **Default system and menu timeout in Settings.** Choose which system starts by default and how long the boot menu waits, from Purser Settings.
465. **BitLocker stays safe.** Never touch the Windows partitions; warn that firmware or boot changes can make BitLocker ask for its recovery key, and show where W0 said to keep it. ([BitLocker](https://learn.microsoft.com/en-us/windows/security/operating-system-security/data-protection/bitlocker/))
466. **Show Windows' state.** Exists, improve: Move from Windows finds the Windows volume; show "Windows: encrypted with BitLocker, not mounted" in Devices.
467. **No shared partition.** Move files between the systems on an encrypted USB stick (P2), not through a shared, unencrypted partition.
468. **The clock agrees.** Windows keeps the hardware clock in local time and Linux in UTC; set Windows to UTC or warn, as the Arch wiki explains. ([Arch wiki: dual boot](https://wiki.archlinux.org/title/Dual_boot_with_Windows))
469. **Warn about Fast Startup.** Windows' Fast Startup leaves its disk in a hibernated state; detect it and explain how to turn it off. ([Arch wiki: dual boot](https://wiki.archlinux.org/title/Dual_boot_with_Windows))
470. **Windows Hello and BitLocker unaffected.** Document that Purser's TPM use does not change Windows Hello or BitLocker, and what would.
471. **A smoother Move from Windows.** Exists, improve: show progress, what was found and what was skipped, read-only throughout.
472. **Wi-Fi import.** Exists, improve: Wi-Fi exports from W0 import into NetworkManager with one click.
473. **Bookmarks and passwords import.** Exists, improve: bookmarks import; add a password CSV import straight into Purser Passwords, sealed, with the CSV wiped after.
474. **Calendar and contacts import.** Import `.ics` and `.vcf` files exported from Outlook or Windows.
475. **Windows-like shortcuts, optional.** Super+E for Files, Super+Shift+S for a screenshot, Alt+F4 to close, for people coming from Windows.
476. **A familiar layout, optional.** A bottom taskbar layout for people from Windows, chosen in Welcome.
477. **Last system booted.** About shows which system booted last and when.
478. **The Windows removal wizard.** W9 in a window: checks that nothing is left on Windows, backs up `~/Purser`, then guides the reinstall.
479. **Disk space of both systems.** A bar that shows Windows, Purser OS and free space.
480. **Repair the boot order after Windows updates.** Windows updates can change the firmware boot order; Purser detects it at the next boot and offers to put its entry back.

### Approvals and money views (read-only, test money)

481. **An inbox for approvals.** Exists, improve: Approvals shows Purser Cloud's queue field by field; lay it out like a finance inbox (payee, amount, due date, risk, a TEST tag), in the style of Airwallex's and Stripe's consoles. ([Airwallex](https://www.airwallex.com/))
482. **The terms and their hash, in full.** Exists, improve: each field is shown with the terms' SHA-256; group the hash and add copy and QR.
483. **"Waiting for Face ID on your iPhone."** Exists, improve: `approvals.wait` already follows a payment until it leaves the queue; build the button and the waiting screen it lacks.
484. **No approve button on the desktop.** Approval happens only by the CFO's passkey over the exact terms (in Purser Cloud or through the vault's prompt); the app says so where a button would be.
485. **Notifications that open, not approve.** Exists, improve: a new approval raises a notification; its only action is "Open".
486. **The CFO's policy, read-only.** Show the limit and the rules from Purser Cloud's read tools, with no way to change them here.
487. **The agents' decisions.** Exists, improve: Brain's flow shows the money agents' decisions; give Approvals a timeline per payment.
488. **Payment status.** Proposed, approved, submitting, paid or refused, read from the Cloud, never inferred locally.
489. **Cash position, labelled.** A read-only cash card from the Cloud's records, labelled test money and "as of" its time.
490. **Spend by category.** A read-only chart from the Cloud's spend breakdown.
491. **"Explain this payment."** The Cloud's explanation of a payment, shown with its sources.
492. **An audit trail per payment.** Every step of one payment, from the invoice to the bank's answer, read-only.
493. **Supplier text marked as untrusted.** Supplier names, invoice text and memos are shown in a distinct "from the supplier" style, as plain text, never rendered as markup.
494. **Compare hashes with the phone.** Show the hash and a QR so the owner can check it matches what the iPhone shows before he signs there.
495. **Approvals in the top bar menu.** Exists, improve: the badge counts approvals; list the top three in the indicator's menu, each opening Approvals.
496. **Stale data labelled.** Offline, show the last known queue greyed with its time; never show it as current.
497. **An approval record as PDF.** Export a payment's record as a PDF with the hash and test-money mark.
498. **Many currencies, shown right.** ISO codes and each currency's decimals for the sandbox rails.
499. **A test-money watermark.** Every money screen carries a faint "TEST MONEY" watermark.
500. **Read-only connector checks.** On start, check that the Cloud token can only read, and refuse to start the money views if it can write.

### Ask Purser, Brain and Knowledge

501. **Ask Purser over any app.** Exists, improve: Ask answers with citations; open it as a panel over any window with Super+A.
502. **Preview the sources.** Exists, improve: answers cite notes; show a hover preview of each cited note.
503. **Local first for private questions.** Exists, improve: Local AI runs Qwen3 on 127.0.0.1; make it the default for questions about personal notes.
504. **Local or cloud, shown.** The model picker marks which models run here and which send data out, with an icon on every answer.
505. **See what is sent.** A preview of exactly what goes to the model, redacted, before sending.
506. **A brain view that keeps up.** Exists, improve: the brain's 2D, flow and space views exist; hold 120 Hz with level-of-detail and culling.
507. **Daily notes and templates.** Exists, improve: Knowledge is Obsidian-compatible Markdown; add daily notes and templates.
508. **A backlinks panel.** Exists, improve: backlinks are computed; show them in a side panel.
509. **Quick capture.** Super+N opens a small note window from anywhere.
510. **Clip from the browser.** Save the current page's text into Knowledge from Purser Browser, marked as from the web.
511. **Text from PDFs and pictures.** Local OCR turns scanned PDFs and screenshots into searchable notes.
512. **Semantic search.** Local embeddings find notes by meaning, not only by words.
513. **Meeting notes from local transcription.** Opt-in, local speech-to-text with whisper.cpp, saved as a note. ([whisper.cpp](https://github.com/ggml-org/whisper.cpp))
514. **Ask about the machine.** "Why is the fan loud?" answered from Pulse's data.
515. **Proposals, not actions.** Ask may propose a setting change; the owner clicks to apply it.
516. **Text only on money.** Exists, improve: models propose text only; the panel says it cannot pay, approve or change a limit.
517. **Untrusted notes stay marked.** Exists, improve: model summaries are marked `untrusted: model`; show that mark wherever the note appears.
518. **Sealed history.** Conversations are kept sealed with the home and can be deleted one by one.
519. **Share an answer as a PDF.** With its citations, through Print.
520. **Voice input, local.** Dictate a question with local speech-to-text.
521. **Spoken answers, local.** Read answers aloud with a local text-to-speech voice such as Piper. ([Piper](https://github.com/rhasspy/piper))
522. **A timeline view in Brain.** Notes and events on a time axis.
523. **Graph filters.** Filter the graph by tag, folder and date.
524. **Notes synced between devices.** Exists, improve: the sync library signs and seals notes between the owner's devices; wire it into Knowledge.
525. **Finance templates.** Templates for a supplier file, a monthly close checklist and a payment run review, all marked test money where they mention payments.

### Office, Files and Print

526. **A tidier Office toolbar.** Exists, improve: Docs, Sheets and Slides are made here; give them a compact, grouped toolbar with every button working.
527. **Sheets that know cents.** Formulas, number formats for currencies in integer cents, and a test-money mark on money columns.
528. **Slide templates in the brand.** A few Purser slide layouts with the tokens built in.
529. **Office files in and out.** Import and export `.docx`, `.xlsx` and `.pptx` through a sandboxed converter, never in the desk's process.
530. **The PDF viewer, themed.** Use Papers as the PDF viewer, with its annotation and visual signature tools, in Purser's look. ([GNOME 51](https://release.gnome.org/51/))
531. **A Finder-like Files.** Exists, improve: Files seals each file; add a sidebar, tags, columns, grid and list views.
532. **Quick Look on Space.** Press Space to preview a file, as GNOME's rewritten previewer does. ([GNOME 51](https://release.gnome.org/51/))
533. **Tags and colours.** Tag files and filter by tag in the sidebar.
534. **Smart folders.** Saved searches that act like folders.
535. **Version history.** Earlier versions of each sealed file, restorable.
536. **Send a sealed file.** Seal a file for a contact with the end-to-end library and export it. ([README: e2e](README.md))
537. **Trash with restore.** A trash for sealed files that empties after 30 days.
538. **Where a file came from.** Show whether a file came from the web, a USB stick or was made here.
539. **Print preview.** Exists, improve: Print makes reports; add a preview with margins and a watermark option.
540. **Scan paper documents.** "Purser Capture": scan with SANE into a sealed PDF with OCR (named apart from Scan, the security scan).
541. **Templates for memos.** Internal memo and letter templates; never invoices or records that could pass as real.
542. **Fast with big folders.** Lists of thousands of files scroll at 120 Hz.
543. **Batch rename with a preview.** Rename many files with highlighted changes, as GNOME's Files reworked it. ([GNOME 50](https://release.gnome.org/50/))
544. **Safe archive extraction.** Refuse paths that escape the target folder when extracting archives.
545. **Image viewer, themed.** Loupe as the image viewer, in Purser's look.
546. **Video player, themed.** Showtime as the video player, in Purser's look. ([GNOME 49](https://release.gnome.org/49/))
547. **Local spelling checks.** Dutch and English spelling in Office and Knowledge, offline.
548. **Fonts for Office files.** Metric-compatible fonts so documents from Word keep their layout.
549. **Autosave and recovery.** Office saves every few seconds and recovers after a crash.
550. **Open with Purser.** Double-clicking a document in Files opens it in Office, a PDF in Papers, an image in Loupe.

### Passwords and keys

551. **Autofill in the browser.** Exists, improve: Passwords seals logins with the post-quantum envelope; add a native-messaging bridge so Purser Browser can fill them after a click.
552. **One-time codes with a ring.** Exists, improve: TOTP codes show; add a countdown ring and one-click copy.
553. **Password health.** Reused, weak and old passwords, counted and listed, all offline.
554. **SSH keys.** Make, list and back up SSH keys, the private halves sealed. ([IDEAS.md](IDEAS.md))
555. **age keys.** Make and keep age keys for file encryption, sealed. ([IDEAS.md](IDEAS.md))
556. **Signing keys apart from apps.** Keep GPG or SSH signing keys in a confined service that apps ask, as Qubes' split GPG does. ([Qubes: split GPG](https://www.qubes-os.org/doc/split-gpg/))
557. **Secure notes.** Sealed notes for things that are not logins.
558. **An emergency kit to print.** Recovery codes and steps on paper, made offline.
559. **Import from other managers.** Import KeePassXC and Bitwarden exports, then wipe the export. ([KeePassXC](https://keepassxc.org/))
560. **Export behind the gate.** Exists, improve: export needs the PIN and key; show what will be exported first.
561. **Clipboard clears itself.** Copied passwords clear after 30 seconds.
562. **A good generator.** Passphrases and passwords with rules per site, like GNOME's browser now offers with pwquality. ([GNOME 51](https://release.gnome.org/51/))
563. **Team sharing later, done right.** Shared items sealed to each member's device identity; not before the single-user flow is solid.
564. **Wi-Fi passwords.** Show saved Wi-Fi passwords after the PIN.
565. **A token manager.** Exists, improve: tokens are sealed with systemd-creds; list each with its scope and age, and rotate or remove it. ([systemd-creds](https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html))
566. **Client certificates.** Keep and use TLS client certificates, sealed.
567. **A key ceremony wizard.** Set up a new security key: PIN, OTP keyboard off, enrol for unlock and websites, test.
568. **Codes to a new phone, gated.** Moving a TOTP secret to a phone by QR only after the PIN and key, shown once.
569. **Find a password from the palette.** Search Passwords from the palette and copy with Enter.
570. **Passkey list.** List the passkeys the owner has made with his keys, with the site and date, for housekeeping.

### Net and VPN

571. **A world map of flows.** Exists, improve: Net lists connections; animate them on a map at 120 Hz.
572. **Programs with their icons.** Each connection shows the program's icon and name, not only a PID.
573. **Connection details.** TLS version, certificate issuer and the remote's country for each connection.
574. **A throughput graph.** Live up and down rates per interface.
575. **A Wi-Fi channel view.** Exists, improve: the radar lists networks; add a channel chart to pick a quiet one at home.
576. **VPN profiles.** Exists, improve: import WireGuard configs behind the PIN and key, and name, sort and test profiles.
577. **The kill switch toggle.** Exists, improve: on behind the PIN and key; show what it blocks right now.
578. **Split tunnelling, later.** Per-app routing through the VPN, once the kill switch rules can express it safely.
579. **Auto-connect on untrusted networks.** The VPN comes up by itself on public networks.
580. **Tailscale, optional.** A Tailscale or plain WireGuard mesh to the owner's machines. ([Tailscale](https://tailscale.com/kb/1151/what-is-tailscale))
581. **Proxy settings.** A system proxy for offices that need one, shown in Net.
582. **A hosts and blocklist editor.** Behind the PIN and key, with a log of changes.
583. **Network tools.** Ping, traceroute and DNS lookup in Net, with readable results.
584. **Find your own devices.** List devices on the owner's own home network to spot strangers; only on networks he marks as his.
585. **Hotspot.** Share the connection with a phone, WPA3 only.
586. **Mobile broadband.** The X1's WWAN modules need an FCC unlock before use; handle it and show signal and data in Net. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
587. **eSIM, later.** Manage eSIM profiles through ModemManager when it supports this modem.
588. **Data per network.** Usage per network, with metered networks marked.
589. **Network history.** Which networks were joined, when, and for how long.
590. **A network report.** Export the current connections and settings for support, redacted.

### Devices, power and battery

591. **A charge limit slider.** Exists, improve: Devices shows the charge limit; let the owner set 60, 80 or 100 %. ([thinkpad-acpi](https://docs.kernel.org/admin-guide/laptops/thinkpad-acpi.html))
592. **Power profiles with the Fn keys.** Fn+L, Fn+M and Fn+H switch the firmware's power modes on this model; show the same modes in Quick Settings and keep them in step. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
593. **Time left that is honest.** A battery estimate from recent use, with a range.
594. **Temperatures.** CPU, GPU and skin sensors as a small chart.
595. **Fan state, read-only.** The fan's speed from thinkpad_acpi, no manual control.
596. **Accessory batteries.** Mouse, keyboard and headset batteries from UPower.
597. **A dock page.** What the dock provides: displays, network, USB, power.
598. **Display colour.** Colour profile and calibration state for the OLED panel. ([GNOME 50](https://release.gnome.org/50/))
599. **Keyboard light.** Brightness levels and the idle timeout.
600. **TrackPoint and touchpad.** Speed, acceleration and middle-button scroll.
601. **The star key opens the palette.** Fn+F12 sends `XF86Favorites` on this model; map it to Purser's palette. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
602. **Another key for Ask Purser.** Map the model's `XF86Launch2` key (Fn+F10) to Ask Purser. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
603. **Firmware updates in Devices.** fwupd's updates for the firmware, the dock and the fingerprint reader, with release notes. ([fwupd](https://fwupd.org/))
604. **A hardware page.** CPU, GPU, NPU, memory, disk and radios in friendly names.
605. **Disk health.** NVMe health, wear and temperature.
606. **Test the camera and microphone.** A test page that says plainly whether the IPU6 camera works on this kernel.
607. **Bluetooth audio codecs.** Show which codec a headset uses.
608. **Printer setup.** Exists, improve: Print adds printers; add a test page and ink levels where shown.
609. **Monitor arrangement.** Arrange screens with centre snapping, as GNOME 51 added. ([GNOME 51](https://release.gnome.org/51/))
610. **Charge to full before travel.** A one-time "charge to 100 % now" that returns to the limit after.

### Task Manager, Pulse and Journal

611. **Group by app.** Exists, improve: Task Manager lists processes; group them by app and show each app's energy use.
612. **Startup apps.** List and turn off apps that start at login.
613. **Services.** User and system services with state, start, stop and logs (system ones behind `run0`).
614. **Pulse in the top bar.** Exists, improve: Pulse shows the machine live; offer a tiny CPU and memory graph in the top bar.
615. **GPU use.** Render and video engine use on the Intel GPU. ([xe driver](https://docs.kernel.org/gpu/xe/index.html))
616. **NPU use, when it works.** The Arch wiki lists the NPU as not working yet; show its use once the driver supports it. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
617. **Disk activity per process.** Reads and writes per process.
618. **The journal's seal.** Exists, improve: Journal filters logs; add the sealed-journal verify. ([IDEAS.md](IDEAS.md))
619. **Crash events, not dumps.** Core dumps are off on purpose; show crash events with the program and time.
620. **Memory pressure alerts.** Warn before systemd-oomd ends something, and say what it ended. ([systemd-oomd](https://www.freedesktop.org/software/systemd/man/latest/systemd-oomd.service.html))
621. **24 hours of history.** CPU, memory, battery and network over the last day.
622. **Process details.** Sandbox, SELinux context, Flatpak id and the unit that started it.
623. **Kill with a reason.** Exists, improve: Task Manager never ends Purser's or the session's processes; say why when refusing.
624. **A performance report.** Export the last hour's data for support.
625. **Borrow from Resources.** Compare with GNOME Circle's Resources app and match what it does well. ([Resources](https://apps.gnome.org/Resources/))

### Command palette, search and launcher

626. **A palette for the whole system.** Exists, improve: Ctrl+K works in every app; Super+Space opens it anywhere, in the style of Raycast. ([Raycast](https://www.raycast.com/))
627. **Only fixed commands.** Exists, improve: every command comes from the typed registry; free-form tasks stay refused.
628. **A calculator in the palette.** Type a sum and see the answer; Enter copies it.
629. **Conversions offline.** Units and time zones offline; currency rates only from a dated, labelled source, never as a live price.
630. **Clipboard history in the palette.** The last 20 copies, secrets never included.
631. **Snippets.** Saved text snippets, typed by a short name.
632. **Switch windows from the palette.** Type part of a window's title to jump to it.
633. **Find files.** Search the owner's folders by name from the palette.
634. **Find settings.** Every setting is a palette entry.
635. **Find notes.** Knowledge search from the palette.
636. **Recent actions.** The last actions you took, first in the list.
637. **Aliases.** Your own short names for commands.
638. **Ranking that learns locally.** Fuzzy matching ranked by what you use, learned on this machine only.
639. **Keyboard only.** Every palette result has its actions on keys, shown at the bottom.
640. **Refusals with a reason.** Exists, improve: the palette shows only the role's actions; when a command is refused, say why.
641. **Docs from the palette.** "?" followed by a word opens the matching doc page.
642. **Emoji and characters.** A character picker in the palette, replacing the Characters app.
643. **Timers and a stopwatch.** In the palette and the clock menu, replacing Clocks' timers.
644. **World time.** "time in Singapore" answers in the palette, replacing Clocks' world view.
645. **Weather, optional.** Off by default; when turned on, through the egress proxy with one named service, replacing the Weather app.

### Productivity

646. **A calendar in Purser's style.** Local calendars, optional CalDAV, in a Purser-styled calendar.
647. **A mail client, chosen and hardened.** One mail app from Flathub's verified set, with policies set by the image.
648. **Contacts inside Purser.** A simple contacts list in Purser, replacing GNOME Contacts; contacts pinned by safety number when used for secure messages. ([README: e2e](README.md))
649. **To-dos with dates.** A task list with due dates and reminders, local.
650. **Screenshots with annotation and redaction.** Arrows, text and blur before sharing, like Gradia in GNOME Circle. ([GNOME 50](https://release.gnome.org/50/))
651. **Screen recording of a region.** Record a region or window with the red indicator on.
652. **A clipboard manager.** History without secrets, cleared at lock. ([IDEAS.md](IDEAS.md))
653. **A focus timer.** Work and break sessions tied to Focus mode, like Sessions in GNOME Circle. ([GNOME 50](https://release.gnome.org/50/))
654. **A morning brief.** On first login of the day: approvals waiting, the security verdict and today's events, all local.
655. **More home widgets.** Exists, improve: the command centre has widgets; add the agents' last decisions, the pilot's verdict and the next meeting.
656. **A quick note from the top bar.** A small note field in the indicator's menu.
657. **A reading list.** Save articles to read later, offline.
658. **Annotate PDFs.** Highlights and notes in Papers. ([GNOME 50](https://release.gnome.org/50/))
659. **A dictionary.** Wordbook, from GNOME Circle, themed. ([GNOME 49](https://release.gnome.org/49/))
660. **Offline maps, optional.** GNOME's Maps can now download areas for offline use; keep it optional and off by default. ([GNOME 51](https://release.gnome.org/51/))
661. **A meeting countdown.** The next meeting's countdown in the top bar ten minutes before.
662. **A template library.** Documents, notes and slides templates in one place.
663. **Custom global shortcuts.** Bind any registry action to a key in Settings.
664. **One search across mail, files and notes.** Local and indexed only where the owner allows.
665. **Spaces like Arc.** A space per project, with its own apps, files, notes and wallpaper, switched as one. ([Arc](https://arc.net/))
666. **Apps come back after a restart.** Reopen the apps and windows that were open before an update restart.
667. **Send a link to the phone.** Show a QR code for the current page or file link.
668. **Print to PDF anywhere.** A PDF printer in every print dialog.
669. **Backups with restic.** Encrypted backups of `~/Purser` to a USB disk or a server the owner chooses, as Bluefin ships restic. ([Bluefin](https://docs.projectbluefin.io/))
670. **Restore drill.** A monthly reminder to restore one file from the backup to prove it works.

### Meet and calls

671. **Say plainly if the camera works.** The X1 Gen 12's camera sits behind Intel's IPU6, which has partial support on Linux; Meet checks and says what works on this kernel. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
672. **Background blur, local.** Blur behind the owner, computed on this machine.
673. **Noise suppression.** A PipeWire filter that removes background noise from the microphone. ([PipeWire](https://docs.pipewire.org/))
674. **Known meeting services.** Exists, improve: Meet opens https links of known services in their own Chromium profile; add the services the owner uses.
675. **A global mute key with the LED.** Fn+F4 mutes in every app and lights the key.
676. **Preview before joining.** Camera and microphone check before the meeting opens.
677. **Safe screen sharing.** Amounts hidden and notifications held while sharing.
678. **Secure messages.** Exists, improve: the end-to-end messages library exists; give it an app.
679. **Other chat apps, optional.** Verified Flathub chat apps for those who need them, sandboxed.
680. **Join from the calendar.** A join button on events with a meeting link.
681. **Switch headsets quickly.** Audio devices in the top bar menu during a call.
682. **A recording indicator for calls.** If a call is recorded, the top bar says so.
683. **Local captions.** Live captions from local speech-to-text.
684. **Notes from the meeting.** A note linked to the calendar event opens with the meeting.
685. **Do Not Disturb in calls.** On by itself during a meeting.

### Developer

686. **A polished Stack.** Exists, improve: Stack shows GitHub, Cloudflare, D1 and a terminal; give it the same layout and toolbar rules as the other apps.
687. **Toolbox containers.** Toolbox and Distrobox for development, as Bluefin's developer mode does. ([Bluefin DX](https://docs.projectbluefin.io/))
688. **Dev containers.** Open the repository in a dev container from Stack.
689. **A developer image variant.** A separate signed image with editors and container tools, so the daily image stays small, as Bluefin and Aurora split theirs. ([Aurora](https://docs.getaurora.dev/))
690. **An editor, optional.** A code editor from Flathub's verified set, or in the developer variant.
691. **`purser` recipes.** Short named recipes (`purser fix-node`, `purser reset-grid`) in the spirit of `ujust`. ([just](https://just.systems/man/en/), [Bluefin administration](https://docs.projectbluefin.io/administration/))
692. **Claude Code with a sealed key.** Exists, improve: `purser-claude` hands the sealed key to one process; show its status in Stack.
693. **A Git view.** Branches, status and diffs of the repository in Stack.
694. **Run project tasks.** The repository's npm scripts as buttons with their output.
695. **Cloudflare logs, read-only.** Tail Workers' logs with the read-only token.
696. **An MCP explorer.** Call Purser's read-only MCP tools and see the typed results, test data labelled.
697. **Terminal profiles.** Ptyxis profiles for home, the repository and a toolbox.
698. **A faster prompt.** Exists, improve: the prompt reads the state file in bash; add the time of the last command and its exit code.
699. **No secrets in the environment.** Stack never shows or exports a sealed token into a shell.
700. **Homebrew, optional.** Homebrew for command-line tools, as secureblue and Bluefin offer. ([secureblue](https://secureblue.dev/features))
701. **A developer mode switch.** Turns on extra tools and says what it loosens.
702. **Release from the desktop, gated.** Exists, improve: the release centre runs dry runs; each real step stays behind the PIN and key.
703. **Code fonts with ligatures.** Optional ligatures in JetBrains Mono for editors.
704. **Repository docs offline.** The repository's `docs/` readable offline in Docs.
705. **The test environment.** Exists, improve: Labs runs betas at 127.0.0.1:8471; add a one-click "open in test environment" from each app.

### Welcome and onboarding

706. **Steps with progress.** Exists, improve: Welcome connects the Cloud, keys, the vault and Claude; show the steps with a progress bar, like a fintech onboarding.
707. **Check the hardware first.** TPM, Secure Boot, firmware version and fingerprint reader checked before anything else.
708. **Enrol with guidance.** Key, fingerprint and PIN enrolment with animations and a test of each.
709. **Connect the Cloud and Claude.** Exists, improve: show what each token can do (read-only) before sealing it.
710. **Pick a look.** Light or dark, wallpaper and density, with live previews.
711. **Privacy choices explained.** Each default (camera off, location off, telemetry none) in one line, with the switch.
712. **Move from Windows in Welcome.** Exists, improve: offer it as a step with a skip.
713. **A short tour of Purser's apps.** A few cards about the main apps, not GNOME's tour.
714. **A setup checklist.** A checklist in Security Center until every step is done.
715. **A practice approval.** A guided test approval with test money, ending at the vault's prompt.
716. **Print the recovery kit.** At the end, print the recovery sheet.
717. **Skip and come back.** Every step can be skipped and finished later from the checklist.
718. **Accessibility first.** Accessibility options on the first screen.
719. **Language and keyboard.** Dutch or English and the keyboard layout, set first.
720. **What's new after each update.** A short page after each update, as GNOME 51's About links to its release notes. Built (24 Dec 2026): once, on the Cockpit, from the image's own notes. ([GNOME 51](https://release.gnome.org/51/))

## P4: platform, performance, updates

### Performance, 120 Hz and 4K

721. **A frame budget for every app.** Exists, improve: Pulse measures frames painted; set 8.3 ms per frame at 120 Hz as the budget and show each app's worst frames.
722. **Check WebKit composites on the GPU.** Exists, improve: purser-app forces GPU compositing; confirm WebKitGTK uses its DMA-BUF path on the Intel GPU and log it at start. ([WebKitGTK](https://webkitgtk.org/))
723. **Animate only transform and opacity.** A lint rule in `ui/` that flags animations of layout properties.
724. **No layout thrash.** Read layout once per frame, write once; virtualise long lists.
725. **Canvas at the device pixel ratio.** Every canvas sizes its backing store to the screen's scale, so charts stay sharp at 200 % and on 4K.
726. **SVG icons only.** No raster icon is ever scaled up.
727. **Native fractional scaling.** Exists, improve: `scale-monitor-framebuffer` is on; GNOME 50 enables it by default, so test Purser's windows at 125, 150 and 175 %. ([GNOME 50](https://release.gnome.org/50/))
728. **VRR and a low-latency cursor.** Exists, improve: VRR is on; GNOME 50's cursor stays at full rate under VRR; verify on the OLED panel. ([GNOME 50](https://release.gnome.org/50/))
729. **Keep up with Mutter's frame scheduling.** Track GNOME releases, whose frame scheduling work in 51 keeps animations smooth under load. ([GNOME 51](https://release.gnome.org/51/))
730. **Choose i915 or xe by measurement.** The Arch wiki notes the xe driver is available but not default for this GPU; measure both for smoothness, power and stability and pick per kernel. ([xe driver](https://docs.kernel.org/gpu/xe/index.html), [Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
731. **Apps that open fast.** Measure from click to first paint; keep the WebKit and desk start under 300 ms without sharing sessions between apps.
732. **A memory budget for purser-desk.** Set and test a ceiling for the service's memory.
733. **A size budget for `ui/`.** The bundle size of each app's page has a limit checked in CI.
734. **Load apps on demand.** Each app's code loads when its window opens, not before.
735. **Events, not polling.** Use inotify, D-Bus signals and socket events instead of timers wherever possible.
736. **Near-zero idle CPU.** With all apps open and idle, the desk and the extension use almost no CPU; tested in CI.
737. **A battery budget per app.** Measure each app's power draw idle and active, and keep it under a set value.
738. **OLED care.** Blank the screen when idle and keep large static bright areas out of the design, to reduce burn-in risk on the OLED panel.
739. **Test on external screens.** A 4K 60 Hz monitor and a 1440p high-refresh monitor in the test list.
740. **HDR-ready.** Check that the interface looks right with HDR on, now that GNOME has HDR brightness and screen sharing. ([GNOME 49](https://release.gnome.org/49/), [GNOME 50](https://release.gnome.org/50/))
741. **Colour-managed interface.** Keep interface colours in sRGB on the wide-gamut OLED through GNOME's colour management. ([GNOME 50](https://release.gnome.org/50/))
742. **Frame-time tests in CI.** A headless WebKit run of each app's main view records frame times and fails on regressions.
743. **A smooth Shell extension.** No synchronous work in the Shell; profile the extension at 120 Hz.
744. **Read the state file without blocking.** The extension reads Purser's state asynchronously and only redraws on change.
745. **Pictures at 2x and 3x.** Raster pictures in AVIF or WebP at 2x and 3x, chosen by scale.
746. **Prefetch the likely next view.** Load the detail view's data on hover.
747. **Text like GTK's.** WebKit's font rendering set to match GTK's, so Purser's pages and native windows look the same.
748. **Kinetic scrolling.** Smooth, kinetic touchpad scrolling in every page.
749. **Hardware decode for video.** Check video in Meet and the player uses the GPU's decoder.
750. **A performance page.** Settings shows the refresh rate, the scale, the GPU driver and the last frame-time report.

### Updates and rollback

751. **An update timeline.** Which signed image is booted, which is staged, and the history, from `bootc status`. ([IDEAS.md](IDEAS.md), [bootc](https://bootc-dev.github.io/bootc/))
752. **"Restart to update" with care.** Exists, improve: updates stage every 6 hours without restarting; add a button with an estimate and a reminder, never a forced restart.
753. **Rollback in one press.** Behind the PIN and key, with what will change shown first. ([IDEAS.md](IDEAS.md))
754. **Release notes per image.** Each image carries its notes; Updates shows them before and after restart.
755. **Update channels.** Stable and testing images, each signed, chosen in Settings.
756. **Health checks after an update.** Exists, improve: three minutes after each boot `purser-boot-health` checks the audit, USBGuard, the firewall and the gate's and vault's sockets; only a regression (a unit that ran on the last healthy boot, broken by an image that never passed) rolls back by itself, once per image, to the known-good previous image with no lower security version, for the next restart (never a forced one); a unit the owner disabled, one still starting, a staged update or `/etc/purser/boot-health-report-only` never rolls back. Status and `purser health` show it (src/bootHealth.ts). Next: a notification when it rolls back. ([greenboot](https://github.com/fedora-iot/greenboot))
757. **Signature details.** Show the image's sigstore signature, the key that made it and the policy that checked it. ([sigstore](https://docs.sigstore.dev/))
758. **Download size shown.** The size of each update before it downloads.
759. **Update on power and unmetered networks.** No downloads on battery below a level or on metered networks.
760. **Pin a deployment.** Keep a known-good deployment pinned until unpinned.
761. **Firmware updates staged too.** fwupd updates applied at the next restart with the image. ([fwupd](https://fwupd.org/))
762. **Flatpak updates by themselves.** Flatpaks update in the background with a summary.
763. **Re-pin the base by robot.** Exists, improve: the base is our own copy of `fedora-silverblue:45` (the owner starts `workstation-base-copy.yml`: every byte checked against its digest, an older or same-version image refused, the copy signed); `scripts/repin-base.ts` takes the newest copy, rewrites the Containerfile, records the pin in `base-pin.json` and writes the pull request's body with the package diff (`test/purser-os-repin.test.ts`). Next: the weekly workflow that runs it and opens the pull request ([purser-os-support.md](../../docs/security/purser-os-support.md#the-weekly-re-pin)).
764. **Rebuild often.** Rebuild and sign the image on a schedule to pick up Fedora's security updates, as Universal Blue builds its images. ([Universal Blue](https://universal-blue.org/))
765. **Security advisories per image.** List the security fixes each new image brings.
766. **An SBOM per image.** Exists, improve: every build writes a CycloneDX 1.6 bill from the image's own rpm database (`scripts/sbom.ts`), and a publish attests it to the pushed digest (`workstation-image.yml`, `test/purser-os-image-sbom.test.ts`). Next: show it in Updates.
767. **Build provenance.** A signed provenance statement for each image, checked before switching.
768. **An update window.** Choose a time of day for staging and a day for restarting.
769. **Gentle restart reminders.** A reminder after a few days, never more than once a day.
770. **What changed between images.** A package diff between the booted and staged images.
771. **Offline updates from USB.** A signed image on a USB stick, checked against the same policy.
772. **A fast path for urgent fixes.** An urgent security image can be staged and announced at once.
773. **The next Fedora release, tested.** Test the move from Fedora 45 to 46 on a copy before it reaches the owner.
774. **Two rollback deployments.** Keep two previous deployments, not one, and show their dates.
775. **Document the masked timer.** Exists, improve: bootc's own fetch-and-apply timer is masked so nothing restarts unasked; document it in Updates.

### Image build and supply chain

776. **Base by digest, refreshed.** Exists, improve: the base is pinned by digest and each pin's date, version, kernel and packages are recorded in `base-pin.json` by `scripts/repin-base.ts`; the weekly run that calls it is the owner's step (above).
777. **A modular Containerfile.** Split the Containerfile into named steps (packages, removals, branding, services), in the spirit of BlueBuild's modules. ([BlueBuild](https://blue-build.org/))
778. **Reproducibility checks.** Build twice and compare the Purser layer's files.
779. **Signed images.** Exists, improve: the image is signed with the owner's sigstore key; consider keyless signing with a transparency log later. ([sigstore](https://docs.sigstore.dev/))
780. **Verify in CI.** CI verifies the signature after pushing, against the committed public key.
781. **Unsigned images refused.** Exists, improve: the containers policy refuses unsigned images; test that a wrongly signed image is refused.
782. **Downloads pinned by hash.** Exists, improve: Firecracker is pinned by SHA-256; do the same for every downloaded file.
783. **npm packages pinned with integrity.** Exists, improve: Claude Code is pinned by version; also pin its integrity hash.
784. **Build the full desktop in CI.** Exists, improve: a smoke profile checks the layer; build the full desktop image on a larger runner for every release.
785. **bootc lint.** Exists, improve: `bootc container lint` runs; treat its warnings as errors.
786. **An image size budget.** Track the image size and explain each jump.
787. **Drop what is not used.** Remove Fedora Flatpaks, docs and tools the owner does not need.
788. **A Purser installer ISO.** Build an installer with bootc-image-builder, branded Purser, so the owner never installs Silverblue first. ([osbuild: bootc](https://osbuild.org/docs/bootc/))
789. **Install straight to Purser OS.** With that ISO, no Fedora screen appears during install.
790. **A dual-boot install recipe.** A kickstart for installing next to Windows into free space only.
791. **VM images for tests.** qcow2 images from the same build for testing.
792. **SELinux rules for Purser's services.** Exists, improve: services are confined by systemd and their own users; add a small SELinux module for them.
793. **hardened_malloc, evaluated.** Test GrapheneOS's hardened_malloc globally, as secureblue does, for compatibility with Purser's programs. ([hardened_malloc](https://github.com/GrapheneOS/hardened_malloc), [secureblue](https://secureblue.dev/features))
794. **Kernel arguments reviewed.** Exists, improve: the hardening arguments are applied by bootc, and `purser-boot-health` reads every one back from `/proc/cmdline`, every sysctl from `/proc/sys` and the module blocklist (`modprobe.d/90-purser-workstation.conf`, 30 rare protocols, filesystems and drivers) against `/proc/modules` at each boot. Next: review them each Fedora release.
795. **Fewer setuid programs.** Exists, improve: the image build strips the set-uid bit of 17 programs Purser OS never runs (`usr/lib/purser/workstation/suid-strip.list`) and fails if one keeps it; sudo, su, pkexec, passwd, unix_chkpwd and the polkit helper stay. Next: replace sudo with `run0`, as secureblue does. ([run0](https://www.freedesktop.org/software/systemd/man/latest/run0.html), [secureblue](https://secureblue.dev/features))
796. **Limit unprivileged user namespaces.** Restrict them for programs that do not need them, keeping Flatpak and browsers working, as secureblue does. ([secureblue](https://secureblue.dev/features))
797. **Tighter Flatpak permissions.** Override broad Flatpak permissions by default. ([secureblue](https://secureblue.dev/features))
798. **A package allowlist.** CI fails when a package outside the allowlist enters the image.
799. **A licence check.** List the licences of shipped components with each image.
800. **No third-party repositories.** Exists, improve: the rule stands; CI checks no repository besides Fedora's is enabled.

### Testing and quality

801. **Screenshot tests.** Exists, improve: `render.ts` makes screenshots; compare every app at 1x and 2x in both themes against committed pictures.
802. **A hardware checklist for the X1.** Exists, improve: Pilot has acceptance A1 to A7; add the P0 defects as checks so they are never missed again.
803. **VM tests like openQA.** Boot the image in a VM, log in, click through each app and record the screen.
804. **End-to-end app tests.** Each app opens, loads its data and shows no error in a booted VM.
805. **Accessibility tests.** Run an automated accessibility check on every page in CI.
806. **Performance tests.** Frame time, start time and memory per app in CI.
807. **Refusal tests on the money path.** Exists, improve: every change that touches approvals comes with a test of the refusal; keep that rule for the desktop's money views.
808. **Fuzz the desk's API.** Feed purser-desk's endpoints random bodies; zod must refuse them all cleanly.
809. **The no-dead-button test.** Every rendered button must map to a registry action; CI fails on one that does not.
810. **A link checker.** Docs and in-app links checked in CI.
811. **Translation checks.** CI fails on a missing translation in Dutch or English.
812. **Contrast tests.** Every text and background pair checked against WCAG AA in both themes. ([WCAG 2.2](https://www.w3.org/WAI/WCAG22/quickref/))
813. **Splash render tests.** The P0 render tests of every prompt at every size.
814. **Upgrade tests.** Upgrade from the previous image in a VM and check the apps.
815. **Rollback tests.** Roll back in a VM and check the apps.
816. **Dual-boot tests with a fake Windows entry.** A VM with a Windows-like boot entry checks "Restart to Windows" sets the right one-time boot.
817. **USBGuard policy tests.** Exists, improve: keep the base policy tests and add the lock-screen rule.
818. **Extension tests per GNOME version.** Load the extension in a nested Shell for each supported version.
819. **A battery drain test.** An hour idle with all apps open, power measured.
820. **A soak test.** 72 hours running with suspend and resume cycles.
821. **A bug report tool.** One button collects redacted logs and screenshots for a report.
822. **Crash counts, locally.** Count crashes on the machine for the owner to see; nothing sent.
823. **A release checklist.** Every release goes through a written checklist.
824. **The owner's beta ring.** New images reach the owner's Labs first, before his daily image.
825. **Design review in pull requests.** UI changes reviewed against the design checklist with screenshots.

### Accessibility

826. **Screen reader labels everywhere.** Every control in Purser's pages has a name and role for Orca, which GNOME 50 improved. ([Orca](https://wiki.gnome.org/Projects/Orca), [GNOME 50](https://release.gnome.org/50/))
827. **Keyboard navigation everywhere.** Every action reachable by keyboard, in a sensible order.
828. **A high-contrast theme.** Purser's tokens have a high-contrast set that follows GNOME's setting.
829. **Reduced motion.** Follows GNOME's Reduced Motion everywhere. ([GNOME 50](https://release.gnome.org/50/))
830. **Large text.** Layouts hold up at large text sizes.
831. **Colour-blind safe status.** Shapes and words with every colour.
832. **Focus that waits.** Honour GNOME 51's setting to turn off the focus ring timeout. ([GNOME 51](https://release.gnome.org/51/))
833. **Captions.** Captions for any sound alerts and in Meet.
834. **Keyboard aids.** GNOME's sticky, slow and bounce keys work in Purser's apps.
835. **An accessible vault prompt.** Large text and Braille support on VT 9 (P2).
836. **A high-contrast splash.** A high-contrast variant of the disk prompt.
837. **Accessibility at login.** GNOME's login accessibility menu kept and styled. ([GNOME 49](https://release.gnome.org/49/))
838. **A WCAG 2.2 AA target.** Written down and checked. ([WCAG 2.2](https://www.w3.org/WAI/WCAG22/quickref/))
839. **Charts with tables.** Every chart has a data table view.
840. **Voice control, later.** Local voice commands once local speech-to-text is in place.
841. **Magnifier friendly.** Purser's pages stay sharp under GNOME's magnifier.
842. **Cursor size.** Large cursors in Purser's cursor theme.
843. **A reading font option.** An optional font for easier reading.
844. **Spoken alerts.** Security alerts read aloud when the screen reader is on.
845. **An accessibility audit each release.** A manual check of the main flows with Orca and keyboard only.

### Localisation

846. **Dutch and English first.** The owner works in Dutch; every app in Dutch and English.
847. **Every string in catalogues.** No hard-coded strings in pages, the extension or the splash.
848. **Money in the local format.** "€ 1.234,56" in Dutch, "€1,234.56" in English, from integer cents.
849. **Dates and times in the local format.** Day-month order and 24-hour time by locale.
850. **Right-to-left ready.** Layouts flip correctly for right-to-left languages.
851. **Keyboard layouts.** US international and Dutch layouts offered at setup.
852. **Translated splash messages.** The splash's message pictures rendered per language.
853. **Docs in Dutch.** The user guide in Dutch and English.
854. **A glossary.** One list of Purser's terms and their Dutch words.
855. **A language switch.** Change the language in Settings without logging out where possible.

### Power and thermals

856. **Power profiles.** power-profiles-daemon's three profiles, in step with the Fn keys.
857. **CPU energy settings.** Tune intel_pstate's energy preference per profile. ([intel_pstate](https://docs.kernel.org/admin-guide/pm/intel_pstate.html))
858. **Reliable suspend.** Test s2idle suspend and resume on this model and fix what fails.
859. **Hibernation, later.** Hibernation with an encrypted, TPM-sealed disk needs care; study it before offering it.
860. **Battery saver at 20 %.** Turns on by itself, with blur and long animations off.
861. **Charge limit.** Exists, improve: see Devices.
862. **Fewer wake sources.** Only the lid, power button and keyboard wake the laptop.
863. **A quiet mode.** A profile that keeps the fan low for meetings.
864. **Throttling alerts.** Tell the owner when the CPU is throttling and why.
865. **Power per app.** Estimated power draw per app in Task Manager.

### Docs

866. **A user guide in Docs.** Exists, improve: the Docs app exists; write the user guide in it, short and illustrated.
867. **A "?" on every screen.** Links to the right page of the guide.
868. **A shortcut sheet.** Printable, generated from the registry.
869. **Troubleshooting for what broke.** A page for each P0 defect: what it looked like, why, and how it was fixed.
870. **The security model, simply.** A short version of the design page for the owner.
871. **A printable recovery guide.** Disk recovery, lost key, rollback.
872. **A simpler dual-boot guide.** Exists, improve: INSTALL part W is complete but long; add a one-page version.
873. **A changelog.** Per image, in plain words.
874. **Animated diagrams.** Exists, improve: the repository has animated SVG pages; add ones for boot, unlock and approval.
875. **An honest FAQ.** Including what Purser OS does not do.
876. **An admin guide.** For fleets, later.
877. **Adding an app.** A developer guide for adding a Purser app with the registry, tokens and tests.
878. **A design guide.** The tokens and components, generated.
879. **A glossary.** Terms such as vault, gate, guard and N2, in one place.
880. **Docs offline and searchable.** Searchable from the palette without a network.

## P5: later and experimental

### Enterprise fleet

881. **Fleet management for bootc devices.** Study Flight Control for managing many Purser OS devices and their images. ([Flight Control](https://github.com/flightctl/flightctl))
882. **Inventory with osquery.** osquery for asking the fleet questions about its state. ([osquery](https://osquery.io/))
883. **A fleet console.** Study Fleet as a console over osquery. ([Fleet](https://fleetdm.com/))
884. **Compliance profiles.** OpenSCAP scans against a chosen benchmark, with the report in Security Center. ([OpenSCAP](https://www.open-scap.org/))
885. **Log forwarding, opt-in.** Forward security events to a company's SIEM such as Wazuh, only when the company turns it on. ([Wazuh](https://wazuh.com/))
886. **Company sign-in at the greeter.** GNOME 51's login screen can choose between mechanisms including web login; study it for company accounts. ([GNOME 51](https://release.gnome.org/51/))
887. **Kerberos and directory accounts.** For companies with a directory.
888. **A company variant image.** A company's logo layered on Purser's image, signed by Purser.
889. **Policy that only tightens.** Policies from Purser Cloud can only tighten the device, never loosen it, like the guard.
890. **Remote lock that only asks.** As in P2, for a fleet.
891. **Remote wipe, considered with care.** Not without a design that cannot be abused and the owner's consent.
892. **Enrolment with TPM attestation.** A device joins a fleet only after proving its boot state.
893. **App sets by role.** Exists, improve: roles show different apps; let a company define them.
894. **Audit export to the Cloud.** Signed audit exports to the company's tenant only.
895. **Several users on one laptop.** Each with their own sealed home and keys.
896. **A shared workstation mode.** A front-desk style mode with nothing personal kept.
897. **Local remote admin.** Cockpit on the local network for an administrator, off by default. ([Cockpit](https://cockpit-project.org/))
898. **Asset inventory.** Model, serial, image and owner, per device.
899. **Licence inventory.** Which apps are installed where.
900. **Policy as code.** A repository of fleet policy, reviewed by pull request.
901. **Staged rollouts by ring.** Images reach rings of devices one after another.
902. **Remote help with consent.** GNOME's remote desktop for help desk sessions, only with the user's consent each time. ([GNOME 50](https://release.gnome.org/50/))
903. **One tenant per profile.** A device profile carries one Purser Cloud tenant id, so one company never sees another's data.
904. **Offboarding.** A wizard that revokes keys and tokens and wipes the user's sealed home.
905. **A fleet report.** A summary of the fleet's posture for a manager.

### AI on device

906. **Use the NPU when it works.** Track Intel's NPU driver and use the NPU for local models once it runs on this model. ([Intel NPU driver](https://github.com/intel/linux-npu-driver), [Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
907. **More local back ends.** Try llama.cpp's GPU back ends on the Intel GPU for faster local answers. ([llama.cpp](https://github.com/ggml-org/llama.cpp))
908. **Local embeddings.** For semantic search over notes and files.
909. **Local transcription.** whisper.cpp for notes and captions. ([whisper.cpp](https://github.com/ggml-org/whisper.cpp))
910. **Local speech.** Piper voices for reading aloud. ([Piper](https://github.com/rhasspy/piper))
911. **Notification summaries.** A local model groups and summarises a busy afternoon's notifications.
912. **Writing help in Office.** Local suggestions in Docs, marked as model output.
913. **Explain a screenshot.** OCR plus a local model explains an error dialog.
914. **Agents in a sandbox.** Run agents' tools in a microVM like the research sandbox, never on the host.
915. **Model provenance shown.** Exists, improve: weights are pinned by commit and SHA-256; show the pin and licence per model.
916. **A prompt injection test suite.** Notes, invoices and web text that try to give instructions, and tests that they stay data.
917. **"AI never approves," in the interface.** A visible rule in every AI panel.
918. **An energy budget for local AI.** Pause local models on battery below a level.
919. **Model updates behind the gate.** Exists, improve: fetching weights needs the PIN and key; show the size and hash first.
920. **Offline translation.** A local model translates notes and documents.
921. **Plain-words security alerts.** Exists, improve: the advisor reads a scan and proposes steps; use it to explain each alert in one paragraph.
922. **Local anomaly hints.** A local model flags unusual network flows as hints, never as verdicts.
923. **Natural-language settings search.** "make the screen warmer at night" finds Night Light.
924. **Questions over sealed files.** Ask about documents in Files, opened only for that question.
925. **An AI activity log.** Every model call, local or cloud, with what was sent, in the audit.

### Sealed boot and hardware

926. **Unified kernel images and systemd-boot.** A signed UKI per image, measured as one unit. ([UKI](https://uapi-group.org/specifications/specs/unified_kernel_image/), [systemd-boot](https://www.freedesktop.org/software/systemd/man/latest/systemd-boot.html))
927. **composefs sealed images.** A verified `/usr` once bootc's composefs backend is stable. ([composefs](https://github.com/composefs/composefs))
928. **Owner's own Secure Boot keys.** The Arch wiki reports custom Secure Boot keys work on this model; study enrolling Purser's own keys beside Microsoft's. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
929. **Heads-style boot attestation.** Borrow Heads' ideas (a code that proves the boot, signed boot config) where the X1's firmware allows. ([Heads](https://osresearch.net/))
930. **Pluton, studied.** If the machine's firmware offers Microsoft Pluton, study what it could give on Linux; it is not used today. ([Pluton](https://learn.microsoft.com/en-us/windows/security/hardware-security/pluton/microsoft-pluton-security-processor))
931. **The Purser Key with a screen.** Exists, improve: planned; the approval's terms on the key's own display. ([hardware/purser-key](../../hardware/purser-key/README.md))
932. **N2 on its own hardware.** Exists, improve: the strongest setup remains N2 on the appliance.
933. **The dedicated appliance as the end state.** Exists, improve: W9 removes Windows; the appliance on its own machine stays the strongest option.
934. **TPM-bound SSH keys.** SSH keys that never leave the TPM.
935. **FIDO2 disk unlock.** Unlock the disk with the security key instead of the TPM PIN, as secureblue offers. ([systemd-cryptenroll](https://www.freedesktop.org/software/systemd/man/latest/systemd-cryptenroll.html), [secureblue](https://secureblue.dev/features))
936. **Per-user encrypted homes.** systemd-homed for the owner's home, locked on suspend. ([homectl](https://www.freedesktop.org/software/systemd/man/latest/homectl.html))
937. **Memory encryption state.** Show whether the platform encrypts memory.
938. **Firmware vulnerability checks.** fwupd's security checks and known firmware issues, in Security Center. ([fwupd](https://fwupd.org/))
939. **A software microphone cut.** A microphone off that the kernel enforces, beside the privacy switch.
940. **The phone as a second factor.** A passkey on the phone as a second factor for login.
941. **dm-verity for `/usr`.** A verified root, as on the appliance.
942. **Lockdown "confidentiality" as an option.** For owners who do not need kernel tracing.
943. **IOMMU strict, verified.** Exists, improve: `purser-boot-health` checks `iommu.strict=1` and `intel_iommu=on` on the command line and the IOMMU live in `/sys/class/iommu` at every boot, red in Status when off. Next: the DMAR table's DMA-protection flag too.
944. **Thunderbolt off by default.** Until a device is approved.
945. **N1 checks the vault's PCR 15.** Exists, improve: planned; finish it.

### Face and new identity

946. **Face unlock, only with liveness.** Research face unlock only with an infrared camera and liveness checks, for the screen only, never money, never the vault, always opt-in, with Windows Hello's isolation as the model to measure against. ([Windows Hello ESS](https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/windows-hello-enhanced-sign-in-security))
947. **Howdy in a lab image only.** Evaluate Howdy in a separate lab image, never in the signed daily image, since it is not in Fedora's repositories. ([Howdy](https://github.com/boltgolt/howdy))
948. **Check the IR camera on IPU6.** Find out whether the X1 Gen 12's IR sensor is reachable on Linux through IPU6 and libcamera before any face work. ([Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)))
949. **Face templates sealed.** If ever used, templates sealed to the TPM and removable in one click.
950. **No snapshots.** Howdy can save camera snapshots, which could be printed to fool it; any face setup turns them off. ([Arch wiki: Howdy](https://wiki.archlinux.org/title/Howdy))
951. **The key always works.** Password and key always unlock, whatever the face does.
952. **Spoof tests.** Printed photos and screens in a test suite before any release.
953. **A duress code that locks.** Study GrapheneOS's duress PIN idea for the desktop as a code that locks the vault and ends grants, not one that wipes. ([GrapheneOS features](https://grapheneos.org/features))
954. **Passkey sign-in to the session.** Log in with a passkey on the security key alone, where the trade-off is acceptable. ([WebAuthn](https://www.w3.org/TR/webauthn-3/))
955. **The phone as an unlock aid.** A paired phone that confirms presence, as one factor among others, never alone.

### Ecosystem and form factors

956. **Other laptops.** A hardware support list beyond the X1, starting with Linux-friendly models.
957. **An ARM64 image.** secureblue builds for arm64; study the same for Purser. ([secureblue](https://secureblue.dev/features))
958. **Touch and tablet mode.** Larger targets and gestures when a touchscreen is used.
959. **A read-only phone companion.** Status and approvals waiting on the phone, read-only; signing stays Face ID on the iPhone.
960. **Parity with the web console.** What the desktop shows matches Purser Cloud's console.
961. **Workspaces per monitor.** Separate workspaces on each screen.
962. **Docking profiles.** Layouts saved per dock and monitor set.
963. **A server variant.** An image-based server variant, as Bluefin offers one. ([Bluefin](https://docs.projectbluefin.io/))
964. **A VM image for evaluation.** A demo VM with sample data, labelled.
965. **A live USB demo.** A Tails-like live session with sample data that keeps nothing. ([Tails](https://tails.net/about/))
966. **Handing a spare laptop over.** A wizard that resets a spare to a clean signed image, like ChromeOS's Powerwash. ([Chromebook Powerwash](https://support.google.com/chromebook/answer/183084))
967. **A desktop PC variant.** For an office desk.
968. **A low-power reading mode.** Greyscale and low refresh for reading.
969. **Approvals stay on the iPhone.** Exists, improve: Face ID on the iPhone remains the CFO's signing path; the desktop waits and shows.
970. **Purser tools on Windows during dual boot.** The read-only tools in WSL for the weeks of dual boot.

### Experimental interface

971. **Refraction in the Shell.** Experiment with Liquid Glass-like refraction for the top bar, measured against the frame budget. ([Apple: the new design](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/))
972. **A live 3D globe.** WebGL is off on purpose; study a native 3D globe outside the web view.
973. **The spatial brain.** Exists, improve: brain-space exists; experiment with depth and focus.
974. **Voice commands.** Local voice commands for the palette.
975. **More gestures.** Exists, improve: `gestures.js` exists; add pinch and swipe navigation in apps.
976. **An ambient display mode.** A quiet clock and status when the laptop sits open and idle on a desk.
977. **Generative wallpaper from state.** A wallpaper that slowly reflects the week's security state, made locally.
978. **A widgets layer.** A Super-key layer of widgets over the desktop.
979. **Window grouping.** Stage Manager-style groups of windows.
980. **A scrolling workspace.** An infinite horizontal strip of windows as an option.
981. **Tiling first.** A tiling-first layout as COSMIC offers. ([COSMIC](https://system76.com/cosmic))
982. **A Plasma 6 study.** Compare KDE Plasma 6's settings depth and widgets with what Purser builds on GNOME. ([KDE 6](https://kde.org/announcements/megarelease/6/), [Plasma 6.5](https://kde.org/announcements/plasma/6/6.5.0/))
983. **A COSMIC study.** Compare COSMIC's Rust shell and settings with GNOME for Purser's needs. ([System76 blog](https://blog.system76.com/))
984. **Signed theme packs.** Alternative looks shipped and signed with the image.
985. **A status pill.** A Dynamic Island-like pill in the top bar for live activities (a call, a timer, a staged update).

### Research

986. **Disposable VMs for attachments.** Open untrusted attachments in a throwaway VM, as Qubes does. ([Qubes: disposables](https://www.qubes-os.org/doc/how-to-use-disposables/), [Qubes](https://www.qubes-os.org/intro/))
987. **A Tor workstation for research.** A Whonix-style isolated browser for research, never for money. ([Whonix](https://www.whonix.org/))
988. **A Kicksecure review.** Compare Purser's hardening with Kicksecure's. ([Kicksecure](https://www.kicksecure.com/))
989. **Declarative configuration.** Study NixOS's declarative model for Purser's settings. ([NixOS](https://nixos.org/))
990. **Vanilla OS's approach.** Compare Vanilla OS's image-based design and app model. ([Vanilla OS](https://vanillaos.org/))
991. **elementary OS's design.** Learn from elementary OS's consistent design and curated app store. ([elementary OS](https://elementary.io/))
992. **A reset like Powerwash.** A one-press return to a clean signed image while keeping sealed data. ([Chromebook Powerwash](https://support.google.com/chromebook/answer/183084))
993. **Memory tagging, when hardware has it.** Follow GrapheneOS's use of memory tagging for when desktop hardware supports it. ([GrapheneOS features](https://grapheneos.org/features))
994. **Landlock for Purser's services.** Self-sandboxing with Landlock in purser-desk and the broker. ([Landlock](https://landlock.io/), [kernel docs](https://docs.kernel.org/userspace-api/landlock.html))
995. **Post-quantum everywhere, reviewed.** Review every channel against NIST's finalised standards. ([NIST PQC](https://www.nist.gov/news-events/news/2024/08/nist-releases-first-3-finalized-post-quantum-encryption-standards))
996. **A formal model of the approval flow.** Model the desktop's role in approval to check it can never sign.
997. **A red-team exercise.** An outside test of the workstation, with findings published in the repository.
998. **A usability session with the owner.** Watch the owner use the desktop for an hour and turn what hurts into points here.
999. **An honest comparison page.** Purser OS beside macOS and Windows 11 security features, saying where each is stronger. ([Apple: FileVault](https://support.apple.com/guide/security/volume-encryption-with-filevault-sec4c6dc1b6e/web), [Smart App Control](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003))
1000. **A disclosure policy for the image.** A security contact and a disclosure process for problems found in Purser OS.

## Sources

Read for this roadmap (December 2026). Purser's own pages: [README](README.md), [IDEAS.md](IDEAS.md), [the design](../../docs/security/purser-os-workstation.md), [INSTALL.md, part W](../INSTALL.md#part-w-purser-os-workstation).

- GNOME: [GNOME 49](https://release.gnome.org/49/), [GNOME 50](https://release.gnome.org/50/), [GNOME 51](https://release.gnome.org/51/), [GNOME HIG](https://developer.gnome.org/hig/), [libadwaita](https://gnome.pages.gitlab.gnome.org/libadwaita/), [GJS extensions guide](https://gjs.guide/extensions/), [GNOME apps](https://apps.gnome.org/), [Bazaar](https://apps.gnome.org/Bazaar/), [Resources](https://apps.gnome.org/Resources/), [Orca](https://wiki.gnome.org/Projects/Orca), [Blur my Shell](https://extensions.gnome.org/extension/3193/blur-my-shell/)
- Fedora and bootc: [Fedora Atomic Desktops](https://fedoraproject.org/atomic-desktops/), [Fedora bootc docs](https://docs.fedoraproject.org/en-US/bootc/), [bootc](https://bootc-dev.github.io/bootc/), [Node.js alternatives in Fedora](https://fedoraproject.org/wiki/Changes/NodejsAlternativesSystem), [nodejs24-bin](https://packages.fedoraproject.org/pkgs/nodejs24/nodejs24-bin), [osbuild: bootc](https://osbuild.org/docs/bootc/), [composefs](https://github.com/composefs/composefs)
- Universal Blue family: [Universal Blue](https://universal-blue.org/), [Bluefin](https://docs.projectbluefin.io/), [Bluefin administration](https://docs.projectbluefin.io/administration/), [Aurora](https://docs.getaurora.dev/), [Bazzite](https://docs.bazzite.gg/), [BlueBuild](https://blue-build.org/), [just](https://just.systems/man/en/), [secureblue](https://secureblue.dev/features)
- Other systems: [Apple: Liquid Glass](https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/), [Apple: Lockdown Mode](https://support.apple.com/en-us/105120), [Apple: FileVault](https://support.apple.com/guide/security/volume-encryption-with-filevault-sec4c6dc1b6e/web), [Apple: Touch ID](https://support.apple.com/guide/security/touch-id-and-face-id-security-sec067eb0c9e/web), [Apple: Gatekeeper](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web), [Windows Hello ESS](https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/windows-hello-enhanced-sign-in-security), [Smart App Control](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003), [Pluton](https://learn.microsoft.com/en-us/windows/security/hardware-security/pluton/microsoft-pluton-security-processor), [BitLocker](https://learn.microsoft.com/en-us/windows/security/operating-system-security/data-protection/bitlocker/), [SmartScreen](https://learn.microsoft.com/en-us/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/), [ChromeOS verified boot](https://www.chromium.org/chromium-os/chromiumos-design-docs/verified-boot/), [Chromebook Powerwash](https://support.google.com/chromebook/answer/183084), [GrapheneOS](https://grapheneos.org/features), [Qubes OS](https://www.qubes-os.org/intro/), [Tails](https://tails.net/about/), [Kicksecure](https://www.kicksecure.com/), [Whonix](https://www.whonix.org/), [Vanilla OS](https://vanillaos.org/), [elementary OS](https://elementary.io/), [COSMIC](https://system76.com/cosmic), [KDE Plasma 6](https://kde.org/announcements/megarelease/6/), [NixOS](https://nixos.org/), [Heads](https://osresearch.net/)
- Design references: [Airwallex](https://www.airwallex.com/), [Stripe: accessible colour systems](https://stripe.com/blog/accessible-color-systems), [Linear: how we redesigned the Linear UI](https://linear.app/now/how-we-redesigned-the-linear-ui), [Arc](https://arc.net/), [Raycast](https://www.raycast.com/), [Apple HIG: motion](https://developer.apple.com/design/human-interface-guidelines/motion), [Apple HIG: materials](https://developer.apple.com/design/human-interface-guidelines/materials), [Material motion](https://m3.material.io/styles/motion/overview), [WCAG 2.2](https://www.w3.org/WAI/WCAG22/quickref/), [Inter](https://github.com/rsms/inter)
- The hardware: [Arch wiki: X1 Carbon Gen 12](https://wiki.archlinux.org/title/Lenovo_ThinkPad_X1_Carbon_(Gen_12)), [Lenovo PSREF](https://psref.lenovo.com/Product/ThinkPad/ThinkPad_X1_Carbon_Gen_12), [thinkpad-acpi](https://docs.kernel.org/admin-guide/laptops/thinkpad-acpi.html), [xe driver](https://docs.kernel.org/gpu/xe/index.html), [fwupd](https://fwupd.org/), [LVFS](https://lvfs.readthedocs.io/), [Arch wiki: dual boot](https://wiki.archlinux.org/title/Dual_boot_with_Windows), [Arch wiki: Plymouth](https://wiki.archlinux.org/title/Plymouth)
- Identity and boot: [fprint](https://fprint.freedesktop.org/), [Howdy](https://github.com/boltgolt/howdy), [Arch wiki: Howdy](https://wiki.archlinux.org/title/Howdy), [pam-u2f](https://developers.yubico.com/pam-u2f/), [FIDO passkeys](https://fidoalliance.org/passkeys/), [systemd-cryptenroll](https://www.freedesktop.org/software/systemd/man/latest/systemd-cryptenroll.html), [systemd-pcrlock](https://www.freedesktop.org/software/systemd/man/latest/systemd-pcrlock.html), [systemd-measure](https://www.freedesktop.org/software/systemd/man/latest/systemd-measure.html), [UKI](https://uapi-group.org/specifications/specs/unified_kernel_image/), [Boot Loader Specification](https://uapi-group.org/specifications/specs/boot_loader_specification/), [tpm2-totp](https://github.com/tpm2-software/tpm2-totp), [efibootmgr](https://github.com/rhboot/efibootmgr), [Plymouth](https://gitlab.freedesktop.org/plymouth/plymouth)
- Security tools: [USBGuard](https://usbguard.github.io/), [sigstore](https://docs.sigstore.dev/), [Firecracker](https://firecracker-microvm.github.io/), [hardened_malloc](https://github.com/GrapheneOS/hardened_malloc), [Landlock](https://landlock.io/), [run0](https://www.freedesktop.org/software/systemd/man/latest/run0.html), [chrony](https://chrony-project.org/), [Rosenpass](https://rosenpass.eu/), [OpenSSH post-quantum](https://openssh.com/pq.html), [NIST PQC](https://www.nist.gov/news-events/news/2024/08/nist-releases-first-3-finalized-post-quantum-encryption-standards), [OpenSCAP](https://www.open-scap.org/), [osquery](https://osquery.io/), [Flight Control](https://github.com/flightctl/flightctl)
- Local AI: [llama.cpp](https://github.com/ggml-org/llama.cpp), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [Piper](https://github.com/rhasspy/piper), [Intel NPU driver](https://github.com/intel/linux-npu-driver)
