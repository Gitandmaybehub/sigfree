import { ColorField, Segmented, Toggle } from '../../components/ui'
import Group from './Group'
import { useSettingKit } from './useSettingKit'
import { GROUP_KEYS } from './util'

const DEVICES = [
  { value: 'desktop', label: 'Computer', icon: 'monitor' },
  { value: 'phone', label: 'Phone', icon: 'smartphone' },
] as const

export default function PreviewGroup() {
  const kit = useSettingKit()
  const { settings, set, changed, reset } = kit
  return <Group id="preview" changed={kit.groupChanged(GROUP_KEYS.preview)} onReset={() => kit.resetGroup('Preview', GROUP_KEYS.preview)}>
    <Segmented label="Start in" keywords="computer phone desktop mobile device size" value={settings.previewDevice} options={DEVICES}
      onChange={value => set('previewDevice', value)} changed={changed('previewDevice')} onReset={reset('previewDevice')} />
    <Toggle label="Dark preview" keywords="night mode paper" checked={settings.previewDark}
      onChange={value => set('previewDark', value)} changed={changed('previewDark')} onReset={reset('previewDark')} />
    <ColorField label="Paper color" keywords="background email white preview" value={settings.previewPaper}
      onChange={value => set('previewPaper', value)} changed={changed('previewPaper')} onReset={reset('previewPaper')} />
    <ColorField label="Dark paper color" keywords="background email night dark preview" value={settings.previewDarkPaper}
      onChange={value => set('previewDarkPaper', value)} changed={changed('previewDarkPaper')} onReset={reset('previewDarkPaper')} />
    <Toggle label="Layout pictures" keywords="thumbnails layouts templates small drawings" checked={settings.layoutPictures}
      onChange={value => set('layoutPictures', value)} changed={changed('layoutPictures')} onReset={reset('layoutPictures')} />
  </Group>
}
