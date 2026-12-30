import { useId } from 'react'
import type { ReactNode } from 'react'

export const BUTTON =
  'inline-flex h-[38px] items-center justify-center gap-2 rounded border border-edge px-3 font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:border-line disabled:bg-soft disabled:text-mute'
export const PLAIN_BUTTON = `${BUTTON} bg-white enabled:hover:bg-soft`
export const MAIN_BUTTON = `${BUTTON} enabled:border-ink enabled:bg-ink enabled:text-white enabled:hover:bg-ink-soft`
export const LINK_BUTTON =
  'min-h-[34px] text-[15px] text-mute underline underline-offset-[3px] hover:text-ink'

/** One group of settings: title, what it does, and an optional way back to the preset. */
export function SettingsGroup({
  title,
  lead,
  action,
  children,
}: {
  title: string
  lead?: string
  action?: ReactNode
  children: ReactNode
}) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <div className="flex min-h-[34px] items-center justify-between gap-3">
        <h2 id={id} className="text-[21px] leading-tight font-semibold">
          {title}
        </h2>
        {action}
      </div>
      {lead !== undefined && <p className="mt-0.5 mb-1.5 text-[15px] text-mute">{lead}</p>}
      {children}
    </section>
  )
}

export function Switch({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const hintId = useId()
  return (
    <div>
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3.5 font-medium">
        {label}
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          aria-describedby={hint === undefined ? undefined : hintId}
          onChange={(event) => onChange(event.target.checked)}
          className="switch"
        />
      </label>
      {hint !== undefined && (
        <p id={hintId} className="mb-1.5 text-[15px] leading-5 text-mute">
          {hint}
        </p>
      )}
    </div>
  )
}

/** Settings that most people can leave alone, folded away. */
export function MoreSettings({
  title = 'Advanced',
  children,
}: {
  title?: string
  children: ReactNode
}) {
  return (
    <details className="group mt-4 border-t border-line">
      <summary className="flex min-h-[46px] list-none items-center justify-between font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <span
          aria-hidden="true"
          className="mr-1 h-2 w-2 rotate-45 border-r-2 border-b-2 border-ink group-open:rotate-[225deg]"
        />
      </summary>
      {children}
    </details>
  )
}

export function Divided({ children }: { children: ReactNode }) {
  return <div className="mt-3.5 border-t border-line pt-2">{children}</div>
}
