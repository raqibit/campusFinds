# Optional report description assistance

The first integration adds an optional suggestion preview for signed-in reporters. The existing report flow works with the feature disabled, quota exhausted or provider unavailable.

Use the [Workers AI REST setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/). Keep the account on Workers Free. Create an account-scoped Workers AI token with the required inference permissions. Store credentials only in Render's backend environment. Do not add them to GitHub, the client bundle or Vercel.

Set CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_AI_TOKEN, CLOUDFLARE_AI_MODEL=@cf/google/gemma-4-26b-a4b-it and AI_DESCRIPTION_DAILY_LIMIT=50 on the isolated service. Enable FEATURE_AI_DESCRIPTIONS=true after a synthetic smoke test. Alternative model: @cf/meta/llama-4-scout-17b-16e-instruct. Compare these with identical synthetic facts. Verify account/model access and usage before enabling real users.

Provider attempts use a durable UTC-day counter before each call. No traffic without explicit user interaction and available budget. The request cap is not a billing guarantee; the provider free plan is the cost boundary. Failures and rejected responses give a template. No automatic paid fallbacks.

Only public item fields (type, category, title, description and attributes) are transmitted. Identity card reports and likely sensitive text use the template. Do not put private facts in public fields. Photos, coordinates, proof, identifiers and chat history are excluded. Disable provider body logging. The vocabulary check rejects many unsupported details but cannot certify semantic accuracy. The reporter must review and explicitly use the draft.

Validate both report wizards, provider availability/failure, stale replies after an edit, quota, discarding and acceptance. Set FEATURE_AI_DESCRIPTIONS=false to stop model requests. Existing matching, claims, approval and notifications stay unchanged while semantic matching and private evidence workflows are separately evaluated.
