// Template for the untracked local dev environment. `npm start` copies this
// to environment.development.ts if missing; put your LOCAL-DEV Bungie app
// credentials there. Per Bungie's API terms, keys stay out of source control.
export const environment = {
  bungieApiKey: '',
  bungieClientId: '',
  /** Google OAuth web client id — empty hides Drive sync entirely. */
  googleClientId: '',
};
