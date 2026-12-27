// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MetaTagsForm } from '~/components/meta-tags-form'
import { saveShowMetaTags } from '~/functions/shows'

vi.mock('~/functions/shows', () => ({ saveShowMetaTags: vi.fn() }))

beforeEach(() => {
  vi.mocked(saveShowMetaTags).mockReset().mockResolvedValue(undefined)
})
afterEach(cleanup)

describe('MetaTagsForm', () => {
  it("saves the show's tags, trimmed and with lowercase names", async () => {
    const onSaved = vi.fn(async () => {})
    render(<MetaTagsForm showId="show-1" metaTags={[{ name: 'keywords', content: 'old' }]} onSaved={onSaved} />)

    const name = screen.getByLabelText('Name')
    const content = screen.getByLabelText('Content')
    await userEvent.clear(name)
    await userEvent.type(name, ' Keywords ')
    await userEvent.clear(content)
    await userEvent.type(content, ' house, techno ')
    await userEvent.click(screen.getByRole('button', { name: 'Save tags' }))

    await waitFor(() =>
      expect(saveShowMetaTags).toHaveBeenCalledWith({
        data: { id: 'show-1', metaTags: [{ name: 'keywords', content: 'house, techno' }] },
      }),
    )
    expect(onSaved).toHaveBeenCalled()
    expect(await screen.findByText(/Saved\./)).toBeTruthy()
  })

  it('adds and removes rows, and refuses tags the site already sets', async () => {
    render(<MetaTagsForm showId="show-1" metaTags={[]} onSaved={vi.fn(async () => {})} />)
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    await userEvent.type(screen.getByLabelText('Name'), 'robots')
    await userEvent.type(screen.getByLabelText('Content'), 'index, follow')
    await userEvent.click(screen.getByRole('button', { name: 'Save tags' }))

    expect((await screen.findByText('The site already sets that tag')).textContent).toBeTruthy()
    expect(saveShowMetaTags).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Remove robots' }))
    expect(screen.queryByLabelText('Name')).toBeNull()
    expect(screen.getByText('No extra tags yet.')).toBeTruthy()
  })
})
