// What Purser says about Microsoft 365, in English and Dutch, in one place: the routes answer the English (./m365.ts), and a Dutch
// page (./m365Card.ts) shows the Dutch of the very same sentence.
export const SAYS = {
  not_connected: ["Microsoft 365 is not connected", "Microsoft 365 is niet gekoppeld"],
  not_allowed: ["Allow this at Microsoft first", "Sta dit eerst toe bij Microsoft"],
  no_state: ["This is not a connection you started here, or it took longer than ten minutes; start again", "Deze koppeling heb je hier niet gestart, of het duurde langer dan tien minuten; begin opnieuw"],
  not_accepted: ["Microsoft did not accept the connection; nothing is stored, and you can try again", "Microsoft nam de koppeling niet aan; er is niets bewaard en je kunt het opnieuw proberen"],
  not_all: ["Microsoft did not allow everything that was asked, so nothing is stored; an administrator of your Microsoft 365 may have to allow it first", "Microsoft stond niet alles toe wat is gevraagd, dus er is niets bewaard; misschien moet een beheerder van jullie Microsoft 365 het eerst toestaan"],
  who: ["Microsoft's answer does not show who signed in; nothing is stored", "Uit het antwoord van Microsoft blijkt niet wie er inlogde; er is niets bewaard"],
  ended: ["Microsoft takes this connection no more; connect again", "Microsoft neemt deze koppeling niet meer aan; koppel opnieuw"],
  no_token: ["Microsoft gave no new token now; the connection is kept, so try again in a few minutes", "Microsoft gaf nu geen nieuwe sleutel; de koppeling blijft, dus probeer het over een paar minuten opnieuw"],
  changed: ["The connection changed in the meantime; try again", "De koppeling is ondertussen veranderd; probeer het opnieuw"],
  no_key: ["This server has no key to keep the connection with; nothing is stored", "Deze server heeft geen sleutel om de koppeling mee te bewaren; er is niets bewaard"],
  no_folder: ["That is not a folder of this mailbox that Purser can use", "Dat is geen map van deze mailbox die Purser kan gebruiken"],
  not_a_link: ["This is not the address of a SharePoint folder; open the folder in your browser and copy the address from the bar on top (a sharing link does not say which folder it is)", "Dit is geen adres van een SharePoint-map; open de map in je browser en kopieer het adres uit de balk bovenaan (een deellink zegt niet welke map het is)"],
  no_library: ["No document library of that site holds this folder", "Geen documentbibliotheek van die site heeft deze map"],
  no_place: ["That is not a folder Purser can use", "Dat is geen map die Purser kan gebruiken"],
  forbidden: ["Microsoft does not let this account do that; an administrator of your Microsoft 365 may have to allow it first", "Microsoft laat dit account dat niet doen; misschien moet een beheerder van jullie Microsoft 365 het eerst toestaan"],
  not_found: ["Microsoft does not find it, or this account may not see it", "Microsoft vindt het niet, of dit account mag het niet zien"],
  busy: ["Microsoft did not answer as expected; try again in a few minutes", "Microsoft gaf niet het verwachte antwoord; probeer het over een paar minuten opnieuw"],
  just_looked: ["Purser just looked; try again in a minute", "Purser heeft net gekeken; probeer het over een minuut opnieuw"],
  where_to_revoke: ["Purser holds no key any more. To take the permission itself away: open myapps.microsoft.com with that account, choose Purser, Manage your application, and revoke it. An administrator can do it for everyone in Microsoft Entra, under Enterprise applications.", "Purser heeft geen sleutel meer. De toestemming zelf haal je weg op myapps.microsoft.com: log in met dat account, kies Purser, Uw toepassing beheren, en trek haar in. Een beheerder kan het voor iedereen in Microsoft Entra, bij Bedrijfstoepassingen."],
  mail_deleted: ["it was deleted before Purser read it", "hij was verwijderd voordat Purser hem las"],
  mail_large: ["it is larger than 25 MB", "hij is groter dan 25 MB"],
  mail_not_given: ["Microsoft did not give it", "Microsoft gaf hem niet"],
  file_names: ["every name it could have is taken", "elke naam die het kan krijgen is al in gebruik"],
  file_made: ["Purser could not make this file", "Purser kon dit bestand niet maken"],
  file_refused: ["Microsoft did not take this file", "Microsoft nam dit bestand niet aan"],
} as const satisfies Record<string, readonly [string, string]>;
export type Says = keyof typeof SAYS;
/** The sentence as the API answers it. */
export const say = (k: Says): string => SAYS[k][0];
