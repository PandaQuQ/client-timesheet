import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

const DEFAULT_ORIGIN = 'https://log.uksev.co.uk';

function resolveStartUrl(want?: Want): string {
  const uri = want?.uri;
  if (uri && uri.startsWith(DEFAULT_ORIGIN)) {
    return uri;
  }
  return DEFAULT_ORIGIN;
}

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    AppStorage.setOrCreate<string>('initialUrl', resolveStartUrl(want));
  }

  onNewWant(want: Want): void {
    AppStorage.setOrCreate<string>('initialUrl', resolveStartUrl(want));
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index');
  }
}
