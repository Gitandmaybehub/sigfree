import { Button, ColorField, Icon, NumberField, Row } from '../../components/ui'
import { APP_RANGES, DARK_LOOK, LIGHT_LOOK } from '../../lib/appSettings'
import { FindRow, Note } from './fields'
import Group from './Group'
import { useSettingKit } from './useSettingKit'
import { GROUP_KEYS, LOOK_COLORS, isLook, lookProblem, pick } from './util'

type ColorKey = (typeof LOOK_COLORS)[number]

const COLORS: readonly { key: ColorKey; label: string; keywords: string }[] = [
  { key: 'accent', label: 'Accent', keywords: 'color main buttons links' },
  { key: 'accentHover', label: 'Accent hover', keywords: 'color pointer mouse over buttons' },
  { key: 'background', label: 'Background', keywords: 'color page behind' },
  { key: 'surface', label: 'Panels', keywords: 'color surface cards boxes' },
  { key: 'line', label: 'Lines', keywords: 'color borders edges' },
  { key: 'text', label: 'Text', keywords: 'color words font' },
  { key: 'muted', label: 'Soft text', keywords: 'color muted gray labels' },
]

export default function LookGroup() {
  const kit = useSettingKit()
  const { settings, setSettings, set, changed, reset } = kit
  const dark = isLook(settings, DARK_LOOK)
  const light = isLook(settings, LIGHT_LOOK)
  const problem = lookProblem(settings)

  const applyLook = (look: typeof DARK_LOOK | typeof LIGHT_LOOK, name: string) => {
    if (isLook(settings, look)) return
    // His own colors get an Undo, since one click replaces all of them.
    const own = !dark && !light
    const before = pick(settings, LOOK_COLORS)
    setSettings(look)
    if (own) kit.notify(`${name} look on.`, 'info', { label: 'Undo', run: () => setSettings(before) })
  }

  return <Group id="look" changed={kit.groupChanged(GROUP_KEYS.look)} onReset={() => kit.resetGroup('Look', GROUP_KEYS.look)}>
    <Row label="Appearance" keywords="theme dark light mode night day colors">
      <div className="segmented" role="group" aria-label="Appearance">
        <button type="button" className={dark ? 'seg active' : 'seg'} aria-pressed={dark} onClick={() => applyLook(DARK_LOOK, 'Dark')}><Icon name="moon" /><span>Dark</span></button>
        <button type="button" className={light ? 'seg active' : 'seg'} aria-pressed={light} onClick={() => applyLook(LIGHT_LOOK, 'Light')}><Icon name="sun" /><span>Light</span></button>
      </div>
    </Row>
    {problem ? <FindRow words="text soft background panels color colors readable contrast hard to read">
      <Note action={<Button small kind="primary" onClick={() => setSettings(problem.fix)}>Fix it</Button>}>{problem.text}</Note>
    </FindRow> : null}
    {COLORS.map(({ key, label, keywords }) => <ColorField key={key} label={label} keywords={keywords}
      value={settings[key]} onChange={value => set(key, value)} changed={changed(key)} onReset={reset(key)} />)}
    <NumberField label="Roundness" keywords="corners radius round square" value={settings.radius} min={APP_RANGES.radius[0]} max={APP_RANGES.radius[1]}
      onChange={value => set('radius', value)} changed={changed('radius')} onReset={reset('radius')} />
    <NumberField label="Text size" keywords="font letters bigger smaller zoom" value={settings.textSize} min={APP_RANGES.textSize[0]} max={APP_RANGES.textSize[1]}
      onChange={value => set('textSize', value)} changed={changed('textSize')} onReset={reset('textSize')} />
  </Group>
}
