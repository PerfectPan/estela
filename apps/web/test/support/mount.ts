import type { JSX } from 'solid-js'
import { render } from 'solid-js/web'
import { afterEach } from 'vite-plus/test'

/** Registers a Solid test mount helper that disposes and clears `document.body` after each test. */
export function useMount(): {
  mount: (view: () => JSX.Element) => HTMLElement
  unmount: () => void
} {
  let dispose: (() => void) | undefined
  const unmount = () => {
    dispose?.()
    dispose = undefined
    document.body.innerHTML = ''
  }
  afterEach(unmount)
  return {
    mount(view) {
      const host = document.body.appendChild(document.createElement('div'))
      dispose = render(view, host)
      return host
    },
    unmount,
  }
}
