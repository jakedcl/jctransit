export type Snap = 'peek' | 'half' | 'full'
export interface MapPanelState {
  mode: 'sidebar' | 'sheet'
  snap: Snap
  /** Settled sheet height, in CSS pixels. Zero in sidebar mode. */
  height: number
}
export function mountMapPanel(root: HTMLElement, options?: {
  initialSnap?: Snap
  sidebarAt?: number
  onChange?: (state: MapPanelState) => void
}): {
  setSnap(snap: Snap): void
  destroy(): void
}
