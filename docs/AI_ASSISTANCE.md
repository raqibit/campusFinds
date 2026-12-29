# Optional report assistance

CampusFind uses Cloudflare Workers AI (Llama 4 Scout) for two optional actions: polishing typed public facts and suggesting visible item details from one photo. The report flow remains usable when AI is disabled, exhausted or unavailable.

Use the [Workers AI REST setup](https://developers.cloudflare.com/workers-ai/get-started/rest-api/). Keep the account on Workers Free. Store CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN only in the Render backend. Default model: CLOUDFLARE_AI_MODEL=@cf/meta/llama-4-scout-17b-16e-instruct. Existing production settings need not change. Set FEATURE_AI_DESCRIPTIONS=true only after synthetic provider testing; AI_DESCRIPTION_DAILY_LIMIT=50 is shared across text and image requests. The request cap is not a billing guarantee. Do not enable paid fallbacks.

The browser checks the cover photo locally to suggest a name, category, colour and public description. Lost reports use only photos marked as the actual item. Review and edit the fields before publishing. Undo removes only untouched suggestions.

Cloud photo analysis requires an explicit confirmation that the image contains only the item. The browser sends a small JPEG; the backend re-encodes it to strip metadata before inference. No private claims, proofs, chat messages, account identifiers or coordinates are sent. Identity card and potentially sensitive output is rejected. AI suggestions are editable and never published automatically; matching uses structured report details and existing consented photo signals. Ownership remains a human decision.

Validate the Llama vision response on a synthetic photograph in an isolated environment before rollout. Text-only and manual entry remain available. Disable FEATURE_AI_DESCRIPTIONS to stop model requests.
