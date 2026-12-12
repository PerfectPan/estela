// @vitest-environment happy-dom
import { expect, it } from 'vite-plus/test'
import { defineEstelaWorkspace, ESTELA_WORKSPACE_TAG, EstelaWorkspaceElement } from '../src/embed/index.ts'
import { sample } from './support/ledger-trace.ts'

function mount(): ShadowRoot {
  const host = document.createElement(ESTELA_WORKSPACE_TAG)
  if (!(host instanceof EstelaWorkspaceElement)) {
    throw new Error('Workspace was not registered')
  }
  host.source = {
    open: async () => ({ traceId: 't', trace: sample(), summary: {}, bytes: 1 }),
    event: async () => {
      throw new Error('unexpected event read')
    },
  }
  document.body.append(host)
  return host.shadowRoot!
}

function key(target: Element, value: string, options: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', {
    key: value,
    bubbles: true,
    composed: true,
    cancelable: true,
    ...options,
  })
  target.dispatchEvent(event)
  return event.defaultPrevented
}

it('scopes shortcuts to one embed, excludes composition and keeps browser find available', async () => {
  defineEstelaWorkspace()
  const first = mount()
  const second = mount()
  try {
    await new Promise(resolve => setTimeout(resolve, 0))
    const ledger = first.querySelector<HTMLElement>('[role=listbox]')!
    ledger.focus()
    expect(key(ledger, '/', { ctrlKey: true })).toBe(false)
    expect(key(ledger, '/', { isComposing: true })).toBe(false)
    expect(key(ledger, 'f', { metaKey: true })).toBe(false)
    expect(key(ledger, 'f', { ctrlKey: true })).toBe(false)
    expect(first.querySelector('input')).toBeNull()
    expect(key(ledger, '/')).toBe(true)
    const input = first.querySelector('input')!
    expect(first.activeElement).toBe(input)
    expect(second.querySelector('input')).toBeNull()
    expect(key(input, '/')).toBe(false)
    input.value = 'first'
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }))
    expect(key(input, 'Enter', { isComposing: true })).toBe(false)
    expect(key(input, 'Escape', { isComposing: true })).toBe(false)
    expect(first.querySelector('[role=tabpanel]')).toBeNull()
    expect(key(input, 'Enter')).toBe(true)
    expect(first.querySelector('[role=tabpanel] mark')?.textContent).toBe('first')
    expect(key(input, 'Escape')).toBe(true)
    expect(first.activeElement).toBe(ledger)
    expect(second.querySelector('[role=tabpanel]')).toBeNull()
  } finally {
    first.host.remove()
    second.host.remove()
  }
})
