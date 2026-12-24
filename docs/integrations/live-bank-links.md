# Live bank links under PSD2: what exists, and what Purser has

**Purser has built no live bank link.** It reads a statement file the company downloads itself
([bank-statements.md](bank-statements.md)). This page records what a live link would take, as read on **24 December
2026**. It recommends nobody, and Purser has no agreement with any company named here.

## What a live link is

- **Account information (AIS)**: a licensed company reads the balance and the transactions, with the account holder's consent.
- **Payment initiation (PIS)**: a licensed company puts a payment ready at the bank, and the account holder confirms it there.

Only AIS could replace the statement file. PIS would be another way to pay, and would need the same signed terms and
checks as every payment in Purser.

## Who offers it

"Open today" is what the provider's own pages said on the day we read them. We signed up nowhere and tested nothing.

| Provider | What it offers | Open to new customers today | Price |
|---|---|---|---|
| Enable Banking [1] | AIS and PIS; 2,700+ banks in 30 European countries; business and personal accounts in most cases | Yes, after a contract and a check of your company. Linking your own accounts is possible before that | Not public: by volume, with a monthly minimum; a quote on request |
| Tink [2] | AIS and PIS; business transactions only in its Enterprise offer | Through sales | Not public for new customers |
| Yapily [3] | AIS and PIS; 19 countries, the Netherlands among them | Through sales | Not public |
| Plaid [4] | AIS and PIS in Europe | A free plan (sandbox, and 200 live calls per product); more through sales | Free plan; the rest is not public |
| TrueLayer [5] | Has a data product; whether it covers Dutch business accounts we could not confirm | Not confirmed | No public price page found |
| Salt Edge [6] | AIS; 2,500+ EU banks; business and personal accounts; a programme for companies without a licence | Demo on request | No public price page found |
| Ponto, by Isabel Group [7] | AIS and PIS; 1,700+ banks in 15 countries | Yes, with a 14-day trial | A monthly subscription per linked account; the pages we read showed no amount |
| GoCardless Bank Account Data [8] | AIS | **No**: "New signups for Bank Account Data are currently disabled." | Not applicable |
| Klarna Kosma [9] | Was AIS and PIS | Not found: kosma.com now leads to klarna.com, and the old documentation is gone | Not applicable |

## What it needs

- **A licence, or someone else's.** Reading accounts as a service needs a licence for account information (payment
  service 8). In the Netherlands DNB grants it and says no exemption is possible [10]. DNB also charges for the application;
  its page gives no amount [11]. Several providers above say that a customer can work under their licence. Which role that
  gives Purser (customer, agent or licence holder) is a question for a lawyer, before anything is built.
- **A contract**, and the provider's own check of the company. It would also be a new processor of bank data, so it
  belongs in the privacy papers and the list of subprocessors.
- **Consent from the account holder, at the bank**, with strong customer authentication (SCA). It has to be renewed: the
  EBA's change of the rules moved that from every 90 to every 180 days [12]. Enable Banking, Triodos and ASN Bank name 180
  days too. So a link stops working when nobody renews it.
- **The bank's own coverage.** Whether business accounts, all transactions and the EndToEndId come through differs per
  bank. Purser needs the exact reference to tick off a bill, so this has to be tried per bank first.

## What PSD3 and the PSR change

The new rules are a directive (PSD3) and a regulation (PSR). On 24 December 2026:

- PSR: Parliament approved it in second reading on 15 December 2026, and the act was signed on 16 December. The file
  reads "Procedure completed, awaiting publication in Official Journal" [13].
- PSD3: Parliament approved it on 15 December 2026 and it was signed on 16 December. Its file still reads "Awaiting
  Council decision, 2nd reading" [14].
- Neither was published, so neither applies. **PSD2 applies today.** A tracker says the rules enter into force 20 days
  after publication and mostly apply 21 months after that [15]. That is not an official source.

We did not read the final texts, so this page does not say what they change for account information. Read them once they
are in the Official Journal, before any decision.

## What this means for Purser

- Today: the statement file. It needs no licence, no contract and no consent that runs out.
- A live link would bring the same lines to the same matching rules. It would never approve or pay.
- Before one is built: legal advice on the role, a written price, and a test with an account at each bank the pilot
  companies use.

## Sources

Read 24 December 2026, on the company's own page unless noted.

1. <https://enablebanking.com/docs/faq/>, <https://enablebanking.com/blog/2026/04/08/enable-banking-changelogmarch-2026>
2. <https://tink.com/pricing>
3. <https://www.yapily.com/pricing>
4. <https://plaid.com/en-gb/pricing/>
5. <https://truelayer.com/data/> (<https://truelayer.com/pricing/> gave "not found")
6. <https://www.saltedge.com/products/account_information>, <https://www.saltedge.com/products/account_information/partner_program>
7. <https://myponto.com/en/>, <https://myponto.com/en/pricing/customer-paying-model/>
8. <https://bankaccountdata.gocardless.com/new-signups-disabled>
9. <https://docs.openbanking.klarna.com> gave "not found"
10. DNB: <https://www.dnb.nl/en/sector-information/open-book-supervision/laws-and-eu-regulations/psd2/requirements-to-operate-as-an-account-information-service-provider/>
11. DNB: <https://www.dnb.nl/en/sector-information/open-book-supervision/open-book-supervision-sectors/payment-institutions/licensing-requirement-for-payment-service-providers-overview/fees-charged-upon-application/>
12. EBA press release: <https://www.eba.europa.eu/publications-and-media/press-releases/eba-publishes-final-report-amendment-its-technical-standards>.
    The regulation itself is (EU) 2022/2360; EUR-Lex did not open for us
13. European Parliament, file 2023/0210(COD): <https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2023/0210(COD)>
14. European Parliament, file 2023/0209(COD): <https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2023/0209(COD)>
15. <https://fintechpassport.eu>, a private tracker, reviewed 21 December 2026
