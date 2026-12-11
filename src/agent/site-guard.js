/**
 * Keeps the presenter browser on the product's own website.
 *
 * Allowed: the product hostname (with or without `www.`) and its subdomains,
 * e.g. product `www.acme.com` allows `acme.com` and `docs.acme.com`, while
 * product `app.acme.com` allows `x.app.acme.com` but not `acme.com`.
 * Everything else (other sites, non-http schemes, raw IPs) is refused.
 */

function stripWww(hostname) {
  return hostname.replace(/^www\./, '');
}

function isIpAddress(hostname) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
}

export function createSiteGuard(websiteUrl) {
  const root = new URL(websiteUrl);
  const baseHost = stripWww(root.hostname.toLowerCase());

  function isAllowedHost(hostname) {
    const host = hostname.toLowerCase();
    if (host === baseHost || host === `www.${baseHost}`) return true;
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
