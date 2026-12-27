import { useState, type FormEvent } from 'react'
import { Icons } from '~/components/icons'
import { Button } from '~/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '~/components/ui/card'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '~/components/ui/field'
import { Input } from '~/components/ui/input'
import { saveShowMetaTags } from '~/functions/shows'
import { MAX_META_TAGS, metaTagsSchema, type MetaTag } from '~/lib/meta-tags'

// Extra <meta name="..." content="..."> tags for the show's public pages,
// edited on the Distribution tab. The site's own title, description, Open
// Graph and structured-data tags are always generated; these are added on top.
export function MetaTagsForm({
  showId,
  metaTags,
  onSaved,
}: {
  showId: string
  metaTags: MetaTag[]
  onSaved: () => Promise<void>
}) {
  const [rows, setRows] = useState<MetaTag[]>(() => metaTags.map((tag) => ({ ...tag })))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string>()
  const [saved, setSaved] = useState(false)

  function change(index: number, field: keyof MetaTag, value: string) {
    setSaved(false)
    setRows((current) => current.map((row, i) => (i === index ? { ...row, [field]: value } : row)))
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = metaTagsSchema.safeParse(rows)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message)
      return
    }
    setError(undefined)
    setPending(true)
    try {
      await saveShowMetaTags({ data: { id: showId, metaTags: parsed.data } })
      await onSaved()
      setSaved(true)
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Search engine tags</CardTitle>
        <CardDescription>
          Extra meta tags for your show's public pages, to help search engines and link indexers. The site already adds
          the page title, description, Open Graph and structured data.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit}>
          <FieldGroup>
            {rows.length === 0 && <FieldDescription>No extra tags yet.</FieldDescription>}
            {rows.map((row, index) => (
              <div key={index} className="flex items-start gap-2">
                <Field>
                  <FieldLabel htmlFor={`meta-tag-name-${index}`}>Name</FieldLabel>
                  <Input
                    id={`meta-tag-name-${index}`}
                    value={row.name}
                    onChange={(event) => change(index, 'name', event.target.value)}
                    placeholder="keywords"
                    maxLength={100}
                  />
                </Field>
                <Field className="flex-1">
                  <FieldLabel htmlFor={`meta-tag-content-${index}`}>Content</FieldLabel>
                  <Input
                    id={`meta-tag-content-${index}`}
                    value={row.content}
                    onChange={(event) => change(index, 'content', event.target.value)}
                    placeholder="live music, house, techno"
                    maxLength={1000}
                  />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${row.name || 'tag'}`}
                  className="mt-6"
                  onClick={() => {
                    setSaved(false)
                    setRows((current) => current.filter((_, i) => i !== index))
                  }}
                >
                  <Icons.delete />
                </Button>
              </div>
            ))}
            {rows.length < MAX_META_TAGS && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSaved(false)
                    setRows((current) => [...current, { name: '', content: '' }])
                  }}
                >
                  <Icons.add />
                  Add tag
                </Button>
              </div>
            )}
            {error && <FieldError>{error}</FieldError>}
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={pending}>
                Save tags
              </Button>
              {saved && (
                <span className="text-sm text-muted-foreground">Saved. Search engines see the change the next time they visit.</span>
              )}
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  )
}
