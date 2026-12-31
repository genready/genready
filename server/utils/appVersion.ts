/** Set by build-server.js: the commit, else the version of package.json. */
declare const __APP_COMMIT__: string | undefined;

/** Which release has an error. `dev` when the server runs from its source. */
export const APP_VERSION: string = typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'dev';
