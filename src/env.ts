// Node does not read `.env` on its own: with the token only in the file,
// `npm run eco` would fail saying the variable does not exist. This module
// loads the `.env` from the directory where the command runs (normally the
// package root) with the native Node 22+ reader - the SDK still has no
// `dotenv` or any dependency.
//
// A variable already set in the environment wins over the file:
// `VERTICE_URL=… npm run eco` still beats the `.env`.
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";

const ARQUIVO = ".env";

if (existsSync(ARQUIVO)) {
  try {
    loadEnvFile(ARQUIVO);
  } catch (error) {
    // Unreadable file or malformed line: keep going with the environment and
    // the example warns if the token is missing.
    console.warn(`.env ignored: ${error instanceof Error ? error.message : error}`);
  }
}
