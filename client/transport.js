    const absoluteApiBase = () => {
      try {
        const injected = String(window.__dshModelFingerprintApiBase || '').replace(/\/+$/, '')
        if (injected) return injected
        const transport = window.__DSH_TRANSPORT__
        return transport && typeof transport.streamBaseUrl === 'string' ? transport.streamBaseUrl.replace(/\/+$/, '') : ''
      } catch { return '' }
    }
    /**
     * The Desktop shell serves the page from `dsh-app://app` and forwards that
     * origin's requests to the authenticated Host with its private cookie. An
     * absolute `http://127.0.0.1:port` call made from that page carries no
     * cookie, so DSH 0.3 refuses it with 401 and the rail stays "loading".
     * An app-origin page must therefore keep plugin URLs relative.
     */
    const appOrigin = () => {
      try {
        const protocol = String(window.location && window.location.protocol || '')
        return Boolean(protocol) && protocol !== 'http:' && protocol !== 'https:'
      } catch { return true }
    }
    let apiMode = ''
    const apiBase = () => {
      if (apiMode === 'relative') return ''
      if (apiMode === 'absolute') return absoluteApiBase()
      return appOrigin() ? '' : absoluteApiBase()
    }
    const apiUrl = (path) => apiBase() + path
    /**
     * Fetch a plugin route, falling back to the other addressing mode once if
     * the preferred one is refused. 0.3 Desktop needs relative requests; older
     * shells and plain browsers reach the Host directly.
     */
    const mfFetch = async (path, init) => {
      const absolute = absoluteApiBase()
      const preferred = apiBase()
      const request = (base) => fetch(base + path, init)
      let response
      try {
        response = await request(preferred)
      } catch (error) {
        if (apiMode || !absolute) throw error
        apiMode = preferred === '' ? 'absolute' : 'relative'
        return request(apiMode === 'absolute' ? absolute : '')
      }
      if (!apiMode) {
        if (preferred === '' && absolute && (response.status === 404 || response.status === 405)) {
          // An older shell that does not forward app-origin routes.
          apiMode = 'absolute'
          return request(absolute)
        }
        if (preferred !== '' && (response.status === 401 || response.status === 403 || response.status === 503)) {
          // A 0.3 Desktop page whose absolute call bypassed the cookie bridge.
          apiMode = 'relative'
          return request('')
        }
        apiMode = preferred === '' ? 'relative' : 'absolute'
      }
      return response
    }
