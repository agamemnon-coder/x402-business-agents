// Purser OS: the Security Center (appliance/hardening/; docs/security/purser-os-hardening.md). Registers one screen
// with app.js (window.PurserExtraScreens) and draws it with app.js's own helpers, so it lives under the same CSP and
// Trusted Types rules: createElement and textContent only, nothing from elsewhere. Every value shown comes from
// purser-settingsd's "hardening" and "firmware" reads; every button is a settingsd action. Turning a control ON is one
// click; turning it off (and the duress PIN, firmware) asks for the operator's PIN and security key (settingsd decides).
/* global window */
"use strict";
(function () {
  var words = {
    en: {
      events: "What the guard found", eventsD: "The last findings on this computer. They are kept in a log that the security chip seals after every new line.", noEvents: "Nothing yet.",
      logSealed: "The log is whole, up to event", logUnsealed: "The newest events are not sealed yet. The next minute tries again.", logSilent: "The security chip did not answer. Whether the log is whole is not known.", logNone: "No log yet.",
      logChanged: "The log was changed or taken away. Do not trust what it says from before that moment.", logWas: "The log was found changed on",
      e_usb: "A new USB device was blocked", e_pin: "Wrong PINs, one after the other", e_journal: "A log was changed or damaged", e_selftest: "A protection failed its own test", e_firewall: "Many connections were blocked", e_link: "The line to the notary dropped", e_defense: "The defence research found a weakness", e_honey: "Somebody opened a bait file", e_recovery: "The recovery record does not match the chip", e_version: "An older, unsafe version is running", e_drift: "A system setting was changed outside Settings", e_radio: "A radio went on by itself", e_lockdown: "Something got around Lockdown Mode", e_program: "An unknown program was stopped", e_off: "A protection was turned off", e_other: "A finding",
      a_alert: "Told you", a_lock: "Locked the screen", a_usb: "Refused new USB devices", a_linkoff: "Closed the line to the notary", a_radios: "Turned the radios off",
      security: "Security Center", secLede: "Hardening from Qubes, GrapheneOS, secureblue, Apple's Lockdown Mode, Heads, Keylime and TUF. Turning a protection on is one click; turning it off needs the operator's PIN and security key.",
      lockdown: "Lockdown Mode", lockdownD: "No JIT in the browser, no previews (every document opens in a DisposableVM), no new USB device, no optional way out, optional services stopped.",
      lockOn: "Turn on Lockdown Mode", lockOff: "Turn off (PIN + key)", isOn: "On", isOff: "Off",
      bootCode: "Boot code (anti-evil-maid)", bootCodeD: "Before the disk PIN, the splash shows a 6-digit code from a TPM secret bound to the firmware's measurements. Same code as your app: the firmware and Secure Boot are as you left them. No code or another code: do not type the PIN.",
      enrolled: "Enrolled", notEnrolled: "Not enrolled: run0 purser-totp-enrol on tty2",
      autoReboot: "Reboot after time locked", autoRebootD: "Clears every key from memory after this long with nobody signed in (GrapheneOS's auto reboot).", hours: "h", offWord: "Off",
      duress: "Duress PIN", duressD: "Typed at the disk prompt or the login, it destroys the sealed keys (or, if you choose, the whole disk) and then fails like a wrong PIN. Off by default: read the trade-offs first.",
      duressSet: "Set a duress PIN", duressClear: "Remove", duressPin: "Duress PIN (8-32 digits, not your settings PIN)", scopeVault: "Sealed keys only", scopeDisk: "The whole disk",
      apps: "App permissions", appsD: "Each app's network, sockets, devices, folders and portals, in the manner of Flatseal. No app has network until you allow it (Flatpak --unshare=network, and the kernel rejects its sockets). Revoking is one click; granting needs the PIN and key.", noApps: "No apps installed.", allow: "Allow", deny: "Deny",
      files: "Untrusted files", filesD: "Invoices, PDFs, attachments and downloads open only in a throwaway microVM with no network, no vault, no keys and no home folder; what comes out is pictures and plain text, rebuilt into a clean PDF.", waiting: "Waiting in the inbox", openSafely: "Open safely",
      firmware: "Firmware", firmwareD: "From fwupd's host security report, offline. Firmware installs come as signed cabinet files on a stick.", hsi: "Host Security ID", install: "Install (PIN + key)", noCabs: "No cabinet file on the firmware stick.",
      freshness2: "Update freshness", panic: "Panic lock (Ctrl+Alt+Shift+L)", travel: "Start travel mode", travelEnd: "End travel mode (PIN + key)", travelD: "Lockdown on, a reboot within 6 hours, then the panic lock. Ending it needs the PIN and the key.", attest: "Attestation to N1", attestNow: "Attest now", backup: "Encrypted backup", backupNow: "Back up now", npu: "Local triage model", kernel: "Kernel and memory",
      malloc: "hardened_malloc preloaded", cpuFlow: "CPU control-flow protection (CET, PAC/BTI)", cpuVuln: "CPU vulnerabilities unmitigated", never: "Never", none2: "None", device: "NPU device", model: "Model pinned",
      k_shared: "Shared", k_sockets: "Socket", k_devices: "Device", k_filesystems: "Files", k_talk: "Talks to", overridden: "Changed here (override)",
    },
    nl: {
      events: "Wat de bewaking vond", eventsD: "De laatste vondsten op deze computer. Ze staan in een logboek dat de beveiligingschip na elke nieuwe regel verzegelt.", noEvents: "Nog niets.",
      logSealed: "Het logboek is heel, tot en met regel", logUnsealed: "De nieuwste regels zijn nog niet verzegeld. De volgende minuut probeert het opnieuw.", logSilent: "De beveiligingschip gaf geen antwoord. Of het logboek heel is, is niet bekend.", logNone: "Nog geen logboek.",
      logChanged: "Het logboek is veranderd of weggehaald. Vertrouw niet wat het over de tijd daarvoor zegt.", logWas: "Het logboek bleek veranderd op",
      e_usb: "Een nieuw USB-apparaat is geblokkeerd", e_pin: "Meerdere verkeerde pincodes achter elkaar", e_journal: "Een logboek is veranderd of beschadigd", e_selftest: "Een bescherming zakte voor haar eigen test", e_firewall: "Veel verbindingen zijn geblokkeerd", e_link: "De lijn naar de notaris viel weg", e_defense: "Het verdedigingsonderzoek vond een zwakke plek", e_honey: "Iemand opende een lokbestand", e_recovery: "Het herstelboek klopt niet met de chip", e_version: "Er draait een oudere, onveilige versie", e_drift: "Een systeeminstelling is buiten Instellingen om veranderd", e_radio: "Een radio ging vanzelf aan", e_lockdown: "Iets kwam langs de Lockdown-modus", e_program: "Een onbekend programma is tegengehouden", e_off: "Een bescherming is uitgezet", e_other: "Een vondst",
      a_alert: "Gemeld", a_lock: "Scherm vergrendeld", a_usb: "Nieuwe USB-apparaten geweigerd", a_linkoff: "Lijn naar de notaris gesloten", a_radios: "Radio's uitgezet",
      security: "Beveiligingscentrum", secLede: "Verharding uit Qubes, GrapheneOS, secureblue, Apples Lockdown-modus, Heads, Keylime en TUF. Een bescherming aanzetten is één klik; uitzetten vraagt de pincode en beveiligingssleutel van de operator.",
      lockdown: "Lockdown-modus", lockdownD: "Geen JIT in de browser, geen voorbeelden (elk document opent in een wegwerp-VM), geen nieuw USB-apparaat, geen optionele uitweg, optionele diensten gestopt.",
      lockOn: "Lockdown-modus aanzetten", lockOff: "Uitzetten (pincode + sleutel)", isOn: "Aan", isOff: "Uit",
      bootCode: "Opstartcode (anti-evil-maid)", bootCodeD: "Vóór de schijfpincode toont het opstartscherm een code van 6 cijfers uit een TPM-geheim dat aan de metingen van de firmware vastzit. Dezelfde code als in uw app: firmware en Secure Boot zijn zoals u ze achterliet. Geen of een andere code: typ de pincode niet.",
      enrolled: "Ingesteld", notEnrolled: "Niet ingesteld: run0 purser-totp-enrol op tty2",
      autoReboot: "Herstart na tijd vergrendeld", autoRebootD: "Wist alle sleutels uit het geheugen na zo lang zonder aangemelde persoon (de automatische herstart van GrapheneOS).", hours: "u", offWord: "Uit",
      duress: "Dwangpincode", duressD: "Getypt bij de schijfvraag of de aanmelding vernietigt hij de verzegelde sleutels (of, als u dat kiest, de hele schijf) en mislukt dan als een verkeerde pincode. Standaard uit: lees eerst de afwegingen.",
      duressSet: "Dwangpincode instellen", duressClear: "Verwijderen", duressPin: "Dwangpincode (8-32 cijfers, niet uw instellingenpincode)", scopeVault: "Alleen verzegelde sleutels", scopeDisk: "De hele schijf",
      apps: "App-rechten", appsD: "Netwerk, sockets, apparaten, mappen en portalen van elke app, zoals Flatseal. Geen app heeft netwerk tot u het toestaat (Flatpak --unshare=network, en de kernel weigert zijn sockets). Intrekken is één klik; toekennen vraagt pincode en sleutel.", noApps: "Geen apps geïnstalleerd.", allow: "Toestaan", deny: "Weigeren",
      files: "Onvertrouwde bestanden", filesD: "Facturen, pdf's, bijlagen en downloads openen alleen in een wegwerp-microVM zonder netwerk, kluis, sleutels of thuismap; eruit komen alleen beelden en platte tekst, herbouwd tot een schone pdf.", waiting: "Wachtend in de inbox", openSafely: "Veilig openen",
      firmware: "Firmware", firmwareD: "Uit het beveiligingsrapport van fwupd, offline. Firmware komt als ondertekende cabinet-bestanden op een stick.", hsi: "Host Security ID", install: "Installeren (pincode + sleutel)", noCabs: "Geen cabinet-bestand op de firmwarestick.",
      freshness2: "Versheid van updates", panic: "Paniekvergrendeling (Ctrl+Alt+Shift+L)", travel: "Reismodus starten", travelEnd: "Reismodus beëindigen (pincode + sleutel)", travelD: "Lockdown aan, binnen 6 uur herstarten, dan de paniekvergrendeling. Beëindigen vraagt de pincode en de sleutel.", attest: "Attestatie aan N1", attestNow: "Nu attesteren", backup: "Versleutelde back-up", backupNow: "Nu back-uppen", npu: "Lokaal triagemodel", kernel: "Kernel en geheugen",
      malloc: "hardened_malloc vooraf geladen", cpuFlow: "CPU-bescherming van de programmaloop (CET, PAC/BTI)", cpuVuln: "CPU-kwetsbaarheden zonder mitigatie", never: "Nooit", none2: "Geen", device: "NPU-apparaat", model: "Model vastgepind",
      k_shared: "Gedeeld", k_sockets: "Socket", k_devices: "Apparaat", k_filesystems: "Bestanden", k_talk: "Praat met", overridden: "Hier gewijzigd (override)",
    },
  };
  var HOURS = [6, 8, 12, 18, 24, 36, 48, 72, 0];

  // The guard's kinds and actions in words. A kind this page does not know is "a finding", with its own text under it.
  var KIND = { "usb-burst": "e_usb", "pin-burst": "e_pin", "journal-integrity": "e_journal", "selftest-regression": "e_selftest", "firewall-spike": "e_firewall", "link-drop": "e_link", "defense-finding": "e_defense", "honeyfile-read": "e_honey", "recovery-record": "e_recovery", "security-version": "e_version", "config-drift": "e_drift", "radio-unblocked": "e_radio", "lockdown-breach": "e_lockdown", "program-refused": "e_program", "protection-off": "e_off" };
  var DID = { alert: "a_alert", lock_screen: "a_lock", block_usb: "a_usb", drop_link: "a_linkoff", block_radios: "a_radios" };
  var own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null; };

  /** The guard's log: what was found last, and whether the log itself can be trusted. Names in it are text, never markup. */
  function eventsBody(api, ev) {
    var h = api.h, t = api.t, st = ev && ev.status, last = (ev && ev.last) || [];
    var when = function (at) { return String(at || "").replace("T", " ").slice(0, 16); };
    var said = !st ? ["unknown", t("logNone")] : st.state === "sealed" ? ["ok", t("logSealed") + " " + st.up_to] : st.state === "not_sealed" ? ["warn", t("logUnsealed")] : st.state === "tpm_silent" ? ["warn", t("logSilent")] : ["bad", t("logChanged")];
    return h("div", null, h("div", { class: "actions-row" }, h("span", { class: "pill " + said[0], text: said[1] })),
      st && st.changed_at ? h("p", { class: "note warn", text: t("logWas") + " " + when(st.changed_at) + ". " + t("logChanged") }) : null,
      last.length ? h("div", { class: "list" }, last.map(function (e) {
        var name = e.type === "action" ? own(DID, e.kind) : own(KIND, e.kind);
        return h("div", { class: "item" }, h("div", null, h("b", { text: t(name || "e_other") }), h("div", { class: "small", text: e.text }), h("div", { class: "small", text: when(e.at) })));
      })) : h("p", { class: "small", text: t("noEvents") }));
  }

  function view(api, res) {
    var h = api.h, t = api.t, d = res[0] || {}, fw = res[1] || {};
    var s = d.settings || { lockdown: false, auto_reboot_hours: 18, duress: { enabled: false, scope: "vault" }, apps: { network: {} } };
    function card(title, lede, body) { return h("section", { class: "card", style: "margin-top:18px" }, h("h2", { text: title }), lede ? h("p", { class: "muted small", text: lede }) : null, body); }
    function set(key, value, what) { api.act({ action: "hardening.set", key: key, value: value }, what); }

    var lock = card(t("lockdown"), t("lockdownD"), h("div", { class: "actions-row" },
      h("span", { class: "pill " + (s.lockdown ? "ok" : "unknown"), text: s.lockdown ? t("isOn") : t("isOff") }),
      s.lockdown ? h("button", { class: "btn", on: { click: function () { set("lockdown", false, t("lockdown") + ": " + t("isOff")); } } }, api.icon("fp"), t("lockOff"))
        : h("button", { class: "btn primary", on: { click: function () { set("lockdown", true, t("lockdown")); } } }, t("lockOn"))));

    var seen = card(t("events"), t("eventsD"), eventsBody(api, d.events));

    var totp = d.totp || {};
    var boot = card(t("bootCode"), t("bootCodeD"), h("span", { class: "pill " + (totp.enrolled ? "ok" : "warn"), text: totp.enrolled ? t("enrolled") : t("notEnrolled") }));

    var reboot = card(t("autoReboot"), t("autoRebootD"), h("div", { class: "seg" }, HOURS.map(function (n) {
      return h("button", { class: "btn sm" + (n === s.auto_reboot_hours ? " primary" : ""), "aria-pressed": String(n === s.auto_reboot_hours), on: { click: function () { set("auto_reboot_hours", n, t("autoReboot") + ": " + (n ? n + " " + t("hours") : t("offWord"))); } } }, n ? n + " " + t("hours") : t("offWord"));
    })));

    var pin = h("input", { type: "password", inputmode: "numeric", autocomplete: "off", "aria-label": t("duressPin"), placeholder: t("duressPin") });
    var scope = "vault";
    var scopes = h("div", { class: "seg" }, [["vault", t("scopeVault")], ["disk", t("scopeDisk")]].map(function (o) {
      return h("button", { class: "btn sm", on: { click: function (ev) { scope = o[0]; Array.prototype.forEach.call(scopes.children, function (b) { b.classList.remove("primary"); }); ev.currentTarget.classList.add("primary"); } } }, o[1]);
    }));
    var duress = card(t("duress"), t("duressD"), s.duress.enabled
      ? h("div", { class: "actions-row" }, h("span", { class: "pill warn", text: t("isOn") + " · " + (s.duress.scope === "disk" ? t("scopeDisk") : t("scopeVault")) }),
        h("button", { class: "btn", on: { click: function () { api.act({ action: "duress.clear" }, t("duress") + ": " + t("duressClear")); } } }, api.icon("fp"), t("duressClear")))
      : h("div", null, pin, scopes, h("div", { class: "actions-row" }, h("button", { class: "btn", on: { click: function () {
        var v = pin.value; pin.value = "";
        if (!/^[0-9]{8,32}$/.test(v)) return;
        api.act({ action: "duress.set", duress_pin: v, scope: scope }, t("duressSet"));
      } } }, api.icon("fp"), t("duressSet")))));

    // The app permissions manager (Flatseal-style): the network, then each permission the app asks for, as it is now.
    function permRow(a, r) {
      var on = r.value !== "off" && r.value !== "none";
      var controls = r.kind === "filesystems"
        ? ["none", "ro", "rw"].map(function (v) { return h("button", { class: "btn sm" + (r.value === v ? " primary" : ""), on: { click: function () { set("apps.perm", { app: a.app, kind: "filesystems", name: r.name, value: v }, a.app + ": " + r.name + " " + v); } } }, v); })
        : r.kind === "talk"
          ? [h("button", { class: "btn sm", on: { click: function () { set("apps.perm", { app: a.app, kind: "talk", name: r.name, value: on ? "none" : "talk" }, a.app + ": " + r.name); } } }, on ? t("deny") : t("allow"))]
          : [h("button", { class: "btn sm", on: { click: function () { set("apps.perm", { app: a.app, kind: r.kind, name: r.name, value: !on }, a.app + ": " + r.name); } } }, on ? t("deny") : t("allow"))];
      return h("div", { class: "check " + (on ? "ok" : "bad") }, h("span", { class: "verdict " + (on ? "accept" : "drop"), text: r.value }),
        h("div", null, h("b", { text: t("k_" + r.kind) + ": " + r.name }), r.overridden ? h("div", { class: "small muted", text: t("overridden") }) : null), controls);
    }
    var apps = card(t("apps"), t("appsD"), (d.apps || []).length ? h("div", null, d.apps.map(function (a) {
      return h("details", { class: "card", style: "margin-top:8px" }, h("summary", null, h("b", { text: a.app }), " · " + t("k_shared") + " network: " + (a.network ? t("allow") : t("deny"))),
        h("div", { class: "checks" },
          h("div", { class: "check " + (a.network ? "ok" : "bad") }, h("span", { class: "verdict " + (a.network ? "accept" : "drop"), text: a.network ? "on" : "off" }), h("div", null, h("b", { text: t("k_shared") + ": network" })),
            h("button", { class: "btn sm", on: { click: function () { set("apps.network", { app: a.app, allow: !a.network }, a.app + ": network " + (a.network ? t("deny") : t("allow"))); } } }, a.network ? t("deny") : t("allow"))),
          (a.perms || []).filter(function (r) { return !(r.kind === "shared" && r.name === "network"); }).map(function (r) { return permRow(a, r); })));
    })) : h("p", { class: "faint small", text: t("noApps") }));

    var inbox = (d.dispvm || {}).files || [];
    var files = card(t("files"), t("filesD"), h("div", null, api.kvs([[t("waiting"), String(inbox.length)]]),
      inbox.length ? h("div", { class: "actions-row" }, inbox.map(function (f) { return h("button", { class: "btn", on: { click: function () { api.act({ action: "dispvm.convert", file: f }, t("openSafely") + ": " + f); } } }, t("openSafely") + ": " + f); })) : null));

    var fwRows = (fw.rows || []).map(function (r) { return [r.label, r.value, r.state === "ok" ? "ok" : r.state === "unknown" ? "" : "bad"]; });
    var firmware = card(t("firmware"), t("firmwareD"), h("div", null, api.kvs([[t("hsi"), fw.hsi || "—"]].concat(fwRows)),
      (fw.cabs || []).length ? h("div", { class: "actions-row" }, fw.cabs.map(function (c) { return h("button", { class: "btn", on: { click: function () { api.act({ action: "firmware.install", file: c }, t("install") + ": " + c); } } }, api.icon("fp"), c); }))
        : h("p", { class: "faint small", text: t("noCabs") })));

    var fr = d.freshness, at = d.attestation, bk = d.backup, npu = d.npu || {};
    var machine = h("div", { class: "three", style: "margin-top:18px" },
      api.tile("fresh", t("freshness2"), fr ? (fr.ok ? "v" + fr.version + " · " + fr.days_left + " d" : fr.code) : "—", fr ? (fr.ok ? String(fr.expires).slice(0, 10) : fr.reason) : "", fr ? (fr.ok ? "ok" : "bad") : "unknown"),
      api.tile("attest", t("attest"), at ? (at.ok ? "OK" : at.code) : t("never"), at ? String(at.at || "").slice(0, 16) : "", at ? (at.ok ? "ok" : "bad") : "unknown"),
      api.tile("backup", t("backup"), bk ? (bk.ok ? "OK" : "FAILED") : t("never"), bk ? String(bk.at || "").slice(0, 16) : "", bk ? (bk.ok ? "ok" : "bad") : "unknown"));
    var actions = h("div", { class: "actions-row", style: "margin-top:12px" },
      // X-591-054: stops every agent, drops the link to N1, locks the screen. Only takes away: no PIN.
      h("button", { class: "btn danger", on: { click: function () { api.act({ action: "panic.lock" }, t("panic")); } } }, t("panic")),
      h("button", { class: "btn", title: t("travelD"), on: { click: function () { api.act({ action: "travel.start" }, t("travel")); } } }, t("travel")),
      h("button", { class: "btn", on: { click: function () { api.act({ action: "travel.end" }, t("travelEnd")); } } }, api.icon("fp"), t("travelEnd")),
      h("button", { class: "btn", on: { click: function () { api.act({ action: "attest.now" }, t("attestNow")); } } }, t("attestNow")),
      h("button", { class: "btn", on: { click: function () { api.act({ action: "backup.run" }, t("backupNow")); } } }, t("backupNow")));
    var kernel = card(t("kernel"), null, api.kvs([[t("malloc"), (d.malloc || {}).hardened ? t("isOn") : t("isOff"), (d.malloc || {}).hardened ? "ok" : "bad"]]
      .concat((d.kernel || []).map(function (k) { return [k.arg, k.on ? t("isOn") : t("isOff"), k.on ? "ok" : "bad"]; }))
      .concat([[t("cpuFlow"), (d.cpu || {}).control_flow === "protected" ? t("isOn") : t("isOff"), (d.cpu || {}).control_flow === "protected" ? "ok" : "bad"],
        [t("cpuVuln"), ((d.cpu || {}).vulnerable || []).length ? (d.cpu.vulnerable).join(", ") : t("none2"), ((d.cpu || {}).vulnerable || []).length ? "bad" : "ok"]])
      .concat([[t("npu") + " · " + t("device"), npu.device ? t("isOn") : t("none2")], [t("npu") + " · " + t("model"), npu.model ? npu.model.slice(0, 16) + "…" : t("none2")]])));

    return h("div", null, h("h1", { class: "h1", text: t("security") }), h("p", { class: "lede", text: t("secLede") }),
      lock, seen, boot, h("div", { class: "two" }, reboot, duress), apps, files, firmware, machine, actions, kernel);
  }

  // The panic key from any screen (X-591-054): Ctrl+Alt+Shift+L asks settingsd for the panic lock, nothing else.
  function init(api) {
    window.addEventListener("keydown", function (e) {
      if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === "L" || e.key === "l")) { e.preventDefault(); api.act({ action: "panic.lock" }, api.t("panic")); }
    });
  }

  window.PurserExtraScreens = (window.PurserExtraScreens || []).concat([{ id: "security", group: "gSecurity", need: ["hardening", "firmware"], words: words, view: view, init: init }]);
})();
