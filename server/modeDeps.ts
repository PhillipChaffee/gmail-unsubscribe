import { gmail as gmailApi } from "@googleapis/gmail";
import type { AppDeps } from "./appDeps";
import { GoogleAuth } from "./auth/google";
import type { AppConfig } from "./config";
import { createDemoMailbox, demoBaseUrl, demoOneClick } from "./demo";
import { FakeGmailClient } from "./gmail/fake";
import { GoogleGmailClient } from "./gmail/google";
import type { GmailClient } from "./gmail/types";
import type { TokenStore } from "./store/tokens";
import { postOneClick } from "./unsub/methods";
import { checkOneClickUrl } from "./unsub/urlPolicy";

type ModeDeps = Pick<
  AppDeps,
  "gmail" | "auth" | "checkUrl" | "postOneClick" | "demoReset"
>;

/**
 * The in-memory mailbox, which nothing outside this process can see.
 *
 * @param config - Its port is part of the mailbox's one-click links.
 * @returns Demo stand-ins, with a reset that reseeds the same mailbox.
 */
function demoDeps(config: AppConfig): ModeDeps {
  const seed = () =>
    createDemoMailbox({
      now: Date.now(),
      fakeBaseUrl: demoBaseUrl(config.port),
    });
  const gmail = new FakeGmailClient({ messages: seed() });
  return {
    gmail,
    auth: undefined,
    ...demoOneClick(config.port),
    demoReset: () => {
      gmail.reset(seed());
      return Promise.resolve();
    },
  };
}

const notConfigured = (): Promise<never> =>
  Promise.reject(
    new Error(
      "Google OAuth is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
    ),
  );
const unconfiguredGmail: GmailClient = {
  getProfileEmail: notConfigured,
  listMessageIds: notConfigured,
  getMessageMetadata: notConfigured,
  sendRaw: notConfigured,
  archive: notConfigured,
  trash: notConfigured,
};

/**
 * The real mailbox, or a client that only explains what is missing when OAuth isn't configured.
 *
 * @param config - Supplies the OAuth client and its redirect URI.
 * @param tokens - Where an earlier sign-in may have been saved.
 * @returns Dependencies that are signed in already if `tokens` held a sign-in.
 */
async function googleDeps(
  config: AppConfig,
  tokens: TokenStore,
): Promise<ModeDeps> {
  const oneClick = {
    checkUrl: (url: string) => checkOneClickUrl(url),
    postOneClick: (url: string) => postOneClick(url),
  };
  const { clientId, clientSecret, redirectUri } = config;
  if (!clientId || !clientSecret)
    return { ...oneClick, auth: undefined, gmail: unconfiguredGmail };
  const auth = new GoogleAuth({ clientId, clientSecret, redirectUri, tokens });
  await auth.init();
  return {
    ...oneClick,
    auth,
    gmail: new GoogleGmailClient(
      gmailApi({ version: "v1", auth: auth.client }),
    ),
  };
}

/**
 * Picks the mailbox and the one-click behavior for this run: demo, Google, or not configured yet.
 *
 * @param config - The demo flag wins over any Google credentials.
 * @param tokens - Left untouched in demo mode.
 * @returns The part of AppDeps that differs between the modes.
 */
export async function createModeDeps(
  config: AppConfig,
  tokens: TokenStore,
): Promise<ModeDeps> {
  return config.demo ? demoDeps(config) : googleDeps(config, tokens);
}
