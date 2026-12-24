/**
 * Holdout set: a made-up audit file (XML Auditfile Financieel 4.0, book year 2024) of a catering firm that does not
 * exist. Its bank book has one entry per statement day, with the other party's account on each line. All names,
 * IBANs (bank code TEST) and registration numbers are invented. No imports, no clock, no Math.random.
 */
export function exampleHold(): {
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
    rate: number; how: string; seq: number; step: number; term: number; iban: string; kvk: string; vat: string;
    street: string; nr: string; zip: string; op: number; noOp: boolean; type: 'S' | 'C';
  };
  type Bill = { p: Party; inv: string; day: number; gross: number };
  type Part = { inv: string; gross: number };
  type PayOpts = { iban?: string; noRef?: boolean; noIban?: boolean; desc?: string; back?: boolean; discount?: number; cost?: number };

  let seed = 77120934;
  const rnd = (): number => {
    seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
  const pad = (n: number, w: number): string => String(n).padStart(w, '0');
  // Day 0 is Monday 1 January 2024 (a leap year); Date is used only to print a fixed day.
  const iso = (day: number): string => new Date(Date.UTC(2024, 0, 1 + day)).toISOString().slice(0, 10);
  const month = (day: number): number => Number(iso(day).slice(5, 7));
  const dayOf = (m: number, d: number): number => Math.round((Date.UTC(2024, m - 1, d) - Date.UTC(2024, 0, 1)) / 864e5);
  const workday = (day: number): number => day + (day % 7 === 5 ? 2 : day % 7 === 6 ? 1 : 0);
  const euro = (cents: number): string => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${pad(Math.abs(cents) % 100, 2)}`;
  const makeIban = (account: string): string => {
    let rest = 0; for (const digit of `29142829${account}232100`) rest = (rest * 10 + Number(digit)) % 97;
    return `NL${pad(98 - rest, 2)}TEST${account}`;
  };
  const ownIban = makeIban('0200400600');

  const parties: Party[] = [];
  const byKey: Record<string, Party> = {};
  const streets = ['Proeverslaan', 'Voorbeeldhof', 'Pollepelpad', 'Teststeeg', 'Garnituurweg'];
  const addParty = (type: 'S' | 'C', row: string): void => {
    const f = row.split('|');
    const at = (i: number): string => f[i] ?? '';
    const i = parties.length + 1;
    const p: Party = {
      key: at(0), id: at(0) === 'div' ? 'CR9999' : `${type === 'S' ? 'CR' : 'DB'}${pad(i * 3 + 100, 4)}`, name: at(1), city: at(2),
      acc: at(3), n: Number(at(4)), lo: Number(at(5)) * 100, hi: Number(at(6)) * 100, fmt: at(7), rate: Number(at(8)), how: at(9),
      seq: 11 + ((i * 6151) % 700), step: 1 + ((i * 5) % 9), term: [8, 14, 30][i % 3] ?? 14,
      iban: makeIban(pad(730000000 + ((i * 4937777) % 69999999), 10)), kvk: pad(5000 + i * 53, 8),
      vat: `NL${pad(40000 + i * 211, 9)}B01`, street: streets[i % streets.length] ?? '', nr: String(2 + ((i * 23) % 170)),
      zip: `${1000 + ((i * 877) % 8900)} XX`, op: 0, noOp: i % 5 === 2, type,
    };
    parties.push(p);
    byKey[p.key] = p;
  };
  const S = (key: string): Party => {
    const p = byKey[key];
    if (!p) throw new Error(`exampleHold: no party ${key}`);
    return p;
  };
  // key | name | city | cost account | bills a year | from | to (euros, incl. VAT) | number format | VAT rate | how paid
  // how paid: empty = our payment run, dd = direct debit, ref = always with the bill number, own = only as written below
  const suppliers = `vis|Visafslag Zilverschub|Garnalenoord|7000|34|120|1450|{n6}|9|
vle|Slagerij Rookworstje Horeca|Lepelstad|7000|38|160|1980|{y}{n4}|9|
gro|Groentehal Preistengel|Lepelstad|7000|30|70|890|GP{n5}|9|
kaa|Kaaspakhuis De Klompenwei|Roerdorp|7000|21|90|1120|{n5}|9|
bro|Bakkerij Korenmuis|Lepelstad|7000|0|0|0|{y}-{n3}|9|dd
wij|Wijnkoperij Kurkentrekkerij|Karaffendijk|7010|15|210|2900|W{y}.{n4}|21|
dra|Drankenhandel Bubbelbron|Roerdorp|7010|24|110|2100|{n7}|21|dd
kof|Koffiebranderij Bonenzolder|Theelichtveen|7010|12|75|480|KB-{n4}|9|
dia|Diepvriesgroothandel IJskonijn|Garnalenoord|7000|19|140|1700|{y}/{n5}|9|dd
del|Delicatessen Truffelhoekje|Karaffendijk|7000|13|85|990|{n4}|9|
ser|Servieshuur Porseleinkast|Lepelstad|7200|22|60|1600|VH{y}{n4}|21|
ten|Tentenbouw Luifelwolk|Roerdorp|7200|8|480|5200|{y}{n3}|21|ref
lno|Linnenservice Noordkaapje|Garnalenoord|4320|13|70|390|{n6}|21|
lzu|Linnenservice Zuidkaapje|Karaffendijk|4320|10|55|420|LZ-{y}-{n3}|21|
uit|Uitzendbureau Dienbladbrigade|Lepelstad|7100|25|390|4900|{y}{n5}|21|
kok|Freelance kok P. Pannenlap|Theelichtveen|7100|11|320|1850|{y}-{n2}|0|
dec|Decorverhuur Slingerfeest|Roerdorp|7200|6|140|1300|DS{n4}|21|
muz|Muziekbureau Triangeltje|Karaffendijk|7210|6|260|2400|{n4}/{y}|21|
kou|Koeltechniek Vrieskou Voorbeeld|Garnalenoord|4310|6|130|1750|{n5}|21|ref
sma|Schoonmaakmiddelen Sopdoek|Lepelstad|4320|12|45|420|S{n6}|21|
ver|Verpakkingen Vouwdoosje|Roerdorp|4330|14|50|760|{y}{n4}|21|
bus|Busverhuur Achterklepje|Lepelstad|4500|10|95|870|{n5}|21|
tan|Tankpas Pompzwengel|Garnalenoord|4510|12|380|990|{y}{n2}|21|dd
nrg|Energiebedrijf Lichtpeertje|Lepelstad|4130|0|0|0|{y}{n4}|21|dd
wat|Waterbedrijf Druppelkraan|Lepelstad|4130|4|60|210|{n7}|9|dd
hur|Bedrijfshal Verhuur Dakgootje|Lepelstad|4100|0|0|0|H{y}{n2}|21|own
sof|Roosterplanner Online (voorbeeld)|Theelichtveen|4410|0|0|0|RP{n6}|21|dd
kas|Kassasysteem Bonnetjesrol|Karaffendijk|4410|0|0|0|{n6}|21|dd
tel|Telecom Draadjesvlees|Roerdorp|4420|12|140|235|{n7}|21|dd
ver2|Verzekeringskantoor Paraplubak|Karaffendijk|4600|0|0|0|P{y}{n3}|0|dd
boe|Boekhoudkantoor Kladblokje|Lepelstad|4710|6|310|1450|{y}{n3}|21|
rec|Reclamestudio Krijtbordje|Theelichtveen|4620|7|120|1650|{n3}-{y}|21|
fot|Fotostudio Kiekjesdoos|Roerdorp|4620|4|180|790|{y}{n3}|21|
key|Slijperij Messenblok|Lepelstad|4310|7|28|190|{n4}|21|
gas|Gasflessen Blauwvlammetje|Garnalenoord|4130|9|40|330|{n6}|21|
bio|Bioboerderij Wortelloof|Roerdorp|7000|15|55|640|{y}{n3}|9|
iml|Olijfolie Import Kruikje|Karaffendijk|7000|6|290|1900|OK{n4}|9|
hyg|Hygienelab Petrischaaltje|Theelichtveen|4040|5|120|480|{y}.{n3}|21|
afv|Afvalophaal Kliekjesbak|Lepelstad|4120|12|95|260|{n6}|21|
par|Partijlocatie Kroonluchtertje|Karaffendijk|7200|5|650|4400|{y}{n3}|21|
kle|Koksbuizen Knoopsgat|Roerdorp|4320|5|80|690|{n5}|21|
gr2|Preistengel Groente en Fruit|Lepelstad|7000|0|0|0|GP{n5}|9|own
soe|Van der Soepterrine Verhuur B.V.|Garnalenoord|7200|7|110|960|{y}{n4}|21|ref
so2|Verhuurbedr. v.d. Soepterrine|Garnalenoord|7200|0|0|0|{y}{n4}|21|own
adv|Evenementenbureau Confettikanon|Karaffendijk|4700|0|0|0|{y}{n3}|21|own
trn|Workshop Leidinggeven Fluitketel|Theelichtveen|4030|0|0|0|{n3}|0|own
ijs|IJscowagen Hoorntje|Roerdorp|7000|0|0|0|{y}{n3}|9|own
gho|Bestrating Tegelwipper|Lepelstad|4110|0|0|0|{y}{n3}|21|own
los|Montageploeg Schroefdop|Garnalenoord|4310|0|0|0|{n4}|21|own
bal|Ballonnenatelier Heliumhond|Theelichtveen|7210|0|0|0|{y}-{n3}|21|own
ovn|Ovenbouw Bakplaatje|Roerdorp|0200|0|0|0|{y}{n4}|21|own
div|Diverse crediteuren||4600|0|0|0|{n5}|21|own`;
  suppliers.split('\n').forEach((row) => addParty('S', row));
  const supplierCount = parties.length;
  'Aardappelhof Bietenburg Courgettekade Dadelduin Erwtenveld Frambozenpark Gemberhuis Hazelnootlaan Kapperpoort Limoenzicht Mangoldhal Nootmuskaat'.split(' ')
    .forEach((name, i) => addParty('C', `k${i}|${name} ${['Congres', 'Kantoren', 'Trouwlocatie', 'Museum (voorbeeld)'][i % 4]}|Lepelstad|8000|${14 + ((i * 7) % 9)}|700|14500|{y}{n4}|9|`));
  const blank = { vat: '', kvk: '' };
  Object.assign(S('div'), { ...blank, street: '', nr: '', zip: '', iban: '', noOp: true });
  // One firm on two cards, twice: once with the same VAT number, once only with the same address.
  Object.assign(S('gr2'), { vat: S('gro').vat, kvk: '' });
  Object.assign(S('so2'), { ...blank, street: S('soe').street, nr: S('soe').nr, zip: S('soe').zip });
  S('kok').iban = S('dec').iban;
  S('gho').iban = S('muz').iban;
  for (const key of ['bio', 'key', 'bal']) S(key).vat = '';
  for (const key of ['tan', 'vis', 'del', 'vle', 'dra']) S(key).noOp = false;
  for (const key of ['ser', 'los', 'fot']) S(key).noOp = true;

  const inkoop: Entry[] = [], verkoop: Entry[] = [], loon: Entry[] = [], memo: Entry[] = [], kasboek: Entry[] = [];
  const moves: { day: number; lines: Line[] }[] = [];
  const usedAmounts = new Set<number>();
  const taken = new Set<string>();
  const number = (p: Party, year = 24): string => {
    for (;;) {
      p.seq += p.step;
      const inv = p.fmt.replace('{y}', String(year)).replace(/\{n(\d)\}/, (_, w: string) => pad(p.seq + (Number(w) > 5 ? 10 ** (Number(w) - 1) * 3 : 0), Number(w)));
      if (taken.has(p.key + inv)) continue;
      taken.add(p.key + inv);
      return inv;
    }
  };
  const amount = (lo: number, hi: number): number => {
    for (;;) {
      const cents = Math.round(lo + (hi - lo) * rnd() ** 1.5);
      if (cents % 500 === 0 || usedAmounts.has(cents)) continue;
      usedAmounts.add(cents);
      return cents;
    }
  };
  const queue: { due: number; bill: Bill }[] = [];

  /** Books a purchase bill; a negative amount is a credit note. The supplier is only on the creditors line. */
  const bill = (key: string, day: number, gross: number, o: { inv?: string; book?: number; noRef?: boolean; desc?: string; pay?: boolean; eff?: number; rate?: number } = {}): Bill => {
    const p = S(key), inv = o.inv ?? number(p), rate = o.rate ?? p.rate;
    usedAmounts.add(gross);
    const net = Math.round(gross / (1 + rate / 100)), vat = gross - net, credit = gross < 0;
    const cost: Side = credit ? 'C' : 'D', eff = o.eff ?? day;
    const lines: Line[] = [{ acc: p.acc, amt: Math.abs(net), side: cost, eff, vat: { id: `I${rate}`, perc: rate, amt: Math.abs(vat) } }];
    if (vat) lines.push({ acc: '1510', amt: Math.abs(vat), side: cost, eff });
    lines.push({ acc: '1600', amt: Math.abs(gross), side: credit ? 'D' : 'C', rel: p.id, eff, ...(o.noRef ? {} : { inv }) });
    inkoop.push({ day: Math.min(365, workday(o.book ?? day + between(0, 6))), desc: o.desc ?? `${credit ? 'CN' : 'Fact.'} ${p.name}`, lines, user: rnd() < 0.6 ? 'MIEP' : 'TOON' });
    const made = { p, inv, day, gross };
    if (o.pay) queue.push({ due: day + (p.how === 'dd' ? 6 : p.term), bill: made });
    return made;
  };
  /** One bank movement with a supplier. `discount` is kept by us, `cost` is a charge of the bank on top. */
  const pay = (day: number, key: string, parts: Part[], o: PayOpts = {}): void => {
    const p = S(key), sum = parts.reduce((t, x) => t + x.gross, 0), iban = o.noIban ? '' : o.iban ?? p.iban;
    const at = (gross: number, inv?: string): Line => ({
      acc: '1600', amt: Math.abs(gross), side: gross > 0 !== Boolean(o.back) ? 'D' : 'C', rel: p.id, desc: o.desc ?? (p.how === 'dd' ? `Incasso ${p.name}` : p.name),
      ...(inv ? { inv } : {}), ...(iban ? { iban } : {}),
    });
    const lines = o.noRef ? [at(sum)] : parts.map((x) => at(x.gross, x.inv));
    if (o.discount) lines.push({ acc: '4950', amt: o.discount, side: 'C', desc: `Betalingskorting ${p.name}` });
    if (o.cost) lines.push({ acc: '4910', amt: o.cost, side: 'D', desc: 'Kosten spoedoverboeking' });
    moves.push({ day: workday(day), lines });
  };
  /** A bill of 2023 that is only in the opening balance. */
  const old = (key: string, gross: number, inv?: string): Bill => {
    const p = S(key);
    p.op += gross;
    usedAmounts.add(gross);
    return { p, inv: inv ?? number(p, 23), day: -20, gross };
  };

  const planted: { kind: string; about: string[]; note: string }[] = [];
  const honest: { about: string[]; note: string }[] = [];
  const ids = (keys: string): string[] => keys.split(' ').map((k) => S(k).id);
  const fault = (kind: string, keys: string, note: string): void => void planted.push({ kind, about: ids(keys), note });
  const fair = (keys: string, note: string): void => void honest.push({ about: ids(keys), note });

  // ---- 2023 bills first, so their numbers come before those of 2024 ----
  pay(4, 'vle', [old('vle', 87342), old('vle', 41977)]);
  pay(11, 'uit', [old('uit', 312086)], { noRef: true });
  pay(4, 'vis', [old('vis', 66129)]);
  pay(9, 'dra', [old('dra', 90455)], { noRef: true });
  pay(18, 'wij', [old('wij', 128874)]);
  pay(18, 'boe', [old('boe', 96437)], { noRef: true });
  fair('vle', 'One payment in January for two bills of 2023 that are in the opening balance.');
  fair('uit', 'A payment in January without a bill number: a bill of 2023, exactly the opening balance.');
  pay(11, 'ser', [old('ser', 73418)]);
  fair('ser', 'Paid in January for a bill of 2023. The card has no opening balance element, but the creditors total in the opening balance includes the bill.');
  pay(11, 'del', [old('del', 38264, '0117')]);
  const again = bill('del', 95, 51692, { inv: '0117' });
  pay(115, 'del', [again]);
  fair('del', 'Bill number 0117 is paid twice, but for two bills: this supplier starts at 1 each year. Another amount, one was of 2023.');

  // ---- Planted: the same bill booked twice (the second booking stays unpaid) ----
  let b = bill('kof', 58, 27563, { inv: 'KB-0482', book: 60 });
  pay(88, 'kof', [b]);
  bill('kof', 58, 27563, { inv: 'KB482', book: 81 });
  fault('bill_twice', 'kof', 'Bill KB-0482 booked again three weeks later as KB482, without dash and leading zero.');
  b = bill('bus', 63, 71204, { book: 66 });
  pay(95, 'bus', [b]);
  bill('bus', 93, 71204, { inv: `Fact.nr ${b.inv}`, book: 101 });
  fault('bill_twice', 'bus', `Bill ${b.inv} of ${iso(63)} booked again with day and month swapped (${iso(93)}) and "Fact.nr" before the number.`);
  b = bill('div', 170, 18637, { inv: '20418', desc: 'Feestwinkel Toeterhoed' });
  pay(186, 'div', [b], { iban: makeIban('0811000142'), desc: 'Feestwinkel Toeterhoed' });
  bill('div', 170, 18637, { inv: '20418', book: 239, desc: 'Toeterhoed feestartikelen' });
  fault('bill_twice', 'div', 'Under "Diverse crediteuren", bill 20418 of one shop was booked in June and again in August.');

  // ---- Planted: the same bill paid twice ----
  b = bill('dia', 128, 93871);
  pay(133, 'dia', [b], { desc: 'IJskonijn handmatig betaald' });
  pay(134, 'dia', [b], { noRef: true });
  fault('paid_twice', 'dia', `Bill ${b.inv} was paid by hand on ${iso(133)} and collected by direct debit the next day, without a number.`);
  b = bill('ten', 143, 386240);
  pay(151, 'ten', [b], { discount: 7725 });
  pay(193, 'ten', [b]);
  fault('paid_twice', 'ten', `Bill ${b.inv} paid with 2 percent discount on ${iso(151)} and again in full on ${iso(193)}.`);
  const pair = [bill('rec', 219, 64318), bill('rec', 226, 118452)];
  pay(249, 'rec', pair, { noRef: true, desc: 'Krijtbordje 2 facturen' });
  pay(263, 'rec', pair.slice(0, 1));
  fault('paid_twice', 'rec', `Bill ${pair[0]?.inv} was part of one amount for two bills on ${iso(249)} and was paid alone on ${iso(263)}.`);

  // ---- Planted: bank accounts ----
  const fraud = [makeIban('0822000915'), makeIban('0833000277')];
  fault('supplier_accounts', 'ver', 'Paid on three accounts in the year: a second from May and a third from October.');
  const depPar = bill('par', 176, 145200, { desc: 'Aanbetaling zomerfeest' }), finPar = bill('par', 214, 217350, { desc: 'Eindafrekening zomerfeest' });
  pay(179, 'par', [depPar], { iban: makeIban('0844000633') });
  pay(228, 'par', [finPar]);
  fault('supplier_accounts', 'par', 'The deposit for a summer party went to another account than the final bill and all other payments.');
  fault('shared_account', 'kok dec', 'A freelance cook and a decor rental firm, with different registrations, are paid on one account all year.');
  b = bill('gho', 108, 134189);
  pay(123, 'gho', [b], { iban: S('muz').iban.replace(/(.{4})/g, '$1 ').trim() });
  fault('shared_account', 'muz gho', 'A paver used once is paid on the account of the music agency; on that line the IBAN has spaces.');

  // ---- Planted: one supplier entered twice ----
  for (const [day, gross] of [[121, 23384], [177, 41926], [262, 18873]] as const) pay(day + 14, 'gr2', [bill('gr2', day, gross)], { noIban: true });
  fault('alike_suppliers', 'gro gr2', 'One greengrocer on two cards with the words of the name in another order; the VAT number is the same.');
  pay(222, 'so2', [bill('so2', 205, 48713)]);
  fault('alike_suppliers', 'soe so2', 'One rental firm on two cards, "Van der" and "v.d."; same address, no registration numbers on the second, another account.');

  // ---- Planted: payments without a bill ----
  pay(235, 'kou', [{ inv: '', gross: 118635 }], { noRef: true, desc: 'Vrieskou aanbetaling koelcel' });
  fault('payment_no_bill', 'kou', 'A deposit of 1186.35 for a cold room was paid in August; no bill for it came in the year.');
  pay(95, 'los', [{ inv: '', gross: 46375 }], { noRef: true });
  pay(158, 'los', [{ inv: '', gross: 61840 }], { noRef: true });
  fault('payment_no_bill', 'los', 'Two payments in the year and never a bill.');

  // ---- Planted: a round amount to a supplier used once ----
  b = bill('adv', 254, 750000, { desc: 'Advies najaarsprogramma' });
  pay(256, 'adv', [b]);
  fault('round_once', 'adv', 'One bill of exactly 7500.00 including VAT, paid two days after its date.');
  b = bill('trn', 310, 120000, { noRef: true, desc: 'Workshop' });
  pay(326, 'trn', [b], { noRef: true });
  fault('round_once', 'trn', 'One bill of exactly 1200.00 without a bill number, for a workshop.');

  // ---- Honest cases ----
  for (let m = 1; m <= 12; m++) {
    const rent = bill('hur', workday(dayOf(m, 1)), 302500, { desc: `Huur hal ${pad(m, 2)}-2024` });
    pay(workday(dayOf(m, 4)), 'hur', [rent], { noRef: m % 3 === 0, ...(m === 5 ? { cost: 750 } : {}) });
    bill('sof', dayOf(m, 12), 10769, { pay: true });
    bill('kas', dayOf(m, 15), 8349, { pay: true });
    bill('nrg', dayOf(m, 9), 125000, { pay: true, desc: 'Voorschot energie' });
    if (m % 3 === 1) bill('ver2', dayOf(m, 5), 68240, { pay: true });
  }
  fair('hur', 'Rent of 3025.00 each month; in May 7.50 for the bank was added to the transfer, booked as bank costs.');
  fair('sof', 'Subscription collected each month for the same amount, mostly without a number.');
  bill('nrg', 338, -31482, { desc: 'Jaarafrekening energie' });
  fair('nrg', 'Energy advance of exactly 1250.00 each month, then a yearly settlement as a credit note.');
  for (let day = 7; day <= 352; day += 14) bill('bro', day, 16405, { pay: true });
  fair('bro', 'A standing order for bread: the same amount every two weeks, each with its own bill, collected.');
  const shops: [string, number, number, number][] = [
    ['Bloemenkraam Klaproosje', 24, 7413, 21], ['Slotenmaker Sleutelgat', 59, 14278, 21], ['Kinderboerderij Geitensik', 101, 25000, 0],
    ['Tuincentrum Gieter', 137, 9866, 21], ['Parkeergarage Slagboom', 196, 3350, 21], ['Buurtvereniging Lepelstad', 245, 15000, 0],
    ['Antiekhal Stoofpot', 283, 32179, 21], ['Kerstbomen Dennennaald', 341, 21962, 9],
  ];
  shops.forEach(([shop, day, gross, rate], i) => {
    const one = bill('div', day, gross, { inv: String(31007 + i * 2713), desc: shop, rate });
    pay(workday(day + 9), 'div', [one], { iban: makeIban(pad(850000321 + i * 1111, 10)), desc: shop, noRef: i % 3 === 1 });
  });
  fair('div', 'The card for one-off shops: nine bills of nine shops (one of them booked twice, a planted fault), each paid on the shop\'s own account.');
  fair('div', 'A children\'s farm (250.00) and a neighbourhood club (150.00) got round amounts, each with a bill on the shared card.');
  b = bill('ovn', 72, 484000, { desc: 'Aanbetaling oven 50%' });
  pay(79, 'ovn', [b]);
  const rest = bill('ovn', 121, 484000, { desc: 'Oven restant 50%' });
  pay(135, 'ovn', [rest]);
  fair('ovn', `Oven bought with half in advance: bills ${b.inv} and ${rest.inv} have the same amount, and both are real.`);
  pay(163, 'ijs', [{ inv: 'order 77', gross: 35000 }], { desc: 'Hoorntje aanbetaling order 77' });
  b = bill('ijs', 187, 108317);
  pay(200, 'ijs', [{ inv: b.inv, gross: 73317 }]);
  fair('ijs', `A deposit of 350.00 was paid on the order; bill ${b.inv} came later for the whole job and only the rest was paid.`);
  b = bill('ser', 153, 94210);
  const back = bill('ser', 160, -21635, { desc: 'Retour glaswerk' });
  pay(172, 'ser', [b, back], { noRef: true });
  fair('ser', `Bill ${b.inv} less credit note ${back.inv} in one payment without numbers.`);
  b = bill('wij', 206, 241730);
  pay(214, 'wij', [b], { discount: 4835 });
  fair('wij', `Bill ${b.inv} paid within eight days with 2 percent discount.`);
  b = bill('fot', 87, 52938);
  pay(102, 'fot', [{ inv: b.inv, gross: 51879 }]);
  memo.push({ day: 119, desc: 'Afboeking korting Kiekjesdoos', user: 'TOON', lines: [{ acc: '1600', amt: 1059, side: 'D', rel: S('fot').id, inv: b.inv }, { acc: '4950', amt: 1059, side: 'C' }] });
  fair('fot', `Bill ${b.inv} paid 10.59 short; the discount was written off in the general journal.`);
  b = bill('tan', 233, 61247);
  pay(239, 'tan', [b], { noRef: true });
  pay(242, 'tan', [b], { back: true, noRef: true, desc: 'Storno incasso Pompzwengel' });
  pay(253, 'tan', [b], { noRef: true });
  fair('tan', 'A direct debit was reversed and collected again eleven days later.');
  b = bill('iml', 144, 189040);
  pay(165, 'iml', [{ inv: b.inv, gross: 198040 }]);
  pay(171, 'iml', [{ inv: b.inv, gross: 9000 }], { back: true, desc: 'Kruikje te veel betaald retour' });
  fair('iml', 'Two digits swapped in the amount (1980.40 for 1890.40); the supplier returned the 90.00.');
  b = bill('afv', 266, 28417, { book: 268 });
  bill('afv', 266, -28417, { inv: b.inv, book: 275, desc: 'Tegenboeking verkeerd bedrag' });
  b = bill('afv', 266, 24817, { inv: b.inv, book: 275 });
  pay(284, 'afv', [b]);
  fair('afv', `Bill ${b.inv} booked with a wrong amount, reversed and booked again under the same number.`);
  b = bill('uit', 247, 463815);
  pay(263, 'uit', [{ inv: b.inv, gross: 200000 }]);
  pay(291, 'uit', [{ inv: b.inv, gross: 263815 }], { noRef: true });
  fair('uit', `Bill ${b.inv} paid in two unequal parts, 2000.00 and the rest.`);
  fair('lno lzu', 'Linnenservice Noordkaapje and Linnenservice Zuidkaapje are two firms: other towns, registrations and accounts.');
  b = bill('bal', 299, 41383);
  pay(312, 'bal', [b], { noRef: true });
  fair('bal', 'Used once, without a bill number on the payment and without a VAT number, but with a bill of the same amount, not round.');
  const twoA = bill('ser', 280, 60500), twoB = bill('sma', 280, 60500);
  pay(298, 'ser', [twoA]);
  pay(298, 'sma', [twoB]);
  fair('ser sma', 'Two suppliers with a bill of the same amount, paid on the same day.');

  // ---- The ordinary year ----
  for (const p of parties.slice(0, supplierCount)) {
    const gap = 350 / Math.max(1, p.n);
    for (let i = 0; i < p.n; i++) {
      const late = p.key === 'kou' ? 0.85 : 1;
      const day = Math.floor((3 + gap * i + rnd() * gap * 0.8) * late);
      bill(p.key, day, amount(p.lo, p.hi), { pay: true, noRef: rnd() < 0.05 });
    }
  }
  const exact = ['ten', 'kou', 'soe', 'kof', 'bus', 'rec', 'par'];
  const settle = (day: number, p: Party, bills: Bill[], noRef: boolean): void => {
    const later = p.key === 'ver' ? (day > 280 ? fraud[1] : day > 125 ? fraud[0] : undefined) : undefined;
    pay(day, p.key, bills, { noRef, noIban: rnd() < 0.08 && !['ver', 'kok', 'dec', 'muz', 'par'].includes(p.key), ...(later ? { iban: later } : {}) });
  };
  for (const { due, bill: x } of queue) if (x.p.how === 'dd' && workday(due) <= 365) settle(workday(due), x.p, [x], rnd() < 0.62);
  for (let run = 4; run <= 365; run += 14) {
    const now = queue.filter((q) => q.bill.p.how !== 'dd' && q.due > run - 14 && q.due <= run).map((q) => q.bill);
    for (const p of parties.slice(0, supplierCount)) {
      const mine = now.filter((x) => x.p === p), always = p.how === 'ref' || exact.includes(p.key);
      if (mine.length > 1 && rnd() < 0.75) settle(run, p, mine, !always && rnd() < 0.35);
      else for (const x of mine) settle(run, p, [x], !always && rnd() < 0.36);
    }
  }

  // ---- Sales and receipts ----
  const receive = (day: number, c: Party, inv: string, gross: number): void => {
    moves.push({ day: workday(day), lines: [{ acc: '1300', amt: gross, side: 'C', rel: c.id, desc: c.name, ...(rnd() < 0.7 ? { inv } : {}), ...(rnd() < 0.93 ? { iban: c.iban } : {}) }] });
  };
  const sales: { day: number; c: Party }[] = [];
  parties.slice(supplierCount).forEach((c, i) => {
    c.op = amount(90000, 900000);
    receive(5 + i, c, `23${pad(880 + i * 4, 4)}`, c.op);
    for (let k = 0; k < c.n; k++) sales.push({ day: between(2, 360), c });
  });
  sales.sort((x, y) => x.day - y.day || (x.c.id < y.c.id ? -1 : 1));
  sales.forEach(({ day, c }, i) => {
    const inv = `24${pad(i + 1, 4)}`, gross = amount(c.lo, c.hi) + 330000, food = Math.round(gross * 0.72), hall = gross - food;
    const netFood = Math.round(food / 1.09), netHall = Math.round(hall / 1.21), eff = day;
    verkoop.push({ day, desc: `Partij ${c.name}`, user: 'TOON', lines: [
      { acc: '1300', amt: gross, side: 'D', rel: c.id, inv, eff },
      { acc: '8000', amt: netFood, side: 'C', eff, vat: { id: 'V9', perc: 9, amt: food - netFood } },
      { acc: '8010', amt: netHall, side: 'C', eff, vat: { id: 'V21', perc: 21, amt: hall - netHall } },
      { acc: '1500', amt: gross - netFood - netHall, side: 'C', eff },
    ] });
    const paid = day + between(6, 38);
    if (paid <= 363 && rnd() > 0.03) receive(paid, c, inv, gross);
  });

  // ---- Wages, taxes, cash, bank costs, depreciation, VAT returns ----
  type Row = [string, number, Side];
  const rows = (list: Row[], desc?: string): Line[] => list.map(([acc, amt, side]) => ({ acc, amt, side, ...(desc ? { desc } : {}) }));
  const move = (day: number, desc: string, list: Row[]): void => void moves.push({ day, lines: rows(list, desc) });
  let tax = 1428300;
  const opTax = tax, opVat = 1986200;
  for (let m = 1; m <= 12; m++) {
    const gross = 4417000 + m * 5903 + (m === 5 ? 4102300 : 0) + (m === 12 ? 611250 : 0);
    const charges = Math.round(gross * 0.192), wageTax = Math.round(gross * 0.327), net = gross + charges - wageTax, last = dayOf(m + 1, 1) - 1;
    move(workday(dayOf(m, 24)), 'Loonheffing', [['1700', tax, 'D']]);
    loon.push({ day: workday(dayOf(m, 22)), desc: `Lonen periode ${m}`, user: 'TOON', lines: rows([['4000', gross, 'D'], ['4010', charges, 'D'], ['1700', wageTax, 'C'], ['1710', net, 'C']]) });
    move(workday(dayOf(m, 25)), 'Netto lonen (19 medewerkers)', [['1710', net, 'D']]);
    tax = wageTax;
    move(last, 'Bankkosten', [['4910', 1985 + m * 23, 'D']]);
    move(workday(dayOf(m, 3)), 'Opname kas', [['1090', 60000, 'D']]);
    kasboek.push({ day: workday(dayOf(m, 3)), desc: 'Opname bank', user: 'MIEP', lines: rows([['1000', 60000, 'D'], ['1090', 60000, 'C']]) });
    for (const [d, desc] of [[7, 'Markt kruiden contant'], [16, 'Parkeren en wassen bus'], [26, 'IJsblokjes en servetten']] as const) {
      const cash = between(3100, 18900);
      kasboek.push({ day: dayOf(m, d), desc, user: 'MIEP', lines: rows([['4600', cash, 'D'], ['1000', cash, 'C']]) });
    }
    memo.push({ day: last, desc: `Afschrijving ${m}`, user: 'TOON', lines: rows([['4800', 141667, 'D'], ['0290', 141667, 'C']]) });
  }
  let owed = opVat;
  for (let q = 1; q <= 4; q++) {
    move(workday(dayOf(q * 3 - 2, 29)), 'Omzetbelasting', [['1520', Math.abs(owed), owed >= 0 ? 'D' : 'C']]);
    const sum = (acc: string): number => [...inkoop, ...verkoop].filter((e) => Math.ceil(month(e.day) / 3) === q)
      .reduce((t, e) => e.lines.reduce((u, l) => u + (l.acc !== acc ? 0 : l.side === 'D' ? l.amt : -l.amt), t), 0);
    const sold = -sum('1500'), bought = sum('1510');
    owed = sold - bought;
    memo.push({ day: dayOf(q * 3 + 1, 1) - 1, desc: `Btw-aangifte kwartaal ${q}`, user: 'TOON', lines: rows([['1500', sold, 'D'], ['1510', bought, 'C'], ['1520', Math.abs(owed), owed >= 0 ? 'C' : 'D']]) });
  }
  // The bank book: one entry for each statement day, with one line for the money out and one for the money in.
  const bank: Entry[] = [];
  for (const day of [...new Set(moves.map((x) => x.day))].sort((x, y) => x - y)) {
    const today = moves.filter((x) => x.day === day), lines = today.flatMap((x) => x.lines);
    let gone = 0, came = 0;
    for (const x of today) {
      const net = x.lines.reduce((t, l) => t + (l.side === 'D' ? l.amt : -l.amt), 0);
      if (net > 0) gone += net; else came -= net;
    }
    if (gone) lines.push({ acc: '1100', amt: gone, side: 'C', own: true });
    if (came) lines.push({ acc: '1100', amt: came, side: 'D', own: true });
    bank.push({ day, desc: `Bankafschrift ${bank.length + 1}`, lines, user: 'IMPORT' });
  }

  // ---- Writing the file ----
  const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const tag = (name: string, value: string | number): string => `<${name}>${esc(String(value))}</${name}>`;
  const wrap = (name: string, inner: string): string => `<${name}>${inner}</${name}>`;
  // account | name | balance or profit | RGS code (not on every account)
  const ledger = `0200|Keukeninventaris|B|BMvaMei
0290|Afschrijving inventaris|B|
0500|Eigen vermogen|B|BEiv
1000|Kas|B|BLimKas
1090|Kruisposten|B|
1100|Zakelijke rekening|B|BLimBanRba
1300|Debiteuren|B|BVorDebHad
1500|Btw verkopen|B|BSchBepBtw
1510|Btw inkopen|B|
1520|Btw-aangifte|B|
1600|Crediteuren|B|BSchCreHac
1700|Loonheffing|B|BSchBepLhe
1710|Netto lonen|B|
4000|Lonen|P|WPerLes
4010|Sociale lasten|P|WPerSol
4030|Cursussen|P|
4040|Voedselveiligheid|P|
4100|Huur hal|P|WBedHui
4110|Onderhoud hal|P|
4120|Afval|P|
4130|Energie en water|P|
4310|Reparatie keuken|P|
4320|Linnen, kleding en schoonmaak|P|
4330|Verpakking|P|
4410|Software en kassa|P|
4420|Telefoon|P|
4500|Vervoer|P|
4510|Brandstof|P|
4600|Algemene kosten|P|
4620|Reclame en foto|P|
4700|Advies|P|
4710|Boekhouder|P|
4800|Afschrijving|P|WAfs
4910|Bankkosten|P|
4950|Betalingskorting|P|
7000|Inkoop voedsel|P|
7010|Inkoop dranken|P|
7100|Ingehuurd personeel|P|
7200|Huur materiaal en locatie|P|
7210|Muziek en aankleding|P|
8000|Omzet eten en drinken 9%|P|WOmz
8010|Omzet zaal en bediening 21%|P|WOmz`.split('\n').map((row) => row.split('|'));
  const books: [string, string, string, string, string, Entry[]][] = [
    ['20', 'Bankboek', 'B', '1100', 'AF', bank], ['10', 'Kasboek', 'C', '1000', 'K', kasboek], ['60', 'Crediteuren', 'P', '1600', 'I', inkoop],
    ['70', 'Debiteuren', 'S', '1300', 'V', verkoop], ['80', 'Lonen', 'Y', '', 'L', loon], ['90', 'Diversen', 'M', '', 'M', memo],
  ];
  const movement: Record<string, number> = {};
  let lineCount = 0, debit = 0, credit = 0;
  const journals = books.map(([id, name, type, offset, mark, entries]) => {
    const sorted = entries.map((e, i) => ({ e, i })).sort((x, y) => x.e.day - y.e.day || x.i - y.i);
    const body = sorted.map(({ e }, i) => {
      const docRef = `${mark}${24000 + i + 1}`;
      const lines = e.lines.map((l, k) => {
        lineCount++;
        if (l.side === 'D') debit += l.amt;
        else credit += l.amt;
        if (l.rel) movement[l.rel] = (movement[l.rel] ?? 0) + (l.side === 'D' ? l.amt : -l.amt);
        return wrap('trLine', tag('nr', k + 1) + tag('accID', l.acc) + tag('docRef', docRef) + tag('effDate', iso(l.eff ?? e.day))
          + tag('desc', l.desc ?? e.desc) + tag('amnt', euro(l.amt)) + tag('amntTp', l.side) + (l.rel ? tag('custSupID', l.rel) : '')
          + (l.inv ? tag('invRef', l.inv) : '') + (l.own ? tag('bankAccNr', ownIban) : '') + (l.iban ? tag('offsetBankAccNr', l.iban) : '')
          + (l.vat ? wrap('vat', tag('vatID', l.vat.id) + tag('vatPerc', l.vat.perc) + tag('vatAmnt', euro(l.vat.amt)) + tag('vatAmntTp', l.side)) : ''));
      });
      return wrap('transaction', `${tag('nr', docRef)}${tag('desc', e.desc)}${tag('periodNumber', month(e.day))}${tag('trDt', iso(e.day))}${tag('User', e.user)}\n${lines.join('\n')}\n`);
    });
    return wrap('journal', `${tag('jrnID', id)}${tag('desc', name)}${tag('jrnTp', type)}${offset ? tag('offsetAccID', offset) : ''}\n${body.join('\n')}\n`);
  });
  const cards = parties.map((p) => {
    const owes = p.type === 'C', open = owes ? p.op : -p.op, close = open + (movement[p.id] ?? 0);
    const side = (n: number): Side => (n > 0 || (n === 0 && owes) ? 'D' : 'C');
    return wrap('customerSupplier', tag('custSupID', p.id) + tag('custSupName', p.name) + (p.kvk ? tag('commerceNr', p.kvk) : '')
      + (p.vat ? tag('taxRegistrationCountry', 'NL') + tag('taxRegIdent', p.vat) : '') + tag('custSupTp', p.type)
      + (p.noOp && p.type === 'S' ? '' : tag('opBalDesc', euro(Math.abs(open))) + tag('opBalTp', side(open)))
      + tag('clBalDesc', euro(Math.abs(close))) + tag('clBalTp', side(close))
      + (p.street ? wrap('streetAddress', tag('streetname', p.street) + tag('number', p.nr) + tag('city', p.city) + tag('postalCode', p.zip) + tag('country', 'NL')) : ''));
  });
  const total = (type: 'S' | 'C'): number => parties.reduce((t, p) => t + (p.type === type ? p.op : 0), 0);
  const opening: Row[] = [
    ['0200', 9275000, 'D'], ['0290', 3880000, 'C'], ['1000', 41260, 'D'], ['1100', 17433815, 'D'], ['1300', total('C'), 'D'],
    ['1520', opVat, 'C'], ['1600', total('S'), 'C'], ['1700', opTax, 'C'],
  ];
  const own = opening.reduce((t, [, amt, side]) => t + (side === 'D' ? amt : -amt), 0);
  opening.splice(2, 0, ['0500', Math.abs(own), own >= 0 ? 'C' : 'D']);
  const openSum = (side: Side): number => opening.reduce((t, row) => t + (row[2] === side ? row[1] : 0), 0);
  const vatCodes = [['I0', 'Inkoop zonder btw'], ['I9', 'Inkoop 9%'], ['I21', 'Inkoop 21%'], ['V9', 'Verkoop 9%'], ['V21', 'Verkoop 21%']];
  const ns = 'http://www.odb.belastingdienst.nl/Belastingdienst/BCPP/1.1/structures/XmlauditfileXAF_4.0';
  const xaf = `<?xml version="1.0" encoding="UTF-8"?>
<auditfile xmlns="${ns}">
<header>${tag('fiscalYear', '2024')}${tag('startDate', '2024-01-01')}${tag('endDate', '2024-12-31')}${tag('curCode', 'EUR')}${tag('dateCreated', '2025-03-19')}${tag('softwareDesc', 'Proefadministratie (verzonnen)')}${tag('softwareVersion', '24.1')}${tag('RGSVersion', 'RGS 3.7')}</header>
<company>${tag('Commercenr', '00000003')}${tag('companyName', 'Voorbeeld Catering Lepelstad B.V.')}${tag('taxRegistrationCountry', 'NL')}${tag('taxRegIdent', 'NL000000003B01')}
<streetAddress>${tag('streetname', 'Pollepelpad')}${tag('number', '12')}${tag('city', 'Lepelstad')}${tag('postalCode', '0000 ZZ')}${tag('country', 'NL')}</streetAddress>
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
