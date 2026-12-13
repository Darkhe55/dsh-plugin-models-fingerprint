    class TurnGeometry {
      /**
       * Choose exactly one canonical reply anchor for a Turn. A Turn can have
       * user, tool, assistant-step and finalized rows; selecting all of them is
       * what produced several disconnected braces in the rail.
       */
      /** The rows that can be the canonical reply, best pool first. */
      static pickCanonicalPool(rows) {
        const usable = (rows || []).filter((row) => row && Number(row.height) > 0)
        if (!usable.length) return []
        const legacy = usable.filter((row) => row.kind === 'assistant' || row.kind === 'message')
        if (legacy.length) return legacy
        const replies = usable.filter((row) => row.kind === 'assistant-step'
          && !row.insideProcess
          && row.groupPart !== 'reasoning')
        if (replies.length) return replies
        const nonProcess = usable.filter((row) => row.kind === 'assistant-step' && !row.insideProcess)
        if (nonProcess.length) return nonProcess
        const nonReasoning = usable.filter((row) => row.kind === 'assistant-step' && row.groupPart !== 'reasoning')
        if (nonReasoning.length) return nonReasoning
        return usable.filter((row) => row.kind === 'assistant-step')
      }
      static pickCanonicalRow(rows) {
        const pool = TurnGeometry.pickCanonicalPool(rows)
        if (!pool.length) return null
        return pool.slice().sort((left, right) => {
          const leftStep = Number.isFinite(Number(left.step)) ? Number(left.step) : -1
          const rightStep = Number.isFinite(Number(right.step)) ? Number(right.step) : -1
          if (leftStep !== rightStep) return rightStep - leftStep
          return (Number(right.order) || 0) - (Number(left.order) || 0)
        })[0]
      }
      static visibleRange(rect, clipTop, clipBottom) {
        if (!rect) return null
        const top = Math.max(Number(rect.top) || 0, Number(clipTop) || 0)
        const bottom = Math.min(Number(rect.bottom) || 0, Number(clipBottom) || 0)
        return bottom > top ? { top, bottom } : null
      }
      /**
       * One continuous span for the reply the canonical row belongs to. The
       * official Chat renders a reply as several `assistant-step` rows, and the
       * bracket used to cover only the last one, so it never matched the answer
       * it marks. The run stops at the first row outside the reply pool, so one
       * turn never gets a bracket that jumps across a tool call or a reasoning
       * block.
       */
      static replySpan(rows, clipTop, clipBottom) {
        const usable = (rows || []).filter((row) => row && Number(row.height) > 0 && row.rect)
        const pool = TurnGeometry.pickCanonicalPool(usable)
        if (!pool.length) return null
        const canonical = TurnGeometry.pickCanonicalRow(usable)
        if (!canonical) return null
        const inPool = new Set(pool)
        const ordered = usable.slice().sort((left, right) => (Number(left.order) || 0) - (Number(right.order) || 0))
        const at = ordered.indexOf(canonical)
        if (at < 0) return null
        let start = at
        let end = at
        while (start > 0 && inPool.has(ordered[start - 1])) start -= 1
        while (end < ordered.length - 1 && inPool.has(ordered[end + 1])) end += 1
        let top = Infinity
        let bottom = -Infinity
        for (let index = start; index <= end; index += 1) {
          const rect = ordered[index].rect
          const rectTop = Number(rect.top)
          const rectBottom = Number(rect.bottom)
          if (!Number.isFinite(rectTop) || !Number.isFinite(rectBottom)) continue
          top = Math.min(top, rectTop)
          bottom = Math.max(bottom, rectBottom)
        }
        if (!Number.isFinite(top) || !Number.isFinite(bottom)) return null
        const range = TurnGeometry.visibleRange({ top, bottom }, clipTop, clipBottom)
        return {
          row: canonical,
          anchorTop: range ? range.top : null,
          anchorBottom: range ? range.bottom : null,
        }
      }
      static canonicalAnchor(rows, clipTop, clipBottom) {
        return TurnGeometry.replySpan(rows, clipTop, clipBottom)
      }
      static anchorRight(flowRect, sidebarRight, safeLeft, cardWidth = 176) {
        const safe = Number.isFinite(safeLeft) ? safeLeft : (sidebarRight > 0 ? sidebarRight + 2 : Math.max(8, flowRect.left - 64))
        return Math.min(flowRect.right - 6, Math.max(safe + cardWidth, flowRect.left - 6))
      }
      static isUserNode(node) {
        if (!node || !node.getAttribute) return false
        const kind = String(node.getAttribute('data-chat-flow-kind') || '').toLowerCase()
        if (kind === 'user' || kind.includes('user')) return true
        if (node.matches && node.matches('[data-role="user"], [data-author="user"], [data-message-role="user"]')) return true
        const className = String(node.className || '').toLowerCase()
        return /(^|\s)(user|user-message|message-user|chat-user)(\s|$)/.test(className)
      }
      static responseNodes(nodes) {
        const source = Array.from(nodes || [])
        const result = []
        for (const node of source) {
          if (!node || TurnGeometry.isUserNode(node)) continue
          const kind = String(node.getAttribute && node.getAttribute('data-chat-flow-kind') || '').toLowerCase()
          const hasOwnKind = Boolean(kind)
          let children = []
          let hasUserChild = false
          try {
            hasUserChild = Boolean(node.querySelector && node.querySelector('[data-chat-flow-kind="user"], [data-role="user"], [data-author="user"], [data-message-role="user"], .user, .user-message'))
            children = node.querySelectorAll
              ? [...node.querySelectorAll('[data-chat-flow-kind="assistant"], [data-chat-flow-kind="assistant-step"], [data-chat-flow-kind="message"]')]
              : []
          } catch { children = [] }
          if (children.length && (!hasOwnKind || hasUserChild || kind === 'turn' || kind === 'conversation-turn')) {
            result.push(...children)
            continue
          }
          result.push(node)
        }
        const deduped = []
        for (const node of result) {
          if (!node) continue
          if (deduped.includes(node)) continue
          const covered = deduped.some((other) => other !== node && other.contains && other.contains(node))
          if (!covered) {
            for (let index = deduped.length - 1; index >= 0; index -= 1) {
              if (node.contains && node.contains(deduped[index])) deduped.splice(index, 1)
            }
            deduped.push(node)
          }
        }
        return deduped.length ? deduped : source
      }
      static box(nodes) {
        let top = Infinity
        let bottom = -Infinity
        for (const node of nodes || []) {
          if (!node || !node.getClientRects().length) continue
          const box = node.getBoundingClientRect()
          if (!box.height) continue
          top = Math.min(top, box.top)
          bottom = Math.max(bottom, box.bottom)
        }
        return Number.isFinite(top) && Number.isFinite(bottom) ? { top, bottom } : null
      }
      static measure(rawNodes, clipTop, clipBottom) {
        return TurnGeometry.measureNormalized(TurnGeometry.responseNodes(rawNodes), clipTop, clipBottom)
      }
      static measureNormalized(nodes, clipTop, clipBottom) {
        const union = TurnGeometry.box(nodes)
        if (!union) return null
        const visibleNodes = []
        for (const node of nodes) {
          if (!node.getClientRects().length) continue
          const box = node.getBoundingClientRect()
          if (!box.height) continue
          const visibleTop = Math.max(box.top, clipTop + 4)
          const visibleBottom = Math.min(box.bottom, clipBottom - 4)
          const area = Math.max(0, visibleBottom - visibleTop)
          if (area <= 0) continue
          const kind = node.getAttribute('data-chat-flow-kind') || ''
          visibleNodes.push({ visibleTop, visibleBottom, area, preferred: kind === 'assistant' || kind === 'assistant-step' || kind === 'message' })
        }
        const preferred = visibleNodes.filter((entry) => entry.preferred)
        const anchor = (preferred.length ? preferred : visibleNodes).sort((left, right) => right.area - left.area)[0] || null
        const segments = (preferred.length ? preferred : visibleNodes)
          .slice()
          .sort((left, right) => left.visibleTop - right.visibleTop)
          .slice(0, 3)
          .map((entry) => ({ top: entry.visibleTop, bottom: entry.visibleBottom }))
        return { ...union, visibleNodes, anchor, segments }
      }
      static classify(entry, clipTop, clipBottom, previousZone) {
        const aboveRaw = previousZone === 'top' ? entry.bottom < clipTop + 8 : entry.bottom < clipTop - 2
        const belowRaw = previousZone === 'bottom' ? entry.top > clipBottom - 8 : entry.top > clipBottom + 2
        return { aboveRaw, belowRaw }
      }
    }
