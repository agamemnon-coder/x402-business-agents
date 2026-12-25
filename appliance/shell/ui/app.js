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
      freshness: "Freshness", rebuilt: "Independently rebuilt", freshUntil: "Signed timestamp valid until", freshNone: "No signed timestamp checked yet",
      updLede: "A/B slots: the new version boots on trial and falls back by itself. You install them, or allow security updates once (Settings, Updates).", current: "Current", previous: "Previous", floor: "Version floor", channel: "Channel",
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
      chan: "Release channel", chanD: "Stable only is stricter; candidates need the PIN and key.", stable: "Stable", candidate: "Candidate", autoCheck: "Check automatically", autoCheckD: "Daily: fetches only the signed metadata from the release host and verifies it.", autoSec: "Install security updates by itself", autoSecD: "You allow this once, with your PIN and key. Only fully checked security updates. If the new version does not work, the old one comes back. Needs: Integrations, updates from GitHub.", restartHour: "Restart by itself between", restartHourD: "Only when the screen has been locked for half an hour and the charger is in. Otherwise the update starts when you next turn the computer on. The disk's PIN is asked after every restart.", autoNow: "Security updates", autoOff: "You install them yourself", autoWhat: { install: "Installing", restart: "Restarting", hold: "Stopped: please look", wait: "Waiting" }, autoHold: "This version did not work here, or could not be installed. The version before it is running.", autoWait: "It needs the charger. It starts in your hours, or when you next turn the computer on.", releaseHost: "Release host", releaseHostD: "Empty: updates come from a USB stick only (strictest).",
      telemetry: "Telemetry", telemetryD: "None. Chromium's metrics, crash uploads and sync are off by policy; the journal goes only to the Purser Security agent on N1.", retention: "Journal retention", retentionD: "Longer keeps more evidence; shorter needs the PIN and key.", days: "days",
      recLede: "The disk's recovery key opens the state partition when the TPM will not (a changed boot, a new mainboard). It is shown once at first boot and never again.", recExists: "A recovery key is enrolled", recMissing: "No recovery key is enrolled",
      keySlots: "Key slots", reSplit: "To re-split it: on the offline machine, npm run key-split (2 of 3), appliance/KEYS.md part 5. To make a new one: as operator, run0 systemd-cryptenroll --wipe-slot=recovery --recovery-key on the root partition, then split it.",
      reset: "Factory reset", resetD: "Erases the encrypted state partition (keys, settings, logs) at the next boot and starts first boot again. The image itself stays. Needs the PIN, the security key, and the machine's name typed.", typeName: "Type the machine's name", resetBtn: "Erase and restart",
      authTitle: "Confirm with PIN and security key", authLede: "This change loosens Purser OS's security. It is logged.", pinLabel: "Operator PIN", touchStep: "Touch the security key", pinStep: "Type the PIN there", codeStep: "Then the code from your phone", screenHow: "The screen changes to Purser's own secure screen. It shows this change. We never ask for your PIN in this window.", toScreen: "Go to the secure screen", sc_no_screen: "The secure screen could not open. Nothing was asked or changed.", sc_no_answer: "Nothing was confirmed on the secure screen. Nothing changed.", sc_wait: "The secure screen was just closed without an answer. Wait half a minute and try again.", go: "Confirm", cancel: "Cancel",
      pinWrong: "Wrong PIN. Tries left before a lockout: ", locked: "Locked after too many wrong PINs, until ", notTouched: "The security key was not touched: ", notEnrolled: "No operator PIN and key are enrolled: loosening is refused.",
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
      freshness: "Versheid", rebuilt: "Onafhankelijk herbouwd", freshUntil: "Ondertekend tijdstempel geldig tot", freshNone: "Nog geen ondertekend tijdstempel gecontroleerd",
      updLede: "A/B-slots: de nieuwe versie start op proef en valt zelf terug. U installeert ze zelf, of u staat beveiligingsupdates één keer toe (Instellingen, Updates).", current: "Huidig", previous: "Vorige", floor: "Versievloer", channel: "Kanaal",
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
      chan: "Releasekanaal", chanD: "Alleen stabiel is strenger; kandidaten vragen PIN en sleutel.", stable: "Stabiel", candidate: "Kandidaat", autoCheck: "Automatisch controleren", autoCheckD: "Dagelijks: haalt alleen de ondertekende metadata van de releasehost en verifieert die.", autoSec: "Beveiligingsupdates zelf installeren", autoSecD: "U staat dit één keer toe, met uw PIN en sleutel. Alleen volledig gecontroleerde beveiligingsupdates. Werkt de nieuwe versie niet, dan komt de oude terug. Nodig: Integraties, updates van GitHub.", restartHour: "Zelf herstarten tussen", restartHourD: "Alleen als het scherm een half uur vergrendeld is en de lader erin zit. Anders start de update als u de computer weer aanzet. Na elke herstart wordt de PIN van de schijf gevraagd.", autoNow: "Beveiligingsupdates", autoOff: "U installeert ze zelf", autoWhat: { install: "Wordt geïnstalleerd", restart: "Herstart", hold: "Gestopt: kijk even", wait: "Wacht" }, autoHold: "Deze versie werkte hier niet, of kon niet worden geïnstalleerd. De vorige versie draait.", autoWait: "De lader moet erin zitten. De update start binnen uw uren, of als u de computer weer aanzet.", releaseHost: "Releasehost", releaseHostD: "Leeg: updates komen alleen van een USB-stick (het strengst).",
      telemetry: "Telemetrie", telemetryD: "Geen. Metrics, crashrapporten en synchronisatie van Chromium staan uit via beleid; het journaal gaat alleen naar de Purser Security-agent op N1.", retention: "Bewaartermijn journaal", retentionD: "Langer bewaart meer bewijs; korter vraagt PIN en sleutel.", days: "dagen",
      recLede: "De herstelsleutel van de schijf opent de statuspartitie als de TPM dat niet doet (een gewijzigde start, een nieuw moederbord). Hij wordt één keer getoond bij de eerste start, en nooit meer.", recExists: "Er is een herstelsleutel ingeschreven", recMissing: "Er is geen herstelsleutel ingeschreven",
      keySlots: "Sleutelslots", reSplit: "Opnieuw splitsen: op de offline machine npm run key-split (2 van 3), appliance/KEYS.md deel 5. Een nieuwe maken: als operator run0 systemd-cryptenroll --wipe-slot=recovery --recovery-key op de rootpartitie, en die dan splitsen.",
      reset: "Fabrieksinstellingen", resetD: "Wist de versleutelde statuspartitie (sleutels, instellingen, logboeken) bij de volgende start en begint opnieuw met de eerste start. De image zelf blijft. Vraagt de PIN, de beveiligingssleutel en de naam van de machine, getypt.", typeName: "Typ de naam van de machine", resetBtn: "Wissen en herstarten",
      authTitle: "Bevestigen met PIN en beveiligingssleutel", authLede: "Deze wijziging maakt de beveiliging van Purser OS soepeler. Ze wordt gelogd.", pinLabel: "PIN van de operator", touchStep: "Raak de beveiligingssleutel aan", pinStep: "Typ de PIN daar", codeStep: "Daarna de code van uw telefoon", screenHow: "Het scherm gaat naar het beveiligde scherm van Purser zelf. Daar ziet u deze wijziging. In dit venster vragen we nooit om uw PIN.", toScreen: "Naar het beveiligde scherm", sc_no_screen: "Het beveiligde scherm ging niet open. Er is niets gevraagd of gewijzigd.", sc_no_answer: "Er is niets bevestigd op het beveiligde scherm. Er is niets gewijzigd.", sc_wait: "Het beveiligde scherm is net gesloten zonder antwoord. Wacht een halve minuut en probeer het opnieuw.", go: "Bevestigen", cancel: "Annuleren",
      pinWrong: "Verkeerde PIN. Pogingen tot blokkering: ", locked: "Geblokkeerd na te veel verkeerde PIN's, tot ", notTouched: "De beveiligingssleutel is niet aangeraakt: ", notEnrolled: "Er zijn geen PIN en sleutel van de operator ingeschreven: soepeler maken wordt geweigerd.",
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
  // Purser OS v2's words (the screens added in v2; anything not here falls back to English).
  Object.assign(T.en, {
    gaAlert: "Alert sent to the Security agent", gaLock: "Screen locked", gaUsb: "Reject every new USB device", gaLink: "Drop the link to N1",
    verifiedCap: "Verified", notRun: "not run yet (Settings)", guard: "Guard", defense: "Defense", ask: "Ask Purser OS", repo: "Repository", fleet: "Fleet", admin: "Admin",
    gOverview: "Overview", gSecurity: "Security", gMachine: "This machine", gOrg: "Organisation",
    LIVE: "LIVE", INTEGRATED: "INTEGRATED", PROGRESS: "IN PROGRESS", PLANNED: "PLANNED", FAILED: "FAILED",
    heroEyebrow: "TRUST NETWORK", heroA: "Trust beyond", heroB: "one machine.", heroSub: "Notary N2 runs on this ThinkPad, its key sealed to this TPM. N1, Purser Cloud and the public logs check it, and each node shows its live state: green only when a live check says so.",
    fBoot: "BOOT CHAIN", fNotaries: "NOTARIES", fSigs: "CO-SIGNATURES", fSigsV: "Ed25519 + ML-DSA-65", fSigsD: "both must verify",
    lgLive: "Live", lgDown: "Down", lgUnknown: "Not checked from here",
    n2Card: "N2 · this ThinkPad", n2Role: "Purser OS · notary · TPM key host", n1Card: "N1 · France", n1Role: "hub notary · C2SP witness", n3Card: "N3", n3Role: "third notary",
    cloudRole: "Cloudflare edge · engine · checkpoints", rekorRole: "public transparency log", otsRole: "Bitcoin-anchored time-stamps",
    widgets: "Widgets", customize: "Customize", done: "Done", show: "Show", hide: "Hide", moveUp: "Move up", moveDown: "Move down", layoutSaved: "Layout saved on this screen only.",
    wSentinel: "Sentinel", wGuard: "Guard", wRepo: "CI and release", wKeys: "Keys", wLink: "Notary link", wPlatform: "Platform", wUpdate: "Update", wCerts: "Certificates", wHealth: "Disk and battery", wDefences: "Defences",
    design: "Design", operation: "Operation", trend: "Trend", trendOne: "one reading so far", noScores: "No scores from Purser Cloud yet", incidents: "incidents", proposals: "proposals", actions: "actions", none2: "none",
    ciMain: "CI on main", latest: "Latest release", running: "This machine runs it", notRunning: "This machine runs another version", age: "age", rotate: "rotate in", days2: "d", overdue: "rotate now",
    uptime: "Up for", latency: "Latency", notReported: "not reported", selftestSum: "Self-test", battery: "Battery", disk: "Disk", wear: "wear", healthPct: "Health", cycles: "cycles", certLeft: "days left",
    offFeature: "Off", offFeatureD: "Off by default. Settings, Claude switches it on (PIN and key).",
    guardLede: "What Sentinel Guard (Purser Cloud) and this appliance's own guard found: incidents, the actions taken, and proposals waiting for a person. The guard only tightens; undoing anything is the operator's, with the PIN and key.",
    localGuard: "This appliance", cloudGuard: "Purser Cloud", runGuard: "Run the guard now", confirmT: "Confirm", dismiss: "Dismiss", openInCloud: "Confirm in Purser Cloud", lastPass: "Last pass",
    scores: "Sentinel scores", nextSteps: "Advised next steps", noProposals: "No proposals waiting", noFindings: "Nothing found", notDeployed: "Sentinel Guard's endpoint is not on this Purser Cloud yet",
    defLede: "Claude researches your own systems for weaknesses, in the Firecracker sandbox, read-only. Egress only to the Anthropic API through a local proxy; the scope monitor refuses anything outside the list below. Findings are advice: they feed the guard and never change a setting.",
    defTitle: "Security research (your own systems)", scope: "Scope: your own systems only", tAppliance: "This appliance's configuration (no secrets)", tLogs: "This appliance's logs (7 days)", tRepo: "The Purser repository checkout", tHosts: "Purser's own hosts",
    question: "What should it look at?", country: "Country you are in now (ISO code)", countryOk: "I am in that country and will not run this from a non-approved one", start: "Start research", runs: "Runs", findings: "Findings", advice: "Advice", evidence: "Evidence",
    model: "Model", keySealed: "API key sealed to the TPM", keyMissing: "No API key sealed", sandboxMissing: "Not in this image: built without the research sandbox", retention: "Transcripts kept", gateD: "Off by default; for the owner's own appliance only, never offered to customers.",
    askLede: "Claude explains this machine's state from purser-status, the guard and the security log. Read-only: it has no tools, its answers are advice, and it can never change a setting.", askPh: "Why is the update on trial? What does the self-test failure mean?", askBtn: "Ask", answers: "Answers", flagged: "dropped from the answer",
    repoLede: "Purser's GitHub repository, read-only, with a fine-grained read-only token sealed to the TPM. No write actions exist here.",
    prs: "Open pull requests", review: "AI security review", codeScan: "Code scanning", depAlerts: "Dependabot", noAccess: "the token has no access", open: "open",
    fleetLede: "The notaries: N2 (this ThinkPad), N1, and N3 when it is configured. Each state from a live source, grey when none.",
    adminLede: "Roles, signed exports, policy bundles, backup and the SIEM export. Exports and bundles are signed twice (Ed25519 and ML-DSA-65); a bundle applies only when both verify and it only tightens, or with the operator's PIN and key.",
    roles: "Roles", exports: "Exports", auditExport: "Export the audit log", complianceExport: "Export the compliance evidence", asRole: "as", bundles: "Policy bundles", apply: "Apply", backup: "Backup", backupNow: "Export the configuration", restore: "Restore",
    keyBackup: "Sealed key backup", keyBackupD: "The disk's recovery key, split 2 of 3 (KEYS.md part 5). Confirm when you have checked the shares.", keyBackupBtn: "I checked the shares", lastConfirmed: "Last confirmed", siem: "SIEM export", siemD: "syslog over TLS or OTLP to the endpoint in Settings, Integrations, through the egress allowlist.",
    hssV2: "RFC 8554 (HSS/LMS), verified on this machine by the Updates centre for GitHub releases; the verifier passes the RFC's own test vectors.",
    install: "Install (PIN and key)", changelog: "Changelog", ghChecks: "Verification, each check", ghRelease: "GitHub release", ghOff: "The GitHub update check is off (Settings, Integrations).",
    sClaude: "Claude", sIntegrations: "Integrations", sBrowser: "Secure browser",
    defenseSw: "Security research (your own systems)", defenseSwD: "The Defense console. Your own systems only; read-only; advice. Switching it on loosens (PIN and key).", assistantSw: "Ask Purser OS", assistantSwD: "Read-only explanations of this machine's state. Switching it on loosens (PIN and key).",
    modelId: "Model id", modelIdD: "The model id you choose. Never built in: set it here.", apiKey: "API key", apiKeyD: "Sealed to the TPM with systemd-creds; never shown, logged or written in clear.", seal: "Seal", clear: "Remove",
    ghSw: "Repository (GitHub)", ghSwD: "CI, pull requests, alerts and releases, read-only, through the fetch proxy (api.github.com only).", ghToken: "GitHub token (fine-grained, read-only)",
    cloudSw: "Purser Cloud's Sentinel and Guard", cloudSwD: "Posture, signals and Sentinel Guard, read-only, through the fetch proxy.", cloudToken: "Purser Cloud read token",
    updSw: "Updates from GitHub Releases", updSwD: "Checks releases through the fetch proxy (api.github.com, release-assets.githubusercontent.com): SLH-DSA, HSS, SHA256SUMS, the build attestation, the rollback floor.",
    siemEp: "SIEM endpoint", siemEpD: "otlp://host:port or syslog-tls://host:port. Empty: no export (strictest).",
    browserSw: "Secure browser", browserSwD: "A separate, disposable browser for general web use: its own user and sandbox, HTTPS through a filtering proxy with a malware and phishing blocklist, no USB keys, downloads into a quarantine wiped on close. It can never reach the keys, the notary or this shell.", openBrowser: "Open the secure browser", blocklist: "Blocklist", entries: "entries",
    authAuditor: "Confirm with the auditor's PIN and key", touchStepA: "Touch the auditor's key",
  });
  Object.assign(T.nl, {
    gaAlert: "Melding naar de Security-agent", gaLock: "Scherm vergrendeld", gaUsb: "Elk nieuw USB-apparaat weigeren", gaLink: "Verbinding met N1 verbreken",
    verifiedCap: "Geverifieerd", notRun: "nog niet gedraaid (Instellingen)", guard: "Bewaking", defense: "Verdediging", ask: "Vraag Purser OS", repo: "Repository", fleet: "Vloot", admin: "Beheer",
    gOverview: "Overzicht", gSecurity: "Beveiliging", gMachine: "Deze machine", gOrg: "Organisatie",
    LIVE: "LIVE", INTEGRATED: "GEÏNTEGREERD", PROGRESS: "BEZIG", PLANNED: "GEPLAND", FAILED: "MISLUKT",
    heroEyebrow: "VERTROUWENSNETWERK", heroA: "Vertrouwen voorbij", heroB: "één machine.", heroSub: "Notaris N2 draait op deze ThinkPad, zijn sleutel verzegeld in deze TPM. N1, Purser Cloud en de publieke logboeken controleren hem, en elk knooppunt toont zijn live status: groen alleen als een live controle dat zegt.",
    fBoot: "OPSTARTKETEN", fNotaries: "NOTARISSEN", fSigs: "MEDEONDERTEKENINGEN", fSigsD: "beide moeten kloppen",
    lgLive: "Live", lgDown: "Uit", lgUnknown: "Niet van hieruit gecontroleerd",
    n2Card: "N2 · deze ThinkPad", n2Role: "Purser OS · notaris · TPM-sleutelhost", n1Card: "N1 · Frankrijk", n1Role: "hubnotaris · C2SP-getuige", n3Role: "derde notaris", lastPass: "Laatste ronde", notDeployed: "Het eindpunt van Sentinel Guard staat nog niet op deze Purser Cloud", noProposals: "Geen voorstellen", noFindings: "Niets gevonden",
    cloudRole: "Cloudflare-edge · engine · checkpoints", rekorRole: "publiek transparantielogboek", otsRole: "tijdstempels verankerd in Bitcoin",
    widgets: "Widgets", customize: "Aanpassen", done: "Klaar", show: "Tonen", hide: "Verbergen", moveUp: "Omhoog", moveDown: "Omlaag", layoutSaved: "Indeling alleen op dit scherm bewaard.",
    wSentinel: "Sentinel", wGuard: "Bewaking", wRepo: "CI en release", wKeys: "Sleutels", wLink: "Notarisverbinding", wPlatform: "Platform", wUpdate: "Update", wCerts: "Certificaten", wHealth: "Schijf en accu", wDefences: "Verdediging",
    design: "Ontwerp", operation: "Werking", trend: "Trend", trendOne: "nog één meting", noScores: "Nog geen scores van Purser Cloud", incidents: "incidenten", proposals: "voorstellen", actions: "acties", none2: "geen",
    ciMain: "CI op main", latest: "Laatste release", running: "Deze machine draait hem", notRunning: "Deze machine draait een andere versie", age: "leeftijd", rotate: "vervangen over", days2: "d", overdue: "nu vervangen",
    uptime: "Actief sinds", latency: "Vertraging", notReported: "niet gemeld", selftestSum: "Zelftest", battery: "Accu", disk: "Schijf", wear: "slijtage", healthPct: "Gezondheid", cycles: "cycli", certLeft: "dagen over",
    offFeature: "Uit", offFeatureD: "Standaard uit. Instellingen, Claude zet het aan (PIN en sleutel).",
    scores: "Sentinel-scores", nextSteps: "Aangeraden volgende stappen", localGuard: "Dit apparaat", cloudGuard: "Purser Cloud",
    defTitle: "Beveiligingsonderzoek (je eigen systemen)", sClaude: "Claude", sIntegrations: "Koppelingen", sBrowser: "Veilige browser",
  });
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
    guard: ["M12 3 4 7v6c0 4.5 3.4 7.6 8 8 4.6-.4 8-3.5 8-8V7z", "M12 8v5", "M12 16h.01"],
    defense: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z", "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", "M22 12h-4", "M6 12H2", "M12 6V2", "M12 22v-4"],
    ask: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7", "M12 15h.01"],
    repo: ["M6 3v12", "M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M18 9a9 9 0 0 1-9 9"],
    fleet: ["M3 4h18v6H3z", "M3 14h18v6H3z", "M7 7h.01", "M7 17h.01"],
    admin: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M22 21v-2a4 4 0 0 0-3-3.9", "M16 3.1a4 4 0 0 1 0 7.8"],
    up: ["M18 15l-6-6-6 6"], down: ["M6 9l6 6 6-6"],
    eyeoff: ["M17.9 17.9A10 10 0 0 1 12 20c-6.5 0-10-8-10-8a18 18 0 0 1 5.1-5.9", "M9.9 4.2A9 9 0 0 1 12 4c6.5 0 10 8 10 8a18 18 0 0 1-2.2 3.2", "M2 2l20 20"],
    sliders: ["M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M1 14h6", "M9 8h6", "M17 16h6"],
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
  // The globe: the WebGL trust globe (globe3d.js: three.js r170, served by this shell) with cards that follow their
  // nodes; the 2D globe (globe.js) where WebGL is not available. Made once, moved into Home, parked elsewhere (where
  // globe3d pauses: it renders only while Home is shown). Colours only from live answers (stateOf below).
  var WEBGL = !/[?&]gl=0\b/.test(location.search) && (function () { try { var c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })();
  var globeWrap = h("div", { class: "globe-wrap" + (WEBGL ? " g3" : "") });
  var globeCanvas = WEBGL ? null : h("canvas", { id: "globe", "data-live": JSON.stringify(["unknown", "unknown"]), role: "img", "aria-label": "Trust network" });
  var GNODES = [["n2", "n2Card", "n2Role"], ["n1", "n1Card", "n1Role"], ["n3", "n3Card", "n3Role"], ["cloud", "cloud", "cloudRole"], ["rekor", "rekor", "rekorRole"], ["ots", "ots", "otsRole"]];
  var gcards = {};
  GNODES.forEach(function (n) {
    gcards[n[0]] = h("div", { class: "gcard", "data-node": n[0] }, h("div", { class: "gt" }, h("span", { class: "dot" }), h("b"), h("span", { class: "spill" })), h("div", { class: "gs" }));
    if (WEBGL) globeWrap.appendChild(gcards[n[0]]);
  });
  function gnode(id, top) {
    var n = h("div", { class: "gnode", id: id }); n.style.top = top + "px"; return fill(n, h("span", { class: "dot", "data-state": "unknown" }), h("div", null, h("div", { class: "t" }), h("div", { class: "s" })));
  }
  var gCloud = gnode("g-cloud", 96), gRekor = gnode("g-rekor", 196), gOts = gnode("g-ots", 286);
  if (!WEBGL) { globeWrap.appendChild(globeCanvas); globeWrap.appendChild(gCloud); globeWrap.appendChild(gRekor); globeWrap.appendChild(gOts); }
  var globeLegend = h("div", { class: "legend" });
  globeWrap.appendChild(globeLegend);
  document.getElementById("park").appendChild(globeWrap);
  var globe3d = null;
  function mount3d() { if (WEBGL && !globe3d && window.PurserGlobe3D && globeWrap.isConnected && globeWrap.offsetParent) { globe3d = window.PurserGlobe3D.mount(globeWrap); globe3d.set(lastStates); } if (globe3d) globe3d.sync(); }
  document.addEventListener("purser-globe3d", function () { mount3d(); });
  function setNode(n, state, title, sub) {
    var d = n.querySelector(".dot"); d.className = "dot " + (state === "up" ? "ok" : state === "down" ? "bad" : "");
    d.setAttribute("data-state", state); n.querySelector(".t").textContent = title; n.querySelector(".s").textContent = sub;
  }
  var lastStates = {};
  /** The live state of each node, from the answers alone: up, down, or unknown (grey). */
  function stateOf(st, fleet, cloud) {
    var s = (st && st.status) || {};
    var l = cls("notary_link", s.notary_link);
    var ok = st && st.egress && st.egress.last_ok && Date.now() - Date.parse(st.egress.last_ok) < 15 * 60000;
    var n3 = fleet && fleet.nodes && fleet.nodes.filter(function (x) { return x.id === "n3"; })[0];
    var logs = cloud && cloud.ok ? cloud.public_logs : "unknown";
    return { n2: !s.boot_integrity ? "unknown" : cls("boot_integrity", s.boot_integrity) === "ok" ? "up" : "down", n1: l === "ok" ? "up" : l === "bad" ? "down" : "unknown", cloud: ok ? "up" : "unknown", rekor: logs || "unknown", ots: logs || "unknown", n3: n3 ? n3.state : "absent" };
  }
  function updateGlobe(st, fleet, cloud) {
    var S = stateOf(st, fleet, cloud), s = (st && st.status) || {};
    lastStates = S;
    var host = st && st.egress && st.egress.host ? st.egress.host : "";
    var sub = { n2: s.boot_integrity ? (S.n2 === "up" ? t("integrityOk") : s.boot_integrity) : t("noAnswer"), n1: s.notary_link || t("noAnswer"), n3: t("n3Role"), cloud: S.cloud === "up" ? t("cloudUp") + (host ? " · " + host : "") : t("cloudUnknown"), rekor: S.rekor === "up" ? t("rekorRole") : t("logsNote"), ots: S.ots === "up" ? t("otsRole") : t("logsNote") };
    GNODES.forEach(function (n) {
      var c = gcards[n[0]], k = S[n[0]];
      c.className = "gcard " + (k === "up" ? "ok" : k === "down" ? "bad" : "");
      c.querySelector(".gt b").textContent = t(n[1]);
      c.querySelector(".gs").textContent = sub[n[0]] || t(n[2]);
      var sp = c.querySelector(".spill"); sp.className = "spill " + (k === "up" ? "live" : k === "down" ? "failed" : "integrated"); sp.textContent = k === "up" ? t("LIVE") : k === "down" ? t("FAILED") : t("INTEGRATED");
    });
    if (globe3d) globe3d.set(S);
    if (globeCanvas) {
      globeCanvas.setAttribute("data-live", JSON.stringify([S.n2, S.n1]));
      setNode(gCloud, S.cloud, t("cloud") + (host ? " · " + host : ""), S.cloud === "up" ? t("cloudUp") : t("cloudUnknown"));
      setNode(gRekor, S.rekor, t("rekor"), t("logsNote"));
      setNode(gOts, S.ots, t("ots"), t("logsNote"));
    }
    fill(globeLegend, h("span", null, h("span", { class: "dot ok" }), t("lgLive")), h("span", null, h("span", { class: "dot bad" }), t("lgDown")), h("span", null, h("span", { class: "dot" }), t("lgUnknown")));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Status pills, one vocabulary everywhere: LIVE, INTEGRATED, IN PROGRESS, PLANNED, FAILED.
  function spill(kind, title) { var k = { live: "LIVE", integrated: "INTEGRATED", progress: "PROGRESS", planned: "PLANNED", failed: "FAILED" }[kind] || "PLANNED"; return h("span", { class: "spill " + kind, title: title || null, text: t(k) }); }
  function ago(iso) { var d = Date.parse(iso || ""); if (isNaN(d)) return "—"; var m = Math.round((Date.now() - d) / 60000); return m < 1 ? "now" : m < 60 ? m + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " d"; }
  function svg(tag, attrs) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, String(attrs[k])); for (var i = 2; i < arguments.length; i++) if (arguments[i]) e.appendChild(arguments[i]); return e; }
  /** A ring gauge, 0 to 100. */
  function ring(v, label, color) {
    var r = 34, c = 2 * Math.PI * r, s = svg("svg", { viewBox: "0 0 84 84", class: "ring", role: "img", "aria-label": label + " " + (v == null ? "—" : v) },
      svg("circle", { cx: 42, cy: 42, r: r, fill: "none", stroke: "rgba(157,184,255,.14)", "stroke-width": 7 }),
      v == null ? null : svg("circle", { cx: 42, cy: 42, r: r, fill: "none", stroke: color, "stroke-width": 7, "stroke-linecap": "round", "stroke-dasharray": (c * v / 100).toFixed(1) + " " + c.toFixed(1), transform: "rotate(-90 42 42)" }));
    return h("div", { class: "gauge" }, s, h("div", { class: "gv", text: v == null ? "—" : String(v) }), h("div", { class: "gl", text: label }));
  }
  /** A sparkline of the Sentinel scores' trend. */
  function spark(points, key, color) {
    var vals = (points || []).map(function (p) { return p[key]; }).filter(function (v) { return typeof v === "number"; });
    if (vals.length < 2) return h("span", { class: "faint small", text: t("trend") + ": " + t("trendOne") });
    var w = 160, hh = 34, min = Math.min.apply(null, vals) - 2, max = Math.max.apply(null, vals) + 2;
    var d = vals.map(function (v, i) { return (i ? "L" : "M") + (i * w / (vals.length - 1)).toFixed(1) + " " + (hh - (v - min) / (max - min) * hh).toFixed(1); }).join(" ");
    return svg("svg", { viewBox: "0 0 " + w + " " + hh, class: "spark" }, svg("path", { d: d, fill: "none", stroke: color, "stroke-width": 1.8 }));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Screens
  var main = document.getElementById("main");
  var ROUTES = ["home", "approvals", "guard", "defense", "ask", "notary", "fleet", "updates", "keys", "activity", "repo", "admin", "settings"];
  // Screens from other parts of Purser OS (appliance/hardening/ui/security.js: the Security Center), each with its own
  // words, the settingsd reads it needs and its view; drawn with this file's helpers, under the same CSP.
  var EXTRA = {};
  (window.PurserExtraScreens || []).forEach(function (x) {
    if (!/^[a-z]+$/.test(x.id) || ROUTES.indexOf(x.id) >= 0) return;
    EXTRA[x.id] = x; ROUTES.push(x.id);
    ["en", "nl"].forEach(function (l) { var w = (x.words && x.words[l]) || {}; Object.keys(w).forEach(function (k) { if (!(k in T[l])) T[l][k] = w[k]; }); });
  });
  function route() { var m = /^#\/([a-z]+)(?:\/([a-z]+))?/.exec(location.hash); return { page: m && ROUTES.indexOf(m[1]) >= 0 ? m[1] : "home", sub: (m && m[2]) || "" }; }

  function tile(key, label, value, detail, c) {
    return h("div", { class: "card tile " + c }, h("div", { class: "k" }, h("span", { class: "dot " + c }), label), h("div", { class: "v", text: value }), h("div", { class: "d", text: detail || "" }));
  }

  /** Amber while no security key is enrolled: PIN + the phone's code stand in for the touch (settingsd provisional). */
  function provisional(st) {
    return st && st.second_factor === "provisional" ? h("div", { class: "note warn", role: "status", "data-provisional": "1", style: "margin:0 0 18px" }, icon("alert"), h("div", null, h("b", { text: st.banner || "PROVISIONAL: no security key" }), " Loosening a setting needs your PIN and the code from your phone's authenticator; what needs the key itself stays refused. Enrol the security key at the laptop's console: run0 /usr/libexec/purser/purser-settingsd --enrol-key.")) : null;
  }
  function offline(st) {
    return st && st.ok === false ? h("div", { class: "note warn", style: "margin:0 0 18px" }, icon("alert"), h("div", null, h("b", { text: t("offline") }), " " + t("offlineD") + " (" + (st.message || st.code) + ")")) : null;
  }
  // Home: the trust globe as the hero, then the widgets (customisable and re-orderable; the layout is kept in this
  // browser's localStorage only: a convenience, never state anything depends on).
  var WIDGETS = ["sentinel", "guard", "platform", "link", "update", "repo", "keys", "certs", "health", "defences"];
  var customizing = false;
  function layout() {
    var saved;
    try { saved = JSON.parse(localStorage.getItem("purser-widgets-v1") || "null"); } catch { saved = null; }
    var list = Array.isArray(saved) ? saved.filter(function (x) { return x && WIDGETS.indexOf(x.id) >= 0; }) : [];
    WIDGETS.forEach(function (id) { if (!list.some(function (x) { return x.id === id; })) list.push({ id: id, on: true }); });
    return list;
  }
  function saveLayout(list) { try { localStorage.setItem("purser-widgets-v1", JSON.stringify(list)); } catch { /* per-viewer only */ } }
  function widget(id, title, ic, pill, body, list, idx) {
    var head = h("div", { class: "wh" }, h("div", { class: "wt" }, icon(ic), h("span", { text: title })), pill);
    var w = h("section", { class: "card widget w-" + id + (list[idx].on ? "" : " off"), "data-widget": id }, head, h("div", { class: "wb" }, body));
    if (customizing) {
      w.appendChild(h("div", { class: "wctl" },
        h("button", { class: "ibtn", title: t("moveUp"), "aria-label": t("moveUp"), disabled: idx === 0, on: { click: function () { var l = layout(); var x = l.splice(idx, 1)[0]; l.splice(idx - 1, 0, x); saveLayout(l); show(); } } }, icon("up")),
        h("button", { class: "ibtn", title: t("moveDown"), "aria-label": t("moveDown"), disabled: idx === list.length - 1, on: { click: function () { var l = layout(); var x = l.splice(idx, 1)[0]; l.splice(idx + 1, 0, x); saveLayout(l); show(); } } }, icon("down")),
        h("button", { class: "ibtn", title: list[idx].on ? t("hide") : t("show"), "aria-label": list[idx].on ? t("hide") : t("show"), on: { click: function () { var l = layout(); l[idx].on = !l[idx].on; saveLayout(l); show(); } } }, icon(list[idx].on ? "eye" : "eyeoff"))));
    }
    return w;
  }
  function kvline(k, v, c) { return h("div", { class: "kl" }, h("span", { class: "k", text: k }), h("span", { class: "v " + (c || ""), text: v })); }
  function viewHome(st, guard, repo, health, updates, fleet) {
    var s = (st && st.status) || {};
    var cloud = guard && guard.cloud;
    updateGlobe(st, fleet, cloud);
    var bi = s.boot_integrity ? cls("boot_integrity", s.boot_integrity) : "unknown";
    var lc = cls("notary_link", s.notary_link);
    var hero = h("section", { class: "card hero" },
      h("div", { class: "copy" },
        h("div", { class: "eyebrow" }, h("i"), t("heroEyebrow") + " · " + new Date().toLocaleDateString(lang === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).toUpperCase()),
        h("h1", null, t("heroA"), h("br"), h("em", { text: t("heroB") })),
        h("p", { class: "sub", text: t("heroSub") }),
        h("div", { class: "facts" },
          h("div", { class: "fact " + bi }, h("b", { text: t("fBoot") }), h("span", { text: bi === "ok" ? t("verifiedCap") : bi === "bad" ? t("notVerified") : t("noAnswer") }), h("i", { text: s.secure_boot ? "Secure Boot " + word("secure_boot", s.secure_boot, cls("secure_boot", s.secure_boot)) + " · PCR 11 " + word("pcr11_policy", s.pcr11_policy, cls("pcr11_policy", s.pcr11_policy)) : t("noAnswerD") })),
          h("div", { class: "fact " + lc }, h("b", { text: t("fNotaries") }), h("span", { text: "N1 · N2" }), h("i", { text: s.notary_link ? word("notary_link", s.notary_link, lc) : t("noAnswer") })),
          h("div", { class: "fact" }, h("b", { text: t("fSigs") }), h("span", { text: t("fSigsV") }), h("i", { text: t("fSigsD") })))),
      globeWrap);
    var list = layout();
    var W = {
      sentinel: function () {
        var sc = cloud && cloud.scores, k = !cloud ? "integrated" : cloud.ok ? "live" : "failed";
        return [t("wSentinel"), "notary", spill(k, cloud && cloud.detail), h("div", null,
          h("div", { class: "gauges" }, ring(sc ? sc.design : null, t("design"), "#6ea8ff"), ring(sc ? sc.operation : null, t("operation"), "#34d399"),
            h("div", { class: "trendbox" }, spark(cloud && cloud.trend, "operation", "#34d399"), h("div", { class: "faint small", text: cloud && cloud.as_of ? cloud.as_of : (cloud && cloud.checked_at ? t("lastCheck") + " " + ago(cloud.checked_at) : "") }))),
          cloud && cloud.ok ? null : h("div", { class: "faint small", text: (cloud && cloud.detail) || t("noScores") }))];
      },
      guard: function () {
        var lg = guard && guard.local, cg = cloud && cloud.guard;
        var prop = (lg ? lg.proposals.length : 0) + (cg ? cg.proposals.length : 0);
        var inc = (lg ? lg.findings.filter(function (f) { return f.severity !== "low"; }).length : 0) + (cg ? cg.incidents.length : 0);
        return [t("wGuard"), "guard", spill(lg && lg.at ? "live" : "integrated"), h("div", null,
          h("div", { class: "stats" }, h("div", null, h("b", { class: inc ? "warnv" : "", text: String(inc) }), h("span", { text: t("incidents") })), h("div", null, h("b", { class: prop ? "infov" : "", text: String(prop) }), h("span", { text: t("proposals") })), h("div", null, h("b", { text: String(lg ? lg.actions.length : 0) }), h("span", { text: t("actions") }))),
          h("div", { class: "faint small", text: t("lastPass") + ": " + (lg && lg.at ? ago(lg.at) : "—") }))];
      },
      platform: function () {
        var tests = cache.selftest && cache.selftest.checks; var failed = tests ? tests.filter(function (c) { return !c.ok; }).length : null;
        return [t("wPlatform"), "fp", spill(bi === "ok" ? "live" : bi === "bad" ? "failed" : "integrated"), h("div", null,
          kvline("TPM", s.tpm ? word("tpm", s.tpm, cls("tpm", s.tpm)) : t("noAnswer"), cls("tpm", s.tpm)),
          kvline("Secure Boot", s.secure_boot ? word("secure_boot", s.secure_boot, cls("secure_boot", s.secure_boot)) : t("noAnswer"), cls("secure_boot", s.secure_boot)),
          kvline("PCR 11", s.pcr11_policy ? word("pcr11_policy", s.pcr11_policy, cls("pcr11_policy", s.pcr11_policy)) : t("noAnswer"), cls("pcr11_policy", s.pcr11_policy)),
          kvline(t("selftestSum"), failed === null ? t("notRun") : failed ? failed + " " + t("failedChecks") : t("allPassed"), failed === null ? "" : failed ? "bad" : "ok"))];
      },
      link: function () {
        var lk = health && health.link;
        return [t("wLink"), "globe", spill(lc === "ok" ? "live" : lc === "bad" ? "failed" : "integrated"), h("div", null,
          kvline("N1", s.notary_link ? word("notary_link", s.notary_link, lc) : t("noAnswer"), lc),
          kvline(t("uptime"), lk && lk.up_since ? ago(lk.up_since) : "—"),
          kvline(t("latency"), lk && lk.rtt_ms != null ? lk.rtt_ms + " ms" : t("notReported")))];
      },
      update: function () {
        var g = updates && updates.github, uc = cls("boot_counting", s.boot_counting);
        return [t("wUpdate"), "updates", spill(g && g.verified ? "live" : g && g.release ? "failed" : uc === "ok" ? "live" : "progress"), h("div", null,
          kvline(t("current"), (updates && updates.current) || "—", uc),
          kvline(t("available"), g && g.release ? g.release.version + (g.verified ? " · " + t("verified") : " · " + t("notVerified")) : "—", g && g.release ? (g.verified ? "ok" : "bad") : ""),
          kvline(t("floor"), (updates && updates.floor) || "—"))];
      },
      repo: function () {
        var sn = repo && repo.snapshot, ci = sn && sn.main && sn.main[0];
        var k = !(repo && repo.enabled) ? "integrated" : sn && sn.ok ? "live" : sn ? "failed" : "progress";
        return [t("wRepo"), "repo", spill(k, sn && sn.detail), h("div", null,
          kvline(t("ciMain"), ci ? ci.workflow + " · " + (ci.conclusion || ci.status) : "—", ci ? (ci.conclusion === "success" ? "ok" : ci.conclusion ? "bad" : "") : ""),
          kvline(t("latest"), sn && sn.release ? sn.release.tag : "—"),
          kvline(t("running"), sn && sn.release ? (sn.release.current ? t("yes") : t("no")) : "—", sn && sn.release ? (sn.release.current ? "ok" : "warn") : ""))];
      },
      keys: function () {
        var ks = (health && health.keys) || [];
        return [t("wKeys"), "keys", spill(ks.length ? "live" : "integrated"), h("div", null, ks.length ? ks.slice(0, 4).map(function (k) {
          var left = k.rotate_days ? k.rotate_days - k.age_days : null;
          return kvline(k.name, t("age") + " " + k.age_days + t("days2") + (left === null ? "" : left < 0 ? " · " + t("overdue") : " · " + t("rotate") + " " + left + t("days2")), left !== null && left < 14 ? "warn" : "");
        }) : h("div", { class: "faint small", text: t("none") }))];
      },
      certs: function () {
        var cs = (health && health.certs) || [];
        return [t("wCerts"), "lock", spill(cs.length ? "live" : "integrated"), h("div", null, cs.length ? cs.map(function (c) { return kvline(c.host, c.days_left + " " + t("certLeft"), c.days_left < 14 ? "bad" : c.days_left < 30 ? "warn" : "ok"); }) : h("div", { class: "faint small", text: t("none") }))];
      },
      health: function () {
        var b = health && health.battery, d = health && health.disk;
        var pct = d && d.size ? Math.round(d.used / d.size * 100) : null;
        return [t("wHealth"), "activity", spill(b || (d && d.size) ? "live" : "integrated"), h("div", null,
          kvline(t("disk"), pct === null ? "—" : pct + "% · " + (d.wear != null ? t("wear") + " " + d.wear + "%" : "SMART —"), pct !== null && pct > 85 ? "warn" : ""),
          kvline(t("battery"), b ? b.capacity + "% · " + b.status : "—"),
          kvline(t("healthPct"), b && b.health != null ? b.health + "%" + (b.cycles != null ? " · " + b.cycles + " " + t("cycles") : "") : "—", b && b.health != null && b.health < 70 ? "warn" : ""))];
      },
      defences: function () {
        var def = [["firewall", "Firewall"], ["kiosk", "Kiosk"], ["usbguard", "USBGuard"], ["thunderbolt", "Thunderbolt"], ["kernel_cmdline", "Kernel"], ["sysctl", "Sysctl"], ["ssh", "SSH"], ["audit", "Audit"], ["autolock", "Auto-lock"], ["journal_seal", "Journal"], ["time", "NTS"], ["egress", "Egress"], ["lockdown", "Lockdown"]];
        var bad = def.filter(function (x) { return s[x[0]] && cls(x[0], s[x[0]]) === "bad"; }).length;
        return [t("wDefences"), "lock", spill(!s.firewall ? "integrated" : bad ? "failed" : "live"), h("div", { class: "defences" }, def.map(function (x) { var c = cls(x[0], s[x[0]]); return h("span", { class: "pill sm " + c, title: s[x[0]] || t("noAnswerD") }, h("span", { class: "dot" }), h("b", { text: x[1] })); }))];
      },
    };
    var grid = h("div", { class: "widgets" + (customizing ? " customizing" : "") }, list.map(function (x, i) {
      if (!x.on && !customizing) return null;
      var w = W[x.id](); return widget(x.id, w[0], w[1], w[2], w[3], list, i);
    }));
    return h("div", null, offline(st), provisional(st), hero,
      h("div", { class: "whead" }, h("h2", { text: t("widgets") }), customizing ? h("span", { class: "faint small", text: t("layoutSaved") }) : null,
        h("button", { class: "btn ghost", on: { click: function () { customizing = !customizing; show(); } } }, icon("sliders"), customizing ? t("done") : t("customize"))),
      grid);
  }

  function viewApprovals(settings) {
    var host = settings && settings.settings ? settings.settings.network.cloud_host : "";
    return h("div", null, h("h1", { class: "h1", text: t("appTitle") }), h("p", { class: "lede", text: t("appLede") }),
      h("div", { class: "card", style: "max-width:900px" }, h("h2", { text: t("cloud") }),
        host ? h("div", { class: "big mono", style: "font-size:22px;margin-bottom:16px", text: host }) : h("p", { class: "muted", text: t("noHost") }),
        h("button", { class: "btn primary", disabled: !host, on: { click: function () { window.open("https://" + host + "/", "_blank", "noopener"); } } }, icon("globe"), t("openCloud")),
        h("div", { class: "note" }, icon("info"), h("div", { text: t("egressNote") })),
        // The iPhone's passkey (profile phone-passkey): Bluetooth LE for FIDO hybrid only, for 120 s, then off again.
        h("div", { class: "row", style: "margin-top:12px;gap:8px" },
          h("button", { class: "btn", "data-call": "bluetooth.hybrid", on: { click: function () { act({ action: "bluetooth.hybrid", state: "open" }, "Bluetooth for the iPhone's passkey, 120 s"); } } }, "Use my iPhone's passkey (Bluetooth, 2 min)"),
          h("button", { class: "btn", "data-call": "bluetooth.hybrid", on: { click: function () { act({ action: "bluetooth.hybrid", state: "close" }, "Bluetooth off"); } } }, "Bluetooth off now"))));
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

  /** P07-015: what the automatic security updates last did, in one word; a version that fell back asks for a person. */
  function autoTile(a) {
    var last = a && a.on && a.state && a.state.last;
    return tile("autosec", t("autoNow"), !a || !a.on ? t("off") : last ? t("autoWhat")[last.what] : t("on"), !a || !a.on ? t("autoOff") : last ? (a.state.version || "") + (last.what === "hold" ? " · " + t("autoHold") : last.what === "wait" ? " · " + t("autoWait") : "") : hours(a.restart_hour), !a ? "unknown" : last && last.what === "hold" ? "bad" : a.on ? "ok" : "info");
  }

  function viewUpdates(u) {
    u = u || {};
    var c = u.check, g = u.github;
    var gh = h("section", { class: "card", style: "margin-top:18px" },
      h("div", { class: "ch" }, h("h2", { text: t("ghRelease") + " · agamemnon-coder/x402-business-agents" }), spill(!u.github_on ? "integrated" : !g ? "progress" : g.verified ? "live" : "failed", g && g.detail)),
      !u.github_on ? h("p", { class: "muted", text: t("ghOff") }) : !g ? h("p", { class: "muted", text: t("running") }) :
        h("div", { class: "two" },
          h("div", null,
            g.release ? h("div", null, h("div", { class: "big", text: g.release.version }), h("div", { class: "faint small", text: g.release.tag + " · " + (g.release.published_at || "").replace("T", " ").slice(0, 16) + (g.release.prerelease ? " · candidate" : "") })) : h("p", { class: "muted", text: g.detail }),
            h("h3", { style: "margin-top:16px", text: t("changelog") }),
            h("pre", { class: "changelog", text: g.release ? (g.release.changelog || "—") : "—" })),
          h("div", null, h("h3", { text: t("ghChecks") }),
            h("div", { class: "checks" }, (g.checks || []).map(function (k) { return h("div", { class: "check " + (k.ok ? "ok" : "bad") }, h("span", { class: "verdict " + (k.ok ? "accept" : "drop"), text: k.ok ? "PASS" : "FAIL" }), h("div", null, h("b", { text: k.label }), h("div", { class: "small muted", text: k.detail }))); })),
            h("div", { class: "actions-row" },
              h("button", { class: "btn", on: { click: function (ev) { ev.currentTarget.disabled = true; act({ action: "fetch.now" }, t("checkNow")); } } }, icon("updates"), t("checkNow")),
              h("button", { class: "btn primary", disabled: !(g.verified && g.release), on: { click: function () { act({ action: "update.install", version: g.release.version }, t("install") + ": " + g.release.version); } } }, icon("fp"), t("install"))))));
    return h("div", null, h("h1", { class: "h1", text: t("updates") }), h("p", { class: "lede", text: t("updLede") }),
      h("div", { class: "three" },
        tile("cur", t("current"), u.current || "—", (u.slots || []).filter(function (s) { return s.version === u.current; }).map(function (s) { return s.tries; })[0] || "", u.current ? "ok" : "unknown"),
        tile("prev", t("previous"), u.previous ? u.previous.version : "—", u.previous ? u.previous.tries : "", u.previous ? "info" : "unknown"),
        tile("floor", t("floor"), u.floor || "—", t("channel") + ": " + (u.channel || "stable"), "info"),
        autoTile(u.auto),
        // appliance/hardening: the release's signed timestamp (TUF-style freshness), as purser-update-verify last saw it.
        tile("fresh", t("freshness"), u.freshness ? (u.freshness.ok ? "v" + u.freshness.version + " · " + u.freshness.days_left + " d" : u.freshness.code) : "—", u.freshness ? (u.freshness.ok ? t("freshUntil") + " " + String(u.freshness.expires).slice(0, 10) : u.freshness.reason) : t("freshNone"), u.freshness ? (u.freshness.ok ? (u.freshness.days_left < 3 ? "warn" : "ok") : "bad") : "unknown"),
        tile("rebuilt", t("rebuilt"), u.rebuild ? (u.rebuild.rebuilt ? t("yes") : t("no")) : "—", u.rebuild ? u.rebuild.detail : "", u.rebuild ? (u.rebuild.rebuilt ? "ok" : "warn") : "unknown")),
      gh,
      h("div", { class: "two", style: "margin-top:18px" },
        h("div", { class: "card" }, h("h2", { text: t("lastCheck") + " · release host / USB" }),
          kvs([[t("lastCheck"), c ? c.checked_at : "—"], ["Source", c ? c.source : "—"], [t("available"), c && c.available ? c.available : "—"], [t("lastVerified"), u.last_verified_boot ? u.last_verified_boot.at : t("never")]]),
          h("div", { style: "margin-top:16px;display:flex;gap:10px;align-items:center" },
            h("button", { class: "btn", on: { click: function (ev) { ev.currentTarget.disabled = true; act({ action: "update.check" }, t("checkNow")); } } }, icon("updates"), t("checkNow"))),
          h("div", { class: "note" }, icon("info"), h("div", { text: t("installNote") }))),
        h("div", { class: "card" }, h("h2", { text: t("verification") }),
          h("div", { class: "rows" },
            h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: t("slh") }), h("div", { class: "desc", text: c ? c.detail : "—" })), h("span", { class: "tag " + (c && c.verified ? "ok" : c && c.source !== "usb" ? "bad" : ""), text: c && c.verified ? t("verified") : c && c.source === "usb" ? t("notCheckedUsb") : c ? t("notVerified") : "—" })),
            h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: t("hss") }), h("div", { class: "desc", text: t("hssV2") })), h("span", { class: "tag", text: "HSS" }))))));
  }

  function viewKeys(k) {
    k = k || {};
    var kh = k.keyHost || {};
    return h("div", null, h("h1", { class: "h1", text: t("keys") }), h("p", { class: "lede", text: t("keysLede") }), provisional(k),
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
  // Guard: Sentinel Guard (Purser Cloud) and this appliance's own guard.
  var SEV = { critical: "bad", high: "bad", medium: "warn", low: "info" };
  /** The guard's four actions, in words. */
  function actName(a) { return t({ alert: "gaAlert", lock_screen: "gaLock", block_usb: "gaUsb", drop_link: "gaLink" }[a] || a); }
  function sevTag(s) { return h("span", { class: "tag " + (SEV[s] || ""), text: s }); }
  function viewGuard(g) {
    g = g || {};
    var lg = g.local || { findings: [], actions: [], proposals: [], at: "" }, cl = g.cloud;
    var cg = cl && cl.guard;
    var local = h("section", { class: "card" },
      h("div", { class: "ch" }, h("h2", { text: t("localGuard") }), spill(lg.at ? "live" : "integrated")),
      h("div", { class: "faint small", text: t("lastPass") + ": " + (lg.at ? lg.at.replace("T", " ").slice(0, 19) + " UTC" : "—") }),
      h("h3", { class: "sh", text: t("proposals") }),
      lg.proposals.length ? h("div", { class: "list" }, lg.proposals.map(function (p) {
        return h("div", { class: "item" }, h("div", null, h("b", { text: actName(p.action) }), h("div", { class: "small muted", text: p.reason })),
          h("div", { class: "acts" }, h("button", { class: "btn primary sm", on: { click: function () { act({ action: "guard.confirm", id: p.id }, t("confirmT") + ": " + actName(p.action) + " (" + p.reason + ")"); } } }, icon("fp"), t("confirmT")),
            h("button", { class: "btn sm", on: { click: function () { act({ action: "guard.dismiss", id: p.id }, t("dismiss")); } } }, t("dismiss"))));
      })) : h("p", { class: "faint small", text: t("noProposals") }),
      h("h3", { class: "sh", text: t("incidents") }),
      lg.findings.length ? h("div", { class: "list" }, lg.findings.slice().reverse().slice(0, 8).map(function (f) { return h("div", { class: "item" }, h("div", null, h("b", { text: f.summary }), h("div", { class: "small faint", text: f.kind + " · " + ago(f.at) })), sevTag(f.severity)); })) : h("p", { class: "faint small", text: t("noFindings") }),
      h("h3", { class: "sh", text: t("actions") }),
      lg.actions.length ? h("div", { class: "list" }, lg.actions.slice().reverse().slice(0, 6).map(function (a) { return h("div", { class: "item" }, h("div", null, h("b", { text: actName(a.action) }), h("div", { class: "small faint", text: a.reason + " · " + ago(a.at) })), h("span", { class: "tag " + (a.status === "done" ? "ok" : "bad"), text: a.status })); })) : h("p", { class: "faint small", text: t("none2") }),
      h("div", { class: "actions-row" }, h("button", { class: "btn", on: { click: function () { act({ action: "guard.run" }, t("runGuard")); } } }, icon("guard"), t("runGuard"))));
    var sc = cl && cl.scores;
    var host = cl && cl.host;
    var cloud = h("section", { class: "card" },
      h("div", { class: "ch" }, h("h2", { text: t("cloudGuard") + (host ? " · " + host : "") }), spill(!cl ? "integrated" : !cl.ok ? "failed" : cg && cg.deployed ? "live" : "planned", cl && cl.detail)),
      cl && cl.detail ? h("div", { class: "note warn" }, icon("info"), h("div", { text: cl.detail })) : null,
      h("h3", { class: "sh", text: t("scores") }),
      h("div", { class: "gauges" }, ring(sc ? sc.design : null, t("design"), "#6ea8ff"), ring(sc ? sc.operation : null, t("operation"), "#34d399"), h("div", { class: "trendbox" }, spark(cl && cl.trend, "operation", "#34d399"), h("div", { class: "faint small", text: cl && cl.checked_at ? t("lastCheck") + " " + ago(cl.checked_at) : "" }))),
      h("h3", { class: "sh", text: t("nextSteps") }),
      h("ol", { class: "steps3" }, (cl && cl.next_steps && cl.next_steps.length ? cl.next_steps : ["—"]).map(function (x) { return h("li", { text: x }); })),
      h("h3", { class: "sh", text: t("incidents") }),
      cg && cg.incidents.length ? h("div", { class: "list" }, cg.incidents.slice(0, 8).map(function (f) { return h("div", { class: "item" }, h("div", null, h("b", { text: f.summary || f.kind }), h("div", { class: "small faint", text: f.kind + " · " + ago(f.at) })), sevTag(f.severity)); })) : h("p", { class: "faint small", text: cg && cg.deployed ? t("noFindings") : t("notDeployed") }),
      h("h3", { class: "sh", text: t("proposals") }),
      cg && cg.proposals.length ? h("div", { class: "list" }, cg.proposals.map(function (p) { return h("div", { class: "item" }, h("div", null, h("b", { text: p.action + " · " + p.target }), h("div", { class: "small faint", text: ago(p.at) })),
        h("button", { class: "btn sm", disabled: !host, on: { click: function () { window.open("https://" + host + "/", "_blank", "noopener"); } } }, icon("globe"), t("openInCloud"))); })) : h("p", { class: "faint small", text: t("noProposals") }));
    return h("div", null, h("h1", { class: "h1", text: t("guard") }), h("p", { class: "lede", text: t("guardLede") }), h("div", { class: "two" }, local, cloud));
  }

  // Defense: "Security research (your own systems)".
  function viewDefense(d) {
    d = d || {};
    var gate = !d.enabled ? ["integrated", t("offFeature") + ": " + t("offFeatureD")] : !d.sandbox ? ["planned", t("sandboxMissing")] : !d.key ? ["integrated", t("keyMissing")] : !d.model ? ["integrated", t("modelIdD")] : null;
    var boxes = {}, labels = { "appliance-config": t("tAppliance"), "appliance-logs": t("tLogs"), repo: t("tRepo"), hosts: t("tHosts") };
    var q = h("textarea", { class: "input area", rows: "4", maxlength: "2000", "aria-label": t("question"), placeholder: "Where could the firewall or the kiosk's policies be tightened?" });
    var ctry = h("input", { class: "input short mono", maxlength: "2", "aria-label": t("country"), placeholder: "NL" });
    var ok = h("input", { type: "checkbox", "aria-label": t("countryOk") });
    var form = h("section", { class: "card" }, h("div", { class: "ch" }, h("h2", { text: t("defTitle") }), spill(gate ? gate[0] : "live", gate ? gate[1] : "")),
      gate ? h("div", { class: "note warn" }, icon("info"), h("div", { text: gate[1] + " " + t("gateD") })) : null,
      h("h3", { class: "sh", text: t("scope") }),
      h("div", { class: "targets" }, (d.targets || []).map(function (x) { boxes[x] = h("input", { type: "checkbox", checked: x !== "hosts" }); return h("label", { class: "target" }, boxes[x], h("span", null, h("b", { text: labels[x] || x }), h("span", { class: "mono faint", text: " " + x + (x === "hosts" && d.own_hosts && d.own_hosts.length ? ": " + d.own_hosts.join(", ") : "") }))); })),
      h("label", { class: "small muted", text: t("question") }), q,
      h("div", { class: "row2" }, h("label", { class: "small muted", text: t("country") }), ctry, h("label", { class: "chk small" }, ok, t("countryOk"))),
      h("div", { class: "actions-row" }, h("button", { class: "btn primary", disabled: !!gate, on: { click: function () {
        var targets = Object.keys(boxes).filter(function (k) { return boxes[k].checked; });
        act({ action: "defense.run", targets: targets, question: q.value, country: ctry.value.trim().toUpperCase(), confirm: ok.checked ? "yes" : "no" }, t("defTitle") + ": " + targets.join(", "));
      } } }, icon("defense"), t("start"))),
      h("div", { class: "kvrow small faint" }, h("span", { text: t("model") + ": " + (d.model || "—") }), h("span", { text: d.key ? t("keySealed") : t("keyMissing") }), h("span", { text: t("retention") + ": " + (d.retention_days || 90) + " " + t("days") + " (min. 30)" })));
    var res = h("section", { class: "card" }, h("div", { class: "ch" }, h("h2", { text: t("findings") }), spill((d.findings || []).length ? "live" : "integrated")),
      (d.findings || []).length ? h("div", { class: "list" }, d.findings.slice(0, 10).map(function (f) { return h("div", { class: "item col" }, h("div", { class: "it" }, h("b", { text: f.title }), sevTag(f.severity)), h("div", { class: "small muted", text: t("advice") + ": " + f.advice }), h("div", { class: "small faint mono", text: f.target + " · " + f.evidence })); })) : h("p", { class: "faint small", text: t("noFindings") }),
      h("h3", { class: "sh", text: t("runs") }),
      (d.runs || []).length ? h("table", null, h("tbody", null, d.runs.map(function (r) { return h("tr", null, h("td", { class: "mono", text: r.id }), h("td", { text: (r.targets || []).join(", ") }), h("td", { class: "mono", text: (r.at || "").replace("T", " ").slice(0, 16) })); }))) : h("p", { class: "faint small", text: t("none") }));
    return h("div", null, h("h1", { class: "h1", text: t("defense") }), h("p", { class: "lede", text: t("defLede") }), h("div", { class: "two" }, form, res));
  }

  // Ask Purser OS: read-only explanations.
  function viewAsk(a) {
    a = a || {};
    var gate = !a.enabled ? t("offFeature") + ": " + t("offFeatureD") : !a.key ? t("keyMissing") : !a.model ? t("modelIdD") : "";
    var q = h("textarea", { class: "input area", rows: "3", maxlength: "1000", "aria-label": t("ask"), placeholder: t("askPh") });
    return h("div", null, h("h1", { class: "h1", text: t("ask") }), h("p", { class: "lede", text: t("askLede") }),
      h("section", { class: "card" }, h("div", { class: "ch" }, h("h2", { text: t("ask") + (a.model ? " · " + a.model : "") }), spill(gate ? "integrated" : "live", gate)),
        gate ? h("div", { class: "note warn" }, icon("info"), h("div", { text: gate })) : null, q,
        h("div", { class: "actions-row" }, h("button", { class: "btn primary", disabled: !!gate, on: { click: function () { act({ action: "assistant.ask", question: q.value }, t("ask")); } } }, icon("ask"), t("askBtn")))),
      h("section", { class: "card", style: "margin-top:18px" }, h("h2", { text: t("answers") }),
        (a.answers || []).length ? a.answers.map(function (x) { return h("div", { class: "answer" }, h("div", { class: "q", text: x.question || "" }), h("div", { class: "a", text: x.text }), h("div", { class: "faint small", text: (x.model || "") + " · " + ago(x.at) + (x.flagged && x.flagged.length ? " · " + x.flagged.join(", ") + " (" + t("flagged") + ")" : "") })); }) : h("p", { class: "faint small", text: t("none") })));
  }

  // Repository: read-only GitHub.
  function counts(o) { return Object.keys(o || {}).map(function (k) { return k + " " + o[k]; }).join(" · ") || "0"; }
  function verdictTag(v) { return h("span", { class: "tag " + (v === "passed" ? "ok" : v === "findings" ? "bad" : v === "running" ? "warn" : ""), text: v }); }
  function viewRepo(r) {
    r = r || {};
    var s = r.snapshot;
    var k = !r.enabled ? "integrated" : !r.token ? "integrated" : s && s.ok ? "live" : s ? "failed" : "progress";
    var head = h("section", { class: "card" }, h("div", { class: "ch" }, h("h2", { text: (s && s.repo) || "agamemnon-coder/x402-business-agents" }), spill(k, s && s.detail)),
      !r.enabled || !r.token ? h("div", { class: "note warn" }, icon("info"), h("div", { text: !r.enabled ? t("ghSwD") + " " + t("offFeatureD") : t("ghToken") + ": " + t("keyMissing") })) : s && !s.ok ? h("div", { class: "note warn" }, icon("alert"), h("div", { text: s.detail })) : null,
      h("div", { class: "three" },
        tile("ci", t("ciMain"), s && s.main && s.main[0] ? (s.main[0].conclusion || s.main[0].status) : "—", s && s.main && s.main[0] ? s.main[0].workflow + " · " + ago(s.main[0].updated_at) : "", s && s.main && s.main[0] ? (s.main[0].conclusion === "success" ? "ok" : "bad") : "unknown"),
        tile("rel", t("latest"), s && s.release ? s.release.tag : "—", s && s.release ? (s.release.current ? t("running") : t("notRunning")) : "", s && s.release ? (s.release.current ? "ok" : "warn") : "unknown"),
        tile("alerts", t("codeScan") + " · " + t("depAlerts"), s ? (s.code_scanning.open + s.dependabot.open) + " " + t("open") : "—", s ? t("codeScan") + " " + (s.code_scanning.access ? s.code_scanning.open + (s.code_scanning.open ? " (" + counts(s.code_scanning.by_severity) + ")" : "") : t("noAccess")) + " · " + t("depAlerts") + " " + (s.dependabot.access ? s.dependabot.open + (s.dependabot.open ? " (" + counts(s.dependabot.by_severity) + ")" : "") : t("noAccess")) : "", s && (s.code_scanning.open + s.dependabot.open) ? "warn" : s ? "ok" : "unknown")));
    var runs = h("section", { class: "card" }, h("h2", { text: t("ciMain") }), h("div", { class: "defences" }, ((s && s.main) || []).map(function (w) { var c = w.conclusion === "success" ? "ok" : w.conclusion ? "bad" : "warn"; return h("span", { class: "pill sm " + c, title: w.updated_at }, h("span", { class: "dot" }), h("b", { text: w.workflow }), h("span", { class: "muted", text: " · " + (w.conclusion || w.status) })); })));
    var prs = h("section", { class: "card" }, h("h2", { text: t("prs") }),
      h("table", null, h("thead", null, h("tr", null, ["#", "", "CI", t("review"), ""].map(function (x) { return h("th", { text: x }); }))),
        h("tbody", null, s && s.pulls && s.pulls.length ? s.pulls.map(function (p) { return h("tr", null, h("td", { class: "mono", text: "#" + p.number }), h("td", null, h("div", { text: p.title }), h("div", { class: "small faint", text: p.author + (p.draft ? " · draft" : "") + " · " + ago(p.updated_at) })), h("td", null, h("span", { class: "tag " + (p.ci === "success" ? "ok" : p.ci === "failure" ? "bad" : p.ci === "running" ? "warn" : ""), text: p.ci })), h("td", null, verdictTag(p.review)), h("td")); }) : h("tr", null, h("td", { colspan: "5", class: "muted", text: t("none") })))));
    return h("div", null, h("h1", { class: "h1", text: t("repo") }), h("p", { class: "lede", text: t("repoLede") }), head, h("div", { class: "two", style: "margin-top:18px" }, runs, prs));
  }

  // Fleet: N1, N2, N3.
  function viewFleet(f) {
    f = f || {};
    return h("div", null, h("h1", { class: "h1", text: t("fleet") }), h("p", { class: "lede", text: t("fleetLede") }),
      h("div", { class: "three" }, (f.nodes || []).map(function (n) {
        var k = n.state === "up" ? "live" : n.state === "down" ? "failed" : "integrated";
        return h("section", { class: "card node" }, h("div", { class: "ch" }, h("h2", { text: n.name }), spill(k)), h("div", { class: "big", text: n.id.toUpperCase() }), h("div", { class: "muted small", text: n.role }), h("div", { class: "small faint", style: "margin-top:8px", text: n.detail }));
      })));
  }

  // Admin: roles, exports, bundles, backup, SIEM.
  function viewAdmin(a) {
    a = a || {};
    var role = h("select", { class: "input short", "aria-label": t("asRole") }, h("option", { value: "auditor", text: "auditor" }), h("option", { value: "operator", text: "operator" }));
    return h("div", null, h("h1", { class: "h1", text: t("admin") }), h("p", { class: "lede", text: t("adminLede") }),
      h("div", { class: "three" }, (a.roles || []).map(function (r) {
        return h("section", { class: "card role" }, h("div", { class: "ch" }, h("h2", { text: r.role }), spill(r.enrolled ? "live" : "integrated")), h("div", { class: "small muted", text: r.credential }), h("ul", { class: "can" }, r.can.map(function (x) { return h("li", { text: x }); })));
      })),
      h("div", { class: "two", style: "margin-top:18px" },
        h("section", { class: "card" }, h("h2", { text: t("exports") }),
          h("div", { class: "actions-row" }, h("span", { class: "small muted", text: t("asRole") }), role,
            h("button", { class: "btn", on: { click: function () { act({ action: "audit.export", role: role.value }, t("auditExport"), role.value); } } }, icon("activity"), t("auditExport")),
            h("button", { class: "btn", on: { click: function () { act({ action: "compliance.export", role: role.value }, t("complianceExport"), role.value); } } }, icon("approvals"), t("complianceExport"))),
          h("table", { style: "margin-top:12px" }, h("tbody", null, (a.exports || []).length ? a.exports.map(function (x) { return h("tr", null, h("td", { class: "mono", text: x.file }), h("td", { class: "mono faint", text: (x.at || "").replace("T", " ").slice(0, 16) }), h("td", null, /^backup-/.test(x.file) ? h("button", { class: "btn sm", on: { click: function () { act({ action: "backup.restore", file: x.file }, t("restore") + ": " + x.file); } } }, t("restore")) : h("span", { class: "tag", text: "Ed25519 + ML-DSA-65" }))); }) : h("tr", null, h("td", { class: "muted", text: t("none") })))),
          h("div", { class: "note" }, icon("info"), h("div", { text: "/var/lib/purser/exports · device key " + (a.device_key || "—") }))),
        h("section", { class: "card" }, h("h2", { text: t("bundles") }),
          h("table", null, h("tbody", null, (a.bundles || []).length ? a.bundles.map(function (b) { return h("tr", null, h("td", { class: "mono", text: b.file }), h("td", { class: "small", text: b.ok ? "seq " + b.seq + " · " + (b.settings || []).join(", ") : b.reason }), h("td", null, h("button", { class: "btn sm", disabled: !b.ok, on: { click: function () { act({ action: "bundle.apply", file: b.file }, t("bundles") + ": " + b.file); } } }, t("apply")))); }) : h("tr", null, h("td", { class: "muted", text: t("none") + " · /var/lib/purser/bundles/incoming" })))),
          h("div", { class: "small faint", style: "margin-top:10px", text: "admin keys: " + ((a.admin_keys || []).join(", ") || "—") + " · last seq " + (a.bundle_seq || 0) }))),
      h("div", { class: "two", style: "margin-top:18px" },
        h("section", { class: "card" }, h("h2", { text: t("backup") }),
          h("div", { class: "actions-row" }, h("button", { class: "btn", on: { click: function () { act({ action: "backup.export" }, t("backupNow")); } } }, icon("updates"), t("backupNow"))),
          h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: t("keyBackup") }), h("div", { class: "desc", text: t("keyBackupD") }), h("div", { class: "small " + (a.key_backup && Date.now() - Date.parse(a.key_backup) < 180 * 86400000 ? "faint" : "warnv"), text: t("lastConfirmed") + ": " + (a.key_backup ? a.key_backup.slice(0, 10) : t("never")) })),
            h("button", { class: "btn", on: { click: function () { act({ action: "backup.confirm_keys" }, t("keyBackupBtn")); } } }, t("keyBackupBtn")))),
        h("section", { class: "card" }, h("div", { class: "ch" }, h("h2", { text: t("siem") }), spill(!a.siem_endpoint ? "integrated" : a.siem && a.siem.ok ? "live" : a.siem ? "failed" : "progress")),
          h("p", { class: "small muted", text: t("siemD") }),
          kvs([["Endpoint", a.siem_endpoint || "—"], [t("lastCheck"), a.siem ? a.siem.at + " · " + (a.siem.ok ? a.siem.sent + " sent" : "failed") : "—"]]))));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Settings
  var SUBS = [["selftest", "sSelftest", "approvals"], ["lock", "sLock", "lock"], ["usb", "sUsb", "usb"], ["radios", "sRadios", "wifi"], ["network", "sNetwork", "globe"], ["time", "sTime", "clock"], ["updates", "sUpdates", "updates"], ["privacy", "sPrivacy", "eye"], ["claude", "sClaude", "ask"], ["integrations", "sIntegrations", "repo"], ["browser", "sBrowser", "globe"], ["recovery", "sRecovery", "lifebuoy"], ["danger", "sDanger", "alert"]];
  function rules() { return h("div", null, h("span", { class: "rule" }, icon("lock"), t("ruleTight")), h("span", { class: "rule" }, icon("fp"), t("ruleLoose"))); }
  function srow(label, desc, control, writes) {
    return h("div", { class: "row" }, h("div", null, h("div", { class: "label", text: label }), h("div", { class: "desc", text: desc }),
      writes && writes.length ? h("div", { class: "writes" }, writes.map(function (w) { return h("span", { text: w }); })) : null), control);
  }
  function defWrites(st, key) { var d = (st.defs || []).filter(function (x) { return x.key === key; })[0]; return d ? d.writes : []; }
  var SEGLABEL = { "lock.lid": "lid", "lock.idle_minutes": "idle", "time.min_sources": "minSources", "updates.channel": "chan", "updates.restart_hour": "restartHour", "privacy.journal_days": "retention" };
  function seg(key, options, current, fmt) {
    return h("div", { class: "seg", role: "group" }, options.map(function (o) {
      return h("button", { "aria-pressed": String(o === current), on: { click: function () { if (o !== current) change(key, o, t(SEGLABEL[key] || key) + ": " + fmt(current) + " → " + fmt(o)); } } }, fmt(o));
    }));
  }
  function hours(v) { return ("0" + v).slice(-2) + ":00–" + ("0" + ((v + 3) % 24)).slice(-2) + ":00 UTC"; }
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
      rows.appendChild(srow(t("autoSec"), t("autoSecD"), sw("updates.auto_security", s.updates.auto_security, t("autoSec")), defWrites(st, "updates.auto_security")));
      if (s.updates.auto_security) rows.appendChild(srow(t("restartHour"), t("restartHourD"), seg("updates.restart_hour", [0, 2, 4, 12, 20, 22], s.updates.restart_hour, hours), []));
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
    } else if (sub === "claude") {
      more("claude", function (c) {
        var key = h("input", { class: "input mono", type: "password", autocomplete: "off", spellcheck: "false", placeholder: c.sealed && c.sealed.anthropic ? "•••••••• (" + t("keySealed") + ")" : "sk-ant-…", "aria-label": t("apiKey") });
        var model = h("input", { class: "input mono", value: s.claude.model, spellcheck: "false", placeholder: "claude-…", "aria-label": t("modelId") });
        return h("div", { class: "rows" },
          srow(t("defenseSw"), t("defenseSwD") + " " + t("gateD"), sw("features.defense", s.features.defense, t("defenseSw")), defWrites(st, "features.defense")),
          srow(t("assistantSw"), t("assistantSwD"), sw("features.assistant", s.features.assistant, t("assistantSw")), defWrites(st, "features.assistant")),
          srow(t("modelId"), t("modelIdD"), h("div", { style: "display:flex;gap:8px" }, model, h("button", { class: "btn", on: { click: function () { change("claude.model", model.value.trim(), t("modelId") + ": " + (s.claude.model || "—") + " → " + (model.value.trim() || "—")); } } }, t("save"))), defWrites(st, "claude.model")),
          srow(t("apiKey"), t("apiKeyD"), h("div", { style: "display:flex;gap:8px" }, key,
            h("button", { class: "btn", on: { click: function () { var v = key.value; key.value = ""; act({ action: "secret.set", name: "anthropic", value: v }, t("seal") + ": " + t("apiKey")); } } }, icon("lock"), t("seal")),
            h("button", { class: "btn", disabled: !(c.sealed && c.sealed.anthropic), on: { click: function () { act({ action: "secret.clear", name: "anthropic" }, t("clear") + ": " + t("apiKey")); } } }, t("clear"))), ["/etc/credstore.encrypted/purser-sandbox.anthropic-api-key (TPM2)"]));
      });
    } else if (sub === "integrations") {
      more("claude", function (c) {
        function token(name, label) {
          var inp = h("input", { class: "input mono", type: "password", autocomplete: "off", spellcheck: "false", placeholder: c.sealed && c.sealed[name] ? "•••••••• (" + t("keySealed") + ")" : "", "aria-label": label });
          return h("div", { style: "display:flex;gap:8px" }, inp,
            h("button", { class: "btn", on: { click: function () { var v = inp.value; inp.value = ""; act({ action: "secret.set", name: name, value: v }, t("seal") + ": " + label); } } }, icon("lock"), t("seal")),
            h("button", { class: "btn", disabled: !(c.sealed && c.sealed[name]), on: { click: function () { act({ action: "secret.clear", name: name }, t("clear") + ": " + label); } } }, t("clear")));
        }
        var ep = h("input", { class: "input mono", value: s.siem.endpoint, spellcheck: "false", placeholder: "otlp://siem.example:4318", "aria-label": t("siemEp") });
        return h("div", { class: "rows" },
          srow(t("ghSw"), t("ghSwD"), sw("integrations.github", s.integrations.github, t("ghSw")), defWrites(st, "integrations.github")),
          srow(t("ghToken"), t("apiKeyD"), token("github", t("ghToken")), ["/etc/credstore.encrypted/purser-fetch.github-token (TPM2)"]),
          srow(t("updSw"), t("updSwD"), sw("integrations.updates_github", s.integrations.updates_github, t("updSw")), defWrites(st, "integrations.updates_github")),
          srow(t("cloudSw"), t("cloudSwD"), sw("integrations.cloud_guard", s.integrations.cloud_guard, t("cloudSw")), defWrites(st, "integrations.cloud_guard")),
          srow(t("cloudToken"), t("apiKeyD"), token("cloud", t("cloudToken")), ["/etc/credstore.encrypted/purser-fetch.cloud-token (TPM2)"]),
          srow(t("siemEp"), t("siemEpD"), h("div", { style: "display:flex;gap:8px" }, ep, h("button", { class: "btn", on: { click: function () { change("siem.endpoint", ep.value.trim().toLowerCase(), t("siemEp") + ": " + (s.siem.endpoint || "—") + " → " + (ep.value.trim() || "—")); } } }, t("save"))), defWrites(st, "siem.endpoint")));
      });
    } else if (sub === "browser") {
      rows.appendChild(srow(t("browserSw"), t("browserSwD"), sw("features.browser", s.features.browser, t("browserSw")), defWrites(st, "features.browser")));
      more("browser", function (b) {
        return h("div", { class: "rows" }, srow(t("blocklist"), b.blocklist && b.blocklist.ok ? b.blocklist.entries + " " + t("entries") + " · Phishing Army (pinned per signed release)" : (b.blocklist && b.blocklist.reason) || "—", h("span", { class: "tag " + (b.blocklist && b.blocklist.ok ? "ok" : "bad"), text: b.blocklist && b.blocklist.ok ? "OK" : "—" }), ["/usr/lib/purser/web-blocklist/domains.txt"]),
          srow(t("openBrowser"), "tty3 · purser-web · 127.0.0.1:8460", h("button", { class: "btn primary", disabled: !s.features.browser, on: { click: function () { act({ action: "browser.open" }, t("openBrowser")); } } }, icon("globe"), t("openBrowser")), ["purser-browser.service"]));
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
    if (r.code === "not_confirmed") return r.why ? t("sc_" + r.why) : r.message;
    return t("failed") + (r.message || r.code);
  }
  function done(r) {
    if (r.ok) { toast(t("applied") + (r.effect === "next boot" ? " · " + t("effectNext") : "")); show(); return true; }
    return false;
  }
  function change(key, value, what) { send("/api/change", { key: key, value: value }, what); }
  function act(body, what, role) { send("/api/action", body, what, role); }
  function send(path, body, what, role) {
    post(path, body).then(function (r) {
      if (done(r)) return;
      if (r.code === "pin_required") return authDialog(path, body, what, role, r.second_factor === "totp");
      toast(explain(r), true);
    });
  }
  /** The PIN is never typed in this window: settingsd shows the change on a screen of its own and asks for it there. */
  function authDialog(path, body, what, role, totp) {
    var auditor = role === "auditor", err = h("div", { class: "err" }), modal;
    function submit() {
      go.disabled = true; err.textContent = "";
      var b = JSON.parse(JSON.stringify(body)); b.on_screen = true;
      post(path, b).then(function (r) { if (done(r)) { modal.remove(); return; } go.disabled = false; err.textContent = explain(r); });
    }
    var go = h("button", { class: "btn primary", on: { click: submit } }, icon("fp"), t("toScreen"));
    modal = h("div", { class: "modal", role: "dialog", "aria-modal": "true" },
      h("div", { class: "card dialog" }, h("h3", { class: "dt", text: auditor ? t("authAuditor") : t("authTitle") }), h("div", { class: "muted", text: t("authLede") }),
        h("div", { class: "what" }, what || ""), h("div", { text: t("screenHow") }),
        h("div", { class: "steps" }, h("div", { class: "step on" }, h("span", { class: "dot info" }), "1 · " + t("pinStep")), h("div", { class: "step on" }, h("span", { class: "dot info" }), "2 · " + (totp ? t("codeStep") : auditor ? t("touchStepA") : t("touchStep")))), err,
        h("div", { class: "actions" }, h("button", { class: "btn", on: { click: function () { modal.remove(); } } }, t("cancel")), go)));
    modal.addEventListener("keydown", function (e) { if (e.key === "Escape") modal.remove(); });
    document.body.appendChild(modal); go.focus();
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Frame, navigation, refresh
  var rail = document.getElementById("rail");
  var GROUPS = [["gOverview", ["home", "approvals"]], ["gSecurity", ["guard", "defense", "ask"]], ["gMachine", ["notary", "fleet", "updates", "keys", "activity"]], ["gOrg", ["repo", "admin"]]];
  Object.keys(EXTRA).forEach(function (id) { GROUPS.forEach(function (g) { if (g[0] === EXTRA[id].group) g[1].push(id); }); });
  function drawRail(page) {
    fill(rail, GROUPS.map(function (g) { return [h("div", { class: "rg", text: t(g[0]) }), g[1].map(function (r) { return h("a", { href: "#/" + r, "aria-current": r === page ? "page" : null }, icon(r), t(r)); })]; }),
      h("div", { class: "spacer" }), h("a", { href: "#/settings", "aria-current": page === "settings" ? "page" : null }, icon("settings"), t("settings")),
      h("div", { class: "foot" }, h("div", { class: "fmark" }, h("img", { src: "/mark.svg", alt: "", width: "22", height: "22" }), h("div", null, h("b", { id: "railver", text: "Purser OS" }), h("br"), h("span", { text: "Purser Security" }))), h("div", { class: "tm", text: t("testMoney") })));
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

  // What each screen reads (each name is a purser-settingsd read: test/purser-os-v2.test.ts holds this to settingsd).
  var NEED = {
    home: ["status", "guard", "repo", "health", "updates", "fleet"], approvals: ["settings"], guard: ["guard"], defense: ["defense"], ask: ["assistant"],
    notary: ["notary"], fleet: ["fleet"], updates: ["updates"], keys: ["keys"], activity: ["activity"], repo: ["repo"], admin: ["admin"], settings: ["settings"],
  };
  Object.keys(EXTRA).forEach(function (id) { NEED[id] = EXTRA[id].need; });
  var API = { h: h, fill: fill, t: t, icon: icon, tile: tile, kvs: kvs, act: act, read: read, post: post, authDialog: authDialog };
  // A screen's once-only start (the Security Center's panic key, X-591-054): given the same helpers, never anything else.
  Object.keys(EXTRA).forEach(function (id) { if (typeof EXTRA[id].init === "function") EXTRA[id].init(API); });
  var seq = 0;
  function show() {
    var r = route(), my = ++seq;
    drawRail(r.page); drawLang(); clock();
    var need = NEED[r.page];
    if (r.page !== "home" && globeWrap.parentNode !== document.getElementById("park")) { document.getElementById("park").appendChild(globeWrap); if (globe3d) globe3d.sync(); }
    Promise.all(need.concat(cache.status ? [] : ["status"]).map(read)).then(function (res) {
      if (my !== seq) return;
      var d = res[0];
      drawTop(cache.status);
      var v = r.page === "home" ? viewHome(d, res[1], res[2], res[3], res[4], res[5]) : r.page === "approvals" ? viewApprovals(d) : r.page === "guard" ? viewGuard(d) : r.page === "defense" ? viewDefense(d) : r.page === "ask" ? viewAsk(d)
        : r.page === "notary" ? viewNotary(d) : r.page === "fleet" ? viewFleet(d) : r.page === "updates" ? viewUpdates(d) : r.page === "keys" ? viewKeys(d) : r.page === "activity" ? viewActivity(d)
          : r.page === "repo" ? viewRepo(d) : r.page === "admin" ? viewAdmin(d) : EXTRA[r.page] ? EXTRA[r.page].view(API, res) : viewSettings(r.sub, d);
      fill(main, v);
      main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter");
      if (r.page === "home") mount3d();
      document.body.setAttribute("data-ready", r.page);
    });
  }
  window.addEventListener("hashchange", show);
  setInterval(clock, 30000);
  setInterval(function () { if (route().page === "home" && !document.querySelector(".modal") && !customizing) Promise.all([read("status"), read("guard"), read("fleet")]).then(function (x) { drawTop(x[0]); updateGlobe(x[0], x[2], x[1] && x[1].cloud); }); }, 15000);
  show();
})();
