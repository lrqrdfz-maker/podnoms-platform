import { z } from 'zod'

// A meta tag a show's owner adds to its public pages:
// <meta name="keywords" content="live music, house, techno">.
export type MetaTag = { name: string; content: string }

// Names the site generates for public pages itself. A show can't replace them,
// in particular robots, which keeps private shows out of search indexes.
export const reservedMetaTagNames: ReadonlySet<string> = new Set([
  'description',
  'robots',
  'twitter:card',
  'twitter:image:alt',
])

export const MAX_META_TAGS = 10

export const metaTagNameField = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Give the tag a name')
  .max(100, 'Keep the name under 100 characters')
  .regex(/^[a-z][a-z0-9:_.-]*$/, 'Use letters, numbers, colons, dots, dashes and underscores')
  .refine((name) => !reservedMetaTagNames.has(name), 'The site already sets that tag')

export const metaTagContentField = z
  .string()
  .trim()
  .min(1, 'Give the tag some content')
  .max(1000, 'Keep the content under 1000 characters')

export const metaTagSchema = z.object({
  name: metaTagNameField,
  content: metaTagContentField,
})

// The show's own tags: a bounded list, each name used once.
export const metaTagsSchema = z
  .array(metaTagSchema)
  .max(MAX_META_TAGS, `Keep it to ${MAX_META_TAGS} tags`)
  .refine((tags) => new Set(tags.map((tag) => tag.name)).size === tags.length, 'Each tag can only be set once')

// The tags to render in a page's head, leaving out names the site generates
// itself even if a stored row predates the validation above.
export function metaTagEntries(tags: readonly MetaTag[] | null | undefined) {
  return (tags ?? [])
    .filter((tag) => !reservedMetaTagNames.has(tag.name.toLowerCase()))
    .map((tag) => ({ name: tag.name, content: tag.content }))
}
