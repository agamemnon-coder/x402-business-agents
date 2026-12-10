# MITRE ATLAS techniques and Purser's controls (P12-048)

| ATLAS technique | Where it would hit Purser | Control | Shown by |
|---|---|---|---|
| AML.T0051 LLM Prompt Injection (direct and indirect) | invoice text, e-mail, web pages read by agents | text is data; quarantined reader; an agent that read untrusted text cannot act | `test/agent-separation.test.ts`, red-team suites |
| AML.T0054 LLM Jailbreak | Ask Purser, agents | agents only propose; code decides; tool allow-lists | capability tests |
| AML.T0057 LLM Data Leakage | prompts to the model | prompt minimisation, no account numbers or other company's data | `test/model-minimise.test.ts` |
| AML.T0053 LLM Plugin Compromise | MCP connectors | scoped tokens; submit-only token; read-only connectors | MCP tests |
| AML.T0048 External Harms (financial) | a model-driven payment | CFO passkey over exact terms; caps; alarm pause | money-path tests |
| AML.T0018 Backdoor ML Model / supply chain | the model provider | pinned model ids; eval gate on a model change | `test/model-change-gate.test.ts` |
| AML.T0029 Denial of ML Service | model outage | code fallback decides; agents are optional | fallback tests |
