# Fengdi delegate

Registers the `fengdi-local` OpenAI-compatible Chat Completions route with `deepseek-4.1flash-local` and `deepseek-4.1flash-local-ultra`, and allows those models as native DSH subagent routes. Chat Completions SSE exposes readable `delta.reasoning` chunks so the DSH transcript can show the model thinking; the Responses API hides them.

Credentials use the existing `FENGDI_API_KEY` credential reference; no key is stored in this package.

For the planning/delegation workflow, load the `fengdi-delegate` skill and run `tools/fengdi-delegate.mjs` for direct Responses API calls.
