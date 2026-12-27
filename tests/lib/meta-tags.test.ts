import { describe, expect, it } from 'vitest'
import { MAX_META_TAGS, metaTagEntries, metaTagsSchema } from '~/lib/meta-tags'

describe('metaTagsSchema', () => {
  it('accepts name/content tags, trimming content and lowercasing names', () => {
    expect(
      metaTagsSchema.parse([
        { name: ' Keywords ', content: ' house, techno ' },
        { name: 'Google-Site-Verification', content: 'token' },
      ]),
    ).toEqual([
      { name: 'keywords', content: 'house, techno' },
      { name: 'google-site-verification', content: 'token' },
    ])
  })

  it('accepts an empty list', () => {
    expect(metaTagsSchema.parse([])).toEqual([])
  })

  it('accepts the largest allowed list', () => {
    const tags = Array.from({ length: MAX_META_TAGS }, (_, i) => ({ name: `tag${i}`, content: 'value' }))
    expect(metaTagsSchema.parse(tags)).toHaveLength(MAX_META_TAGS)
  })

  it.each([
    ['an empty name', { name: '', content: 'value' }],
    ['an empty content', { name: 'keywords', content: '   ' }],
    ['a name not starting with a letter', { name: '1keywords', content: 'value' }],
    ['a name with spaces', { name: 'my keywords', content: 'value' }],
    ['a name over 100 characters', { name: 'a'.repeat(101), content: 'value' }],
    ['content over 1000 characters', { name: 'keywords', content: 'a'.repeat(1001) }],
    ['the generated description tag', { name: 'description', content: 'mine' }],
    ['the generated robots tag', { name: 'robots', content: 'index' }],
    ['a generated twitter tag', { name: 'twitter:card', content: 'summary' }],
    ['a reserved name in capitals', { name: 'ROBOTS', content: 'index' }],
  ])('refuses %s', (_what, tag) => {
    expect(metaTagsSchema.safeParse([tag]).success).toBe(false)
  })

  it('refuses the same tag name twice', () => {
    const result = metaTagsSchema.safeParse([
      { name: 'keywords', content: 'house' },
      { name: 'keywords', content: 'techno' },
    ])
    expect(result.success).toBe(false)
  })

  it('refuses more than the maximum number of tags', () => {
    const tags = Array.from({ length: MAX_META_TAGS + 1 }, (_, i) => ({ name: `tag${i}`, content: 'value' }))
    expect(metaTagsSchema.safeParse(tags).success).toBe(false)
  })
})

describe('metaTagEntries', () => {
  it('turns stored tags into head entries', () => {
    expect(metaTagEntries([{ name: 'keywords', content: 'house' }, { name: 'author', content: 'Ada' }])).toEqual([
      { name: 'keywords', content: 'house' },
      { name: 'author', content: 'Ada' },
    ])
  })

  it('leaves out tags the site generates itself', () => {
    expect(
      metaTagEntries([
        { name: 'robots', content: 'index' },
        { name: 'ROBOTS', content: 'index' },
        { name: 'description', content: 'mine' },
        { name: 'twitter:image:alt', content: 'mine' },
        { name: 'keywords', content: 'house' },
      ]),
    ).toEqual([{ name: 'keywords', content: 'house' }])
  })

  it('handles missing tags', () => {
    expect(metaTagEntries(undefined)).toEqual([])
    expect(metaTagEntries(null)).toEqual([])
  })
})
