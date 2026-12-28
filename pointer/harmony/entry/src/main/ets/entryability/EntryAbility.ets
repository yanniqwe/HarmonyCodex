import { UIAbility } from '@kit.AbilityKit'
import { window } from '@kit.ArkUI'

export default class EntryAbility extends UIAbility {
  onWindowStageCreate(stage: window.WindowStage): void {
    try {
      stage.loadContent('pages/Index').catch(() => { console.error('Cannot load companion page') })
    } catch (_) {
      console.error('Cannot start companion page')
    }
  }
}
