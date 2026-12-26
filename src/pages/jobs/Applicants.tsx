import { useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { ApiEmployerJob } from "../../api/types"
import { Alert, ScreenTitle, secondaryButton } from "../../components/account-ui"
import { personName, relativeTime } from "../../lib/view"

/** Everyone who applied to the member's own job posts. */
export default function Applicants({ onNavigate }: { onNavigate: (page: string, id?: string) => void }) {
  const [jobs, setJobs] = useState<ApiEmployerJob[] | null>(null)
  const [error, setError] = useState("")
  const [writingTo, setWritingTo] = useState("")

  useEffect(() => {
    let active = true
    api.jobs
      .mine()
      .then(rows => {
        if (active) setJobs(rows)
      })
      .catch((cause: unknown) => {
        if (active) setError(readStatus(cause, "Your job posts could not be loaded."))
      })
    return () => {
      active = false
    }
  }, [])

  async function message(applicationId: string, applicantId: string, title: string) {
    setWritingTo(applicationId)
    setError("")
    try {
      const result = await api.conversations.create({
        participantId: applicantId,
        body: `Hi, thanks for applying to "${title}".`,
      })
      onNavigate("messages", result.conversation.id)
    } catch (cause) {
      setError(readStatus(cause, "That conversation could not be started."))
      setWritingTo("")
    }
  }

  return (
    <section className="mx-auto w-full max-w-3xl space-y-6 px-6 py-12 pb-28">
      <ScreenTitle title="Applicants" subtitle="Neighbors who applied to the jobs you posted." />
      {error && <Alert tone="error">{error}</Alert>}
      {!error && jobs === null && <Alert tone="info">Loading applicants…</Alert>}
      {jobs?.length === 0 && <Alert tone="info">You have not posted a job yet.</Alert>}
      {jobs?.map(job => (
        <section key={job.id} aria-label={job.title} className="space-y-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1B2A4A]">{job.title}</h2>
            <p className="text-sm text-[#5A6B85]">
              {job.company} · {job.applications.length}{" "}
              {job.applications.length === 1 ? "applicant" : "applicants"}
            </p>
          </div>
          <ul className="space-y-3">
            {job.applications.map(application => (
              <li key={application.id} className="rounded-2xl border border-[#E8E6DF] bg-white p-4">
                <p className="text-sm font-semibold text-[#1B2A4A]">{personName(application.applicant)}</p>
                <p className="text-xs text-[#5C6E8A]">
                  {application.applicant.profile?.neighborhood
                    ? `${application.applicant.profile.neighborhood} · `
                    : ""}
                  Applied {relativeTime(application.createdAt)}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm text-[#1B2A4A]">
                  {application.message || "No message was sent with this application."}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="min-h-9 rounded-xl bg-[#2D6A4F] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B4332] disabled:opacity-50"
                    disabled={writingTo !== ""}
                    onClick={() => void message(application.id, application.applicant.id, job.title)}
                  >
                    Message
                  </button>
                  <button
                    type="button"
                    className="min-h-9 rounded-xl border border-[#D8DED8] bg-white px-4 py-2 text-sm font-semibold text-[#1B2A4A] hover:bg-[#F4F6F2]"
                    onClick={() => onNavigate("passport", application.applicant.id)}
                  >
                    View passport
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <button type="button" className={secondaryButton()} onClick={() => onNavigate("jobs")}>
        Back to jobs
      </button>
    </section>
  )
}
