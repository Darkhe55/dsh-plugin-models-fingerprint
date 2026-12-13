    const absoluteApiBase = () => {
      try {
        const injected = String(window.__dshModelFingerprintApiBase || '').replace(/\/+$/, '')
        if (injected) return injected
        const transport = window.__DSH_TRANSPORT__
        return transport && typeof transport.streamBaseUrl === 'string' ? transport.streamBaseUrl.replace(/\/+$/, '') : ''
      } catch { return '' }
    }
    /**
     * DSH 0.3 Desktop serves the renderer from `dsh-app://app` and forwards
     * that origin's requests to the authenticated Host with its private
     * cookie. A relative URL stays same-origin (or traverses that forwarder);
     * an absolute `http://127.0.0.1:port` URL from the page is cross-site, and
     * Connection's source check rejects it with 403 "forbidden" before the
     * route handler runs. Keep every page and fetch URL relative; the absolute
     * base is only a last resort for a shell that does not forward its own
     * origin.
     */
    let legacyAbsolute = false
    const apiBase = () => (legacyAbsolute ? absoluteApiBase() : '')
    const apiUrl = (path) => path
    const mfFetch = (path, init) => {
      const absolute = absoluteApiBase()
      if (legacyAbsolute && absolute) return fetch(absolute + path, init)
      return fetch(path, init).then((response) => {
        if (!legacyAbsolute && absolute && (response.status === 404 || response.status === 405)) {
          legacyAbsolute = true
          return fetch(absolute + path, init)
        }
        return response
      })
    }
