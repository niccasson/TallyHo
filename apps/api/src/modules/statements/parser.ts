import { env } from "../../config/env.js";
import { type ParsePdfResult, parsePdfResultSchema } from "./values.js";

export type StatementParser = {
  parsePdf(input: { bytes: Buffer; filename: string; currency: string }): Promise<ParsePdfResult>;
};

export function createHttpPdfParser(baseUrl = env.PARSER_URL): StatementParser {
  return {
    async parsePdf(input) {
      const body = new FormData();
      body.set("currency", input.currency);
      body.set("file", new Blob([new Uint8Array(input.bytes)]), input.filename || "statement.pdf");
      const response = await fetch(new URL("/parse/pdf", baseUrl), {
        method: "POST",
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        throw new Error(`Parser status ${response.status}.`);
      }
      const parsed = parsePdfResultSchema.safeParse(await response.json());
      if (!parsed.success) {
        throw new Error("The parser returned an unexpected result.");
      }
      return parsed.data;
    },
  };
}
