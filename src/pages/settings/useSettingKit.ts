import { useCallback } from 'react'
import { useSigfree } from '../../state/store'
import type { AppSettings } from '../../lib/appSettings'
import { DEFAULT_APP_SETTINGS } from '../../lib/appSettings'
import { anyChanged, isChanged, one, pick } from './util'

type Key = keyof AppSettings

/** Reading, changing and resetting app settings, with an Undo button after a group reset. */
export function useSettingKit() {
  const { settings, setSettings, notify } = useSigfree()
  const set = useCallback(<K extends Key>(key: K, value: AppSettings[K]) => setSettings(one(key, value)), [setSettings])
  const changed = (key: Key) => isChanged(settings, key)
  const reset = (key: Key) => () => setSettings(one(key, DEFAULT_APP_SETTINGS[key]))
  /** Puts these values back and offers Undo, since a group can hold many choices. */
  const resetGroup = (title: string, keys: readonly Key[]) => {
    const before = pick(settings, keys)
    setSettings(pick(DEFAULT_APP_SETTINGS, keys))
    notify(`${title} reset.`, 'info', { label: 'Undo', run: () => setSettings(before) })
  }
  return { settings, setSettings, notify, set, changed, reset, resetGroup, groupChanged: (keys: readonly Key[]) => anyChanged(settings, keys) }
}
