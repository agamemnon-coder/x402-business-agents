# The key that wraps the server's keys

The [Node host](../../../docs/node-host.md) needs six keys: they sign its sessions, seal each company's data keys and files, and sign the audit
logs. With this part none of them lies readable in a setting or in a vault of secrets. Each is wrapped by an RSA key of 3072 bits in an HSM of
Azure Key Vault, which never leaves it, and the server has them unwrapped there each time it starts.

**State on 29 December 2026: written and tested against stand-ins, never run on Azure.** Test money only, as the whole sandbox.

## What it does for a customer

- **A copy of the settings opens nothing.** A backup, a log, a screen or a role that only reads secrets shows `azkv1.…`. To open one it takes the
  server's identity at the vault.
- **Every use is on record.** The vault writes down who used the key and when, 30 days, in the sandbox's log workspace.
- **It can be ended in one place.** Without the key's version, or the right to use it, no server starts on these keys again.

| Piece | |
|---|---|
| `vault.bicep` | A vault of its own (Premium), the key, one role on that key for the server and one for the setup jobs, the log |
| `vault-jobs.bicep` | Three jobs started by hand: wrap the six again, disable the earlier versions, take the wrapping off |
| `cloud/node-host/azure/vault.ts` | Reads the settings at the start and opens what came wrapped |
| `cloud/node-host/azure/vaultSecrets.ts` | The jobs' program |
| `src/crypto/kek/azureVaultKek.ts` | The calls to the key, beside those for AWS and Google |

| Setting | |
|---|---|
| `PURSER_AZURE_VAULT_KEY` | The key with its version: `https://<vault>.vault.azure.net/keys/<name>/<version>` |
| `PURSER_AZURE_VAULT_IDENTITY` | The client id of the identity that may use it |

Neither set: it is off, and a wrapped key is refused. One of them: the server does not start (exit 2). Both: every key comes wrapped by exactly that
version, or nothing starts. **There is no way back to a plain key at a start**, and a plain one beside the setting is refused, not used.

## When something is wrong

| What | What happens |
|---|---|
| The vault does not answer at a start, or is too busy | Asked again for a minute, then the process ends (exit 1) and Azure starts it again. Nothing was opened, nothing is paid; payments wait |
| The vault does not answer while the server runs | Nothing. The keys are in its memory, and it asks again only at the next start |
| The version is disabled, or the role is taken away | The next start is refused at once. **A server that runs does not notice: stop it too.** A role that was taken away can still work for some minutes |
| The key is another kind: made in software, below 3072 bits, for signing too, or one that can be taken out | Refused |
| A wrapped value was changed, or put under another setting's name | Refused |
| The key is rotated | Nothing, until the six are wrapped again and deployed. Each secret names the version that wrapped it, and the old one still opens its own |
| The key is gone for good | So is everything the six keys sealed. A deleted key can be brought back for 90 days, and nobody can shorten that. Purser keeps no copy of them anywhere |

## Rotation

Once a year, or at once when the key may have been misused. It changes the wrapping, not the six keys: those stay what the data was written with.

1. Add a name to the end of `wrappingKeys` in `foundation.bicep` (`settings-2`), merge, and run `check the share`: it makes the key and gives the
   jobs both.
2. In the portal, start the job `purser-wrap-keys`. It opens all six, wraps them, opens them again, and only then writes.
3. Run `new version`. The approval page says which keys were wrapped again.
4. Once that server is healthy: start `purser-close-old-keys`, take the first name out of the list, and remove its two roles in the portal, since a
   deployment takes no role away. The job refuses when an earlier version may hold another key. A server from before step 3 cannot start after this.

If the six were already in the vault in plain when this was switched on, steps 2 to 4 are the way in. What was readable before was readable before:
closing the plain versions does not undo that.

## What it costs

List prices for Sweden Central before VAT, from Microsoft's [retail price list](https://prices.azure.com/api/retail/prices), read on 29 December 2026.

| | A month |
|---|---|
| RSA key of 3072 bits in an HSM ("Premium HSM-protected Advanced Key") | 4.56 euro (5.00 dollars) for [each version used in 30 days](https://azure.microsoft.com/pricing/details/key-vault/) |
| Operations on it | 0.14 euro for 10,000. A start takes seven |
| The vault itself, the network rule | 0 |

So about 4.60 euro, and twice that in the month of a rotation. A key of 2048 bits would be 0.91 euro, and is refused here.

## What it does not protect

- **Who may deploy, or may act as the server, has the keys.** Such a person can start another program with the server's identity, or open a console in
  its container. That is still the approval in the GitHub environment and your own account.
- **The memory of a running server** holds the six keys, as before.
- **Who wrapped a value is not known.** With RSA, anyone who has the public half can wrap something that opens here. What stops a swapped key is that
  the server is given each secret by a fixed version, and that a deployment takes a newer one only when it says it holds the same key. That note is
  written by the job; whoever may write secrets could forge it. For this reason the key is not offered to companies as their own.
- **Whether the key was made in the HSM or brought in,** Key Vault does not say. AWS and Google do, and Purser asks them. Here it is `vault.bicep` that makes it.
- **Not all settings are wrapped.** The six are, and the ones before and after them during a change. The hashes of the admin's keys and tokens for mail,
  notices and logs are not. There is no job yet that wraps a previous or next key.
- **RSA falls to a large quantum computer.** Somebody who keeps the wrapped keys today could open them then. Key Vault Premium now also lists
  [symmetric keys](https://learn.microsoft.com/azure/key-vault/keys/about-keys) (`oct-HSM`), which would end this and the point on who wrapped;
  the price page does not name them yet.
- **The vault has a public address.** Only the one subnet is let in. A private endpoint costs more, and the server refuses to call private addresses.

## To switch it off

Never yet started: leave `wrappingKeys` empty. In use: start `purser-unwrap-keys`, run `new version`, see that it is healthy, then empty `wrappingKeys`
and delete the vault whose name begins with `purser-kek-` in the portal. It can be brought back for 90 days. Deleted before that, the server does
not start again.

## Not proven until it has run

- The words the vault uses when a version is disabled or a role is missing. Every one of them is a refusal; only the text in the log could differ.
- That Resource Manager may make a key in a vault that lets only a subnet in, and the names it gives a key's version and a secret's tags.
- That the setup jobs reach both vaults through the subnet, and how long a new role takes to work. If it is refused, nothing was written: start it again.
