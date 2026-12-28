import lab from 'liblab.so';
@Entry
@Component
struct Index {
  @State busy: boolean = false
  @State result: string = '等待测试'
  async start(): Promise<void> {
    if (this.busy) { return }
    this.busy = true
    this.result = '正在绘制并核对图案…'
    try {
      this.result = await lab.run()
    } catch (e) {
      this.result = '本机组件未完成测试'
    } finally {
      this.busy = false
    }
  }
  build() {
    Column({space: 18}) {
      Text('图形与视频自检').fontSize(28).fontWeight(FontWeight.Bold).fontColor('#E3F7F5')
      Text('640 × 384   /   24 fps   /   12 帧离线图案').fontSize(16).fontColor('#9AC4CA')
      Button('开始一次测试').enabled(!this.busy).onClick(() => { this.start() }).backgroundColor('#247A78')
      Text('离线运行。能力查询、编码、解码与闭环分别判断。硬件类别通过后还需检查有效帧和结束标志。').fontSize(14).fontColor('#C7E0E1')
      Scroll() {
        Text(this.result).fontSize(16).fontColor('#EEF5F4').width('100%').copyOption(CopyOptions.InApp)
      }.layoutWeight(1).width('100%')
    }.width('100%').height('100%').padding(32).backgroundColor('#102530')
  }
}
