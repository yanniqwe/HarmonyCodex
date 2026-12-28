import { UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
export default class LabAbility extends UIAbility {
  onWindowStageCreate(stage: window.WindowStage): void {
    try { stage.loadContent('pages/Index') } catch (e) { console.error('MediaLab view unavailable') }
  }
}
