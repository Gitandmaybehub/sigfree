import { useContext } from 'react'
import type { ReactNode } from 'react'
import { FilterProvider, IconButton, Section, matches, useFilter } from '../../components/ui'
import { GROUPS, GroupsContext } from './util'
import type { GroupId } from './util'

/**
 * One group of settings. The reset button in its header shows only while something in it differs from the default.
 * Finding the group's own name shows the whole group.
 */
export default function Group({ id, changed, onReset, children }: { id: GroupId; changed: boolean; onReset?: () => void; children: ReactNode }) {
  const { isOpen, setOpen, reveal } = useContext(GroupsContext)
  const query = useFilter()
  const title = GROUPS.find(group => group.id === id)?.title ?? id
  const titleHit = Boolean(query) && matches(query, title)
  // While finding, every group is open, so a click on a group's name shows the whole group instead.
  return <Section id={id} title={title} open={isOpen(id)} onToggle={open => (query ? reveal(id) : setOpen(id, open))}
    actions={changed && onReset ? <IconButton icon="rotateCcw" label={`Reset ${title}`} onClick={onReset} /> : undefined}>
    <FilterProvider value={titleHit ? '' : query}>{children}</FilterProvider>
  </Section>
}
