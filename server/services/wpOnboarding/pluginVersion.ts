/** The plugin version format of spec 5.3. */
export const PLUGIN_VERSION_RE = /^\d+\.\d+\.\d+[0-9A-Za-z.-]*$/;

export function isPluginVersion(value: string): boolean {
  return value.length <= 32 && PLUGIN_VERSION_RE.test(value);
}

/**
 * The version from the plugin's User-Agent, "GenReady-WordPress/1.0.0;
 * WordPress/6.8". The character class stops at the ";", so the version is
 * checked without it.
 */
export function pluginVersionFromUserAgent(ua: string | undefined): string | null {
  const match = /GenReady-WordPress\/([0-9A-Za-z.-]+)/.exec(ua ?? '');
  return match && isPluginVersion(match[1]) ? match[1] : null;
}
