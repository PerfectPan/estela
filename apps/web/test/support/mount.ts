import type { JSX } from "solid-js";
import { render } from "solid-js/web";
import { afterEach } from "vite-plus/test";

export const byId = (r: ParentNode, id: string) => r.querySelector<HTMLElement>(`[data-testid="${id}"]`);

export function useMount() {
  let dispose: (() => void) | undefined;
  const unmount = () => {
    dispose?.();
    dispose = undefined;
    document.body.innerHTML = "";
  };
  afterEach(unmount);
  const mount = (view: () => JSX.Element, into?: HTMLElement | ShadowRoot): HTMLElement | ShadowRoot => {
    const host = into ?? document.body.appendChild(document.createElement("div"));
    dispose = render(view, host);
    return host;
  };
  return { mount, unmount };
}
