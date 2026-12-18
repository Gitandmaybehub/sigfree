import { createContext, useContext } from 'react'
import type { SignaturePart } from '../../types'

/* The contract between the editor page (EditPage.tsx) and its sections (edit/Sections.tsx).
   Each section is one part of the signature, so its name matches what you see in the preview. */

export type SectionId = 'layout' | 'colors' | 'name' | 'title' | 'contact' | 'photo' | 'logo' | 'socials' | 'button' | 'badge' | 'banner' | 'handwritten' | 'smallprint' | 'box'

/** Every section, top to bottom: what the signature says first, then how it looks.
    Sections marked more sit under one "More" row until opened, found, or clicked in the preview. */
export const SECTIONS: readonly { id: SectionId; title: string; more?: boolean }[] = [
  { id: 'name', title: 'Name' },
  { id: 'title', title: 'Title and company' },
  { id: 'contact', title: 'Contact' },
  { id: 'photo', title: 'Photo' },
  { id: 'logo', title: 'Logo' },
  { id: 'socials', title: 'Social icons' },
  { id: 'button', title: 'Button' },
  { id: 'layout', title: 'Layout' },
  { id: 'colors', title: 'Font and colors' },
  { id: 'box', title: 'Box' },
  { id: 'badge', title: 'Badge', more: true },
  { id: 'banner', title: 'Banner', more: true },
  { id: 'handwritten', title: 'Handwritten signature', more: true },
  { id: 'smallprint', title: 'Small print', more: true },
]

/** Sections that start tucked under "More". */
export const MORE_IDS: ReadonlySet<SectionId> = new Set(SECTIONS.filter(section => section.more).map(section => section.id))

/** Which section a click on each part of the preview opens. */
export const PART_SECTION: Record<SignaturePart, SectionId> = {
  box: 'box', signoff: 'name', name: 'name', title: 'title', contact: 'contact', photo: 'photo', logo: 'logo',
  icons: 'socials', button: 'button', badge: 'badge', banner: 'banner', disclaimer: 'smallprint',
}

export interface EditUi {
  isOpen(id: SectionId): boolean
  setOpen(id: SectionId, open: boolean): void
  showMore: boolean
  setShowMore(show: boolean): void
}

export const EditUiContext = createContext<EditUi>({ isOpen: () => false, setOpen: () => {}, showMore: false, setShowMore: () => {} })

export function useEditUi(): EditUi { return useContext(EditUiContext) }
