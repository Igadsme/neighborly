import ResendVerification from "./ResendVerification"

/**
 * Shown on every screen until the address is confirmed, because the API
 * refuses posts, offers, and messages before that. Without it, the first a new
 * member would hear of the rule is a refused form.
 */
export default function ConfirmEmailNotice({ email }: { email: string }) {
  return (
    <section aria-label="Confirm your email" className="mx-auto max-w-4xl px-4 pt-4 md:px-6">
      <div className="flex flex-col gap-3 rounded-xl border border-[#F3D9A4] bg-[#FEF8EA] px-4 py-3 text-sm text-[#5B3F0A] sm:flex-row sm:items-center sm:justify-between">
        <p>
          <strong className="font-semibold">Confirm your email to post, make offers, or send messages.</strong>{" "}
          We sent a link to <span className="break-all">{email}</span>. You can browse and save drafts meanwhile.
        </p>
        <div className="flex-shrink-0">
          <ResendVerification className="min-h-11 rounded-xl bg-[#1B4332] px-4 text-sm font-semibold text-white disabled:opacity-60" />
        </div>
      </div>
    </section>
  )
}
