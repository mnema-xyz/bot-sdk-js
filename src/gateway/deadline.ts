// A one-shot timer that can be restarted or stopped: the gateway uses it to
// give up on a connection that never delivers HELLO.
export class Deadline {
  private timer: ReturnType<typeof setTimeout> | undefined

  start(ms: number, onExpire: () => void): void {
    this.stop()
    this.timer = setTimeout(() => {
      this.timer = undefined
      onExpire()
    }, ms)
  }

  stop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}
