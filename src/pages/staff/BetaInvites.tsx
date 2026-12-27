import { useCallback, useEffect, useState } from "react"
import { api, readStatus, type BetaInvite } from "../../api/client"
import { Alert, Field, formatDate, inputClass, primaryButton, ScreenTitle, secondaryButton } from "../../components/account-ui"

const STATUS_LABEL: Record<BetaInvite["status"], string> = {
  ACTIVE: "Active",
  USED_UP: "Used up",
  EXPIRED: "Expired",
  REVOKED: "Revoked",
}

/**
 * Milestone 19: staff make private beta invite codes and pass them on
 * themselves. Neighborly sends no invitations. A code is shown once, when it
 * is made, because only a digest of it is stored.
 */
export default function BetaInvites() {
  const [rows, setRows] = useState<BetaInvite[] | null>(null)
  const [mode, setMode] = useState<"open" | "invite" | null>(null)
  const [error, setError] = useState("")
  const [label, setLabel] = useState("")
  const [maxUses, setMaxUses] = useState("1")
  const [expiresInDays, setExpiresInDays] = useState("14")
  const [fieldError, setFieldError] = useState("")
  const [created, setCreated] = useState<{ label: string; code: string } | null>(null)
  const [busy, setBusy] = useState("")

  const load = useCallback(async () => {
    try {
      const result = await api.invites.list()
      setRows(result.invites)
      setMode(result.signupMode)
    } catch (cause) {
      setError(readStatus(cause, "Invites could not be loaded."))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function create(event: React.FormEvent) {
    event.preventDefault()
    const uses = Number(maxUses)
    const days = expiresInDays.trim() ? Number(expiresInDays) : undefined
    const problem = !label.trim()
      ? "Say who this invite is for, so you can tell invites apart later."
      : !Number.isInteger(uses) || uses < 1 || uses > 100
        ? "Uses must be a whole number from 1 to 100."
        : days !== undefined && (!Number.isInteger(days) || days < 1 || days > 90)
          ? "Days must be a whole number from 1 to 90, or empty for no end date."
          : ""
    setFieldError(problem)
    if (problem) return
    setBusy("create")
    setError("")
    try {
      const invite = await api.invites.create({ label: label.trim(), maxUses: uses, expiresInDays: days })
      setCreated({ label: invite.label, code: invite.code })
      setLabel("")
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That invite could not be made."))
    } finally {
      setBusy("")
    }
  }

  async function revoke(invite: BetaInvite) {
    setBusy(invite.id)
    setError("")
    try {
      await api.invites.revoke(invite.id)
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That invite could not be revoked."))
    } finally {
      setBusy("")
    }
  }

  return (
    <section className="mx-auto w-full max-w-4xl space-y-6 px-6 py-12 pb-28">
      <ScreenTitle
        title="Beta invites"
        subtitle="Make a code for a person or a small group, and send it to them yourself."
      />
      {mode === "open" && (
        <Alert tone="info">Sign-up is open right now, so nobody needs a code. Codes start to matter once sign-up is set to invite-only.</Alert>
      )}
      {error && <Alert tone="error">{error}</Alert>}

      <form onSubmit={create} noValidate className="space-y-4 rounded-2xl border border-[#E8E6DF] bg-white p-5">
        <h2 className="text-lg font-semibold text-[#1B2A4A]">New invite</h2>
        <Field id="invite-label" label="Who it is for" error={fieldError} hint="Only staff see this.">
          <input
            id="invite-label"
            value={label}
            maxLength={120}
            onChange={(event) => setLabel(event.target.value)}
            aria-invalid={Boolean(fieldError)}
            aria-describedby={fieldError ? "invite-label-error" : "invite-label-hint"}
            className={inputClass(fieldError)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="invite-uses" label="How many people can use it">
            <input
              id="invite-uses"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)}
              className={inputClass()}
            />
          </Field>
          <Field id="invite-days" label="Days until it stops working" hint="Leave empty for no end date.">
            <input
              id="invite-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={90}
              value={expiresInDays}
              onChange={(event) => setExpiresInDays(event.target.value)}
              aria-describedby="invite-days-hint"
              className={inputClass()}
            />
          </Field>
        </div>
        <button type="submit" className={primaryButton()} disabled={busy === "create"}>
          {busy === "create" ? "Making the code…" : "Make invite code"}
        </button>
      </form>

      {created && (
        <div role="status" className="space-y-2 rounded-2xl border border-[#B9D8C7] bg-[#EEF6F1] p-5 text-[#1E4A36]">
          <p className="text-sm">
            Code for {created.label}. Copy it now: it is not shown again.
          </p>
          <p className="font-mono text-xl font-semibold tracking-wider" aria-label={`Invite code ${created.code.split("").join(" ")}`}>
            {created.code}
          </p>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-semibold text-[#1B2A4A]">Invites</h2>
        {!error && rows === null && <Alert tone="info">Loading invites…</Alert>}
        {rows?.length === 0 && <Alert tone="info">No invites yet.</Alert>}
        <ul className="space-y-3">
          {rows?.map((invite) => (
            <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E8E6DF] bg-white p-4">
              <div>
                <p className="font-semibold text-[#1B2A4A]">{invite.label}</p>
                <p className="text-sm text-[#5A6B85]">
                  {STATUS_LABEL[invite.status]} · used {invite.uses} of {invite.maxUses} ·{" "}
                  {invite.expiresAt ? `ends ${formatDate(invite.expiresAt)}` : "no end date"}
                  {invite.createdBy?.name ? ` · made by ${invite.createdBy.name}` : ""}
                </p>
              </div>
              {invite.status === "ACTIVE" && (
                <div className="w-full sm:w-40">
                  <button
                    type="button"
                    className={secondaryButton()}
                    onClick={() => void revoke(invite)}
                    disabled={busy === invite.id}
                    aria-label={`Revoke the invite for ${invite.label}`}
                  >
                    {busy === invite.id ? "Revoking…" : "Revoke"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
