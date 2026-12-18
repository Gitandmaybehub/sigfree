import { Button, NumberField, Segmented, Toggle } from '../../components/ui'
import { useSigfree } from '../../state/store'
import { APP_RANGES, DEFAULT_APP_SETTINGS } from '../../lib/appSettings'
import { FindRow, SecondsField } from './fields'
import Group from './Group'
import { useSettingKit } from './useSettingKit'
import { GROUP_KEYS, anyChanged } from './util'

type TimeKey = (typeof GROUP_KEYS.saving)[number]

/** Each timing in seconds. `scale` says how the value is kept: 1000 for milliseconds, 1 for seconds. */
const TIMES: readonly { key: TimeKey; label: string; keywords: string; scale: 1 | 1000; step: number }[] = [
  { key: 'saveDelay', label: 'Save after typing stops', keywords: 'save delay wait browser seconds', scale: 1000, step: 0.1 },
  { key: 'serverSaveDelay', label: 'Copy to this Mac after', keywords: 'mac copy backup add-on delay wait seconds', scale: 1000, step: 0.1 },
  { key: 'iconDelay', label: 'Make icons after', keywords: 'social icons draw delay wait seconds', scale: 1000, step: 0.1 },
  { key: 'toastTime', label: 'Messages stay for', keywords: 'messages toast notice popup seconds how long', scale: 1000, step: 0.5 },
  { key: 'statusEvery', label: 'Check SigFree every', keywords: 'status check mac running seconds often', scale: 1, step: 1 },
]

export function TimingGroup() {
  const kit = useSettingKit()
  const { settings, set, changed, reset } = kit
  return <Group id="saving" changed={kit.groupChanged(GROUP_KEYS.saving)} onReset={() => kit.resetGroup('Timing', GROUP_KEYS.saving)}>
    {TIMES.map(({ key, label, keywords, scale, step }) => <SecondsField key={key} label={label} keywords={keywords} scale={scale} step={step}
      value={settings[key]} min={APP_RANGES[key][0]} max={APP_RANGES[key][1]}
      onChange={value => set(key, value)} changed={changed(key)} onReset={reset(key)} />)}
  </Group>
}

const MOTION = [
  { value: 'system', label: 'Follow Mac' },
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
] as const

export function BehaviorGroup() {
  const kit = useSettingKit()
  const { settings, set, changed, reset } = kit
  return <Group id="behavior" changed={kit.groupChanged(GROUP_KEYS.behavior)} onReset={() => kit.resetGroup('On or off', GROUP_KEYS.behavior)}>
    <Toggle label="Check pictures online" keywords="pictures links broken test check" checked={settings.checkPictures}
      onChange={value => set('checkPictures', value)} changed={changed('checkPictures')} onReset={reset('checkPictures')} />
    <Toggle label="Fix broken picture links by themselves" keywords="repair pictures links broken automatic" checked={settings.autoRepair}
      onChange={value => set('autoRepair', value)} changed={changed('autoRepair')} onReset={reset('autoRepair')} />
    <Toggle label="Send changes to the browser add‑on" keywords="add-on addon extension chrome icloud gmail outlook webmail sync" checked={settings.addonSync}
      onChange={value => set('addonSync', value)} changed={changed('addonSync')} onReset={reset('addonSync')} />
    <Segmented label="Motion" keywords="animation moving reduce follow mac on off" value={settings.motion} options={MOTION}
      onChange={value => set('motion', value)} changed={changed('motion')} onReset={reset('motion')} />
  </Group>
}

export function LimitsGroup() {
  const kit = useSettingKit()
  const { settings, set, changed, reset } = kit
  return <Group id="limits" changed={kit.groupChanged(GROUP_KEYS.limits)} onReset={() => kit.resetGroup('Limits', GROUP_KEYS.limits)}>
    <NumberField label="Gmail character limit" keywords="gmail size characters length long limit" unit="" step={100}
      value={settings.gmailLimit} min={APP_RANGES.gmailLimit[0]} max={APP_RANGES.gmailLimit[1]}
      onChange={value => set('gmailLimit', value)} changed={changed('gmailLimit')} onReset={reset('gmailLimit')} />
    <NumberField label="Large picture warning" keywords="picture size kb heavy big warning" unit="KB" step={10}
      value={settings.largePictureKb} min={APP_RANGES.largePictureKb[0]} max={APP_RANGES.largePictureKb[1]}
      onChange={value => set('largePictureKb', value)} changed={changed('largePictureKb')} onReset={reset('largePictureKb')} />
  </Group>
}

export function ResetGroup() {
  const { settings, setSettings, resetSettings, confirm, notify } = useSigfree()
  const allKeys = Object.keys(DEFAULT_APP_SETTINGS) as (keyof typeof DEFAULT_APP_SETTINGS)[]
  const changedAny = anyChanged(settings, allKeys)
  const resetAll = async () => {
    if (!await confirm({ title: 'Reset all settings? Your signatures stay.', confirm: 'Reset', danger: true })) return
    const before = { ...settings }
    resetSettings()
    notify('All settings reset.', 'info', { label: 'Undo', run: () => setSettings(before) })
  }
  return <Group id="reset" changed={false}>
    <FindRow words="reset all settings defaults start over" className="set-buttons">
      <Button kind="danger" icon="rotateCcw" disabled={!changedAny} onClick={() => { void resetAll() }}>Reset all settings</Button>
    </FindRow>
  </Group>
}
