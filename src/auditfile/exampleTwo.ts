/**
 * A second made-up audit file (XML Auditfile Financieel 4.0, book year 2025) of an installation firm that does not
 * exist, with planted faults and with honest cases that only look like faults. Every name, IBAN (bank code TEST),
 * VAT and Chamber of Commerce number is invented. No imports, no clock, no Math.random: the same text on every run.
 */
export function exampleTwo(): {
  xaf: string; planted: { kind: string; about: string[]; note: string }[]; honest: { about: string[]; note: string }[];
} {
  type Side = 'D' | 'C';
  type Line = {
    acc: string; amt: number; side: Side; rel?: string; inv?: string; desc?: string; eff?: number;
    own?: boolean; iban?: string; vat?: { id: string; perc: number; amt: number };
  };
  type Entry = { day: number; desc: string; lines: Line[]; user: string };
  type Party = {
    key: string; id: string; name: string; city: string; acc: string; n: number; lo: number; hi: number; fmt: string;
    step: number; base: number; rate: number; term: number; iban: string; kvk: string; vat: string; street: string;
    nr: string; zip: string; op: number; type: 'S' | 'C';
  };
  type Bill = { p: Party; inv: string; day: number; gross: number };
  type PayOpts = { iban?: string; noRef?: boolean; noIban?: boolean; desc?: string; back?: boolean };

  let seed = 20250417;
  const rnd = (): number => {
    seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const pad = (n: number, w: number): string => String(n).padStart(w, '0');
  // Day 0 is Wednesday 1 January 2025; Date is used only to print a fixed day.
  const iso = (day: number): string => new Date(Date.UTC(2025, 0, 1 + day)).toISOString().slice(0, 10);
  const month = (day: number): number => Number(iso(day).slice(5, 7));
  const dayOf = (m: number, d: number): number => Math.round((Date.UTC(2025, m - 1, d) - Date.UTC(2025, 0, 1)) / 864e5);
  const workday = (day: number): number => day + (day % 7 === 3 ? 2 : day % 7 === 4 ? 1 : 0);
  const euro = (cents: number): string => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${pad(Math.abs(cents) % 100, 2)}`;
  const makeIban = (account: string): string => {
    let rest = 0; for (const digit of `29142829${account}232100`) rest = (rest * 10 + Number(digit)) % 97;
    return `NL${pad(98 - rest, 2)}TEST${account}`;
  };
  const ownIban = makeIban('0100200300');
  const parties: Party[] = []; const byKey: Record<string, Party> = {};
  const streets = ['Voorbeeldweg', 'Proefkade', 'Testlaan', 'Modelstraat', 'Oefenplein', 'Schetsdijk'];
  const addParty = (type: 'S' | 'C', row: string): void => {
    const f = row.split('|'); const at = (i: number): string => f[i] ?? ''; const i = parties.length + 1;
    const p: Party = {
      key: at(0), id: type === 'S' ? String(60000 + i * 10) : String(10000 + i * 10), name: at(1), city: at(2),
      acc: at(3), n: Number(at(4)), lo: Number(at(5)) * 100, hi: Number(at(6)) * 100, fmt: at(7), rate: Number(at(8)),
      step: 2 + (i % 7), base: 100 + ((i * 7919) % 830), term: [14, 30, 30, 21][i % 4] ?? 30,
      iban: makeIban(pad(910000000 + ((i * 7654321) % 89999999), 10)), kvk: pad(1000 + i * 37, 8),
      vat: `NL${pad(20000 + i * 113, 9)}B01`, street: streets[i % streets.length] ?? '', nr: String(3 + ((i * 17) % 140)),
      zip: `${1000 + ((i * 613) % 8900)} ZZ`, op: 0, type,
    };
    parties.push(p); byKey[p.key] = p;
  };
  const S = (key: string): Party => {
    const p = byKey[key]; if (!p) throw new Error(`exampleTwo: no party ${key}`);
    return p;
  };
  // Two on a line: key | name | city | cost account | bills a year | from | to (euros, incl. VAT) | number format | VAT rate
  const suppliers = `ker|Kersenklink Leidingsystemen B.V.|Zandermeer|7000|26|180|4200|{y}{n5}|21;oos|Ooievaarswinkel Installatiemateriaal B.V.|Nieuwdrecht|7000|20|90|2600|VF{y}-{n4}|21
zwa|Zwanenzolder Sanitair Groothandel|Hoogerveld|7000|24|140|3900|20{y}-{n4}|21;pol|Polderwolk Elektrogroothandel B.V.|Zandermeer|7000|28|60|2900|{c6}|21
tij|Tijmtakje Warmtepompen B.V.|Oudekerke|7000|13|1900|9800|WP-{y}-{n4}|21;ruw|Ruwenkei Bevestigingsmiddelen|Nieuwdrecht|7000|22|25|640|R{c6}|21
gra|Graafstapel Luchttechniek B.V.|Lagewoude|7000|16|300|5200|F{y}-1{n4}|21;vlo|Vloetschaal Radiatoren en Convectoren|Hoogerveld|7000|12|400|6100|{y}/{n4}|21
ijs|IJspegelhorst Koeltechniek Import|Westerbrugge|7000|10|700|7400|IK{y}{n4}|21;nor|Norderwiel Meet- en Regeltechniek|Oudekerke|7000|13|120|2300|{c6}|21
bes|Bessenlaar Gereedschappen|Zandermeer|4300|14|35|890|B{y}{n4}|21;wit|Wittewolkje Verhuur|Zandermeer|4310|11|80|1250|{y}-{n4}|21
haa|Hagelkorrel Steigerbouw B.V.|Lagewoude|7100|7|600|4300|20{y}{n4}|0;ede|Edelkoekje Loodgieters (onderaanneming)|Hoogerveld|7100|12|850|5600|{y}{n4}|0
par|Parelduintje Montage V.O.F.|Nieuwdrecht|7100|11|700|4800|PM{y}{n4}|0;zee|Zeegrasveldje Elektra (onderaanneming)|Westerbrugge|7100|9|900|5100|{y}-{n4}|0
hav|Technisch Buro Haverklonk B.V.|Oudekerke|7100|8|450|3600|TBH-{y}{n4}|21;mda|Molenvonder Transport B.V.|Hoogerveld|4500|12|70|680|{c6}|21
mdi|Molenvoorde Transport B.V.|Beekerdam|4500|9|95|840|TR{y}-{n4}|21;lig|De Lindebloesemhof Groenvoorziening|Zandermeer|4110|6|110|520|{y}{n4}|21
lic|De Lindebloesemhof Catering|Westerbrugge|4600|7|85|460|C-{n4}|9;tan|Tankpas Nederrijk (voorbeeld)|Hoogerveld|4510|12|1450|2600|TP{y}{n5}|21
gar|Garage Slingerpaadje|Zandermeer|4520|13|95|1650|{y}{n4}|21;ban|Bandencentrale Oostwaard|Nieuwdrecht|4520|5|160|980|{c6}|21
kan|Kantoorboekhandel Papierwerf|Zandermeer|4400|12|18|310|K{y}{n4}|21;dru|Drukkerij Lettersoep|Lagewoude|4600|4|140|870|D{y}-{n4}|21
wer|Werkkleding Stofbergje|Beekerdam|4330|8|75|1100|{y}{n5}|21;opl|Opleidingshuis Vaktechniek Meerwijk|Westerbrugge|4030|6|295|1850|OV{y}{n4}|21
arb|Arbodienst Gezondwerk Voorbeeld|Hoogerveld|4040|5|140|790|{y}-{n4}|21;adv|Kolderhoekje Juridisch Advies|Oudekerke|4700|4|380|1900|{y}{n4}|21
acc|Rekenmeesters Tulpentoren|Zandermeer|4710|5|650|2700|20{y}.{n4}|21;sch|Schoonmaak Helderzwabber|Zandermeer|4110|0|0|0|SH{y}{n4}|21
geb|Vastgoed Vuurtorenwacht Zandermeer|Zandermeer|4100|0|0|0|H{y}-{n4}|21;sof|Planbord Software (voorbeeld)|Lagewoude|4410|0|0|0|PB-{c6}|21
tel|Belverbinding Zakelijk|Beekerdam|4420|0|0|0|{c6}|21;lea|Bestelbuslease Ankerplaats|Hoogerveld|4530|0|0|0|L{y}{n5}|21
afv|Afvalbeheer Groenoord|Nieuwdrecht|4120|0|0|0|{y}{n5}|21;beh|IT-beheer Knooppunt Voorbeeld|Westerbrugge|4410|0|0|0|{y}-{n4}|21
nrg|Energie Lagewoude Levering|Lagewoude|4130|12|410|1690|E{c6}|21;wat|Waterlevering Meerstreek|Zandermeer|4130|4|45|160|W{c6}|9
kof|Koffieservice Bonenburcht|Beekerdam|4600|10|48|215|{y}{n4}|9;bev|Beveiliging Nachtuil|Nieuwdrecht|4110|5|130|540|BN{y}{n4}|21
rec|Reclamebureau Kleurpuntje|Oudekerke|4620|5|330|2100|{y}{n4}|21;web|Webmakerij Schermzicht|Westerbrugge|4620|4|145|930|WS{y}-{n4}|21
iso|Isolatiehandel Dekselwaard|Lagewoude|7000|11|150|2700|{y}-{n5}|21;dak|Dakmaterialen Pannenveld|Beekerdam|7000|7|240|3100|DP{y}{n4}|21
ton|Zonnepanelen Import Lichtveld|Hoogerveld|7000|8|2100|9600|ZL-{y}{n4}|21;keu|Keuringsbureau Vlamwacht|Oudekerke|7110|7|165|880|{c6}|21
boo|Boorbedrijf Diepwater Voorbeeld|Lagewoude|7100|5|1700|8300|BD{y}{n4}|0;oo2|Ooievaarswinckel Install.materiaal|Nieuwdrecht|7000|0|0|0|VF{y}-{n4}|21
ha2|Haverklonk Techn. Buro|Oudekerke|7100|0|0|0|TBH-{y}{n4}|21;spo|Spoedservice Rioolwacht Beekerdam|Beekerdam|7100|0|0|0|{y}{n4}|21
rnd|Bureau Stellingraadsel Projectadvies|Westerbrugge|4700|0|0|0|{y}{n4}|0;rnv|Trainingscollectief Veldmuiszicht|Oudekerke|4030|0|0|0|{y}-{n4}|21
gla|Glaszetterij Ruitendroom|Zandermeer|4110|0|0|0|{y}{n4}|21;gho|Dienstverlening Achterom|Hoogerveld|4110|0|0|0|{y}{n4}|21
ver|Verhuisbedrijf Dozenkasteel|Nieuwdrecht|4600|0|0|0|V{y}{n4}|21;mac|Machinehandel Tandwielhoek|Beekerdam|0200|2|900|4100|MH{y}{n4}|21`;
  suppliers.split(/[;\n]/).forEach((row) => addParty('S', row)); const supplierCount = parties.length;
  const surnames = 'Appelvonk Berkenzolder Citroenbeek Dropveter Eikelpad Flesvoort Grasklok Honingraam Inktpotje Jampotveld Kaarslicht Lepelduin Mosterdhof Notendop Oliekan Peperbus'.split(' ');
  surnames.forEach((name, i) => {
    const kind = ['Woningbeheer', 'Bouw B.V.', 'VvE Beheer', 'Vastgoed', 'Zorghuis', 'Horeca'][i % 6] ?? '';
    const city = ['Zandermeer', 'Hoogerveld', 'Nieuwdrecht', 'Lagewoude'][i % 4] ?? '';
    addParty('C', `c${i}|${name} ${kind}|${city}|8000|${12 + ((i * 5) % 11)}|900|21000|{y}{n4}|${i % 6 === 1 ? 0 : 21}`);
  });
  // The two cards of one firm carry the same address; one pair also the same Chamber of Commerce number.
  Object.assign(S('oo2'), { street: S('oos').street, nr: S('oos').nr, zip: S('oos').zip, vat: '', kvk: '' });
  Object.assign(S('ha2'), { street: S('hav').street, nr: S('hav').nr, zip: S('hav').zip, vat: '', kvk: S('hav').kvk });
  // Two pairs of different firms paid on one account.
  S('gla').iban = S('sch').iban; S('gho').iban = S('par').iban;
  for (const key of ['wit', 'kan', 'lic', 'gho']) S(key).vat = '';

  const inkoop: Entry[] = [], verkoop: Entry[] = [], bank: Entry[] = [], loon: Entry[] = [], memo: Entry[] = [];
  const usedNumbers = new Set<string>(), usedAmounts = new Set<number>();
  const number = (p: Party, day: number, year = 25): string => {
    for (let k = 0; ; k++) {
      const n = p.base + day * p.step + k; const long = 200000 + p.base * 100 + (year === 25 ? 365 * p.step : 0) + n;
      const inv = p.fmt.replace('{y}', String(year)).replace('{n4}', pad(n, 4)).replace('{n5}', pad(n, 5)).replace('{c6}', String(long));
      if (usedNumbers.has(`${p.key} ${inv}`)) continue;
      usedNumbers.add(`${p.key} ${inv}`); return inv;
    }
  };
  const amount = (lo: number, hi: number): number => {
    for (;;) {
      const cents = Math.round(lo + (hi - lo) * rnd() ** 1.7);
      if (cents % 500 === 0 || usedAmounts.has(cents)) continue;
      usedAmounts.add(cents); return cents;
    }
  };
  const queue: { due: number; bill: Bill }[] = [];
  /** Books a purchase bill; a negative amount is a credit note. With `pay` it joins the payment run (every three weeks). */
  const bill = (key: string, day: number, gross: number, o: { inv?: string; book?: number; noRef?: boolean; desc?: string; pay?: boolean; acc?: string } = {}): Bill => {
    const p = S(key); const inv = o.inv ?? number(p, day); usedAmounts.add(gross);
    const net = Math.round(gross / (1 + p.rate / 100)), vat = gross - net, credit = gross < 0; const ref = { rel: p.id, eff: day, ...(o.noRef ? {} : { inv }) };
    const cost: Side = credit ? 'C' : 'D', owed: Side = credit ? 'D' : 'C'; const id = p.rate === 21 ? 'IH' : p.rate === 9 ? 'IL' : 'IV';
    const lines: Line[] = [
      { acc: '1600', amt: Math.abs(gross), side: owed, ...ref },
      { acc: o.acc ?? p.acc, amt: Math.abs(net), side: cost, ...ref, vat: { id, perc: p.rate, amt: Math.abs(vat) } },
    ];
    if (vat !== 0) lines.push({ acc: '1510', amt: Math.abs(vat), side: cost, ...ref });
    const desc = o.desc ?? (credit ? `Creditnota ${p.name}` : o.noRef ? `Factuur ${inv}` : p.name);
    inkoop.push({ day: workday(o.book ?? day + between(1, 5)), desc, lines, user: rnd() < 0.8 ? 'ADMIN2' : 'ADMIN1' }); const made = { p, inv, day, gross };
    if (o.pay) queue.push({ due: day + p.term, bill: made });
    return made;
  };
  /** One bank payment to a supplier, for one or more bills (or parts of them); `back` is money coming in from it. */
  const pay = (day: number, key: string, parts: { inv: string; gross: number }[], o: PayOpts = {}): void => {
    const p = S(key), sum = parts.reduce((t, b) => t + b.gross, 0); const own: Line = { acc: '1100', amt: Math.abs(sum), side: o.back ? 'D' : 'C', own: true };
    if (!o.noIban) own.iban = o.iban ?? p.iban;
    const desc = o.desc ?? (parts.length > 1 ? `${p.name} div. facturen` : `${p.name} ${o.noRef ? 'betaling' : parts[0]?.inv ?? ''}`);
    const flip = (cents: number): Side => ((cents > 0) !== Boolean(o.back) ? 'D' : 'C');
    const lines: Line[] = o.noRef
      ? [{ acc: '1600', amt: Math.abs(sum), side: flip(sum), rel: p.id }]
      : parts.map((b) => ({ acc: '1600', amt: Math.abs(b.gross), side: flip(b.gross), rel: p.id, inv: b.inv }));
    bank.push({ day, desc, lines: [own, ...lines], user: 'BANKIMPORT' });
  };
  /** A bill of 2024 that is only in the opening balance. */
  const old = (key: string, day: number, gross: number): Bill => {
    const p = S(key); p.op += gross; usedAmounts.add(gross);
    return { p, inv: number(p, day, 24), day: day - 366, gross };
  };

  const planted: { kind: string; about: string[]; note: string }[] = []; const honest: { about: string[]; note: string }[] = [];
  const ids = (keys: string): string[] => keys.split(' ').map((k) => S(k).id);
  const fault = (kind: string, keys: string, note: string): void => void planted.push({ kind, about: ids(keys), note });
  const fair = (keys: string, note: string): void => void honest.push({ about: ids(keys), note });
  // ---- Planted: the same bill booked twice (the second booking is still unpaid at year end) ----
  let b = bill('ruw', 97, 31847, { book: 99, pay: true }); bill('ruw', 97, 31847, { inv: b.inv, book: 110 });
  fault('bill_twice', 'ruw', `Bill ${b.inv} booked twice with the same number, 11 days apart.`);
  b = bill('zwa', 142, 184263, { book: 145, pay: true }); bill('zwa', 142, 184263, { inv: b.inv.replace('-', ''), book: 164 });
  fault('bill_twice', 'zwa', `Bill ${b.inv} booked again 19 days later, its number retyped without the dash.`);
  bill('gra', 205, 276418, { inv: 'F25-11387', book: 208, pay: true }); bill('gra', 205, 276418, { inv: 'F25-11378', book: 243 });
  fault('bill_twice', 'gra', 'Bill F25-11387 booked again five weeks later as F25-11378: two digits swapped, same date and amount.');
  b = bill('nor', 288, 93571, { book: 290, pay: true }); bill('nor', 288, 93571, { inv: b.inv, book: 317, noRef: true, desc: 'Norderwiel handmatig geboekt' });
  fault('bill_twice', 'nor', `Bill ${b.inv} booked again a month later by hand, without a bill number; same date and amount.`);
  // ---- Planted: the same bill paid twice ----
  b = bill('vlo', 61, 341129); pay(85, 'vlo', [b]); pay(106, 'vlo', [b]);
  fault('paid_twice', 'vlo', `Bill ${b.inv} paid on ${iso(85)} and again on ${iso(106)}, same reference.`);
  b = bill('ede', 118, 287350); pay(141, 'ede', [b]); pay(204, 'ede', [b], { noRef: true, desc: 'Edelkoekje openstaande post' });
  fault('paid_twice', 'ede', `Bill ${b.inv} paid on ${iso(141)} and again nine weeks later without a bill number.`);
  const trio = [bill('iso', 224, 61873), bill('iso', 229, 148216), bill('iso', 233, 39745)]; pay(260, 'iso', trio); pay(274, 'iso', trio.slice(1, 2));
  fault('paid_twice', 'iso', `Bill ${trio[1]?.inv} was one of three in a payment on ${iso(260)}, then paid alone on ${iso(274)}.`);
  b = old('bes', 341, 72418); pay(8, 'bes', [b]); pay(22, 'bes', [b]);
  fault('paid_twice', 'bes', `Bill ${b.inv} of 2024 (opening balance) paid on ${iso(8)} and again on ${iso(22)}.`);
  // ---- Planted: bank accounts ----
  const tonOther = makeIban('0977000451'), recNew = makeIban('0966120087'); b = bill('ton', 236, 734862); pay(253, 'ton', [b], { iban: tonOther });
  fault('supplier_accounts', 'ton', `One payment (${iso(253)}, bill ${b.inv}) went to another account than all the others.`);
  fault('supplier_accounts', 'rec', `Paid on one account until ${iso(190)} and on a second one after it.`);
  bill('gla', 73, 28314, { pay: true }); bill('gla', 247, 31576, { pay: true });
  fault('shared_account', 'sch gla', 'A cleaning firm and a glazier, with different registrations, are paid on one account.');
  b = bill('gho', 169, 164737); pay(183, 'gho', [b]);
  fault('shared_account', 'par gho', 'A supplier with one bill is paid on the account of a regular subcontractor.');
  // ---- Planted: one supplier entered twice ----
  b = bill('oo2', 132, 58394); pay(162, 'oo2', [b], { noIban: true }); b = bill('oo2', 211, 112681); pay(239, 'oo2', [b], { iban: makeIban('0955310246') });
  fault('alike_suppliers', 'oos oo2', 'The same wholesaler on two cards: name spelled with ck and shortened, same address, VAT number missing on the second.');
  bill('ha2', 339, 143924, { pay: true });
  fault('alike_suppliers', 'hav ha2', 'The same firm on two cards: words in another order, same address and Chamber of Commerce number; the new card has one bill, not yet paid.');
  // ---- Planted: payments without a bill ----
  pay(127, 'spo', [{ inv: '250388', gross: 231840 }], { noRef: true, desc: 'Rioolwacht spoedbetaling' });
  fault('payment_no_bill', 'spo', 'Paid 2318.40 once; no bill of this supplier was ever booked.');
  pay(15, 'opl', [{ inv: 'OV242186', gross: 129470 }]);
  fault('payment_no_bill', 'opl', 'Paid in January with the number of a 2024 bill, but its opening balance is nil: that bill was never in the books.');
  // ---- Planted: a round amount to a supplier used once ----
  b = bill('rnd', 176, 500000, { desc: 'Projectadvies' }); pay(183, 'rnd', [b]);
  fault('round_once', 'rnd', 'One bill in the year, exactly 5000.00, paid within a week.');
  b = bill('rnv', 297, 250000); pay(316, 'rnv', [b]);
  fault('round_once', 'rnv', 'One bill in the year, exactly 2500.00 including VAT.');
  // ---- Honest cases ----
  for (let m = 1; m <= 12; m++) {
    const first = workday(dayOf(m, 2));
    const fixed: [string, number, number, number][] = [
      ['geb', first, 471900, 4], ['sof', first, 41745, 7], ['lea', first + 1, 284592, 5], ['beh', first + 2, 90750, 14],
      ['sch', dayOf(m, 25), 78650, 14],
    ];
    for (const [key, day, gross, wait] of fixed) {
      const made = bill(key, workday(day), gross, { desc: `${S(key).name} ${pad(m, 2)}-2025` });
      if (workday(day) + wait <= 364) pay(workday(workday(day) + wait), key, [made]);
    }
    bill('tel', workday(dayOf(m, 6)), amount(31000, 39500), { pay: true });
    for (const d of [8, 22]) bill('afv', workday(dayOf(m, d)), 14278, { pay: true });
  }
  fair('sof', 'Software subscription: the same amount each month, each month its own bill.');
  fair('geb', 'Rent: the same amount each month, paid within a few days.');
  fair('beh', 'IT support for a fixed fee: 907.50 each month.');
  fair('afv', 'Waste containers emptied twice a month for one fixed price: equal bills two weeks apart.');
  b = bill('mac', 79, 907500, { desc: 'Buigmachine, 3 termijnen' });
  for (const d of [99, 127, 162]) pay(d, 'mac', [{ inv: b.inv, gross: 302500 }]);
  fair('mac', `Bill ${b.inv} of 9075.00 paid in three equal instalments with the same reference.`);
  b = bill('acc', 88, 217437, { book: 90, acc: '4700' }); bill('acc', 88, -217437, { inv: b.inv, book: 104, desc: 'Correctie verkeerde grootboekrekening' });
  bill('acc', 88, 217437, { inv: b.inv, book: 104 }); pay(113, 'acc', [b]);
  fair('acc', `Bill ${b.inv} credited and booked again on the right cost account, paid once.`);
  b = bill('dak', 193, 164391); pay(218, 'dak', [b]); pay(232, 'dak', [b]); pay(244, 'dak', [b], { back: true, desc: `Pannenveld retour dubbele betaling ${b.inv}` });
  fair('dak', `Bill ${b.inv} was paid twice, and the supplier sent the second payment back on ${iso(244)}.`);
  for (let k = 0; k < 2; k++) bill('gar', 149, 36179, { pay: true, desc: `Slingerpaadje onderhoud bus ${k + 3}` });
  fair('gar', 'Two bills of one day with the same amount: the same service for two vans, two bill numbers.');
  pay(120, 'pol', [bill('pol', 86, 81294), bill('pol', 90, 23718), bill('pol', 94, 140655), bill('pol', 96, 9467)]);
  fair('pol', `One payment on ${iso(120)} for four bills.`);
  pay(302, 'wer', [bill('wer', 268, 47311), bill('wer', 274, 28856)], { noRef: true, desc: 'Stofbergje 2 facturen' });
  fair('wer', `One payment on ${iso(302)} for two bills, booked as one line without bill numbers.`);
  fair('mda mdi', 'Two unrelated hauliers with similar names: other towns, registrations, accounts and bill numbers.');
  fair('lig lic', 'A gardener and a caterer that share the name De Lindebloesemhof; not the same firm.');
  pay(8, 'tij', [old('tij', 338, 618347)]);
  fair('tij', 'Paid in January for a bill of 2024 that is in the opening balance.');
  pay(15, 'ker', [old('ker', 335, 91263), old('ker', 349, 207518)]);
  pay(22, 'haa', [old('haa', 344, 186740), old('haa', 352, 94385)], { noRef: true, desc: 'Hagelkorrel facturen december' });
  fair('ker', 'One payment in January for two bills of 2024; their total is the opening balance.');
  fair('haa', 'One payment in January without bill numbers; the amount is exactly the opening balance.');
  b = bill('ver', 215, 87634); pay(232, 'ver', [b]);
  fair('ver', 'Used once in the year, for an amount that is not round, with a bill.');
  b = bill('ijs', 156, 402817); const note = bill('ijs', 163, -38962); pay(190, 'ijs', [b, note]);
  fair('ijs', `Bill ${b.inv} paid less credit note ${note.inv}, in one payment.`);
  b = bill('web', 107, 12100, { inv: '2025-0107' }); const same = bill('bev', 107, 12100, { inv: '2025-0107' }); pay(134, 'web', [b]); pay(134, 'bev', [same]);
  fair('web bev', 'Two suppliers happen to use the same bill number for the same amount on one day.');
  b = bill('keu', 252, 63916); pay(274, 'keu', [b]); pay(275, 'keu', [b], { back: true, desc: `Vlamwacht storno ${b.inv}` }); pay(281, 'keu', [b]);
  fair('keu', `The bank returned the payment of ${b.inv}; it was paid again a week later.`);
  const spaced = S('dru').iban.replace(/(.{4})/g, '$1 ').trim(); pay(99, 'dru', [bill('dru', 66, 74228)], { iban: spaced });
  fair('dru', 'Paid on one account; on one line the IBAN was typed with spaces.');
  b = bill('boo', 187, 556730, { inv: 'BD250791', book: 189 }); pay(169, 'boo', [b], { desc: 'Diepwater vooruitbetaling BD250791' });
  fair('boo', 'Paid in advance on an order; the bill for the same amount came 18 days later.');
  b = bill('adv', 226, 150000); pay(246, 'adv', [b]);
  fair('adv', 'A round amount, but to a law firm that bills all year.');
  // ---- The ordinary year ----
  const openOld: [string, number][] = [['zwa', 8], ['pol', 8], ['ruw', 15], ['gra', 22], ['par', 15], ['tan', 8], ['nrg', 15], ['gar', 22], ['kan', 8], ['wer', 22], ['zee', 15], ['mda', 8]];
  for (const [key, day] of openOld) pay(day, key, [old(key, 340 + between(0, 18), amount(S(key).lo, S(key).hi))]);
  for (const p of parties.slice(0, supplierCount)) {
    const gap = 358 / Math.max(1, p.n);
    for (let i = 0; i < p.n; i++) {
      const day = workday(Math.min(361, Math.floor(3 + gap * i + rnd() * gap * 0.8)));
      bill(p.key, day, amount(p.lo, p.hi), { pay: true, noRef: rnd() < 0.04 });
    }
  }
  for (let run = 1; run <= 364; run += 21) {
    const due = queue.filter((q) => q.due > run - 21 && q.due <= run).map((q) => q.bill);
    for (const p of parties.slice(0, supplierCount)) {
      const mine = due.filter((x) => x.p === p);
      const o = (): PayOpts => ({
        noIban: rnd() < 0.07 && !['ton', 'rec', 'gla', 'gho'].includes(p.key),
        ...(p.key === 'rec' && run > 190 ? { iban: recNew } : {}),
      });
      if (mine.length > 1 && rnd() < 0.7) pay(run, p.key, mine, { ...o(), noRef: rnd() < 0.15 });
      else for (const x of mine) pay(run, p.key, [x], { ...o(), noRef: rnd() < 0.07 });
    }
  }
  // ---- Sales and receipts ----
  const receive = (day: number, c: Party, inv: string, gross: number): void => {
    const own: Line = { acc: '1100', amt: gross, side: 'D', own: true }; if (rnd() > 0.06) own.iban = c.iban;
    const line: Line = { acc: '1300', amt: gross, side: 'C', rel: c.id }; if (rnd() > 0.05) line.inv = inv;
    bank.push({ day: workday(day), desc: `${c.name} ${inv}`, lines: [own, line], user: 'BANKIMPORT' });
  };
  const sales: { day: number; c: Party }[] = [];
  parties.slice(supplierCount).forEach((c, i) => {
    c.op = amount(150000, 1400000); receive(6 + i, c, `2024${pad(700 + i * 3, 4)}`, c.op);
    for (let k = 0; k < c.n; k++) sales.push({ day: workday(between(2, 361)), c });
  });
  sales.sort((x, y) => x.day - y.day || x.c.id.localeCompare(y.c.id));
  sales.forEach(({ day, c }, i) => {
    const inv = `2025${pad(i + 1, 4)}`, gross = amount(c.lo, c.hi) + 150000;
    const net = Math.round(gross / (1 + c.rate / 100)), vat = gross - net, ref = { rel: c.id, inv, eff: day };
    const lines: Line[] = [
      { acc: '1300', amt: gross, side: 'D', ...ref },
      { acc: c.rate ? '8000' : '8010', amt: net, side: 'C', ...ref, vat: { id: c.rate ? 'VH' : 'VV', perc: c.rate, amt: vat } },
    ];
    if (vat) lines.push({ acc: '1500', amt: vat, side: 'C', ...ref });
    verkoop.push({ day, desc: c.name, lines, user: 'PLANNING' }); const paid = day + between(9, 44);
    if (paid <= 362 && rnd() > 0.03) receive(paid, c, inv, gross);
  });
  // ---- Wages, tax, pension, loan, bank costs, depreciation, VAT returns ----
  const plain = (book: Entry[], day: number, desc: string, rows: [string, number, Side][], user = 'ADMIN1'): void => {
    book.push({ day, desc, user, lines: rows.map(([acc, amt, side]) => (acc === '1100' ? { acc, amt, side, own: true } : { acc, amt, side })) });
  };
  let tax = 1893400, pension = 742315; const opTax = tax, opPension = pension, opVat = 3127800;
  for (let m = 1; m <= 12; m++) {
    const gross = 6284000 + m * 7311 + (m === 5 ? 5920450 : 0);
    const charges = Math.round(gross * 0.186), wageTax = Math.round(gross * 0.311), pens = Math.round(gross * 0.119);
    const net = gross + charges - wageTax - pens, day = workday(dayOf(m, 23));
    plain(bank, workday(dayOf(m, 20)), 'Loonheffing vorige maand', [['1100', tax, 'C'], ['1700', tax, 'D']], 'BANKIMPORT');
    plain(bank, workday(dayOf(m, 14)), 'Pensioenpremie vorige maand', [['1100', pension, 'C'], ['1720', pension, 'D']], 'BANKIMPORT');
    plain(loon, day, `Loonjournaal ${pad(m, 2)}-2025`, [['4000', gross, 'D'], ['4010', charges, 'D'], ['1700', wageTax, 'C'], ['1720', pens, 'C'], ['1710', net, 'C']]);
    plain(bank, day + 1, `Salarissen ${pad(m, 2)}-2025 (21 medewerkers)`, [['1100', net, 'C'], ['1710', net, 'D']], 'BANKIMPORT'); tax = wageTax; pension = pens;
    const last = dayOf(m + 1, 1) - 1, interest = 41250 - m * 625;
    plain(bank, workday(dayOf(m, 27)) % 365, 'Aflossing en rente lening', [['1100', 250000 + interest, 'C'], ['0700', 250000, 'D'], ['4900', interest, 'D']], 'BANKIMPORT');
    plain(bank, last, 'Kosten betalingsverkeer', [['1100', 3845 + m * 17, 'C'], ['4910', 3845 + m * 17, 'D']], 'BANKIMPORT');
    plain(memo, last, `Afschrijving ${pad(m, 2)}-2025`, [['4800', 218333, 'D'], ['0290', 218333, 'C']]);
  }
  const vatOf = (acc: string, q: number): number => {
    let sum = 0;
    for (const e of [...inkoop, ...verkoop].filter((x) => Math.ceil(month(x.day) / 3) === q)) {
      for (const l of e.lines) if (l.acc === acc) sum += l.side === 'D' ? l.amt : -l.amt;
    }
    return sum;
  };
  let owedVat = opVat;
  for (let q = 1; q <= 4; q++) {
    const due = owedVat; plain(bank, workday(dayOf(q * 3 - 2, 28)), 'Omzetbelasting vorig kwartaal', due >= 0 ? [['1100', due, 'C'], ['1520', due, 'D']] : [['1100', -due, 'D'], ['1520', -due, 'C']], 'BANKIMPORT');
    const sold = -vatOf('1500', q), bought = vatOf('1510', q); owedVat = sold - bought;
    plain(memo, dayOf(q * 3 + 1, 1) - 1, `Aangifte omzetbelasting Q${q}`, [['1500', sold, 'D'], ['1510', bought, 'C'], ['1520', Math.abs(owedVat), owedVat >= 0 ? 'C' : 'D']]);
  }
  // ---- Writing the file ----
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tag = (name: string, value: string | number): string => `<${name}>${esc(String(value))}</${name}>`;
  const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;
  // Five on a line: account | name | balance or profit | RGS code (not on every account)
  const ledger = `0200|Machines en inventaris|B|BMvaMei;0290|Cumulatieve afschrijving|B|;0500|Aandelenkapitaal|B|BEivGok;0510|Winstreserve|B|BEivOvr;0700|Lening bank|B|
1100|Bank rekening-courant|B|BLimBanRba;1300|Debiteuren|B|BVorDebHad;1500|Af te dragen BTW|B|BSchBepBtw;1510|Te vorderen BTW|B|;1520|BTW aangifte|B|
1600|Crediteuren|B|BSchCreHac;1700|Af te dragen loonheffing|B|BSchBepLhe;1710|Te betalen nettolonen|B|;1720|Te betalen pensioenpremie|B|;4000|Brutolonen|P|WPerLes
4010|Sociale lasten|P|WPerSol;4030|Opleiding|P|;4040|Arbodienst|P|;4100|Huur bedrijfspand|P|WBedHui;4110|Schoonmaak en onderhoud pand|P|
4120|Afvalverwerking|P|;4130|Gas, water en licht|P|;4300|Klein gereedschap|P|;4310|Huur materieel|P|;4330|Werkkleding|P|
4400|Kantoorbenodigdheden|P|;4410|Software en IT|P|;4420|Telefoon en internet|P|;4500|Vrachtkosten|P|;4510|Brandstof|P|
4520|Onderhoud bedrijfswagens|P|;4530|Lease bedrijfswagens|P|;4600|Overige algemene kosten|P|;4620|Reclame en website|P|;4700|Advieskosten|P|
4710|Accountantskosten|P|;4800|Afschrijvingen|P|WAfs;4900|Rente lening|P|;4910|Bankkosten|P|;7000|Inkoop materialen|P|
7100|Uitbesteed werk|P|;7110|Keuringen|P|;8000|Omzet installatie 21%|P|WOmz;8010|Omzet BTW verlegd|P|`.split(/[;\n]/).map((row) => row.split('|'));
  const books: [string, string, string, string, Entry[]][] = [
    ['INK', 'Inkoopboek', 'P', '1600', inkoop], ['VRK', 'Verkoopboek', 'S', '1300', verkoop], ['BNK', 'Bank', 'B', '1100', bank],
    ['SAL', 'Salarissen', 'Y', '', loon], ['MEM', 'Memoriaal', 'M', '', memo],
  ];
  const movement: Record<string, number> = {}; let lineCount = 0, debit = 0, credit = 0;
  const journals = books.map(([id, name, type, offset, entries], j) => {
    const sorted = entries.map((e, i) => ({ e, i })).sort((x, y) => x.e.day - y.e.day || x.i - y.i);
    const body = sorted.map(({ e }, i) => {
      const nr = `${j + 1}${pad(i + 1, 5)}`;
      const docRef = id === 'BNK' ? `BNK25-${pad(Math.floor(e.day / 7) + 1, 3)}/${pad(i + 1, 4)}` : `${id}25-${pad(i + 1, 4)}`;
      const lines = e.lines.map((l, k) => {
        lineCount++; if (l.side === 'D') debit += l.amt; else credit += l.amt;
        if (l.rel && (l.acc === '1600' || l.acc === '1300')) movement[l.rel] = (movement[l.rel] ?? 0) + (l.side === 'D' ? l.amt : -l.amt);
        return wrap('trLine', tag('nr', k + 1) + tag('accID', l.acc) + tag('docRef', docRef) + tag('effDate', iso(l.eff ?? e.day))
          + tag('desc', l.desc ?? e.desc) + tag('amnt', euro(l.amt)) + tag('amntTp', l.side) + (l.rel ? tag('custSupID', l.rel) : '')
          + (l.inv ? tag('invRef', l.inv) : '') + (l.own ? tag('bankAccNr', ownIban) : '') + (l.iban ? tag('offsetBankAccNr', l.iban) : '')
          + (l.vat ? wrap('vat', tag('vatID', l.vat.id) + tag('vatPerc', l.vat.perc) + tag('vatAmnt', euro(l.vat.amt)) + tag('vatAmntTp', l.side)) : ''));
      });
      return wrap('transaction', `${tag('nr', nr)}${tag('desc', e.desc)}${tag('periodNumber', month(e.day))}${tag('trDt', iso(e.day))}${tag('User', e.user)}\n${lines.join('\n')}\n`);
    });
    return wrap('journal', `${tag('jrnID', id)}${tag('desc', name)}${tag('jrnTp', type)}${offset ? tag('offsetAccID', offset) : ''}\n${body.join('\n')}\n`);
  });
  const cards = parties.map((p) => {
    const owes = p.type === 'C', open = owes ? p.op : -p.op, close = open + (movement[p.id] ?? 0);
    const side = (n: number): Side => (n > 0 || (n === 0 && owes) ? 'D' : 'C');
    return wrap('customerSupplier', tag('custSupID', p.id) + tag('custSupName', p.name) + (p.kvk ? tag('commerceNr', p.kvk) : '')
      + (p.vat ? tag('taxRegistrationCountry', 'NL') + tag('taxRegIdent', p.vat) : '') + tag('custSupTp', p.type)
      + tag('opBalDesc', euro(Math.abs(open))) + tag('opBalTp', side(open)) + tag('clBalDesc', euro(Math.abs(close))) + tag('clBalTp', side(close))
      + wrap('streetAddress', tag('streetname', p.street) + tag('number', p.nr) + tag('city', p.city) + tag('postalCode', p.zip) + tag('country', 'NL')));
  });
  const total = (type: 'S' | 'C'): number => parties.reduce((t, p) => t + (p.type === type ? p.op : 0), 0);
  const opening: [string, number, Side][] = [
    ['0200', 18640000, 'D'], ['0290', 7415000, 'C'], ['0500', 1800000, 'C'], ['0700', 9000000, 'C'], ['1100', 24861377, 'D'],
    ['1300', total('C'), 'D'], ['1520', opVat, 'C'], ['1600', total('S'), 'C'], ['1700', opTax, 'C'], ['1720', opPension, 'C'],
  ];
  const reserve = opening.reduce((t, [, amt, side]) => t + (side === 'D' ? amt : -amt), 0); opening.push(['0510', Math.abs(reserve), reserve >= 0 ? 'C' : 'D']);
  opening.sort((x, y) => x[0].localeCompare(y[0])); const openSum = (side: Side): number => opening.reduce((t, row) => t + (row[2] === side ? row[1] : 0), 0);
  const vatCodes = [['IH', 'Inkoop 21%'], ['IL', 'Inkoop 9%'], ['IV', 'Inkoop BTW verlegd'], ['VH', 'Verkoop 21%'], ['VV', 'Verkoop BTW verlegd']];
  const ns = 'http://www.odb.belastingdienst.nl/Belastingdienst/BCPP/1.1/structures/XmlauditfileXAF_4.0';
  const xaf = `<?xml version="1.0" encoding="UTF-8"?>
<auditfile xmlns="${ns}">
<header>${tag('fiscalYear', '2025')}${tag('startDate', '2025-01-01')}${tag('endDate', '2025-12-31')}${tag('curCode', 'EUR')}${tag('dateCreated', '2026-02-12')}${tag('softwareDesc', 'Voorbeeldboekhouding (verzonnen)')}${tag('softwareVersion', '7.2')}${tag('RGSVersion', 'RGS 3.7')}</header>
<company>${tag('Commercenr', '00000002')}${tag('companyName', 'Voorbeeld Installatietechniek Zandermeer B.V.')}${tag('taxRegistrationCountry', 'NL')}${tag('taxRegIdent', 'NL000000002B01')}
<streetAddress>${tag('streetname', 'Voorbeeldkade')}${tag('number', '12')}${tag('city', 'Zandermeer')}${tag('postalCode', '0000 ZZ')}${tag('country', 'NL')}</streetAddress>
<customersSuppliers>\n${cards.join('\n')}\n</customersSuppliers>
<generalLedger>\n${ledger.map(([id, name, type, rgs]) => wrap('ledgerAccount', tag('accID', id ?? '') + tag('accDesc', name ?? '') + tag('accTp', type ?? '') + (rgs ? tag('RGScode', rgs) : ''))).join('\n')}\n</generalLedger>
<vatCodes>\n${vatCodes.map(([id, name]) => wrap('vatCode', tag('vatID', id ?? '') + tag('vatDesc', name ?? '') + (id?.startsWith('V') ? tag('vatToPayAccID', '1500') : tag('vatToClaimAccID', '1510')))).join('\n')}\n</vatCodes>
<periods>\n${Array.from({ length: 12 }, (_, i) => wrap('period', tag('periodNumber', i + 1) + tag('startDatePeriod', iso(dayOf(i + 1, 1))) + tag('endDatePeriod', iso(dayOf(i + 2, 1) - 1)))).join('\n')}\n</periods>
<openingBalance>${tag('linesCount', opening.length)}${tag('totalDebit', euro(openSum('D')))}${tag('totalCredit', euro(openSum('C')))}
${opening.map(([acc, amt, side], i) => wrap('obLine', tag('nr', i + 1) + tag('accID', acc) + tag('amnt', euro(amt)) + tag('amntTp', side))).join('\n')}\n</openingBalance>
<transactions>${tag('linesCount', lineCount)}${tag('totalDebit', euro(debit))}${tag('totalCredit', euro(credit))}
${journals.join('\n')}\n</transactions>
</company>
</auditfile>
`;
  return { xaf, planted, honest };
}
