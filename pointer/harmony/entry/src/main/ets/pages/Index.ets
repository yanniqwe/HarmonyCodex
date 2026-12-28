import { abilityAccessCtrl, common } from '@kit.AbilityKit'
import { Companion, READ_BOARD } from '../bridge/Companion'

import { LinkGuard, paired, Peer } from '../bluetooth/LinkGuard'

@Entry
@Component
struct Index {
  @State watching: boolean = false
  @State pending: boolean = false
  @State devices: Peer[] = []
  @State btInfo: string = '未开启。请先在系统设置中配对电脑。'
  private guard: LinkGuard | undefined = undefined
  @State active: boolean = false
  @State asking: boolean = false
  @State status: string = '未开启。鼠标和键盘可以独立使用。'
  private link: Companion | undefined = undefined
  private visiblePage: boolean = false

  aboutToAppear(): void {
    this.visiblePage = true
    const context = this.getUIContext().getHostContext() as common.UIAbilityContext
    try {
      this.link = new Companion(context.getApplicationContext().cacheDir, (s: string, stopped: boolean) => {
        this.status = s
        if (stopped) this.active = false
      })
    } catch (_) {
      this.link = undefined
      this.status = '剪贴板组件暂不可用，仍可使用蓝牙。'
    }
  }
  aboutToDisappear(): void {
    this.visiblePage = false
    this.guard?.stop('已停止监测。')
    this.guard = undefined
    this.link?.stop()
    this.active = false
  }
  private async listPaired(): Promise<void> {
    if (this.watching || this.pending) return
    this.pending = true
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext
      const result = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context,
        ['ohos.permission.ACCESS_BLUETOOTH'])
      if (!this.visiblePage) return
      if (result.authResults.length !== 1 || result.authResults[0] !== 0) {
        this.btInfo = '没有蓝牙权限，未读取设备列表。'
        return
      }
      this.devices = paired()
      this.btInfo = this.devices.length ? '点选已配对的电脑开始监测。' : '未找到有名称的已配对设备。'
    } catch (_) {
      this.btInfo = '读取配对列表失败，请确认蓝牙已开启。'
    } finally {
      this.pending = false
    }
  }
  private async watch(device: Peer): Promise<void> {
    if (this.pending || this.watching) return
    this.pending = true
    this.devices = []
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext
      const guard = new LinkGuard(context, device.id, (value: string, stopped: boolean) => {
        if (!this.visiblePage) return
        this.btInfo = device.label + '  ·  ' + value
        if (stopped) this.watching = false
      })
      this.guard = guard
      this.watching = true
      await guard.start()
    } catch (_) {
      this.guard?.stop('当前设备不支持键鼠服务监测。')
      this.watching = false
      this.btInfo = '当前设备不支持键鼠服务监测。'
    } finally {
      this.pending = false
    }
  }

  private async toggle(): Promise<void> {
    if (this.active) {
      this.link?.stop()
      this.active = false
      this.status = '已停止。两台设备的系统剪贴板仍保留原内容。'
      return
    }
    this.asking = true
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext
      const result = await abilityAccessCtrl.createAtManager().requestPermissionsFromUser(context, [READ_BOARD])
      if (!this.visiblePage || !this.link) return
      if (result.authResults.length !== 1 || result.authResults[0] !== 0) {
        this.status = '未获得读取权限。可在系统隐私设置中检查。'
        return
      }
      this.link.start()
      this.active = true
      this.status = '请在电脑托盘里打开「本次跨屏同步纯文本」。'
    } catch (_) {
      this.status = '这台设备未能授予权限。请检查设备类型和应用签名。'
    } finally {
      this.asking = false
    }
  }

  build() {
    Scroll() {
      Column({ space: 22 }) {
        Text('键鼠协同  /  调试版').fontSize(16).fontColor('#256454').fontWeight(FontWeight.Medium)
        Text('蓝牙键鼠').fontSize(34).fontWeight(FontWeight.Bold).fontColor('#14312C')
        Column({ space: 14 }) {
          Text(this.btInfo).fontSize(17).lineHeight(26).fontColor('#23433C')
          Text('只监测你选中的设备。意外断开时，向系统请求恢复该设备获准的蓝牙服务，最多尝试四次。运行期间会申请显示后台通知。')
            .fontSize(15).lineHeight(23).fontColor('#405B58')
          if (this.watching) {
            Button('停止回连').width('100%').height(48).backgroundColor('#903A31')
              .onClick(() => { this.guard?.stop('已停止监测，保留当前蓝牙连接。') })
          } else {
            Button(this.pending ? '正在检查蓝牙' : '选择已配对的电脑').width('100%').height(48)
              .enabled(!this.pending && !this.asking).backgroundColor('#106451')
              .onClick(() => { this.listPaired() })
            ForEach(this.devices, (item: Peer) => {
              Button(item.label).backgroundColor('#E5F3F0').fontColor('#125543').height(46).width('100%')
                .onClick(() => { this.watch(item) })
            }, (item: Peer) => item.id)
          }
        }.padding(22).width('100%').borderRadius(24).backgroundColor('#FFFFFF').alignItems(HorizontalAlign.Start)
        Text('跨屏剪贴板').fontSize(30).fontWeight(FontWeight.Bold).fontColor('#14312C')
        Text('从电脑推到平板，或从平板回到电脑时，同步新复制的文字。等接收端提示后，照常粘贴。')
          .fontSize(19).lineHeight(30).fontColor('#3D5050')
        Column({ space: 16 }) {
          Text(this.active ? '已允许本次同步' : '同步已关闭')
            .fontSize(21).fontWeight(FontWeight.Bold).fontColor('#14312C')
          Text(this.status).fontSize(17).lineHeight(26).fontColor('#3D5050')
          Button(this.asking ? '正在申请权限' : this.active ? '停止同步' : '允许并开始')
            .enabled(!this.asking && !this.pending).width('100%').height(52).fontSize(18)
            .backgroundColor(this.active ? '#903A31' : '#106451')
            .onClick(() => { this.toggle() })
        }.padding(24).width('100%').borderRadius(24).backgroundColor('#FFFFFF').alignItems(HorizontalAlign.Start)
        Text('仅限本人已授权的调试电脑。一次最多 32 KiB 纯文本，可能包括密码和验证码。内容会短暂经过两端缓存。复制敏感信息前，请先停止同步。')
          .fontSize(16).lineHeight(26).fontColor('#405B58')
        Text('请保持本应用运行。若系统限制后台活动，可用分屏进行测试。停止后需在电脑重新开启。')
          .fontSize(16).lineHeight(26).fontColor('#405B58')
      }.alignItems(HorizontalAlign.Start).width('100%').constraintSize({ maxWidth: 640 }).padding(32)
    }.width('100%').height('100%').backgroundColor('#F3F7F6')
  }
}
