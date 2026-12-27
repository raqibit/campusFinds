import { z } from "zod";

// Constrain generation to a choice of two grammars. The model receives only
// the presence of fields, never text, media, student identifiers or evidence.
export const shape = z
  .object({
    type: z.enum(["lost", "found"]),
    place: z.boolean(),
    day: z.boolean(),
  })
  .strict();
type Shape = z.infer<typeof shape>;
const response = z.object({ response: z.enum(["item", "place"]) }).loose();

export async function chooseWording(input: Shape, mode: "off" | "shadow" | "local", transport = fetch) {
  if (mode === "off" || !input.place) return "item";
  try {
    const result = await transport("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(1200),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "llama3.2:1b",
        stream: false,
        options: { temperature: 0, num_predict: 3 },
        prompt:
          "Choose the clearest first word for a campus notice. Answer item or place. " +
          JSON.stringify(shape.parse(input)),
      }),
    });
    if (!result.ok) return "item";
    const choice = response.parse(await result.json()).response;
    if (mode === "local") return choice;
  } catch {
    // No inference service is required to prepare or publish a report.
  }
  return "item";
}
