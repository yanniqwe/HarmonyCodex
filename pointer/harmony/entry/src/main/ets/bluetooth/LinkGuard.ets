import { access, baseProfile, connection, constant, hid } from '@kit.ConnectivityKit'
import { common, wantAgent } from '@kit.AbilityKit'
import { backgroundTaskManager } from '@kit.BackgroundTasksKit'
import { Recovery } from './Recovery'

export class Peer {
  id: string
  label: string
  constructor(id: string, label: string) {
    this.id = id
    this.label = label
  }
}
export function paired(): Peer[] {
  const result: Peer[] = []
  let ids: string[] = []
  try {
    ids = connection.getPairedDevices()
  } catch (_) {
    return result
  }
  for (let i = 0; i < ids.length; ++i) {
    let name = ''
    try {
      name = connection.getRemoteDeviceName(ids[i], true)
    } catch (_) {}
    if (name.length === 0) continue
    result.push(new Peer(ids[i], name + '  ·  ' + ids[i].slice(-5)))
  }
  return result
}

// One explicitly selected paired peer. Never toggle power, unpair, or disconnect a device.
export class LinkGuard {
  private host: hid.HidHostProfile = hid.createHidHostProfile()
  private retry: Recovery = new Recovery()
  private timer: number = -1
  private ongoing: boolean = false
  private target: string
  private context: common.UIAbilityContext
  private report: (s: string, stopped: boolean) => void
  private scope: string = '前台监测'
  private previous: string = ''
  constructor(context: common.UIAbilityContext, target: string, report: (s: string, stopped: boolean) => void) {
    this.context = context
    this.target = target
    this.report = report
  }
  private emit(s: string): void {
    const value = this.scope + '  ·  ' + s
    if (this.previous !== value && !this.retry.stopped) this.report(value, false)
    this.previous = value
  }
  private changed = (v: baseProfile.StateChangeParam): void => {
    if (v.deviceId !== this.target || this.retry.stopped) return
    if (v.state === constant.ProfileConnectionState.STATE_DISCONNECTED &&
        v.cause === baseProfile.DisconnectCause.USER_DISCONNECT) {
      this.retry.lostByUser()
      this.stop(this.retry.reason)
      return
    }
    this.poll()
  }
  private power = (state: access.BluetoothState): void => {
    if (state !== access.BluetoothState.STATE_ON) this.stop('蓝牙已关闭，已停止。')
  }
  async start(): Promise<void> {
    this.retry.start(Date.now())
    try {
      this.host.on('connectionStateChange', this.changed)
      access.on('stateChange', this.power)
      this.timer = setInterval(() => { this.poll() }, 2000)
      this.poll()
    } catch (_) {
      this.stop('系统未允许监测键鼠服务，已停止。')
      return
    }
    if (this.retry.stopped) return
    try {
      const info: wantAgent.WantAgentInfo = {
        wants: [{ bundleName: this.context.abilityInfo.bundleName, abilityName: this.context.abilityInfo.name }],
        actionType: wantAgent.OperationType.START_ABILITY,
        requestCode: 37,
        actionFlags: [wantAgent.WantAgentFlags.UPDATE_PRESENT_FLAG]
      }
      const agent = await wantAgent.getWantAgent(info)
      if (this.retry.stopped) return
      await backgroundTaskManager.startBackgroundRunning(this.context,
        backgroundTaskManager.BackgroundMode.BLUETOOTH_INTERACTION, agent)
      this.ongoing = true
      if (this.retry.stopped) {
        await this.endTask()
        return
      }
      this.scope = '蓝牙后台任务已启动'
    } catch (_) {
      this.scope = '系统未允许后台任务，请保持窗口可见'
    }
    this.poll()
  }
  private async endTask(): Promise<void> {
    if (!this.ongoing) return
    this.ongoing = false
    try {
      await backgroundTaskManager.stopBackgroundRunning(this.context)
    } catch (_) {}
  }
  stop(message: string): void {
    this.retry.stop(message)
    if (this.timer >= 0) clearInterval(this.timer)
    this.timer = -1
    try { this.host.off('connectionStateChange', this.changed) } catch (_) {}
    try { access.off('stateChange', this.power) } catch (_) {}
    this.endTask()
    this.report(message, true)
  }
  private poll(): void {
    if (this.retry.stopped) return
    try {
      const powered = access.getState() === access.BluetoothState.STATE_ON
      const known = powered && connection.getPairedDevices().indexOf(this.target) >= 0
      const state = known ? this.host.getConnectionState(this.target) :
        constant.ProfileConnectionState.STATE_DISCONNECTED
      const connected = state === constant.ProfileConnectionState.STATE_CONNECTED
      const changing = state !== constant.ProfileConnectionState.STATE_DISCONNECTED && !connected
      const go = this.retry.step(Date.now(), powered, known, connected, changing)
      if (this.retry.stopped) {
        this.stop(this.retry.reason)
        return
      }
      if (go) {
        this.reconnect()
        return
      }
      if (connected) this.emit('平板显示 HID 已连接，实际输入以电脑状态为准。')
      else if (changing) this.emit('系统正在切换连接。')
      else this.emit('等待键鼠服务，已尝试 ' + this.retry.attempts().toString() + ' 次。')
    } catch (_) {
      this.stop('无法查询蓝牙，请检查权限和配对。')
    }
  }
  private async reconnect(): Promise<void> {
    this.emit('正在请求系统回连第 ' + this.retry.attempts().toString() + ' 次。')
    try {
      // The public API asks for all profiles the system allows for this device.
      // HidHostProfile.connect itself is system-only.
      await connection.connectAllowedProfiles(this.target)
    } catch (_) {
      this.emit('系统未确认本次连接，等待重试。')
    } finally {
      this.retry.complete()
    }
  }
}
