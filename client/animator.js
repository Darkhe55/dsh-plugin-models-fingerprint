    class SlotAnimator {
      constructor({ eased, reduced, cardWidth }) {
        this.eased = eased
        this.reduced = reduced
        this.cardWidth = cardWidth
        this.states = new WeakMap()
      }
      duration(role, scale = 1) {
        if (this.reduced) return 0
        const base = role === 'squeeze' ? 300
          : role === 'pushing' ? 260
            : role === 'incoming' ? 200
              : role === 'ejecting' ? 200
                : 220
        // Fast scrolling may shorten motion, but never to zero.
        return Math.max(120, Math.round(base * scale))
      }
      animation(node, id) {
        const state = node ? this.states.get(node) : null
        return state && state.id === id ? state.animation : null
      }
      state(node) {
        return node ? this.states.get(node) || null : null
      }
      cancelAll(nodes) {
        for (const node of nodes || []) this.cancel(node)
      }
      cancel(node, ids = ['mf-shift', 'mf-enter', 'mf-eject'], options = {}) {
        if (!node) return false
        const state = this.states.get(node)
        if (!state || !ids.includes(state.id)) return false
        this.states.delete(node)
        if (options.commit !== false) {
          try { state.animation.commitStyles?.() } catch { /* not rendered */ }
        }
        // A cancelled animation never fires `onfinish`. An owner that only
        // cleans up in onDone (the ejecting card) used to keep its node, its
        // visual entry and its exit record forever, and the next React render
        // painted that card back at its old slot. Notify on cancel as well.
        try {
          state.animation.onfinish = null
          state.animation.oncancel = null
        } catch { /* frozen animation object */ }
        try { state.animation.cancel() } catch { /* already gone */ }
        this.settle(state, node, 'cancel')
        return true
      }
      /** Run an owner's onDone at most once, whatever ended the animation. */
      settle(state, node, reason) {
        if (!state || state.done) return
        state.done = true
        if (this.states.get(node) === state) this.states.delete(node)
        if (typeof state.onDone !== 'function') return
        try { state.onDone(reason) } catch { /* owner cleanup must not break the rail */ }
      }
      play(node, { id, key, frames, options, onDone }) {
        if (!node || typeof node.animate !== 'function') return null
        const current = this.states.get(node)
        if (current && current.id === id && current.key === key && current.animation.playState !== 'finished') {
          return current.animation
        }
        if (current) this.cancel(node, [current.id])
        let animation
        try {
          animation = node.animate(frames, { ...options, id })
        } catch {
          return null
        }
        const lastFrame = frames[frames.length - 1]
        if (lastFrame && lastFrame.transform) node.style.transform = lastFrame.transform
        if (lastFrame && lastFrame.opacity !== undefined) node.style.opacity = lastFrame.opacity
        const state = { id, key, animation, onDone, done: false }
        this.states.set(node, state)
        animation.onfinish = () => this.settle(state, node, 'finish')
        animation.oncancel = () => this.settle(state, node, 'cancel')
        return animation
      }
      /**
       * FLIP from the rectangle currently on screen. Reading the rectangle is
       * the caller's job before any style write; this method only animates the
       * measured visual position to the new target.
       */
      flip(node, { fromRect, fromOpacity, toTop, toScale, toOpacity, role = 'pushed', motionScale = 1, onDone } = {}) {
        if (!node) return null
        const current = node.getBoundingClientRect ? node.getBoundingClientRect() : null
        const rect = fromRect || current
        const width = node.offsetWidth || this.cardWidth
        const fromTop = rect && Number.isFinite(rect.top) ? rect.top : toTop
        const rawScale = rect && width ? rect.width / width : toScale
        const fromScale = Math.max(0.5, Math.min(1.2, Number.isFinite(rawScale) ? rawScale : toScale))
        const toAlpha = toOpacity === undefined ? 1 : toOpacity
        const fromAlpha = fromOpacity === undefined ? toAlpha : fromOpacity
        const key = [fromTop, fromScale, toTop, toScale, fromAlpha, toAlpha, role, motionScale].map((value) => typeof value === 'number' ? Math.round(value * 10) / 10 : value).join('|')
        return this.play(node, {
          id: 'mf-shift',
          key,
          frames: [
            { transform: 'translate3d(0,' + fromTop + 'px,0) scale(' + fromScale + ')', opacity: fromAlpha },
            { transform: 'translate3d(0,' + toTop + 'px,0) scale(' + toScale + ')', opacity: toAlpha },
          ],
          options: { duration: this.duration(role, motionScale), easing: this.eased },
          onDone,
        })
      }
      shift(node, { left, fromTop, fromScale, toTop, toScale, role, motionScale }) {
        const key = [role, left, fromTop, fromScale, toTop, toScale, motionScale].map((value) => typeof value === 'number' ? Math.round(value * 10) / 10 : value).join('|')
        return this.play(node, {
          id: 'mf-shift',
          key,
          frames: [
            { transform: 'translate3d(' + left + 'px,' + fromTop + 'px,0) scale(' + fromScale + ')' },
            { transform: 'translate3d(' + left + 'px,' + toTop + 'px,0) scale(' + toScale + ')' },
          ],
          options: { duration: this.duration(role, motionScale), easing: this.eased },
        })
      }
      enter(node, { left, fromTop, fromScale, toTop, toScale, toOpacity = 1, delay, motionScale }) {
        const key = [left, fromTop, fromScale, toTop, toScale, toOpacity, delay, motionScale].map((value) => typeof value === 'number' ? Math.round(value * 10) / 10 : value).join('|')
        return this.play(node, {
          id: 'mf-enter',
          key,
          frames: [
            { transform: 'translate3d(' + left + 'px,' + fromTop + 'px,0) scale(' + fromScale + ')', opacity: 0 },
            { transform: 'translate3d(' + left + 'px,' + toTop + 'px,0) scale(' + toScale + ')', opacity: toOpacity },
          ],
          options: { duration: this.duration('incoming', motionScale), easing: this.eased, delay, fill: 'backwards' },
        })
      }
      eject(node, { fromTransform, fromOpacity, toTransform, motionScale, onDone }) {
        const key = [fromTransform, fromOpacity, toTransform, motionScale].join('|')
        const animation = this.play(node, {
          id: 'mf-eject',
          key,
          frames: [
            { transform: fromTransform, opacity: fromOpacity },
            { transform: toTransform, opacity: 0 },
          ],
          options: { duration: this.duration('ejecting', motionScale), easing: this.eased, fill: 'forwards' },
          onDone,
        })
        return Boolean(animation)
      }
    }
