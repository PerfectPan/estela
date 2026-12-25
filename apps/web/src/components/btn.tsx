import type { JSX } from "solid-js";

/** A `<button type="button">`: no button in the app submits a form. */
export function Btn(props: JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...props} type="button" />;
}
