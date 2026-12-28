/**
 * Background-safe heartbeat for the listen-server host: browsers throttle requestAnimationFrame to 0-1 Hz
 * when a tab is hidden, whereas a Web Worker interval keeps firing so guests don't freeze if the host switches tabs.
 */
export class HostTicker {
  private worker: Worker | null = null
  private timer: number | null = null
  private url: string | null = null

  start(onTick: () => void, intervalMs = 16) {
    this.stop()
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const src = `setInterval(() => postMessage(0), ${intervalMs});`
        this.url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
        this.worker = new Worker(this.url)
        this.worker.onmessage = () => onTick()
        return
      } catch { /* fall back to setInterval */ }
    }
    this.timer = setInterval(onTick, intervalMs) as unknown as number
  }

  stop() {
    if (this.worker) { this.worker.terminate(); this.worker = null }
    if (this.url) { URL.revokeObjectURL(this.url); this.url = null }
    if (this.timer !== null) { clearInterval(this.timer); this.timer = null }
  }
}
