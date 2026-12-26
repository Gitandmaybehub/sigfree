import type { ReactNode } from 'react'
import { Button, ColorField, Icon, IconButton, NumberField, Section, Segmented, Select, TextField, Toggle, useFilter } from '../../components/ui'
import TemplatePicker from '../../components/TemplatePicker'
import { useSigfree } from '../../state/store'
import { FONT_STACKS, SEPARATORS, TEMPLATE_META } from '../../types'
import type { FontKey, ImageShape, LabelStyle, PicturePosition, Separator, SignatureData, StyleOpts, TemplateId } from '../../types'
import { normalizeUrl } from '../../lib/validation'
import { pickLayout } from '../../lib/render'
import { SECTIONS, useEditUi } from './editUi'
import type { SectionId } from './editUi'
import SecPicture from './SecPicture'
import SecSocials from './SecSocials'
import { SecKeep, SecLayoutNote, SecOrder } from './SecBits'
import { useSecKit } from './secShared'
import type { SecKit } from './secShared'
import './sections.css'

const FONTS = (Object.keys(FONT_STACKS) as FontKey[]).map(value => ({ value, label: FONT_STACKS[value].label }))
const SEPARATOR_OPTIONS = (Object.keys(SEPARATORS) as Separator[]).map(value => ({ value, label: SEPARATORS[value].label }))
const SHAPES: readonly { value: ImageShape; label: string }[] = [{ value: 'square', label: 'Square' }, { value: 'rounded', label: 'Rounded' }, { value: 'circle', label: 'Circle' }]
const POSITIONS: readonly { value: PicturePosition; label: string }[] = [{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'top', label: 'Above' }, { value: 'bottom', label: 'Below' }]
const LABELS: readonly { value: LabelStyle; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'letter', label: 'Letter' }, { value: 'word', label: 'Word' }]
const CORNERS = [{ value: 'straight', label: 'Straight' }, { value: 'round', label: 'Round' }] as const
/** Roundness a box gets when you switch its corners from Straight to Round. */
const ROUND_CORNERS = 12
const LAYOUT_WORDS = `layout template design ${Object.values(TEMPLATE_META).map(meta => meta.label).join(' ')}`

/* Which layouts draw which picture (src/lib/render.ts). Only Photo Card moves pictures around. */
const showsPhoto = (template: TemplateId, d: SignatureData) => template === 'cesCard' || template === 'twoColumn' || ((template === 'cleanRows' || template === 'cardCentered') && !d.logoUrl)
const showsLogo = (template: TemplateId) => ['cesCard', 'cleanRows', 'cardCentered', 'darkCard'].includes(template)
const usesGap = (template: TemplateId) => template === 'cesCard' || template === 'cleanRows'

/** A web link needs a real address with a dot, like yoursite.com. Email and phone links pass as they are. */
function linkError(raw: string): string {
  if (!raw.trim()) return ''
  const link = normalizeUrl(raw)
  const looksRight = Boolean(link) && (!/^https?:/i.test(link) || new URL(link).hostname.includes('.'))
  return looksRight ? '' : 'This link does not look right.'
}
const emailError = (raw: string) => raw.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.trim()) ? 'This email does not look right.' : ''

/** Every section of the editor for the open signature, top to bottom. */
export default function EditSections() {
  const kit = useSecKit()
  const ui = useEditUi()
  const body: Record<SectionId, () => ReactNode> = {
    layout: () => <LayoutBody kit={kit} />,
    colors: () => <ColorsBody kit={kit} />,
    name: () => <NameBody kit={kit} />,
    title: () => <TitleBody kit={kit} />,
    contact: () => <ContactBody kit={kit} />,
    photo: () => <PhotoBody kit={kit} />,
    logo: () => <LogoBody kit={kit} />,
    socials: () => <SecSocials kit={kit} />,
    button: () => <ButtonBody kit={kit} />,
    badge: () => <BadgeBody kit={kit} />,
    banner: () => <BannerBody kit={kit} />,
    handwritten: () => <HandwrittenBody kit={kit} />,
    smallprint: () => <SmallPrintBody kit={kit} />,
    box: () => <BoxBody kit={kit} />,
  }
  // Find looks through every section, so nothing hides under "More" while finding.
  const finding = Boolean(useFilter())
  const section = (item: typeof SECTIONS[number]) => <Section key={item.id} id={item.id} title={item.title}
    open={ui.isOpen(item.id)} onToggle={open => ui.setOpen(item.id, open)}
    actions={kit.changed(item.id) ? <IconButton icon="rotateCcw" label={`Reset ${item.title}`} onClick={() => {
      kit.reset(item.id)
      // The button goes away once everything is back, so keyboard focus moves to the section title.
      document.querySelector<HTMLElement>(`#section-${item.id} .section-toggle`)?.focus()
    }} /> : null}>
    {body[item.id]()}
  </Section>
  const more = SECTIONS.filter(item => item.more)
  return <div className="sec-root">
    {SECTIONS.filter(item => !item.more).map(section)}
    {more.length && !finding ? <section className={ui.showMore ? 'section open sec-more' : 'section sec-more'} data-keep>
      <header className="section-head">
        <button type="button" className="section-toggle" aria-expanded={ui.showMore} onClick={() => ui.setShowMore(!ui.showMore)}>
          <Icon name="chevronDown" size={16} />
          <h3>More</h3>
        </button>
      </header>
    </section> : null}
    {finding || ui.showMore ? more.map(section) : null}
  </div>
}

function LayoutBody({ kit }: { kit: SecKit }) {
  const { icons, sizes, settings } = useSigfree()
  return <SecKeep words={LAYOUT_WORDS}>
    <TemplatePicker data={kit.data} style={kit.style} icons={icons} sizes={sizes} value={kit.style.template}
      onPick={template => kit.patchStyle(pickLayout(kit.style, template))} pictures={settings.layoutPictures} />
  </SecKeep>
}

function ColorsBody({ kit }: { kit: SecKit }) {
  const { style, st, range, accent, patchStyle } = kit
  const matched = [style.nameColor, style.linkColor, style.buttonColor].every(color => color.toLowerCase() === style.accent.toLowerCase())
  return <>
    <Select label="Font" {...st('font')} options={FONTS} keywords="typeface letters sans serif" />
    <ColorField label="Accent" {...accent} keywords="color main brand" />
    <div className="sec-colors sec-colors-4">
      <ColorField label="Text" {...st('textColor')} keywords="color words" />
      <ColorField label="Soft text" {...st('mutedColor')} keywords="color gray light second" />
      <ColorField label="Name color" {...st('nameColor')} keywords="color" />
      <ColorField label="Link color" {...st('linkColor')} keywords="color website" />
    </div>
    {matched ? null : <SecKeep words="match accent color name link button" className="sec-inline-action">
      <Button small kind="quiet" icon="palette" onClick={() => patchStyle({ nameColor: style.accent, linkColor: style.accent, buttonColor: style.accent })}>Match accent</Button>
    </SecKeep>}
    <div className="grid-2">
      <NumberField label="Text size" {...st('baseSize')} {...range('baseSize')} keywords="font big small" />
      <NumberField label="Line spacing" {...st('lineSpacing')} {...range('lineSpacing')} unit="%" keywords="text height lines" />
    </div>
  </>
}

function NameBody({ kit }: { kit: SecKit }) {
  const { st, flag, text, range } = kit
  return <>
    <TextField label="Sign-off line" {...text('signoff')} placeholder="Best," part="signoff" keywords="name closing thanks regards" maxLength={80} />
    <TextField label="Full name" {...text('name')} part="name" autoComplete="name" maxLength={120} />
    <TextField label="Pronouns" {...text('pronouns')} part="name" keywords="name" maxLength={40} />
    <NumberField label="Name size" {...st('nameSize')} {...range('nameSize')} keywords="text big small" />
    <Toggle label="Bold name" {...flag('nameBold')} keywords="name heavy thick" />
  </>
}

function TitleBody({ kit }: { kit: SecKit }) {
  const { st, text, range } = kit
  return <>
    <TextField label="Title" {...text('title')} part="title" keywords="job role position" maxLength={120} />
    <TextField label="Company" {...text('company')} part="title" keywords="business title" autoComplete="organization" maxLength={120} />
    <TextField label="Extra line" {...text('tagline')} part="title" keywords="title tagline slogan" maxLength={160} />
    <NumberField label="Title size" {...st('titleSize')} {...range('titleSize')} keywords="company text big small" />
    <Segmented label="Separator" {...st('separator')} options={SEPARATOR_OPTIONS} keywords="title company mark between dot bar slash dash space" />
  </>
}

function ContactBody({ kit }: { kit: SecKit }) {
  const { data, st, flag, text } = kit
  return <>
    <TextField label="Phone" {...text('phone')} type="tel" part="contact" keywords="number call contact" autoComplete="tel" maxLength={40} />
    <TextField label="Mobile" {...text('mobile')} type="tel" part="contact" keywords="cell phone number text contact" maxLength={40} />
    <TextField label="Email" {...text('email')} type="email" part="contact" error={emailError(data.email)} keywords="mail address contact" autoComplete="email" maxLength={200} />
    <TextField label="Website" {...text('website')} type="url" part="contact" error={linkError(data.website)} keywords="site web link contact" maxLength={200} />
    <TextField label="Address" {...text('address')} part="contact" keywords="street city location contact" autoComplete="street-address" maxLength={200} />
    <Segmented label="Labels" {...st('labelStyle')} options={LABELS} keywords="contact letter word none" />
    <SecOrder {...st('fieldOrder')} />
    <Toggle label="Divider line" {...flag('divider')} keywords="contact rule separator color" />
    <ColorField label="Divider color" {...st('dividerColor')} keywords="contact line rule border disclaimer" />
  </>
}

/** Moving a picture only works in Photo Card, so a move from another layout switches to it, and says so. */
function useCardMove(kit: SecKit) {
  const { notify, undo } = useSigfree()
  return (picture: string, patch: Partial<StyleOpts>, works = kit.style.template === 'cesCard') => {
    if (works || !picture) { kit.patchStyle(patch); return }
    kit.patchStyle({ ...patch, template: 'cesCard' })
    notify('Switched to Photo Card.', 'info', { label: 'Undo', run: undo })
  }
}

function PhotoBody({ kit }: { kit: SecKit }) {
  const { data, dd, st, range, patchData } = kit
  const cardMove = useCardMove(kit)
  const anyPicture = data.photoUrl || data.logoUrl
  return <>
    {data.photoUrl && !showsPhoto(kit.style.template, data) ? <SecLayoutNote kit={kit} what="photo" /> : null}
    <SecPicture label="Photo" value={data.photoUrl} onChange={photoUrl => patchData({ photoUrl })} fallback={dd.photoUrl}
      onReset={() => patchData({ photoUrl: dd.photoUrl })} part="photo" keywords="picture headshot face image upload" />
    <Segmented label="Shape" {...st('photoShape')} options={SHAPES} keywords="photo picture round circle square corners" />
    <NumberField label="Size" {...st('photoSize')} {...range('photoSize')} keywords="photo picture big small width" />
    <Segmented label="Position" {...st('photoPosition')} onChange={photoPosition => cardMove(data.photoUrl, { photoPosition })} options={POSITIONS} keywords="photo picture left right above below place" />
    <NumberField label="Space around pictures" {...st('pictureGap')} {...range('pictureGap')} onChange={pictureGap => cardMove(anyPicture, { pictureGap }, usesGap(kit.style.template))} keywords="photo logo picture gap spacing" />
  </>
}

function LogoBody({ kit }: { kit: SecKit }) {
  const { data, dd, st, range, patchData } = kit
  const cardMove = useCardMove(kit)
  return <>
    {data.logoUrl && !showsLogo(kit.style.template) ? <SecLayoutNote kit={kit} what="logo" /> : null}
    <SecPicture label="Logo" value={data.logoUrl} onChange={logoUrl => patchData({ logoUrl })} fallback={dd.logoUrl}
      onReset={() => patchData({ logoUrl: dd.logoUrl })} part="logo" keywords="picture brand company image upload" />
    <Segmented label="Shape" {...st('logoShape')} options={SHAPES} keywords="logo picture round circle square corners" />
    <NumberField label="Size" {...st('logoSize')} {...range('logoSize')} keywords="logo picture big small width" />
    <Segmented label="Position" {...st('logoPosition')} onChange={logoPosition => cardMove(data.logoUrl, { logoPosition })} options={POSITIONS} keywords="logo picture left right above below place" />
  </>
}

function ButtonBody({ kit }: { kit: SecKit }) {
  const { data, st, range, groupText } = kit
  const missing = data.cta.text.trim() && !data.cta.url.trim() ? 'Add a link to show the button.' : ''
  return <>
    <TextField label="Button text" {...groupText('cta', 'text')} placeholder="Book now" part="button" keywords="call to action words" maxLength={60} />
    <TextField label="Button link" {...groupText('cta', 'url')} type="url" placeholder="yoursite.com/book" part="button" error={missing || linkError(data.cta.url)} keywords="button address web" maxLength={500} />
    <div className="sec-colors">
      <ColorField label="Button color" {...st('buttonColor')} keywords="fill" />
      <ColorField label="Text color" {...st('buttonTextColor')} keywords="button words" />
    </div>
    <div className="grid-2">
      <NumberField label="Roundness" {...st('buttonRadius')} {...range('buttonRadius')} keywords="button corners round" />
      <NumberField label="Side padding" {...st('buttonPadX')} {...range('buttonPadX')} keywords="button space wide" />
      <NumberField label="Top and bottom padding" {...st('buttonPadY')} {...range('buttonPadY')} keywords="button space tall" />
      <NumberField label="Text size" {...st('buttonSize')} {...range('buttonSize')} keywords="button words big small" />
    </div>
  </>
}

function BadgeBody({ kit }: { kit: SecKit }) {
  const { data, dd, patchGroup, groupText } = kit
  return <>
    <Toggle label="Show badge" checked={data.badge.enabled} onChange={enabled => patchGroup('badge', { enabled })} part="badge" keywords="verified pill"
      changed={data.badge.enabled !== dd.badge.enabled} onReset={() => patchGroup('badge', { enabled: dd.badge.enabled })} />
    <TextField label="Badge text" {...groupText('badge', 'text')} part="badge" keywords="verified pill words" maxLength={40} />
  </>
}

function BannerBody({ kit }: { kit: SecKit }) {
  const { data, dd, st, range, patchGroup, groupText } = kit
  return <>
    <SecPicture label="Banner" wide shownWidth={kit.style.signatureWidth} value={data.banner.imageUrl} onChange={imageUrl => patchGroup('banner', { imageUrl })} fallback={dd.banner.imageUrl}
      onReset={() => patchGroup('banner', { imageUrl: dd.banner.imageUrl })} part="banner" keywords="picture wide image ad promo upload" />
    <TextField label="Banner link" {...groupText('banner', 'linkUrl')} type="url" placeholder="yoursite.com" error={linkError(data.banner.linkUrl)} keywords="banner address web" maxLength={500} />
    <NumberField label="Roundness" {...st('bannerRadius')} {...range('bannerRadius')} keywords="banner corners round" />
  </>
}

function HandwrittenBody({ kit }: { kit: SecKit }) {
  const { data, dd, patchData } = kit
  return <>
    {data.handwrittenUrl && kit.style.template === 'compactLine' ? <SecLayoutNote kit={kit} what="handwritten signature" /> : null}
    <SecPicture label="Handwritten signature" value={data.handwrittenUrl} onChange={handwrittenUrl => patchData({ handwrittenUrl })} fallback={dd.handwrittenUrl}
      onReset={() => patchData({ handwrittenUrl: dd.handwrittenUrl })} keywords="picture autograph signed image upload"
      hint="A see-through PNG or GIF works best." />
  </>
}

function SmallPrintBody({ kit }: { kit: SecKit }) {
  const { data, dd, text, patchData } = kit
  return <>
    <TextField label="Disclaimer" {...text('disclaimer')} multiline part="disclaimer" keywords="small print legal notice" maxLength={1000} />
    <Toggle label="Made with SigFree line" checked={data.watermark} onChange={watermark => patchData({ watermark })} keywords="small print watermark sent"
      changed={data.watermark !== dd.watermark} onReset={() => patchData({ watermark: dd.watermark })} />
  </>
}

function BoxBody({ kit }: { kit: SecKit }) {
  const { style, st, flag, range, patchStyle } = kit
  const dark = style.template === 'darkCard'
  const round = style.borderRadius > 0
  return <>
    {/* Dark Card keeps its dark color when the box color is cleared, so the choice says so. */}
    <ColorField label="Box color" {...st('bgColor')} allowNone noneLabel={dark ? 'Dark' : 'Clear'} part="box" keywords="background fill behind transparent clear dark mode" />
    {style.bgColor || dark
      ? <NumberField label="See-through" {...st('bgSeeThrough')} {...range('bgSeeThrough')} unit="%" keywords="box background transparent clear opacity fade" />
      : null}
    <Segmented label="Corners" value={round ? 'round' : 'straight'} options={CORNERS} keywords="box border round rounded straight square sharp"
      onChange={corners => patchStyle({ borderRadius: corners === 'round' ? ROUND_CORNERS : 0 })} />
    {round ? <NumberField label="Roundness" {...st('borderRadius')} {...range('borderRadius')} keywords="box border corners round" /> : null}
    <Toggle label="Border" {...flag('showBorder')} keywords="box outline frame color width" />
    {style.showBorder || style.template === 'cardCentered' ? <>
      <ColorField label="Border color" {...st('borderColor')} keywords="box outline frame" />
      <NumberField label="Border width" {...st('borderWidth')} {...range('borderWidth')} keywords="box outline thick" />
    </> : null}
    <div className="grid-2">
      <NumberField label="Signature width" {...st('signatureWidth')} {...range('signatureWidth')} keywords="box size wide" />
      <NumberField label="Inner space" {...st('padding')} {...range('padding')} keywords="box padding size" />
    </div>
  </>
}
