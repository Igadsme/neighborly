import { useCallback, useEffect, useState } from "react"
import { api, readError } from "../../api/client"
import type { NotificationPreferences } from "../../api/types"
import { NOTIFICATION_CHOICES } from "../../lib/notification-choices"
import { Alert, ScreenTitle, primaryButton, secondaryButton } from "../../components/account-ui"

interface NotificationPreferencesScreenProps {
  onNavigate: (page: string, id?: string) => void
}

export default function NotificationPreferencesScreen({
  onNavigate
}: NotificationPreferencesScreenProps) {
  const [preferences, setPreferences] = useState<NotificationPreferences | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      setPreferences(await api.notifications.preferences())
      setError(null)
    } catch (cause) {
      setError(readError(cause, "Preferences could not be loaded."))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function save() {
    if (!preferences) return
    setSaving(true)
    setError(null)
    setNotice("")
    try {
      // Persisted immediately, so the change applies to the next event
      // rather than only to what is rendered here.
      const updated = await api.notifications.updatePreferences(
        Object.fromEntries(NOTIFICATION_CHOICES.map(({ key }) => [key, preferences[key]])),
      )
      setPreferences(updated)
      setNotice("Preferences saved.")
    } catch (cause) {
      setError(readError(cause, "Preferences could not be saved."))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="mx-auto w-full max-w-2xl px-6 py-12 space-y-6">
      <ScreenTitle
        title="Notification preferences"
        subtitle="Choose what you hear about. Changes apply to the next event."
      />

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      {!preferences && !error && <Alert tone="info">Loading preferences…</Alert>}

      {preferences && (
        <form
          className="space-y-6"
          onSubmit={event => {
            event.preventDefault()
            void save()
          }}
          noValidate
        >
          <fieldset className="rounded-2xl border border-[#E8E6DF] bg-white p-5">
            <legend className="px-1 text-sm font-semibold text-[#1B2A4A]">Notify me about</legend>
            <div className="space-y-4">
              {NOTIFICATION_CHOICES.map(({ key, label, hint }) => (
                <div key={key} className="flex items-start gap-3">
                  <input
                    id={`notify-${key}`}
                    type="checkbox"
                    aria-describedby={`notify-${key}-hint`}
                    className="mt-0.5 h-5 w-5 accent-[#2D6A4F]"
                    checked={preferences[key]}
                    onChange={event => {
                      const checked = event.target.checked
                      setPreferences(current => (current ? { ...current, [key]: checked } : current))
                    }}
                  />
                  <div>
                    <label htmlFor={`notify-${key}`} className="text-sm text-[#1B2A4A]">
                      {label}
                    </label>
                    <p id={`notify-${key}-hint`} className="text-xs text-[#5C6E8A]">{hint}</p>
                  </div>
                </div>
              ))}
            </div>
          </fieldset>

          <div className="flex gap-2">
            <button type="submit" className={primaryButton()} disabled={saving}>
              {saving ? "Saving…" : "Save preferences"}
            </button>
            <button type="button" className={secondaryButton()} onClick={() => onNavigate("notifications")}>
              Back
            </button>
          </div>
        </form>
      )}
    </section>
  )
}