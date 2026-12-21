# Verifying who asks for their data (P15-015)

An access, correction or erasure request (GDPR Art. 15–17) is answered only to the person it is about, checked with
what Purser already holds, never by collecting more:

1. **Signed-in person:** the request made from their own Purser Cloud session (a passkey sign-in) needs nothing more;
   they download their own data themselves (`GET /v1/me/data`) and correct their own name (`POST /v1/me/name`).
2. **Not signed in:** Purser replies only to the e-mail address already on file for that person and asks them to
   confirm from it; no ID documents are requested.
3. **Someone else's data** (a supplier contact named on an invoice): the request goes to the company that controls it
   (Purser is the processor there) and is answered through that company.
4. **A pilot request** (name and e-mail only): answered to that e-mail address.

Every request and its answer are logged with the date; nothing extra about the requester is kept. The whole process,
the one-month deadline and the routes for each right: [data-subject-requests.md](data-subject-requests.md).
