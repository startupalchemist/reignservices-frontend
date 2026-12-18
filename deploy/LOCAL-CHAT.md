# Shared local Reign chat

Set REIGN_LOCAL_CHAT_URL to the private OpenAI-compatible /v1 endpoint and REIGN_LOCAL_CHAT_MODEL to the served model alias. REIGN_LOCAL_CHAT_API_KEY is optional for a protected endpoint and belongs in the runtime secret store. The adapter rejects public addresses and redirects. No external fallback is used.

Customer chat uses active CMS services, consultation settings and the business profile. Staff chat also retrieves relevant recent CRM, proposal, measurement, project, task, and rate records. The optional reign_business_profile setting is a JSON object with name, region, website, hours, contact, policies, and description fields. Populate only approved business facts. The context window is bounded and retrieval is partial.

The shared Llama 3.2 1B service has one inference slot and a 1536-token context. Native tool calling failed a smoke test. Staff chat therefore answers questions and existing workspace controls remain responsible for changes and confirmations. Monitor latency and capacity for both Record Ledger and Reign. No Record Ledger data is sent to Reign.

Stage with an isolated database and verify both chat routes before any production promotion. Roll back by restoring the previous app image and environment. Keep the model service running for Record Ledger.
