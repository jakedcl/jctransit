import {heightsFor, releaseAt, stops} from './snap.mjs'

// Mount once after rendering the markup in README.md. The caller owns the map and panel contents.
export function mountMapPanel(root, {initialSnap = 'peek', sidebarAt = 768, onChange} = {}) {
  const panel = root.querySelector('[data-panel]')
  const header = panel?.querySelector('[data-panel-header]')
  const handle = header?.querySelector('button[data-panel-handle]')
  const body = panel?.querySelector('[data-panel-body]')
  if (!handle || !body?.id || !stops.includes(initialSnap)) {
    throw new Error('Map panel requires a header with a handle button, a body with an id, and a valid initialSnap.')
  }
  const listeners = new AbortController()
  const listen = (target, type, handler) => target.addEventListener(type, handler, {signal: listeners.signal})
  let snap = initialSnap
  let heights
  let mode
  let drag
  let swallowClick = false
  let previous
  let active = true
  const originalControls = handle.getAttribute('aria-controls')
  const originalExpanded = handle.getAttribute('aria-expanded')
  const originalInert = body.inert
  handle.setAttribute('aria-controls', body.id)

  function render() {
    const height = mode === 'sheet' ? heights[snap] : 0
    root.style.setProperty('--sheet-height', height + 'px')
    const expanded = mode === 'sidebar' || snap !== 'peek'
    if (!expanded && body.contains(document.activeElement)) handle.focus()
    body.inert = !expanded
    handle.setAttribute('aria-expanded', String(expanded))
    if (!previous || previous.mode !== mode || previous.snap !== snap || previous.height !== height) {
      previous = {mode, snap, height}
      onChange?.({...previous})
    }
  }

  function endDrag() {
    if (!drag) return
    const {id} = drag
    drag = null
    delete root.dataset.dragging
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
  }

  function measure() {
    if (!active) return
    const next = root.clientWidth >= sidebarAt ? 'sidebar' : 'sheet'
    root.dataset.panelMode = next
    mode = next
    // The panel's bottom padding includes the phone's safe area.
    const safe = parseFloat(getComputedStyle(panel).paddingBottom) || 0
    const nextHeights = heightsFor(root.clientHeight, Math.ceil(header.getBoundingClientRect().height + safe))
    if (drag && mode === 'sheet' && heights.peek === nextHeights.peek && heights.full === nextHeights.full) return
    endDrag()
    heights = nextHeights
    render()
  }

  function setSnap(next) {
    if (!stops.includes(next)) throw new RangeError('Unknown sheet position')
    if (!active) return
    endDrag()
    snap = next
    render()
  }

  listen(handle, 'click', event => {
    if (swallowClick && event.detail > 0) return
    setSnap(stops[(stops.indexOf(snap) + 1) % stops.length])
  })
  listen(handle, 'keydown', event => {
    const index = stops.indexOf(snap)
    const next = {ArrowUp: stops[Math.min(index + 1, 2)], ArrowDown: stops[Math.max(index - 1, 0)],
      Home: 'peek', End: 'full'}[event.key]
    if (!next) return
    event.preventDefault()
    setSnap(next)
  })
  listen(handle, 'pointerdown', event => {
    if (mode !== 'sheet' || !event.isPrimary || event.button !== 0) return
    swallowClick = false
    drag = {id: event.pointerId, start: event.clientY, height: panel.getBoundingClientRect().height,
      samples: [[event.timeStamp, event.clientY]]}
    handle.setPointerCapture(event.pointerId)
  })
  listen(handle, 'pointermove', event => {
    if (drag?.id !== event.pointerId) return
    const dy = drag.start - event.clientY
    if (!swallowClick && Math.abs(dy) < 6) return
    swallowClick = true
    root.dataset.dragging = ''
    const height = Math.min(heights.full, Math.max(heights.peek, drag.height + dy))
    root.style.setProperty('--sheet-height', height + 'px')
    drag.samples = drag.samples.filter(([t]) => event.timeStamp - t <= 100)
    drag.samples.push([event.timeStamp, event.clientY])
  })
  listen(handle, 'pointerup', event => {
    if (drag?.id !== event.pointerId) return
    if (swallowClick) {
      const sample = drag.samples.find(([t]) => t < event.timeStamp && event.timeStamp - t <= 100)
      const velocity = sample ? 1000 * (sample[1] - event.clientY) / (event.timeStamp - sample[0]) : 0
      setSnap(releaseAt(drag.height + drag.start - event.clientY, velocity, heights))
    } else {
      endDrag()
    }
  })
  function cancel(event) {
    if (drag?.id !== event.pointerId) return
    endDrag()
    render()
  }
  listen(handle, 'pointercancel', cancel)
  listen(handle, 'lostpointercapture', cancel)
  measure()
  const observer = new ResizeObserver(measure)
  observer.observe(root)
  observer.observe(header)

  return {
    setSnap,
    destroy() {
      active = false
      observer.disconnect()
      listeners.abort()
      endDrag()
      body.inert = originalInert
      for (const [name, value] of [['aria-controls', originalControls], ['aria-expanded', originalExpanded]]) {
        if (value === null) handle.removeAttribute(name)
        else handle.setAttribute(name, value)
      }
      delete root.dataset.panelMode
      root.style.removeProperty('--sheet-height')
    },
  }
}
