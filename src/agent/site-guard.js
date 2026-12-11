/**
 * Keeps the presenter browser on the product's own website (plus any configured login host).
 *
 * Allowed: the product hostname (with or without `www.`) and its subdomains,
 * e.g. product `www.acme.com` allows `acme.com` and `docs.acme.com`, while
 * product `app.acme.com` allows `x.app.acme.com` but not `acme.com`.
 * Extra URLs (such as a separate `demo_login_url` host) are also allowed.
 * Everything else (other sites, non-http schemes, raw IPs) is refused.
 */

function stripWww(hostname) {
  return hostname.replace(/^www\./, '');
}

function isIpAddress(hostname) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
}

export function createSiteGuard(websiteUrl, extraUrls = []) {
  const root = new URL(websiteUrl);
  const baseHost = stripWww(root.hostname.toLowerCase());
  const extraHosts = new Set();

  for (const raw of extraUrls) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        extraHosts.add(stripWww(parsed.hostname.toLowerCase()));
      }
    } catch {
      // Ignore malformed extra URLs
    }
  }

  function isAllowedHost(hostname) {
    const host = hostname.toLowerCase();
    const bare = stripWww(host);
    if (host === baseHost || host === `www.${baseHost}`) return true;
    if (extraHosts.has(bare)) return true;
    if (isIpAddress(host)) return false;
    return host.endsWith(`.${baseHost}`);
  }

  return {
    rootUrl: root.toString(),
    baseHost,

    /**
     * Resolve a (possibly relative) URL against the site and check it.
     * Returns the absolute URL string, or null when it is not allowed.
     */
    resolve(rawUrl) {
      if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
      let url;
      try {
        url = new URL(rawUrl.trim(), root);
      } catch {
        return null;
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (url.username || url.password) return null;
      if (!isAllowedHost(url.hostname)) return null;
      return url.toString();
    },

    isAllowed(rawUrl) {
      return this.resolve(rawUrl) !== null;
    },
  };
}
