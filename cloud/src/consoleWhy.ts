// What each page is for, in one sentence on top of it (28 Dec 2026, the owner: "maybe they just want to explore, so add a text at
// every tab what the purpose is"). For a sandbox company only: whoever tries Purser walks through every tab, and each says
// at once why it is there. A record's own page has none; Welcome, the tour and "Your pilot" say it themselves.
//
// It stands where the page's own opening line stood, in the same place on every page; that line is not shown beside it, but on Home
// and Security, whose line says how things stand now.
//
// Every page of the menu has one, in both languages (test/console-why.test.ts), and each is true for a practice company.

export const TAB_WHY: Readonly<Record<"en" | "nl", Readonly<Record<string, string>>>> = {
  en: {
    overview: "What needs you now, and what Purser did since you were last here.",
    sandbox: "Make practice invoices here, also with a trap. The suppliers are made up and the money is test money.",
    onboarding: "The steps to set up your company, one by one.",
    exit: "What your pilot measured, from your own records, and what you want to do next. Test money only.",
    invoices: "Every invoice that came in: what was read, what was checked, and what happens next.",
    transactions: "Every payment: who approved it, where it went and what the bank said.",
    suppliers: "Who you pay, and the bank account that belongs to each of them.",
    cash: "How much money there is, and what goes out in the next 13 weeks. That part is a forecast, not a promise.",
    receivables: "What others still have to pay you.",
    books: "Every payment as an entry in your books, ready for your bookkeeper.",
    agents: "The AI agents that work for you, what each may do, and what each did.",
    passports: "Give an agent of your own a signed limit. Within it the agent pays; above it, it asks you.",
    tokenisation: "Pay by card without giving an agent the card number. One recorded purchase, with test money.",
    security: "How safe your account is, and what you can still switch on.",
    register: "Who approved what, and when. A change afterwards would show.",
    pq: "Which keys protect your company, and what each one is for.",
    records: "The papers an auditor or your own customer may ask for.",
    connections: "Connect your bank, books or own AI. None of them can approve a payment, and the pilot needs none.",
    airwallex: "Your Airwallex account: its balances and payments, as Airwallex gives them.",
    claude: "Ask Claude about your company from its own app. It reads; it can never approve a payment.",
    settings: "Your company, the people in it, and how Purser looks and works for you.",
  },
  nl: {
    overview: "Wat nu op jou wacht, en wat Purser deed sinds je hier was.",
    sandbox: "Maak hier oefenfacturen, ook met een valstrik. De leveranciers zijn verzonnen en het geld is testgeld.",
    onboarding: "De stappen om je bedrijf in te richten, een voor een.",
    exit: "Wat je pilot heeft gemeten, uit je eigen gegevens, en wat je hierna wilt. Alleen testgeld.",
    invoices: "Elke factuur die binnenkwam: wat er is gelezen, gecontroleerd en wat er nu gebeurt.",
    transactions: "Elke betaling: wie hem goedkeurde, waar hij heen ging en wat de bank zei.",
    suppliers: "Wie je betaalt, en welke bankrekening bij wie hoort.",
    cash: "Hoeveel geld er is, en wat er de komende 13 weken uitgaat. Dat laatste is een schatting, geen belofte.",
    receivables: "Wat anderen jou nog moeten betalen.",
    books: "Elke betaling als boeking, klaar voor je boekhouder.",
    agents: "De AI-agents die voor je werken, wat elk mag en wat elk deed.",
    passports: "Geef een eigen agent een getekende limiet. Daarbinnen betaalt hij; daarboven vraagt hij het jou.",
    tokenisation: "Betalen met een kaart zonder dat een agent het nummer krijgt. Eén vastgelegde aankoop, met testgeld.",
    security: "Hoe veilig je account is, en wat je nog kunt aanzetten.",
    register: "Wie wat goedkeurde, en wanneer. Een wijziging achteraf valt op.",
    pq: "Welke sleutels je bedrijf beschermen, en waar elk voor dient.",
    records: "De papieren waar een accountant of je eigen klant om kan vragen.",
    connections: "Koppel je bank, boekhouding of eigen AI. Geen ervan keurt een betaling goed, en de pilot heeft ze niet nodig.",
    airwallex: "Je Airwallex-rekening: de saldi en betalingen, zoals Airwallex ze geeft.",
    claude: "Vraag Claude iets over je bedrijf vanuit zijn eigen app. Hij leest mee en keurt nooit een betaling goed.",
    settings: "Je bedrijf, de mensen erin, en hoe Purser er voor jou uitziet en werkt.",
  },
};
