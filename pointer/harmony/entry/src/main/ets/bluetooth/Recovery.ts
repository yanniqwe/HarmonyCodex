// A logical profile connection does not prove that Windows is receiving HID subscriptions.
export class Recovery {
  private until: number = 0
  private tries: number = 0
  private onlineSince: number = -1
  private requestedAt: number = -1
  private retry: number[] = [0, 12000, 35000, 90000]
  stopped: boolean = true
  reason: string = ''
  start(now: number): void {
    this.stopped = false
    this.reason = ''
    this.onlineSince = -1
    this.tries = 0
    this.requestedAt = -1
    this.until = now + 3500
  }
  stop(reason: string): void {
    this.stopped = true
    this.reason = reason
  }
  lostByUser(): void {
    this.stop('已尊重手动断开。如需恢复，请重新开启。')
  }
  complete(): void {
    this.requestedAt = -1
  }
  attempts(): number {
    return this.tries
  }
  // Return true only when the caller should request the selected, still paired device.
  step(now: number, powered: boolean, paired: boolean, connected: boolean, changing: boolean): boolean {
    if (this.stopped) return false
    if (!powered || !paired) {
      this.stop(powered ? '原设备已取消配对，已停止。' : '蓝牙已关闭，已停止。')
      return false
    }
    if (connected) {
      if (this.onlineSince < 0) this.onlineSince = now
      if (now - this.onlineSince >= 10000) this.tries = 0
      this.until = now + 3500
      return false
    }
    if (this.onlineSince >= 0) {
      this.onlineSince = -1
      this.until = now + 3500
    }
    if (this.requestedAt >= 0) {
      if (now - this.requestedAt > 30000) this.stop('系统未返回连接结果，请检查蓝牙设置。')
      return false
    }
    if (changing || now < this.until) return false
    if (this.tries >= this.retry.length) {
      this.stop('多次回连未成功。请在系统蓝牙设置中检查这台电脑。')
      return false
    }
    this.tries++
    this.requestedAt = now
    this.until = now + (this.tries < this.retry.length ? this.retry[this.tries] : 20000)
    return true
  }
}
