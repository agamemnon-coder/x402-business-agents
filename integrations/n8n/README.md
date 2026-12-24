# n8n-nodes-purser

An n8n community node for Purser. It reads supplier invoices, proposes an invoice's payment for the CFO's approval and
reads a proposal's status. **It cannot approve.** Approving is the CFO's passkey over the exact terms, in Purser Cloud,
and the API refuses every key there. Test money only until a company goes live.

Status:

| Step | Done? |
|---|---|
| Operations, requests and credential checked against `openapi/purser.yaml` | Yes: `test/n8n-node.test.ts` |
| Built with `tsc` and packed with `npm pack` | Yes: `npm run check-pack` unpacks the tarball in an empty folder and loads the node and the credential as n8n loads them (`test/n8n-node.test.ts` runs it where `npm ci` was run here) |
| Installed and run in a clean n8n instance | **Not yet** |
| Published to npm | Yes: `n8n-nodes-purser` 0.2.0, 1 December 2026, by the owner by hand; later versions through `.github/workflows/publish.yml` ([docs/releasing.md](../../docs/releasing.md)) |

Built against `n8n-workflow` 2.49.7 (the version n8n 2.49 uses), pinned with a lockfile; the node imports only its
types, so the compiled package needs nothing installed at run time.

## Operations

| Resource | Operation | Request |
|---|---|---|
| Invoice | Get Many | `GET /v1/invoices` (status, limit) |
| Invoice | Get | `GET /v1/invoices/{id}` |
| Invoice | Get Payable | `GET /v1/engine/invoices` |
| Proposal | Propose Payment | `POST /v1/engine/invoices/{id}/pay` |
| Proposal | Get Status | `GET /v1/engine/proposals/{id}` |

## Workflows without the node

[`workflows/`](workflows) holds two workflows to import that use n8n's own nodes only: one proposes the invoices that are
ready, one checks a Purser event's signature and reads the invoice again. `npm run n8n:workflows` in the repository's root
writes them; `test/n8n-workflows.test.ts` checks them. Not run in n8n yet. How to start:
[no-code.md](../../docs/integrations/no-code.md#n8n).

## Credential

**Purser API**: your Purser Cloud URL and an API key. An owner makes the key in Purser Cloud (Settings, API keys,
"read and propose"; "read" for a workflow that only reads). n8n keeps it in its credential store as a password and
sends it as `Authorization: Bearer`. The credential's test calls `GET /v1/me`. Never use an `admin` key here.

## Build, try and publish

```sh
cd integrations/n8n
npm ci                 # n8n-workflow (types only) and typescript, from the lockfile
npm run build          # tsc into dist/, with the icon next to the node
npm run check-pack     # npm pack, then load the tarball's node and credential in an empty folder
npm pack               # n8n-nodes-purser-<version>.tgz
```

To try it in n8n: install it from npm (Settings, Community Nodes, Install, `n8n-nodes-purser`), or, from a build, in
`~/.n8n/custom` (create it with `npm init -y` if needed) run `npm install /path/to/n8n-nodes-purser-<version>.tgz` and
restart n8n. Nobody has done either on record yet.

The first version on npm (0.2.0) was published by the owner by hand, to reserve the name. Later versions come from
`.github/workflows/publish.yml`, with provenance, through npm's trusted publishing (no npm token), after the one-time
setup in [docs/releasing.md](../../docs/releasing.md). It can be submitted for n8n's verification.

See also: [all the ways to connect](../../docs/integrations/README.md).
