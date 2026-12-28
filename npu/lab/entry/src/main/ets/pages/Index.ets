import engine from 'libduonnrt.so';
@Entry
@Component
struct Index {
  @State result: string = '等待本机测试'
  @State running: boolean = false
  async test(): Promise<void> {
    if (this.running) { return; }
    this.running = true;
    this.result = '正在选择 NNRt 设备并核对两组数据…';
    try { this.result = await engine.query(); }
    catch { this.result = '原生模块执行失败'; }
    finally { this.running = false; }
  }
  aboutToAppear(): void { this.test(); }
  build() {
    Column({ space: 22 }) {
      Text('NPU   /   NNRt').fontSize(15).fontColor('#64E3CF')
      Text('原生算力自检').fontSize(34).fontWeight(FontWeight.Bold).fontColor('#FFFFFF')
      Text('两组 64 × 64 合成输入，逐个核对输出。仅测试设备报告的加速器。').fontSize(17).fontColor('#D0DFE4')
      Text(this.result).fontSize(21).fontColor('#FFFFFF').padding(22).backgroundColor('#203F4E').borderRadius(16)
      Button('重新测试').enabled(!this.running).fontColor('#112B39').backgroundColor('#64E3CF').onClick(() => { this.test(); })
    }.padding(38).width('100%').height('100%').justifyContent(FlexAlign.Center).backgroundColor('#112B39')
  }
}
