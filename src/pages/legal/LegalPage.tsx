import type { LegalDocument } from "../../content/legal"

/**
 * Shows the draft terms or privacy policy under a banner that says plainly it
 * is a draft, not reviewed and not in effect. Nothing links here until the
 * reviewed text replaces the draft; see docs/legal/REVIEW_NOTES.md.
 */
export default function LegalPage({ document }: { document: LegalDocument }) {
  return (
    <article className="mx-auto w-full max-w-3xl px-6 py-12 pb-28 text-[#1B2A4A]">
      <div role="note" className="mb-8 rounded-xl border border-[#E8C46A] bg-[#FFF8E6] px-4 py-3 text-sm text-[#6B4E00]">
        <strong className="font-semibold">Draft for legal review.</strong> This text has not been reviewed by a lawyer
        and is not in effect. Nobody has agreed to it. Words in square brackets are still to be filled in.
      </div>
      <h1 className="font-display text-3xl font-semibold">{document.title}</h1>
      <p className="mt-2 text-sm text-[#5C6E8A]">Draft of {document.draftDate}</p>
      <div className="mt-8 space-y-8">
        {document.sections.map((section) => (
          <section key={section.heading} aria-labelledby={headingId(section.heading)}>
            <h2 id={headingId(section.heading)} className="text-lg font-semibold">
              {section.heading}
            </h2>
            {section.paragraphs?.map((paragraph) => (
              <p key={paragraph} className="mt-3 leading-relaxed text-[#33415C]">
                {paragraph}
              </p>
            ))}
            {section.bullets && (
              <ul className="mt-3 list-disc space-y-2 pl-6 leading-relaxed text-[#33415C]">
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </article>
  )
}

function headingId(heading: string) {
  return `legal-${heading.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`
}
