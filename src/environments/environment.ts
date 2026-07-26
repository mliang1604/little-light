// Placeholder — the deploy workflow overwrites this file from repository
// secrets (scripts/write-prod-env.mjs). Per Bungie's API terms, real keys
// stay out of source control.
export const environment = {
  bungieApiKey: '',
  bungieClientId: '',
  /** Google OAuth web client id — empty hides Drive sync entirely. */
  googleClientId: '',
};
