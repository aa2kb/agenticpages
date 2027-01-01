/** Public addresses used in generated text. Pure data, so the CLI can import the builders too. */
export type Urls = { publicUrl: string; appUrl: string; baseDomain: string };

export const DEFAULT_URLS: Urls = {
  publicUrl: "https://agenticpages.dev",
  appUrl: "https://app.agenticpages.dev",
  baseDomain: "agenticpages.dev",
};

export const urlsFromEnv = (env: {
  PUBLIC_URL: string;
  APP_URL: string;
  BASE_DOMAIN: string;
}): Urls => ({
  publicUrl: env.PUBLIC_URL.replace(/\/$/, ""),
  appUrl: env.APP_URL.replace(/\/$/, ""),
  baseDomain: env.BASE_DOMAIN,
});
