import { loadConfig } from "./config";
import { startServer } from "./start";

try {
  process.loadEnvFile();
} catch {
  // .env is optional
}
await startServer(loadConfig());
