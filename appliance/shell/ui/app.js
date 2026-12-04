// Purser OS shell: the home screen and Settings, in Dutch and English. No framework, nothing from elsewhere; the DOM is
// built with createElement and textContent only (the page's CSP requires Trusted Types and allows none, so no string
// ever becomes HTML). Everything shown comes from purser-settingsd through /api/read/<what>: status words are shown as
// the device says them, and a tile or a globe node is green only when that live answer says so.
/* global document, window, location, fetch, localStorage, setTimeout, setInterval */
"use strict";
(function () {
  // ---------------------------------------------------------------------------------------------------------------
  // Words
  var T = {
    en: {
      home: "Home", approvals: "Approvals", notary: "Notary N2", updates: "Updates", keys: "Keys", activity: "Activity", settings: "Settings",
      testMoney: "Test money only", sample: "Sample data", integrityOk: "Boot integrity verified", integrityBad: "Boot integrity NOT verified", integrityUnknown: "Boot integrity: checking",
      trustNet: "Trust network", liveFrom: "Live from purser-status", up: "Up", down: "Down", unknown: "Not checked here",
      thisMachine: "This ThinkPad: Purser OS and notary N2 (Netherlands)", cloud: "Purser Cloud", rekor: "Sigstore Rekor", ots: "OpenTimestamps",
      cloudUp: "Reached through the egress proxy", cloudUnknown: "No connection in the last 15 minutes", logsNote: "Checked by Purser Cloud, not from this machine",
      secureBoot: "Secure Boot", pcr: "PCR 11 policy", tpm: "TPM", n2key: "N2 key", link: "Link to N1", update: "Update", sentinel: "Sentinel", lockdown: "Kernel",
      on: "On", off: "Off", setup: "Setup mode", signed: "Signed", notSigned: "Not signed", discrete: "Discrete chip", firmware: "Firmware TPM", sealed: "Sealed", notMade: "Not made yet", plain: "PLAIN TEXT",
      verified: "verified", notVerified: "NOT verified", notCheckedUsb: "not checked: USB only",
      unreadable: "Unreadable", authenticated: "Authenticated", v_ok: "holds", v_warn: "needs attention", v_bad: "FAILS", v_unknown: "not checked", v_info: "information",
      defencesD: "Each from purser-status; the exact words, and what to do about a failure: Settings, Security self-test.", blessed: "Blessed", trial: "On trial", notReachable: "Not reachable", score: "score",
      confidentiality: "Confidentiality", hardened: "Hardened", defences: "Defences",
      appTitle: "Approvals", appLede: "Payments above the CFO's limit are approved in Purser Cloud with the CFO's passkey over the exact terms; this machine's PQ key host co-signs. The kiosk reaches that one host only.",
      openCloud: "Open Purser Cloud", noHost: "No Purser Cloud host is set (Settings, Network).", egressNote: "The kiosk's only way out is purser-egress: CONNECT to this host on 443, nothing else. Close the window (Ctrl+W) to come back here.",
      notaryLede: "Notary N2 co-signs approvals with its sealed Ed25519 + ML-DSA-65 key. It listens nowhere: it dials out to N1.", service: "Service", keyFp: "Public key", recent: "Recent co-signatures (read-only, from its log)",
      when: "When", company: "Company", request: "Request", terms: "Terms SHA-256", none: "None yet",
      updLede: "A/B slots: the new version boots on trial and falls back by itself. Installing always needs the operator.", current: "Current", previous: "Previous", floor: "Version floor", channel: "Channel",
      lastCheck: "Last check", available: "Available", verification: "Verification", checkNow: "Check now", installNote: "Install as operator on tty2: run0 purser-update <release directory>.",
      slh: "SLH-DSA-SHA2-192s over SHA256SUMS", hss: "HSS/LMS", hssNote: "Checked at install from a stick (install.sh); not on the device: Fedora 45's OpenSSL has no LMS.",
      keysLede: "The PQ key host holds the approver's ML-DSA-65 passkey, sealed by the TPM to a PIN. Security keys unlock the disk, confirm settings and lock the screen when pulled.",
      keyHost: "PQ key host", runs: "Runs", configured: "Configured", rp: "Relying party", operatorKey: "Operator's key (Settings)", enrolledKeys: "Enrolled USB devices", slots: "Security keys",
      present: "Present", notPresent: "Not present", yes: "Yes", no: "No",
      actLede: "The security log: Purser's units, USBGuard, the firewall and the clock, from the journal. Read-only.", sealedJournal: "Journal sealed (Forward Secure Sealing)", notSealed: "Journal NOT sealed",
      unit: "Unit", message: "Message",
      sLock: "Screen lock", sUsb: "USB", sRadios: "Radios", sNetwork: "Network", sTime: "Time", sUpdates: "Updates", sPrivacy: "Privacy", sRecovery: "Recovery", sDanger: "Danger zone",
      setLede: "Every setting writes real system configuration. Stricter is one click; looser needs the operator's PIN and a touch of the security key, and is logged.",
      ruleTight: "Stricter: one click", ruleLoose: "Looser: PIN + security key",
      idle: "Lock after inactivity", idleD: "The kiosk closes (Chromium's IdleTimeout) and text sessions end (logind); the login screen returns.", min: "min",
      lid: "When the lid closes", lidD: "Suspend ends the kiosk session first and wakes to the login; power off also takes the disk key out of memory (stricter). From the next boot.", suspend: "Lock and suspend", poweroff: "Power off",
      keyRemoval: "Lock when the security key is removed", keyRemovalD: "Pulling a FIDO security key ends the approver's session at once (udev).",
      blocked: "Blocked devices", blockedD: "New USB devices are blocked (USBGuard). Allow one once for an update (it is blocked again when unplugged), or enrol a security key or keyboard by its exact id and serial.",
      allowOnce: "Allow once", enrol: "Enrol", remove: "Remove", enrolled: "Enrolled devices",
      wifi: "Wi-Fi radio", wifiD: "Off blocks the radio (rfkill). Networks are added by the operator on tty2 (iwctl).", mic: "Microphone", micD: "The built-in microphones' codec is not loadable (modprobe). Takes effect at the next boot.",
      bt: "Bluetooth", btD: "Not in this image: no driver is built in, nothing can turn it on.", cam: "Camera", camD: "Not in this image: no video driver, and USBGuard rejects cameras.", mac: "MAC address randomisation", macD: "A random address per Wi-Fi network (iwd AddressRandomization=network).", networks: "Known Wi-Fi networks", forget: "Forget",
      notInImage: "Off: not in this image", alwaysOn: "On: built into the image",
      cloudHost: "Purser Cloud host", cloudHostD: "The one HTTPS host the kiosk may reach (purser-egress, the firewall's @cloud_host). Changing it loosens.", save: "Save",
      dns: "DNS", dnsD: "systemd-resolved only: DNSSEC validated, DNS over TLS, no fallback; no other program may send DNS (firewall).", firewall: "Firewall (read-only)", policies: "Policies", liveSets: "Allowed now (live sets)",
      verdict: "Verdict", who: "Who", to: "To", why: "Why",
      sync: "Synchronisation", synced: "Synchronised (NTS)", notSynced: "NOT synchronised", sources: "NTS sources", minSources: "Sources that must agree", minSourcesD: "More is stricter: one bad server cannot move the clock.",
      chan: "Release channel", chanD: "Stable only is stricter; candidates need the PIN and key.", stable: "Stable", candidate: "Candidate", autoCheck: "Check automatically", autoCheckD: "Daily: fetches only the signed metadata from the release host and verifies it.", releaseHost: "Release host", releaseHostD: "Empty: updates come from a USB stick only (strictest).",
      telemetry: "Telemetry", telemetryD: "None. Chromium's metrics, crash uploads and sync are off by policy; the journal goes only to the Purser Security agent on N1.", retention: "Journal retention", retentionD: "Longer keeps more evidence; shorter needs the PIN and key.", days: "days",
      recLede: "The disk's recovery key opens the state partition when the TPM will not (a changed boot, a new mainboard). It is shown once at first boot and never again.", recExists: "A recovery key is enrolled", recMissing: "No recovery key is enrolled",
      keySlots: "Key slots", reSplit: "To re-split it: on the offline machine, npm run key-split (2 of 3), appliance/KEYS.md part 5. To make a new one: as operator, run0 systemd-cryptenroll --wipe-slot=recovery --recovery-key on the root partition, then split it.",
      reset: "Factory reset", resetD: "Erases the encrypted state partition (keys, settings, logs) at the next boot and starts first boot again. The image itself stays. Needs the PIN, the security key, and the machine's name typed.", typeName: "Type the machine's name", resetBtn: "Erase and restart",
      authTitle: "Confirm with PIN and security key", authLede: "This change loosens Purser OS's security. It is logged.", pinLabel: "Operator PIN", touchStep: "Touch the security key", pinStep: "PIN", go: "Confirm", cancel: "Cancel",
      touchNow: "Touch your security key now", pinWrong: "Wrong PIN. Tries left before a lockout: ", locked: "Locked after too many wrong PINs, until ", notTouched: "The security key was not touched: ", notEnrolled: "No operator PIN and key are enrolled: loosening is refused.",
      applied: "Applied", effectNext: "from the next boot", failed: "Refused: ",
      offline: "No answer from the device's status.", offlineD: "Every tile is grey until purser-settingsd answers; nothing is shown as safe without it.", noAnswer: "No answer", noAnswerD: "purser-status did not say",
      lastVerified: "Last verified boot", lastVerifiedD: "every boot check passed, then blessed", lastVerifiedNone: "No blessed boot recorded yet", never: "Never", lastUpdate: "Last update installed", lastUpdateD: "the newest UKI written to the ESP",
      sSelftest: "Security self-test", selftest: "Run the security self-test", selftestD: "Read-only: Secure Boot, the PCR 11 policy, lockdown, the command line, sysctls, the firewall, USBGuard, the kiosk's policies, NTS, N2's sealed key, Thunderbolt, SSH, audit, the sealed journal. Each with what to do if it fails.",
      runSelftest: "Run self-test", running: "Running…", failedChecks: "checks failed", allPassed: "All checks passed", fix: "Fix",
    },
    nl: {
      home: "Start", approvals: "Goedkeuringen", notary: "Notaris N2", updates: "Updates", keys: "Sleutels", activity: "Activiteit", settings: "Instellingen",
      testMoney: "Alleen testgeld", sample: "Voorbeeldgegevens", integrityOk: "Opstartintegriteit geverifieerd", integrityBad: "Opstartintegriteit NIET geverifieerd", integrityUnknown: "Opstartintegriteit: wordt gecontroleerd",
      trustNet: "Vertrouwensnetwerk", liveFrom: "Live uit purser-status", up: "Actief", down: "Uit", unknown: "Hier niet gecontroleerd",
      thisMachine: "Deze ThinkPad: Purser OS en notaris N2 (Nederland)", cloud: "Purser Cloud", rekor: "Sigstore Rekor", ots: "OpenTimestamps",
      cloudUp: "Bereikt via de egress-proxy", cloudUnknown: "Geen verbinding in de laatste 15 minuten", logsNote: "Gecontroleerd door Purser Cloud, niet vanaf deze machine",
      secureBoot: "Secure Boot", pcr: "PCR 11-beleid", tpm: "TPM", n2key: "N2-sleutel", link: "Verbinding met N1", update: "Update", sentinel: "Sentinel", lockdown: "Kernel",
      on: "Aan", off: "Uit", setup: "Setup-modus", signed: "Ondertekend", notSigned: "Niet ondertekend", discrete: "Losse chip", firmware: "Firmware-TPM", sealed: "Verzegeld", notMade: "Nog niet gemaakt", plain: "ONVERSLEUTELD",
      verified: "geverifieerd", notVerified: "NIET geverifieerd", notCheckedUsb: "niet gecontroleerd: alleen USB",
      unreadable: "Niet leesbaar", authenticated: "Geauthenticeerd", v_ok: "in orde", v_warn: "aandacht nodig", v_bad: "FAALT", v_unknown: "niet gecontroleerd", v_info: "informatie",
      defencesD: "Elk uit purser-status; de exacte woorden, en wat te doen bij een fout: Instellingen, Beveiligingszelftest.", blessed: "Goedgekeurd", trial: "Op proef", notReachable: "Niet bereikbaar", score: "score",
      confidentiality: "Vertrouwelijkheid", hardened: "Gehard", defences: "Verdediging",
      appTitle: "Goedkeuringen", appLede: "Betalingen boven de limiet van de CFO worden in Purser Cloud goedgekeurd met de passkey van de CFO over de exacte voorwaarden; de PQ-sleutelhost van deze machine ondertekent mee. De kiosk bereikt alleen die ene host.",
      openCloud: "Purser Cloud openen", noHost: "Er is geen Purser Cloud-host ingesteld (Instellingen, Netwerk).", egressNote: "De enige weg naar buiten voor de kiosk is purser-egress: CONNECT naar deze host op 443, verder niets. Sluit het venster (Ctrl+W) om hier terug te komen.",
      notaryLede: "Notaris N2 ondertekent goedkeuringen mee met zijn verzegelde Ed25519 + ML-DSA-65-sleutel. Hij luistert nergens: hij belt uit naar N1.", service: "Dienst", keyFp: "Publieke sleutel", recent: "Recente medeondertekeningen (alleen-lezen, uit het logboek)",
      when: "Wanneer", company: "Bedrijf", request: "Verzoek", terms: "Voorwaarden SHA-256", none: "Nog geen",
      updLede: "A/B-slots: de nieuwe versie start op proef en valt zelf terug. Installeren vraagt altijd de operator.", current: "Huidig", previous: "Vorige", floor: "Versievloer", channel: "Kanaal",
      lastCheck: "Laatste controle", available: "Beschikbaar", verification: "Verificatie", checkNow: "Nu controleren", installNote: "Installeren als operator op tty2: run0 purser-update <releasemap>.",
      slh: "SLH-DSA-SHA2-192s over SHA256SUMS", hss: "HSS/LMS", hssNote: "Gecontroleerd bij installatie vanaf een stick (install.sh); niet op het apparaat: OpenSSL in Fedora 45 kent geen LMS.",
      keysLede: "De PQ-sleutelhost bewaart de ML-DSA-65-passkey van de approver, door de TPM verzegeld met een PIN. Beveiligingssleutels openen de schijf, bevestigen instellingen en vergrendelen het scherm als ze eruit gaan.",
      keyHost: "PQ-sleutelhost", runs: "Draait", configured: "Ingesteld", rp: "Relying party", operatorKey: "Sleutel van de operator (Instellingen)", enrolledKeys: "Ingeschreven USB-apparaten", slots: "Beveiligingssleutels",
      present: "Aanwezig", notPresent: "Niet aanwezig", yes: "Ja", no: "Nee",
      actLede: "Het beveiligingslogboek: Pursers diensten, USBGuard, de firewall en de klok, uit het journaal. Alleen-lezen.", sealedJournal: "Journaal verzegeld (Forward Secure Sealing)", notSealed: "Journaal NIET verzegeld",
      unit: "Dienst", message: "Bericht",
      sLock: "Schermvergrendeling", sUsb: "USB", sRadios: "Radio's", sNetwork: "Netwerk", sTime: "Tijd", sUpdates: "Updates", sPrivacy: "Privacy", sRecovery: "Herstel", sDanger: "Gevarenzone",
      setLede: "Elke instelling schrijft echte systeemconfiguratie. Strenger is één klik; soepeler vraagt de PIN van de operator en een aanraking van de beveiligingssleutel, en wordt gelogd.",
      ruleTight: "Strenger: één klik", ruleLoose: "Soepeler: PIN + beveiligingssleutel",
      idle: "Vergrendelen na inactiviteit", idleD: "De kiosk sluit (IdleTimeout van Chromium) en tekstsessies eindigen (logind); het inlogscherm komt terug.", min: "min",
      lid: "Als het deksel dichtgaat", lidD: "Slaapstand beëindigt eerst de kiosksessie en ontwaakt bij het inlogscherm; uitschakelen haalt ook de schijfsleutel uit het geheugen (strenger). Vanaf de volgende start.", suspend: "Vergrendelen en slapen", poweroff: "Uitschakelen",
      keyRemoval: "Vergrendelen als de beveiligingssleutel eruit gaat", keyRemovalD: "Een FIDO-beveiligingssleutel uittrekken beëindigt de sessie van de approver meteen (udev).",
      blocked: "Geblokkeerde apparaten", blockedD: "Nieuwe USB-apparaten worden geblokkeerd (USBGuard). Sta er één eenmalig toe voor een update (na uittrekken weer geblokkeerd), of schrijf een beveiligingssleutel of toetsenbord in op exact id en serienummer.",
      allowOnce: "Eenmalig toestaan", enrol: "Inschrijven", remove: "Verwijderen", enrolled: "Ingeschreven apparaten",
      wifi: "Wifi-radio", wifiD: "Uit blokkeert de radio (rfkill). Netwerken voegt de operator toe op tty2 (iwctl).", mic: "Microfoon", micD: "De codec van de ingebouwde microfoons is niet laadbaar (modprobe). Geldt vanaf de volgende start.",
      bt: "Bluetooth", btD: "Niet in deze image: er is geen stuurprogramma, niets kan het aanzetten.", cam: "Camera", camD: "Niet in deze image: geen videostuurprogramma, en USBGuard weigert camera's.", mac: "MAC-adres willekeurig", macD: "Een willekeurig adres per wifinetwerk (iwd AddressRandomization=network).", networks: "Bekende wifinetwerken", forget: "Vergeten",
      notInImage: "Uit: niet in deze image", alwaysOn: "Aan: ingebouwd in de image",
      cloudHost: "Purser Cloud-host", cloudHostD: "De enige HTTPS-host die de kiosk mag bereiken (purser-egress, @cloud_host in de firewall). Wijzigen is soepeler.", save: "Opslaan",
      dns: "DNS", dnsD: "Alleen systemd-resolved: DNSSEC-gevalideerd, DNS over TLS, geen terugval; geen ander programma mag DNS versturen (firewall).", firewall: "Firewall (alleen-lezen)", policies: "Beleid", liveSets: "Nu toegestaan (live sets)",
      verdict: "Besluit", who: "Wie", to: "Naar", why: "Waarom",
      sync: "Synchronisatie", synced: "Gesynchroniseerd (NTS)", notSynced: "NIET gesynchroniseerd", sources: "NTS-bronnen", minSources: "Bronnen die het eens moeten zijn", minSourcesD: "Meer is strenger: één slechte server kan de klok niet verzetten.",
      chan: "Releasekanaal", chanD: "Alleen stabiel is strenger; kandidaten vragen PIN en sleutel.", stable: "Stabiel", candidate: "Kandidaat", autoCheck: "Automatisch controleren", autoCheckD: "Dagelijks: haalt alleen de ondertekende metadata van de releasehost en verifieert die.", releaseHost: "Releasehost", releaseHostD: "Leeg: updates komen alleen van een USB-stick (het strengst).",
      telemetry: "Telemetrie", telemetryD: "Geen. Metrics, crashrapporten en synchronisatie van Chromium staan uit via beleid; het journaal gaat alleen naar de Purser Security-agent op N1.", retention: "Bewaartermijn journaal", retentionD: "Langer bewaart meer bewijs; korter vraagt PIN en sleutel.", days: "dagen",
      recLede: "De herstelsleutel van de schijf opent de statuspartitie als de TPM dat niet doet (een gewijzigde start, een nieuw moederbord). Hij wordt één keer getoond bij de eerste start, en nooit meer.", recExists: "Er is een herstelsleutel ingeschreven", recMissing: "Er is geen herstelsleutel ingeschreven",
      keySlots: "Sleutelslots", reSplit: "Opnieuw splitsen: op de offline machine npm run key-split (2 van 3), appliance/KEYS.md deel 5. Een nieuwe maken: als operator run0 systemd-cryptenroll --wipe-slot=recovery --recovery-key op de rootpartitie, en die dan splitsen.",
      reset: "Fabrieksinstellingen", resetD: "Wist de versleutelde statuspartitie (sleutels, instellingen, logboeken) bij de volgende start en begint opnieuw met de eerste start. De image zelf blijft. Vraagt de PIN, de beveiligingssleutel en de naam van de machine, getypt.", typeName: "Typ de naam van de machine", resetBtn: "Wissen en herstarten",
      authTitle: "Bevestigen met PIN en beveiligingssleutel", authLede: "Deze wijziging maakt de beveiliging van Purser OS soepeler. Ze wordt gelogd.", pinLabel: "PIN van de operator", touchStep: "Raak de beveiligingssleutel aan", pinStep: "PIN", go: "Bevestigen", cancel: "Annuleren",
      touchNow: "Raak nu je beveiligingssleutel aan", pinWrong: "Verkeerde PIN. Pogingen tot blokkering: ", locked: "Geblokkeerd na te veel verkeerde PIN's, tot ", notTouched: "De beveiligingssleutel is niet aangeraakt: ", notEnrolled: "Er zijn geen PIN en sleutel van de operator ingeschreven: soepeler maken wordt geweigerd.",
      applied: "Toegepast", effectNext: "vanaf de volgende start", failed: "Geweigerd: ",
      offline: "Geen antwoord van de status van het apparaat.", offlineD: "Elke tegel blijft grijs tot purser-settingsd antwoordt; zonder dat wordt niets als veilig getoond.", noAnswer: "Geen antwoord", noAnswerD: "purser-status zei niets",
      lastVerified: "Laatste geverifieerde start", lastVerifiedD: "alle opstartcontroles geslaagd, daarna goedgekeurd", lastVerifiedNone: "Nog geen goedgekeurde start vastgelegd", never: "Nooit", lastUpdate: "Laatste update geïnstalleerd", lastUpdateD: "de nieuwste UKI op de ESP",
      sSelftest: "Beveiligingszelftest", selftest: "De beveiligingszelftest uitvoeren", selftestD: "Alleen-lezen: Secure Boot, het PCR 11-beleid, lockdown, de opstartregel, sysctl's, de firewall, USBGuard, het kioskbeleid, NTS, de verzegelde sleutel van N2, Thunderbolt, SSH, audit, het verzegelde journaal. Elk met wat te doen als het faalt.",
      runSelftest: "Zelftest uitvoeren", running: "Bezig…", failedChecks: "controles mislukt", allPassed: "Alle controles geslaagd", fix: "Oplossing",
    },
  };
  var lang = "en";
  try { lang = localStorage.getItem("purser-lang") === "nl" ? "nl" : "en"; } catch { /* per-viewer only */ }
  if (/[?&]lang=nl\b/.test(location.search)) lang = "nl";
  function t(k) { return (T[lang] && T[lang][k]) || T.en[k] || k; }

  // ---------------------------------------------------------------------------------------------------------------
  // DOM helpers (textContent only)
  function h(tag, attrs) {
    var e = document.createElement(tag), i, c;
    if (attrs) for (var k in attrs) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === "on") for (var ev in v) e.addEventListener(ev, v[ev]);
      else if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k === "style") e.style.cssText = v; // CSSOM, not a style attribute: the CSP allows no inline style
      else e.setAttribute(k, v === true ? "" : String(v));
    }
    for (i = 2; i < arguments.length; i++) { c = arguments[i]; add(e, c); }
    return e;
  }
  function add(e, c) {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { add(e, x); }); return; }
    e.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  /** Replace an element's children (arrays flattened, like h()). */
  function fill(e) { while (e.firstChild) e.removeChild(e.firstChild); for (var i = 1; i < arguments.length; i++) add(e, arguments[i]); return e; }
  var NS = "http://www.w3.org/2000/svg";
  var ICONS = {
    home: ["M3 10.5 12 3l9 7.5", "M5 9.5V21h14V9.5", "M10 21v-6h4v6"],
    approvals: ["M20 6 9 17l-5-5"],
    notary: ["M12 3 4 7v6c0 4.5 3.4 7.6 8 8 4.6-.4 8-3.5 8-8V7z", "M9 12l2 2 4-4"],
    updates: ["M21 12a9 9 0 1 1-3-6.7", "M21 4v5h-5"],
    keys: ["M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z"],
    activity: ["M3 12h4l3-8 4 16 3-8h4"],
    settings: ["M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"],
    lock: ["M6 11h12v10H6z", "M8 11V7a4 4 0 0 1 8 0v4"],
    unlock: ["M6 11h12v10H6z", "M8 11V7a4 4 0 0 1 7.5-2"],
    info: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 16v-4", "M12 8h.01"],
    usb: ["M12 2v14", "M8 6l4-4 4 4", "M7 12h10", "M12 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
    wifi: ["M5 12.5a10 10 0 0 1 14 0", "M8.5 16a5 5 0 0 1 7 0", "M2 9a15 15 0 0 1 20 0", "M12 20h.01"],
    globe: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M2 12h20", "M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"],
    clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
    eye: ["M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z", "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
    lifebuoy: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.9 4.9l4.3 4.3", "M14.8 14.8l4.3 4.3", "M14.8 9.2l4.3-4.3", "M4.9 19.1l4.3-4.3"],
    alert: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"],
    fp: ["M12 11v4", "M8 11a4 4 0 0 1 8 0v2a8 8 0 0 1-1 4", "M5 9a7 7 0 0 1 14 0v4", "M9 21a12 12 0 0 0 2-6"],
  };
  function icon(name) {
    var s = document.createElementNS(NS, "svg");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    (ICONS[name] || []).forEach(function (d) { var p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.appendChild(p); });
    return s;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The API (this origin only; settingsd decides)
  var cache = {};
  function read(what) {
    return fetch("/api/read/" + what, { headers: { "X-Purser-Shell": "1" }, cache: "no-store" })
      .then(function (r) { return r.json(); }).then(function (j) { cache[what] = j; return j; })
      .catch(function () { return { ok: false, code: "unavailable", message: "The shell could not reach settingsd." }; });
  }
  function post(path, body) {
    return fetch(path, { method: "POST", headers: { "X-Purser-Shell": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }).catch(function () { return { ok: false, code: "unavailable", message: "No answer." }; });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Reading purser-status: its words decide the colour, nothing else does.
  function cls(key, v) {
    if (!v) return "unknown";
    switch (key) {
      case "secure_boot": return /^on /.test(v) ? "ok" : /^unknown/.test(v) ? "unknown" : "bad";
      case "pcr11_policy": return /^signed:/.test(v) ? "ok" : /^(NOT|NONE)|NO signature|ANOTHER/.test(v) ? "bad" : "warn";
      case "tpm": return /^discrete/.test(v) ? "ok" : /^firmware/.test(v) ? "warn" : "unknown";
      case "notary_key": return /^sealed/.test(v) ? "ok" : /^(PLAIN|HALF)/.test(v) ? "bad" : "warn";
      case "notary_link": return /^authenticated/.test(v) ? "ok" : /failed|inactive|error|refused|lost/.test(v) ? "bad" : "unknown";
      case "boot_counting": return /^blessed/.test(v) ? "ok" : "warn";
      case "boot_integrity": return /^verified/.test(v) ? "ok" : "bad";
      case "lockdown": return v === "confidentiality" ? "ok" : /^unknown/.test(v) ? "unknown" : "bad";
      case "kernel_cmdline": case "sysctl": return /^hardened/.test(v) ? "ok" : "bad";
      case "usbguard": return /^active: new devices blocked/.test(v) ? "ok" : "bad";
      case "ssh": return /^no SSH/.test(v) ? "ok" : "warn";
      case "audit": return /locked/.test(v) && !/NOT/.test(v) ? "ok" : /OFF|NOT/.test(v) ? "bad" : "unknown";
      case "journal_seal": return /^sealed/.test(v) ? "ok" : "bad";
      case "time": return /^synchronised/.test(v) ? "ok" : /^NOT/.test(v) ? "bad" : "unknown";
      case "autolock": return /on security-key removal: on/.test(v) && !/after 0 min/.test(v) ? "ok" : "warn";
      case "egress": return /last connection (none yet|no connection)|\(no connection yet\)/.test(v) ? "unknown" : / [1-9]\d* refused/.test(v) ? "warn" : /last connection \d/.test(v) ? "ok" : "unknown";
      case "firewall": return /^loaded: default deny/.test(v) ? "ok" : /^unreadable|^unknown/.test(v) ? "unknown" : "bad";
      case "kiosk": return /^locked down/.test(v) ? "ok" : "bad";
      case "thunderbolt": return /^NOT/.test(v) ? "bad" : /IOMMU DMA protection on|^no Thunderbolt/.test(v) ? "ok" : "unknown";
      default: return "unknown";
    }
  }
  function word(key, v, c) {
    if (!v) return t("unknown");
    switch (key) {
      case "secure_boot": return c === "ok" ? t("on") : /^SETUP/.test(v) ? t("setup") : /^OFF/.test(v) ? t("off") : t("unknown");
      case "pcr11_policy": return c === "ok" ? t("signed") : t("notSigned");
      case "tpm": return c === "ok" ? t("discrete") : c === "warn" ? t("firmware") : /^unreadable/.test(v) ? t("unreadable") : t("unknown");
      case "notary_key": return c === "ok" ? t("sealed") : /^PLAIN/.test(v) ? t("plain") : t("notMade");
      case "notary_link": return c === "ok" ? t("authenticated") : c === "bad" ? t("down") : t("unknown");
      case "boot_counting": return c === "ok" ? t("blessed") : t("trial");
      case "lockdown": return c === "ok" ? t("confidentiality") : v;
      default: return v;
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The globe: one canvas and its satellite nodes, made once and moved into Home (globe.js finds #globe at load).
  var globeWrap = h("div", { class: "globe-wrap" });
  var globeCanvas = h("canvas", { id: "globe", "data-live": JSON.stringify(["unknown", "unknown"]), role: "img", "aria-label": "Trust network" });
  function gnode(id, top) {
    var n = h("div", { class: "gnode", id: id }); n.style.top = top + "px"; return fill(n, h("span", { class: "dot", "data-state": "unknown" }), h("div", null, h("div", { class: "t" }), h("div", { class: "s" })));
  }
  var gCloud = gnode("g-cloud", 96), gRekor = gnode("g-rekor", 196), gOts = gnode("g-ots", 286);
  var legend = h("div", { class: "legend" });
  globeWrap.appendChild(globeCanvas); globeWrap.appendChild(gCloud); globeWrap.appendChild(gRekor); globeWrap.appendChild(gOts); globeWrap.appendChild(legend);
  document.getElementById("park").appendChild(globeWrap);
  function setNode(n, state, title, sub) {
    var d = n.querySelector(".dot"); d.className = "dot " + (state === "up" ? "ok" : state === "down" ? "bad" : "");
    d.setAttribute("data-state", state); n.querySelector(".t").textContent = title; n.querySelector(".s").textContent = sub;
  }
  function updateGlobe(st) {
    var s = (st && st.status) || {};
    var n2 = !s.boot_integrity ? "unknown" : cls("boot_integrity", s.boot_integrity) === "ok" ? "up" : "down";
    var l = cls("notary_link", s.notary_link), n1 = l === "ok" ? "up" : l === "bad" ? "down" : "unknown";
    globeCanvas.setAttribute("data-live", JSON.stringify([n2, n1]));
    var ok = st && st.egress && st.egress.last_ok && Date.now() - Date.parse(st.egress.last_ok) < 15 * 60000;
    setNode(gCloud, ok ? "up" : "unknown", t("cloud") + (st && st.egress && st.egress.host ? " · " + st.egress.host : ""), ok ? t("cloudUp") : t("cloudUnknown"));
    setNode(gRekor, "unknown", t("rekor"), t("logsNote"));
    setNode(gOts, "unknown", t("ots"), t("logsNote"));
    fill(legend, h("span", null, h("span", { class: "dot ok" }), t("up")), h("span", null, h("span", { class: "dot bad" }), t("down")), h("span", null, h("span", { class: "dot" }), t("unknown")));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Screens
  var main = document.getElementById("main");
  var ROUTES = ["home", "approvals", "notary", "updates", "keys", "activity", "settings"];
  function route() { var m = /^#\/([a-z]+)(?:\/([a-z]+))?/.exec(location.hash); return { page: m && ROUTES.indexOf(m[1]) >= 0 ? m[1] : "home", sub: (m && m[2]) || "" }; }

  function tile(key, label, value, detail, c) {
    return h("div", { class: "card tile " + c }, h("div", { class: "k" }, h("span", { class: "dot " + c }), label), h("div", { class: "v", text: value }), h("div", { class: "d", text: detail || "" }));
  }
  function statusTile(s, key, label) { var c = cls(key, s[key]); return tile(key, label, s[key] ? word(key, s[key], c) : t("noAnswer"), s[key] || t("noAnswerD"), c); }

  function offline(st) {
    return st && st.ok === false ? h("div", { class: "note warn", style: "margin:0 0 18px" }, icon("alert"), h("div", null, h("b", { text: t("offline") }), " " + t("offlineD") + " (" + (st.message || st.code) + ")")) : null;
  }
  function viewHome(st) {
    var s = (st && st.status) || {};
    updateGlobe(st);
    var sent = st && st.sentinel, sc = sent ? (sent.score >= 80 ? "ok" : sent.score >= 50 ? "warn" : "bad") : "unknown";
    var version = /\(image ([^,]+)/.exec(s.os || "");
    var upd = cls("boot_counting", s.boot_counting);
    var tiles = h("div", { class: "tiles" },
      statusTile(s, "secure_boot", t("secureBoot")), statusTile(s, "pcr11_policy", t("pcr")),
      statusTile(s, "tpm", t("tpm")), statusTile(s, "notary_key", t("n2key")),
      statusTile(s, "notary_link", t("link")),
      s.boot_counting ? tile("update", t("update"), word("boot_counting", s.boot_counting, upd), "Purser OS " + (version ? version[1] : "?") + " · " + s.boot_counting, upd) : tile("update", t("update"), t("noAnswer"), t("noAnswerD"), "unknown"),
      tile("sentinel", t("sentinel"), sent ? sent.score + " / 100" : t("notReachable"), sent ? t("score") + " · " + sent.at : "", sc),
      statusTile(s, "lockdown", t("lockdown")));
    var def = [["firewall", "Firewall"], ["kiosk", "Kiosk"], ["usbguard", "USBGuard"], ["thunderbolt", "Thunderbolt"], ["kernel_cmdline", "Kernel cmdline"], ["sysctl", "Sysctl"], ["ssh", "SSH"], ["audit", "Audit"], ["autolock", "Auto-lock"], ["journal_seal", "Journal"], ["time", "NTS"], ["egress", "Egress"]];
    var globeCard = h("div", { class: "card globe-card" }, h("div", { class: "head" }, h("h2", { text: t("trustNet") }), h("span", { class: "faint small", text: t("liveFrom") })));
    globeCard.appendChild(globeWrap);
    return h("div", null, offline(st),
      h("div", { class: "home" }, globeCard, tiles),
      h("div", { class: "card", style: "margin-top:20px" }, h("h2", { text: t("defences") }),
        h("div", { class: "defences" }, def.map(function (d) { var c = cls(d[0], s[d[0]]); return h("span", { class: "pill " + c, title: s[d[0]] || t("noAnswerD") }, h("span", { class: "dot" }), h("b", { text: d[1] }), h("span", { class: "muted", text: " · " + (!s[d[0]] ? t("noAnswer") : t("v_" + c)) })); })),
        h("div", { class: "faint small", style: "margin-top:12px", text: t("defencesD") })));
  }

  function viewApprovals(settings) {
    var host = settings && settings.settings ? settings.settings.network.cloud_host : "";
    return h("div", null, h("h1", { class: "h1", text: t("appTitle") }), h("p", { class: "lede", text: t("appLede") }),
      h("div", { class: "card", style: "max-width:900px" }, h("h2", { text: t("cloud") }),
        host ? h("div", { class: "big mono", style: "font-size:22px;margin-bottom:16px", text: host }) : h("p", { class: "muted", text: t("noHost") }),
        h("button", { class: "btn primary", disabled: !host, on: { click: function () { window.open("https://" + host + "/", "_blank", "noopener"); } } }, icon("globe"), t("openCloud")),
        h("div", { class: "note" }, icon("info"), h("div", { text: t("egressNote") }))));
  }

  function kvs(pairs) { return h("dl", { class: "kv" }, pairs.map(function (p) { return [h("dt", { text: p[0] }), h("dd", { class: p[2] || "", text: p[1] })]; })); }

  function viewNotary(n) {
    n = n || {};
    var link = n.link;
    var lc = link && link.state === "authenticated" ? "ok" : link ? "bad" : "unknown";
    return h("div", null, h("h1", { class: "h1", text: t("notary") }), h("p", { class: "lede", text: t("notaryLede") }),
      h("div", { class: "three" },
        tile("svc", t("service"), n.service || t("unknown"), "purser-notary-n2.service", n.service === "active" ? "ok" : n.service ? "bad" : "unknown"),
        tile("link", t("link"), link ? link.state : t("unknown"), link ? (link.hub + " · key " + link.hub_key_id + " · " + link.served + " answered") : "", lc),
        tile("key", t("keyFp"), n.key ? n.key.key_id : t("notMade"), n.key ? n.key.binding : "", n.key ? "ok" : "warn")),
      h("div", { class: "card", style: "margin-top:18px" }, h("h2", { text: t("recent") }),
        h("table", null, h("thead", null, h("tr", null, [t("when"), t("company"), t("request"), t("terms")].map(function (x) { return h("th", { text: x }); }))),
          h("tbody", null, (n.recent || []).length ? n.recent.map(function (r) { return h("tr", null, h("td", { class: "mono", text: r.at }), h("td", { text: r.company }), h("td", { class: "mono", text: r.request_id }), h("td", { class: "mono", text: r.terms_sha256.slice(0, 16) + "…" })); })
            : h("tr", null, h("td", { colspan: "4", class: "muted", text: t("none") }))))));
  }

  function viewUpdates(u) {
    u = u || {};
    var c = u.check;
    return h("div", null, h("h1", { class: "h1", text: t("updates") }), h("p", { class: "lede", text: t("updLede") }),
      h("div", { class: "three" },
        tile("cur", t("current"), u.current || "—", (u.slots || []).filter(function (s) { return s.version === u.current; }).map(function (s) { return s.tries; })[0] || "", u.current ? "ok" : "unknown"),
        tile("prev", t("previous"), u.previous ? u.previous.version : "—", u.previous ? u.previous.tries : "", u.previous ? "info" : "unknown"),
        tile("floor", t("floor"), u.floor || "—", t("channel") + ": " + (u.channel || "stable"), "info")),
      h("div", { class: "two", style: "margin-top:18px" },
        tile("lvb", t("lastVerified"), u.last_verified_boot ? u.last_verified_boot.at.replace("T", " ").replace("Z", " UTC") : t("never"), u.last_verified_boot ? "Purser OS " + u.last_verified_boot.version + " · " + t("lastVerifiedD") : t("lastVerifiedNone"), u.last_verified_boot ? "ok" : "unknown"),
        tile("lu", t("lastUpdate"), u.last_update ? u.last_update.replace("T", " ").replace("Z", " UTC") : "—", t("lastUpdateD"), u.last_update ? "info" : "unknown")),
      h("div", { class: "two", style: "margin-top:18px" },
        h("div", { class: "card" }, h("h2", { text: t("lastCheck") }),
          kvs([[t("lastCheck"), c ? c.checked_at : "—"], ["Source", c ? c.source : "—"], [t("available"), c && c.available ? c.available : "—"]]),
          h("div", { style: "margin-top:16px;display:flex;gap:10px;align-items:center" },
            h("button", { class: "btn", on: { click: function (ev) { ev.target.disabled = true; post("/api/action", { action: "update.check" }).then(function () { setTimeout(show, 3000); }); } } }, icon("updates"), t("checkNow"))),
          h("div", { class: "note" }, icon("info"), h("div", { text: t("installNote") }))),
        h("div", { class: "card" }, h("h2", { text: t("verification") }),
          h("div", { class: "rows" },
            h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: t("slh") }), h("div", { class: "desc", text: c ? c.detail : "—" })), h("span", { class: "tag " + (c && c.verified ? "ok" : c && c.source !== "usb" ? "bad" : ""), text: c && c.verified ? t("verified") : c && c.source === "usb" ? t("notCheckedUsb") : c ? t("notVerified") : "—" })),
            h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: t("hss") }), h("div", { class: "desc", text: t("hssNote") })), h("span", { class: "tag", text: "install only" }))))));
  }

  function viewKeys(k) {
    k = k || {};
    var kh = k.keyHost || {};
    return h("div", null, h("h1", { class: "h1", text: t("keys") }), h("p", { class: "lede", text: t("keysLede") }),
      h("div", { class: "two" },
        h("div", { class: "card" }, h("h2", { text: t("keyHost") }), kvs([[t("runs"), kh.runs ? t("yes") + " · " + kh.version : t("no")], [t("configured"), kh.configured ? t("yes") : t("no")], [t("rp"), kh.rp || "—"], ["Second factor", kh.secondFactor ? t("yes") : t("no")], [t("operatorKey"), k.operatorKey ? t("yes") : t("no")]])),
        h("div", { class: "card" }, h("h2", { text: t("slots") }),
          h("div", { class: "rows" }, (k.present || []).map(function (p) { return h("div", { class: "row" }, h("div", { class: "label", text: p.name }), h("span", { class: "pill " + (p.present ? "ok" : ""), }, h("span", { class: "dot" }), p.present ? t("present") : t("notPresent"))); })))),
      h("div", { class: "card", style: "margin-top:18px" }, h("h2", { text: t("enrolledKeys") }), enrolledTable(k.enrolled || [], false)));
  }
  function enrolledTable(list, removable) {
    return h("table", null, h("thead", null, h("tr", null, ["Name", "Id", "Serial", "Kind", ""].map(function (x) { return h("th", { text: x }); }))),
      h("tbody", null, list.length ? list.map(function (d, i) {
        return h("tr", null, h("td", { text: d.name }), h("td", { class: "mono", text: d.vendor + ":" + d.product }), h("td", { class: "mono", text: d.serial }), h("td", { text: d.kind }),
          h("td", null, removable ? h("button", { class: "btn", on: { click: function () { var next = list.slice(); next.splice(i, 1); change("usb.enrolled", next, t("remove") + " " + d.name); } } }, t("remove")) : null));
      }) : h("tr", null, h("td", { colspan: "5", class: "muted", text: t("none") }))));
  }

  function viewActivity(a) {
    a = a || {};
    return h("div", null, h("h1", { class: "h1", text: t("activity") }), h("p", { class: "lede", text: t("actLede") }),
      h("div", { style: "margin-bottom:14px" }, h("span", { class: "pill " + (a.sealed ? "ok" : "bad") }, h("span", { class: "dot" }), a.sealed ? t("sealedJournal") : t("notSealed"))),
      h("div", { class: "card" }, h("table", null, h("thead", null, h("tr", null, [t("when"), t("unit"), t("message")].map(function (x) { return h("th", { text: x }); }))),
        h("tbody", null, (a.entries || []).slice(0, 120).map(function (e) {
          var d = new Date(e.ts);
          return h("tr", null, h("td", { class: "mono", text: isNaN(d) ? "" : d.toISOString().replace("T", " ").slice(0, 19) }), h("td", { class: "mono", text: e.unit }), h("td", { class: e.priority <= 3 ? "" : "muted", text: e.message }));
        })))));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Settings
  var SUBS = [["selftest", "sSelftest", "approvals"], ["lock", "sLock", "lock"], ["usb", "sUsb", "usb"], ["radios", "sRadios", "wifi"], ["network", "sNetwork", "globe"], ["time", "sTime", "clock"], ["updates", "sUpdates", "updates"], ["privacy", "sPrivacy", "eye"], ["recovery", "sRecovery", "lifebuoy"], ["danger", "sDanger", "alert"]];
  function rules() { return h("div", null, h("span", { class: "rule" }, icon("lock"), t("ruleTight")), h("span", { class: "rule" }, icon("fp"), t("ruleLoose"))); }
  function srow(label, desc, control, writes) {
    return h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: label }), h("div", { class: "desc", text: desc }),
      writes && writes.length ? h("div", { class: "writes" }, writes.map(function (w) { return h("span", { text: w }); })) : null), control);
  }
  function defWrites(st, key) { var d = (st.defs || []).filter(function (x) { return x.key === key; })[0]; return d ? d.writes : []; }
  var SEGLABEL = { "lock.lid": "lid", "lock.idle_minutes": "idle", "time.min_sources": "minSources", "updates.channel": "chan", "privacy.journal_days": "retention" };
  function seg(key, options, current, fmt) {
    return h("div", { class: "seg", role: "group" }, options.map(function (o) {
      return h("button", { "aria-pressed": String(o === current), on: { click: function () { if (o !== current) change(key, o, t(SEGLABEL[key] || key) + ": " + fmt(current) + " → " + fmt(o)); } } }, fmt(o));
    }));
  }
  function sw(key, on, label) { return h("button", { class: "switch", role: "switch", "aria-checked": String(on), "aria-label": label, on: { click: function () { change(key, !on, label + ": " + (on ? t("on") : t("off")) + " → " + (on ? t("off") : t("on"))); } } }); }
  function fixed(text) { return h("span", { class: "fixed" }, icon("lock"), text); }

  function viewSettings(sub, st) {
    st = st || {};
    var s = st.settings;
    sub = SUBS.some(function (x) { return x[0] === sub; }) ? sub : "selftest";
    var nav = h("div", { class: "card subnav" }, SUBS.map(function (x) {
      return [x[0] === "danger" ? h("div", { class: "sep" }) : null, h("button", { class: x[0] === "danger" ? "danger" : "", "aria-current": String(x[0] === sub), on: { click: function () { location.hash = "#/settings/" + x[0]; } } }, icon(x[2]), t(x[1]))];
    }));
    var panel = h("div", { class: "card" });
    if (!s) { panel.appendChild(h("p", { class: "muted", text: (st && st.message) || "…" })); }
    else panelFor(sub, st, s, panel);
    return h("div", null, h("h1", { class: "h1", text: t("settings") }), h("p", { class: "lede", text: t("setLede") }), h("div", { class: "settings" }, nav, panel));
  }

  function panelFor(sub, st, s, panel) {
    var rows = h("div", { class: "rows" });
    var title = h("h2", { text: t(SUBS.filter(function (x) { return x[0] === sub; })[0][1]) });
    panel.appendChild(title);
    if (sub !== "recovery" && sub !== "danger" && sub !== "selftest") panel.appendChild(rules());
    panel.appendChild(rows);
    function more(what, fn) { var box = h("div"); panel.appendChild(box); read(what).then(function (r) { fill(box, fn(r || {})); }); }
    if (sub === "selftest") {
      var res = h("div");
      var runBtn = h("button", { class: "btn primary", on: { click: function () { runBtn.disabled = true; fill(res, h("p", { class: "muted", text: t("running") })); read("selftest").then(function (r) { runBtn.disabled = false; fill(res, selftest(r)); }); } } }, icon("approvals"), t("runSelftest"));
      rows.appendChild(srow(t("selftest"), t("selftestD"), runBtn, ["purser-status --self-test"]));
      panel.appendChild(res);
      if (cache.selftest) fill(res, selftest(cache.selftest));
    } else if (sub === "lock") {
      rows.appendChild(srow(t("idle"), t("idleD"), seg("lock.idle_minutes", [1, 2, 5, 10, 15, 30], s.lock.idle_minutes, function (v) { return v + " " + t("min"); }), defWrites(st, "lock.idle_minutes")));
      rows.appendChild(srow(t("keyRemoval"), t("keyRemovalD"), sw("lock.on_key_removal", s.lock.on_key_removal, t("keyRemoval")), defWrites(st, "lock.on_key_removal")));
      rows.appendChild(srow(t("lid"), t("lidD"), seg("lock.lid", ["suspend", "poweroff"], s.lock.lid, function (v) { return t(v); }), defWrites(st, "lock.lid")));
    } else if (sub === "usb") {
      rows.appendChild(srow(t("enrolled"), "", h("span"), defWrites(st, "usb.enrolled")));
      rows.appendChild(enrolledTable(s.usb.enrolled, true));
      more("usb", function (u) {
        var blocked = (u.devices || []).filter(function (d) { return d.target !== "allow"; });
        return h("div", { style: "margin-top:20px" }, h("h3", { text: t("blocked") }), h("p", { class: "muted small", text: t("blockedD") }),
          h("table", null, h("thead", null, h("tr", null, ["#", "Name", "Id", "Serial", ""].map(function (x) { return h("th", { text: x }); }))),
            h("tbody", null, blocked.length ? blocked.map(function (d) {
              var dev = { vendor: d.vendor, product: d.product, serial: d.serial.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 64) || "none", name: d.name.replace(/[^A-Za-z0-9 ._()+-]/g, "").slice(0, 64) || "device", kind: /key|yubi|solo|fido/i.test(d.name) ? "security-key" : "keyboard" };
              return h("tr", null, h("td", { class: "mono", text: String(d.id) }), h("td", { text: d.name }), h("td", { class: "mono", text: d.vendor + ":" + d.product }), h("td", { class: "mono", text: d.serial }),
                h("td", { style: "white-space:nowrap" }, h("button", { class: "btn", on: { click: function () { act({ action: "usb.allow_once", device: d.id }, t("allowOnce") + ": " + d.name); } } }, t("allowOnce")), " ",
                  h("button", { class: "btn", on: { click: function () { change("usb.enrolled", s.usb.enrolled.concat([dev]), t("enrol") + ": " + dev.name); } } }, t("enrol"))));
            }) : h("tr", null, h("td", { colspan: "5", class: "muted", text: t("none") })))));
      });
    } else if (sub === "radios") {
      rows.appendChild(srow(t("wifi"), t("wifiD"), sw("radios.wifi", s.radios.wifi, t("wifi")), defWrites(st, "radios.wifi")));
      rows.appendChild(srow(t("mac"), t("macD"), fixed(t("alwaysOn")), ["/usr/lib/purser/iwd/main.conf"]));
      rows.appendChild(srow(t("mic"), t("micD"), sw("radios.microphone", s.radios.microphone, t("mic")), defWrites(st, "radios.microphone")));
      rows.appendChild(srow(t("bt"), t("btD"), fixed(t("notInImage")), ["mkosi.conf KernelModules=-/drivers/bluetooth/"]));
      rows.appendChild(srow(t("cam"), t("camD"), fixed(t("notInImage")), ["mkosi.conf KernelModules=-/drivers/media/", "usbguard reject 0e:*:*"]));
      more("wifi", function (w) {
        return h("div", { style: "margin-top:20px" }, h("h3", { text: t("networks") }), h("table", null, h("tbody", null, (w.networks || []).length ? w.networks.map(function (n) {
          return h("tr", null, h("td", { text: n.replace(/\.(psk|open|8021x)$/, "") }), h("td", { class: "mono", text: n.split(".").pop() }), h("td", null, h("button", { class: "btn", on: { click: function () { act({ action: "wifi.forget", network: n }, t("forget") + ": " + n); } } }, t("forget"))));
        }) : h("tr", null, h("td", { class: "muted", text: t("none") })))));
      });
    } else if (sub === "network") {
      var inp = h("input", { class: "input mono", value: s.network.cloud_host, spellcheck: "false", "aria-label": t("cloudHost") });
      rows.appendChild(srow(t("cloudHost"), t("cloudHostD"), h("div", { style: "display:flex;gap:8px" }, inp, h("button", { class: "btn", on: { click: function () { change("network.cloud_host", inp.value.trim().toLowerCase(), s.network.cloud_host + " → " + inp.value.trim()); } } }, t("save"))), defWrites(st, "network.cloud_host")));
      rows.appendChild(srow(t("dns"), t("dnsD"), fixed(t("alwaysOn")), ["/usr/lib/systemd/resolved.conf.d/50-purser.conf"]));
      rows.appendChild(srow(t("mac"), t("macD"), fixed(t("alwaysOn")), ["/usr/lib/purser/iwd/main.conf"]));
      more("firewall", function (f) {
        var sets = f.sets || {};
        return h("div", { style: "margin-top:22px" }, h("h3", { text: t("firewall") }),
          h("div", { class: "defences", style: "margin:10px 0 14px" }, (f.policies || []).map(function (p) { return h("span", { class: "pill info" }, h("span", { class: "dot" }), p[lang] + " · policy " + p.policy); })),
          h("table", null, h("thead", null, h("tr", null, [t("verdict"), t("who"), t("to"), t("why")].map(function (x) { return h("th", { text: x }); }))),
            h("tbody", null, (f.rules || []).map(function (r) {
              return h("tr", { title: r.nft }, h("td", null, h("span", { class: "verdict " + r.verdict, text: r.chain + " " + r.verdict })), h("td", { class: "mono", text: r.who }), h("td", { class: "mono", text: r.to }), h("td", { text: r.why[lang] }));
            }))),
          h("h3", { style: "margin-top:20px", text: t("liveSets") }),
          h("div", { class: "kv", style: "margin-top:8px" }, Object.keys(sets).map(function (k) { return [h("dt", { class: "mono", text: "@" + k }), h("dd", { class: "mono", text: sets[k].length ? sets[k].join(", ") : "—" })]; })));
      });
    } else if (sub === "time") {
      rows.appendChild(srow(t("minSources"), t("minSourcesD"), seg("time.min_sources", [1, 2, 3], s.time.min_sources, String), defWrites(st, "time.min_sources")));
      more("time", function (tm) {
        return h("div", { style: "margin-top:16px" }, h("span", { class: "pill " + (tm.synced ? "ok" : "bad") }, h("span", { class: "dot" }), tm.synced ? t("synced") + " · " + tm.reference : t("notSynced")),
          h("h3", { style: "margin-top:18px", text: t("sources") }),
          h("table", null, h("tbody", null, (tm.sources || []).map(function (x) { return h("tr", null, h("td", { class: "mono", text: x.name }), h("td", { text: x.state }), h("td", { text: x.nts ? "NTS" : "—" }), h("td", { class: "mono", text: "reach " + x.reach })); }))));
      });
    } else if (sub === "updates") {
      rows.appendChild(srow(t("chan"), t("chanD"), seg("updates.channel", ["stable", "candidate"], s.updates.channel, function (v) { return t(v); }), defWrites(st, "updates.channel")));
      rows.appendChild(srow(t("autoCheck"), t("autoCheckD"), sw("updates.auto_check", s.updates.auto_check, t("autoCheck")), []));
      var rh = h("input", { class: "input mono", value: s.updates.release_host, placeholder: "(USB)", spellcheck: "false", "aria-label": t("releaseHost") });
      rows.appendChild(srow(t("releaseHost"), t("releaseHostD"), h("div", { style: "display:flex;gap:8px" }, rh, h("button", { class: "btn", on: { click: function () { change("updates.release_host", rh.value.trim().toLowerCase(), (s.updates.release_host || "USB") + " → " + (rh.value.trim() || "USB")); } } }, t("save"))), defWrites(st, "updates.release_host")));
    } else if (sub === "privacy") {
      rows.appendChild(srow(t("telemetry"), t("telemetryD"), fixed(t("off")), ["chromium: MetricsReportingEnabled=false, SyncDisabled=true"]));
      rows.appendChild(srow(t("retention"), t("retentionD"), seg("privacy.journal_days", [90, 180, 400, 730], s.privacy.journal_days, function (v) { return v + " " + t("days"); }), defWrites(st, "privacy.journal_days")));
    } else if (sub === "recovery") {
      panel.appendChild(h("p", { class: "muted", text: t("recLede") }));
      more("recovery", function (r) {
        return h("div", null, h("span", { class: "pill " + (r.recovery ? "ok" : "bad") }, h("span", { class: "dot" }), r.recovery ? t("recExists") : t("recMissing")),
          h("h3", { style: "margin-top:18px", text: t("keySlots") }), h("div", { class: "defences" }, (r.slots || []).map(function (x) { return h("span", { class: "tag", text: "slot " + x.slot + ": " + x.type }); })),
          h("div", { class: "note" }, icon("info"), h("div", { text: t("reSplit") })));
      });
    } else if (sub === "danger") {
      panel.classList.add("danger-card");
      var name = h("input", { class: "input mono", placeholder: st.hostname || "", spellcheck: "false", "aria-label": t("typeName") });
      var btn = h("button", { class: "btn danger", disabled: true, on: { click: function () { act({ action: "factory_reset", confirm: name.value }, t("reset")); } } }, icon("alert"), t("resetBtn"));
      name.addEventListener("input", function () { btn.disabled = name.value !== st.hostname; });
      rows.appendChild(srow(t("reset"), t("resetD"), h("div", { style: "display:flex;flex-direction:column;gap:10px;align-items:flex-end" }, h("label", { class: "small muted", text: t("typeName") + ": " + (st.hostname || "") }), name, btn), []));
    }
  }

  function selftest(r) {
    if (!r || r.ok === false) return h("div", { class: "note warn" }, icon("alert"), h("div", { text: t("offline") + " " + ((r && r.message) || "") }));
    var failed = r.checks.filter(function (c) { return !c.ok; }).length;
    return h("div", { style: "margin-top:8px" },
      h("span", { class: "pill " + (failed ? "bad" : "ok") }, h("span", { class: "dot" }), failed ? failed + " " + t("failedChecks") : t("allPassed") + " (" + r.checks.length + ")"), " ",
      h("span", { class: "faint small", text: r.at.replace("T", " ").slice(0, 19) + " UTC" }),
      h("table", { style: "margin-top:14px" }, h("tbody", null, r.checks.map(function (c) {
        return h("tr", null, h("td", { style: "width:90px" }, h("span", { class: "verdict " + (c.ok ? "accept" : "drop"), text: c.ok ? "PASS" : "FAIL" })), h("td", { style: "width:210px", text: c.label }),
          h("td", null, h("div", { class: c.ok ? "muted small" : "small", text: c.detail || t("noAnswer") }), c.ok ? null : h("div", { class: "small", style: "color:#fde68a;margin-top:4px", text: t("fix") + ": " + c.fix })));
      }))));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Changes: tighten at once; loosen asks for the PIN and the key's touch (settingsd decides which).
  var toastEl = null;
  function toast(msg, bad) {
    if (toastEl) toastEl.remove();
    toastEl = h("div", { class: "pill " + (bad ? "bad" : "ok"), style: "position:fixed;right:28px;bottom:24px;z-index:30" }, h("span", { class: "dot" }), msg);
    document.body.appendChild(toastEl); setTimeout(function () { if (toastEl) toastEl.remove(); }, 4200);
  }
  function explain(r) {
    if (r.code === "pin_wrong") return t("pinWrong") + r.tries_left;
    if (r.code === "locked") return t("locked") + r.until;
    if (r.code === "key_not_touched") return t("notTouched") + r.message;
    if (r.code === "not_enrolled") return t("notEnrolled");
    return t("failed") + (r.message || r.code);
  }
  function done(r) {
    if (r.ok) { toast(t("applied") + (r.effect === "next boot" ? " · " + t("effectNext") : "")); show(); return true; }
    return false;
  }
  function change(key, value, what) { send("/api/change", { key: key, value: value }, what); }
  function act(body, what) { send("/api/action", body, what); }
  function send(path, body, what) {
    post(path, body).then(function (r) {
      if (done(r)) return;
      if (r.code === "pin_required") return authDialog(path, body, what);
      toast(explain(r), true);
    });
  }
  function authDialog(path, body, what) {
    var pin = h("input", { class: "input pin", type: "password", inputmode: "numeric", autocomplete: "off", maxlength: "32", "aria-label": t("pinLabel") });
    var err = h("div", { class: "err" });
    var s1 = h("div", { class: "step on" }, h("span", { class: "dot info" }), "1 · " + t("pinStep"));
    var s2 = h("div", { class: "step" }, h("span", { class: "dot" }), "2 · " + t("touchStep"));
    var go = h("button", { class: "btn primary" }, icon("fp"), t("go"));
    var touch = h("div", { style: "display:none;align-items:center;gap:14px;margin-top:14px" }, h("div", { class: "touch" }, icon("fp")), h("div", { text: t("touchNow") }));
    var modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true" },
      h("div", { class: "card dialog" }, h("h3", { style: "font-size:20px", text: t("authTitle") }), h("div", { class: "muted", text: t("authLede") }),
        h("div", { class: "what" }, what || ""), h("label", { class: "small muted", text: t("pinLabel") }), pin, h("div", { class: "steps" }, s1, s2), touch, err,
        h("div", { class: "actions" }, h("button", { class: "btn", on: { click: function () { modal.remove(); } } }, t("cancel")), go)));
    function submit() {
      if (!/^[0-9]{8,32}$/.test(pin.value)) { err.textContent = t("pinLabel") + ": 8–32"; return; }
      go.disabled = true; s1.className = "step"; s2.className = "step on"; touch.style.display = "flex"; err.textContent = "";
      var b = JSON.parse(JSON.stringify(body)); b.pin = pin.value; pin.value = "";
      post(path, b).then(function (r) {
        if (done(r)) { modal.remove(); return; }
        go.disabled = false; s1.className = "step on"; s2.className = "step"; touch.style.display = "none"; err.textContent = explain(r);
      });
    }
    go.addEventListener("click", submit);
    pin.addEventListener("keydown", function (e) { if (e.key === "Enter") submit(); if (e.key === "Escape") modal.remove(); });
    document.body.appendChild(modal); pin.focus();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Frame, navigation, refresh
  var rail = document.getElementById("rail");
  function drawRail(page) {
    fill(rail, ROUTES.map(function (r) { return h("a", { href: "#/" + r, "aria-current": r === page ? "page" : null }, icon(r), t(r)); }),
      h("div", { class: "spacer" }), h("div", { class: "foot" }, h("b", { id: "railver", text: "Purser OS" }), h("br"), t("testMoney")));
  }
  function drawLang() {
    document.documentElement.lang = lang;
    fill(document.getElementById("lang"), ["nl", "en"].map(function (l) {
      return h("button", { "aria-pressed": String(l === lang), on: { click: function () { lang = l; try { localStorage.setItem("purser-lang", l); } catch { /* ignore */ } show(); } } }, l.toUpperCase());
    }));
  }
  function drawTop(st) {
    var s = (st && st.status) || {};
    var c = s.boot_integrity ? cls("boot_integrity", s.boot_integrity) : "unknown";
    fill(document.getElementById("integrity"), h("span", { class: "pill " + c, title: s.boot_integrity || "" }, h("span", { class: "dot" }), c === "ok" ? t("integrityOk") : c === "bad" ? t("integrityBad") + ": " + s.boot_integrity.replace(/^NOT verified: /, "") : t("integrityUnknown")));
    var smp = document.getElementById("sample"); smp.hidden = !(st && st.sample); smp.textContent = t("sample");
    var m = /^(Purser OS [0-9.]+)/.exec(s.os || ""); var rv = document.getElementById("railver"); if (rv && m) rv.textContent = m[1];
  }
  function clock() { var d = new Date(); document.getElementById("clock").textContent = d.toLocaleDateString(lang === "nl" ? "nl-NL" : "en-GB", { weekday: "short", day: "numeric", month: "short" }) + "  " + d.toLocaleTimeString(lang === "nl" ? "nl-NL" : "en-GB", { hour: "2-digit", minute: "2-digit" }); }

  var seq = 0;
  function show() {
    var r = route(), my = ++seq;
    drawRail(r.page); drawLang(); clock();
    var need = { home: ["status"], approvals: ["settings"], notary: ["notary"], updates: ["updates"], keys: ["keys"], activity: ["activity"], settings: ["settings"] }[r.page];
    if (r.page !== "home" && globeWrap.parentNode !== document.getElementById("park")) document.getElementById("park").appendChild(globeWrap);
    Promise.all(need.concat(cache.status ? [] : ["status"]).map(read)).then(function (res) {
      if (my !== seq) return;
      var d = res[0];
      drawTop(cache.status);
      var v = r.page === "home" ? viewHome(d) : r.page === "approvals" ? viewApprovals(d) : r.page === "notary" ? viewNotary(d) : r.page === "updates" ? viewUpdates(d) : r.page === "keys" ? viewKeys(d) : r.page === "activity" ? viewActivity(d) : viewSettings(r.sub, d);
      fill(main, v);
      document.body.setAttribute("data-ready", r.page);
    });
  }
  window.addEventListener("hashchange", show);
  setInterval(clock, 30000);
  setInterval(function () { if (route().page === "home" && !document.querySelector(".modal")) read("status").then(function (st) { drawTop(st); updateGlobe(st); }); }, 15000);
  show();
})();
