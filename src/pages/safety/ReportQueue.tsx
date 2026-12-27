import { useCallback, useEffect, useState } from "react"
import { api, ApiError, readStatus, type StaffReport } from "../../api/client"
import { Alert, ScreenTitle } from "../../components/account-ui"
import { hitLink } from "../../components/SearchHits"
import type { ApiSearchHit } from "../../api/types"

type QueueStatus = "OPEN" | "RESOLVED"
type ActionKind = "DISMISS" | "HIDE" | "SUSPEND_USER" | "RESTORE_USER"

const TARGET_LABELS: Record<string, string> = {
  LISTING: "Listing",
  USER: "Member",
  MESSAGE: "Message",
  COMMUNITY_POST: "Community post",
  REVIEW: "Review",
  MISSION: "Mission",
  MISSION_PARTICIPANT: "Mission sign-up",
  HOUSING: "Home",
  JOB: "Job",
  SERVICE: "Service",
  COMMUNITY_EVENT: "Event",
  LOST_FOUND: "Lost and found post",
  GIVEAWAY: "Giveaway",
}

const REASON_LABELS: Record<string, string> = {
  SPAM: "spam",
  SCAM: "a scam",
  HARASSMENT: "harassment",
  INAPPROPRIATE: "inappropriate content",
  OTHER: "something else",
}

const NOTICES: Record<ActionKind, string> = {
  DISMISS: "Report dismissed. Nothing was changed.",
  HIDE: "Content hidden.",
  SUSPEND_USER: "Account suspended.",
  RESTORE_USER: "Account restored.",
}

/** Where staff can open the reported thing, when it has a page of its own. */
function openTarget(report: StaffReport): { page: string; id?: string } | null {
  const preview = report.preview
  if (!preview?.kind) return null
  if (preview.kind === "profile") return { page: "profile", id: report.targetId }
  return hitLink({ kind: preview.kind as ApiSearchHit["kind"], id: report.targetId })
}

function reporterName(report: StaffReport) {
  return report.reporter?.profile?.displayName || report.reporter?.profile?.firstName || "A neighbor"
}

/**
 * Staff report queue on the existing moderation endpoints.
 *
 * A non-staff member who opens the URL sees the API's refusal and no
 * actions. Hide, suspend, and restore call the same action route and surface
 * its error when the server rejects them.
 */
export default function ReportQueue({ onNavigate }: { onNavigate?: (page: string, id?: string) => void }) {
  const [status, setStatus] = useState<QueueStatus>("OPEN")
  const [reports, setReports] = useState<StaffReport[] | null>(null)
  const [forbidden, setForbidden] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [note, setNote] = useState("")
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    setForbidden(false)
    try {
      if (status === "OPEN") {
        setReports(await api.moderation.reports("OPEN"))
      } else {
        const [resolved, dismissed] = await Promise.all([
          api.moderation.reports("RESOLVED"),
          api.moderation.reports("DISMISSED"),
        ])
        setReports(
          [...resolved, ...dismissed].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        )
      }
    } catch (cause) {
      setReports([])
      if (cause instanceof ApiError && cause.status === 403) {
        setForbidden(true)
        setError(readStatus(cause, "Moderator access is required"))
        return
      }
      setError(readStatus(cause, "The report queue could not be loaded."))
    }
  }, [status])

  useEffect(() => {
    void load()
  }, [load])

  async function act(id: string, kind: ActionKind) {
    setBusyId(id)
    setError(null)
    setNotice("")
    try {
      await api.moderation.act(id, { kind, ...(note.trim() ? { note: note.trim() } : {}) })
      setNotice(NOTICES[kind])
      await load()
    } catch (cause) {
      setError(readStatus(cause, "That action could not be applied."))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="mx-auto w-full max-w-4xl px-6 py-12 space-y-6">
      <ScreenTitle
        title="Report queue"
        subtitle="Read what was reported, then hide it, dismiss the report, or act on the account."
      />

      {!forbidden && (
        <nav aria-label="Report status" className="flex flex-wrap gap-2">
          {(
            [
              ["OPEN", "Open"],
              ["RESOLVED", "Resolved"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-current={status === value ? "page" : undefined}
              onClick={() => setStatus(value)}
              className={
                status === value
                  ? "rounded-full bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white"
                  : "rounded-full border border-[#D8DED8] bg-white px-4 py-2 text-sm text-[#1B2A4A] hover:bg-[#F4F6F2]"
              }
            >
              {label}
            </button>
          ))}
        </nav>
      )}

      {error && <Alert tone="error">{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}

      {forbidden ? null : reports === null ? (
        <p className="text-sm text-[#5C6E8A]">Loading the report queue…</p>
      ) : reports.length === 0 ? (
        <p className="text-sm text-[#5C6E8A]">
          {status === "OPEN" ? "No open reports." : "No closed reports."}
        </p>
      ) : (
        <div className="space-y-4">
          <label className="block text-sm text-[#1B2A4A]" htmlFor="report-action-note">
            Note for the next action (optional)
          </label>
          <textarea
            id="report-action-note"
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="w-full rounded-xl border border-[#D8DED8] px-3 py-2 text-sm"
          />
          <ul className="space-y-3">
            {reports.map((report) => (
              <li key={report.id} className="rounded-2xl border border-[#D8DED8] bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-[#1B2A4A]">
                    {TARGET_LABELS[report.targetType] ?? report.targetType} reported as{" "}
                    {REASON_LABELS[report.reason] ?? report.reason.toLowerCase()}
                  </p>
                  <p className="text-xs text-[#5C6E8A]">{new Date(report.createdAt).toLocaleString()}</p>
                </div>
                <ReportedThing report={report} onNavigate={onNavigate} />
                <p className="text-sm text-[#5C6E8A]">Reported by {reporterName(report)}</p>
                {report.details && <p className="text-sm text-[#1B2A4A]">{report.details}</p>}
                {onNavigate && report.status === "OPEN" && report.details?.startsWith("Disputed exchange ") && (
                  <button
                    type="button"
                    className="text-sm font-semibold text-[#2D6A4F] underline"
                    onClick={() => onNavigate("exchange-disputes")}
                  >
                    Decide this exchange
                  </button>
                )}
                {report.status !== "OPEN" && report.status !== "REVIEWING" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-[#5C6E8A]">
                      {report.status === "DISMISSED" ? "Dismissed" : "Action taken"}
                    </p>
                    {report.status === "RESOLVED" && (
                      <button
                        type="button"
                        className="rounded-lg border border-[#D8DED8] px-3 py-1.5 text-sm font-semibold text-[#1B2A4A] disabled:opacity-50"
                        disabled={busyId === report.id}
                        onClick={() => void act(report.id, "RESTORE_USER")}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="rounded-lg bg-[#2D6A4F] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                      disabled={busyId === report.id || report.targetType === "USER"}
                      onClick={() => void act(report.id, "HIDE")}
                    >
                      Hide
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-[#D8DED8] px-3 py-1.5 text-sm font-semibold text-[#1B2A4A] disabled:opacity-50"
                      disabled={busyId === report.id}
                      onClick={() => void act(report.id, "DISMISS")}
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-[#D8DED8] px-3 py-1.5 text-sm font-semibold text-[#1B2A4A] disabled:opacity-50"
                      disabled={busyId === report.id}
                      onClick={() => void act(report.id, "SUSPEND_USER")}
                    >
                      Suspend
                    </button>
                    <button
                      type="button"
                      className="rounded-lg border border-[#D8DED8] px-3 py-1.5 text-sm font-semibold text-[#1B2A4A] disabled:opacity-50"
                      disabled={busyId === report.id}
                      onClick={() => void act(report.id, "RESTORE_USER")}
                    >
                      Restore
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

/** The reported thing itself: what it says, whose it is, and a way to open it. */
function ReportedThing({
  report,
  onNavigate,
}: {
  report: StaffReport
  onNavigate?: (page: string, id?: string) => void
}) {
  const preview = report.preview
  if (!preview) {
    return (
      <p className="rounded-xl bg-[#F4F6F2] px-3 py-2 text-sm text-[#5C6E8A]">
        The reported content no longer exists.
      </p>
    )
  }
  const target = openTarget(report)
  return (
    <div className="rounded-xl bg-[#F4F6F2] px-3 py-2 space-y-1" aria-label="Reported content">
      {preview.title && <p className="text-sm font-semibold text-[#1B2A4A]">{preview.title}</p>}
      {preview.excerpt && <p className="text-sm text-[#1B2A4A] whitespace-pre-line">{preview.excerpt}</p>}
      <p className="text-xs text-[#5C6E8A]">
        {report.targetType === "USER" ? "Member" : "Posted by"} {preview.ownerName ?? "a neighbor"}
        {preview.hidden && (report.targetType === "USER" ? ` · ${preview.status?.toLowerCase() ?? "not active"}` : " · already taken down")}
      </p>
      {target && onNavigate && !preview.hidden && (
        <button
          type="button"
          className="text-sm font-semibold text-[#2D6A4F] underline"
          onClick={() => onNavigate(target.page, target.id)}
        >
          {report.targetType === "USER" ? "Open profile" : "Open it"}
        </button>
      )}
    </div>
  )
}
