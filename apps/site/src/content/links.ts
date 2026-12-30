export const SITE_ORIGIN = "https://estela.run";
export const REPOSITORY = "https://github.com/PerfectPan/estela";
export const DEVFRAME = "https://github.com/devframes/devframe";
export const NPM = "https://www.npmjs.com/package/@rivus/estela";
export const INSTALL_COMMAND = "npx @rivus/estela";
const blob = (path: string) => `${REPOSITORY}/blob/main/${path}`;
export const CONTRIBUTING_URL = blob("CONTRIBUTING.md");
export const [CHANGELOG, SECURITY] = [blob("apps/cli/CHANGELOG.md"), blob("SECURITY.md")];
