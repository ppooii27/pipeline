import path from "node:path";
import url from "node:url";
import { config as dotenv } from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

// Load .env file (if it exists), then merge with process.env
dotenv({ path: path.join(__dirname, ".env") });

const env = z
  .object({
    PORT: z.coerce.number().finite().gte(0).lte(65535),
    OPENAI_API_KEY: z.string().nonempty(),
    GCP_PROJECT: z.string().nonempty(),
    GCP_LOCATION: z.string().nonempty(),
  })
  .parse(process.env);

const config = {
  port: env.PORT,
  openaiKey: env.OPENAI_API_KEY,
  gcpProject: env.GCP_PROJECT,
  gcpLocation: env.GCP_LOCATION,
  workflowMode: "local",
};

export default config;
