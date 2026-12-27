import PostFields, { fieldProblem, filledIn, type PostValues } from "../../components/post-fields"
import {
  HOUSING_EXTRAS,
  housingExtras,
  JOB_EXTRAS,
  jobExtras,
  SERVICE_EXTRAS,
  serviceExtras,
} from "../../components/PostEditor"
import { useEffect, useState } from "react"
import { api, readStatus } from "../../api/client"
import type { HousingCreateInput, JobCreateInput } from "../../api/types"
import {
  Alert,
  Field,
  inputClass,
  primaryButton,
  ScreenTitle,
  secondaryButton,
} from "../../components/account-ui"
import PhotoPicker, { uploadEach } from "../../components/PhotoPicker"
import NeighborhoodSelect, { useNeighborhoodChoice } from "../../components/NeighborhoodSelect"
import { HOME_CITY, HOME_STATE } from "../../lib/neighborhoods"
import { SERVICE_CATEGORIES } from "../../lib/verticals"

/**
 * Which backend contract a category belongs to.
 *
 * A specialized category must not be submitted to the generic marketplace
 * endpoint: that would create a `Listing` row where the vertical screens
 * expect a `HousingListing`, and the listing would appear in the wrong
 * discovery experience. Selecting one of these routes the form to the
 * matching API instead.
 */
export type Domain = "marketplace" | "housing" | "jobs" | "services"

export const DOMAIN_OPTIONS: Array<{ id: Domain; label: string; description: string }> = [
  // An item for sale has one screen of its own, so this choice opens it.
  { id: "marketplace", label: "Item for sale", description: "Sell or give away something you no longer need." },
  { id: "housing", label: "Housing", description: "Rent out or sell a home." },
  { id: "jobs", label: "Jobs", description: "Post a role for local candidates." },
  { id: "services", label: "Services", description: "Offer a local service." },
]

interface CategoryOption {
  id: string
  name: string
  slug: string
}

interface CreateListingFlowProps {
  categories: CategoryOption[]
  /**
   * Each domain has its own screen, so the caller needs to know which one.
   * `note` says what did not finish, such as a photo that did not upload.
   */
  onDone: (created: { id: string; title: string }, domain: Domain, note?: string) => void
  onNavigate: (page: string, id?: string) => void
  /** Preserved when the user navigates back from another step. */
  initialCategoryId?: string
  /** Opens on one of the domains, as linked from "Post a listing". */
  initialDomain?: string | null
}

const JOB_TYPES = ["Full-time", "Part-time", "Freelance", "Internship"] as const
const JOB_LEVELS = ["Entry", "Mid", "Senior", "Executive"]
const WORKPLACES = ["On-site", "Hybrid", "Remote"] as const

/**
 * One entry point that routes to the right contract per category, so a
 * specialized listing can never be created through the generic path.
 */
export default function CreateListingFlow({ onDone, onNavigate, initialDomain }: CreateListingFlowProps) {
  // Nothing is chosen until the person picks. An item for sale is never
  // posted here: it has the one item screen, so there are not two.
  const [domain, setDomain] = useState<Exclude<Domain, "marketplace"> | null>(
    initialDomain === "housing" || initialDomain === "jobs" || initialDomain === "services" ? initialDomain : null,
  )
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [price, setPrice] = useState("")
  const [neighborhood, setNeighborhood] = useNeighborhoodChoice()
  const [housingType, setHousingType] = useState<HousingCreateInput["type"]>("Apartment")
  const [beds, setBeds] = useState("1")
  const [baths, setBaths] = useState("1")
  const [homeFor, setHomeFor] = useState<"rent" | "sale">("rent")
  const [jobType, setJobType] = useState<JobCreateInput["type"]>("Full-time")
  const [jobLevel, setJobLevel] = useState("Entry")
  const [workplace, setWorkplace] = useState<JobCreateInput["remote"]>("On-site")
  const [salary, setSalary] = useState("")
  const [company, setCompany] = useState("")
  const [businessName, setBusinessName] = useState("")
  const [serviceCategory, setServiceCategory] = useState<string>(SERVICE_CATEGORIES[0])
  const [availability, setAvailability] = useState("Weekdays")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [extras, setExtras] = useState<PostValues>({ sqft: "0" })
  const [photos, setPhotos] = useState<File[]>([])

  useEffect(() => {
    if (initialDomain === "marketplace") onNavigate("create")
  }, [initialDomain, onNavigate])

  function pickDomain(next: Domain) {
    if (next === "marketplace") {
      onNavigate("create")
      return
    }
    setDomain(next)
    setPhotos([])
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError(null)
    if (title.trim().length < 3) {
      setError("Title must be at least 3 characters.")
      return
    }
    if (description.trim().length < 10) {
      setError("Description must be at least 10 characters.")
      return
    }
    const parsedPrice = price.trim() === "" ? undefined : Number(price)
    if (parsedPrice !== undefined && (!Number.isFinite(parsedPrice) || parsedPrice < 0)) {
      setError("Price must be a positive number.")
      return
    }
    if (domain === "housing" && !neighborhood) {
      setError("Choose the neighborhood the home is in.")
      return
    }
    // The API needs an amount for these two, and a blank must not become $0.
    if ((domain === "housing" || domain === "services") && parsedPrice === undefined) {
      setError(domain === "housing" ? "Add a price." : "Add a starting price.")
      return
    }
    if (domain === "jobs" && !salary.trim()) {
      setError("Say what the job pays.")
      return
    }
    const extraProblem = domain === "housing" ? fieldProblem(HOUSING_EXTRAS, extras) : ""
    if (extraProblem) {
      setError(extraProblem)
      return
    }
    setSubmitting(true)
    try {
      if (domain === "housing") {
        const created = await api.housing.create({
          title: title.trim(),
          description: description.trim(),
          type: housingType,
          listingType: homeFor,
          ...(homeFor === "rent" ? { priceUnit: "/mo" } : {}),
          priceCents: Math.round((parsedPrice ?? 0) * 100),
          beds: Number(beds) || 0,
          baths: Number(baths) || 0,
          neighborhood,
          city: HOME_CITY,
          state: HOME_STATE,
          ...filledIn(housingExtras(extras)),
        })
        const note = await uploadEach(photos, file => api.housing.addPhoto(created.id, file))
        onDone({ id: created.id, title: title.trim() }, domain, note ?? undefined)
        return
      }
      if (domain === "jobs") {
        if (!company.trim()) {
          setError("Job listings need a company name.")
          return
        }
        const created = await api.jobs.create({
          title: title.trim(),
          company: company.trim(),
          description: description.trim(),
          type: jobType,
          level: jobLevel,
          salary: salary.trim(),
          location: neighborhood ? `${neighborhood}, ${HOME_CITY}` : HOME_CITY,
          remote: workplace,
          ...filledIn(jobExtras(extras)),
        })
        onDone({ id: created.id, title: title.trim() }, domain)
        return
      }
      if (domain === "services") {
        if (!businessName.trim()) {
          setError("Service listings need a business name.")
          return
        }
        const created = await api.services.create({
          title: title.trim(),
          businessName: businessName.trim(),
          description: description.trim(),
          category: serviceCategory,
          startingPriceCents: Math.round((parsedPrice ?? 0) * 100),
          location: neighborhood ? `${neighborhood}, ${HOME_CITY}` : HOME_CITY,
          availability: availability.trim(),
          ...filledIn(serviceExtras(extras)),
        })
        const note = await uploadEach(photos, file => api.services.setPhoto(created.id, file))
        onDone({ id: created.id, title: title.trim() }, domain, note ?? undefined)
        return
      }

    } catch (cause) {
      setError(readStatus(cause, "That listing could not be created."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="mx-auto w-full max-w-2xl px-6 py-12 space-y-6">
      <ScreenTitle title="Create a listing" subtitle="Pick a category and the right form appears." />

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium text-[#1B2A4A]">What are you posting?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {DOMAIN_OPTIONS.map(option => (
            <button
              key={option.id}
              type="button"
              onClick={() => pickDomain(option.id)}
              aria-pressed={domain === option.id}
              className={
                domain === option.id
                  ? "rounded-xl border-2 border-[#2D6A4F] bg-[#EEF6F1] px-4 py-3 text-left"
                  : "rounded-xl border border-[#D8DED8] bg-white px-4 py-3 text-left hover:bg-[#F4F6F2]"
              }
            >
              <span className="block text-sm font-semibold text-[#1B2A4A]">{option.label}</span>
              <span className="block text-xs text-[#5A6B85]">{option.description}</span>
            </button>
          ))}
        </div>
      </fieldset>

      {domain && (
        <form onSubmit={submit} className="space-y-5" noValidate>
          {domain === "housing" && (
            <>
              <Field id="housingType" label="Property type">
                <select
                  id="housingType"
                  value={housingType}
                  onChange={event => setHousingType(event.target.value as HousingCreateInput['type'])}
                  className={inputClass(null)}
                >
                  {["Apartment", "House", "Condo", "Room", "Studio", "Sublet"].map(value => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="homeFor" label="For rent or sale">
                <select
                  id="homeFor"
                  value={homeFor}
                  onChange={event => setHomeFor(event.target.value as "rent" | "sale")}
                  className={inputClass(null)}
                >
                  <option value="rent">For rent</option>
                  <option value="sale">For sale</option>
                </select>
              </Field>
              <Field id="beds" label="Bedrooms">
                <input
                  id="beds"
                  type="number"
                  min={0}
                  max={30}
                  value={beds}
                  onChange={event => setBeds(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
              <Field id="baths" label="Bathrooms">
                <input
                  id="baths"
                  type="number"
                  min={0}
                  max={30}
                  value={baths}
                  onChange={event => setBaths(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
            </>
          )}

          {domain === "jobs" && (
            <>
              <Field id="company" label="Company">
                <input
                  id="company"
                  value={company}
                  onChange={event => setCompany(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
              <Field id="jobType" label="Job type">
                <select
                  id="jobType"
                  value={jobType}
                  onChange={event => setJobType(event.target.value as JobCreateInput["type"])}
                  className={inputClass(null)}
                >
                  {JOB_TYPES.map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </Field>
              <Field id="jobLevel" label="Experience level">
                <select
                  id="jobLevel"
                  value={jobLevel}
                  onChange={event => setJobLevel(event.target.value)}
                  className={inputClass(null)}
                >
                  {JOB_LEVELS.map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </Field>
              <Field id="workplace" label="Workplace">
                <select
                  id="workplace"
                  value={workplace}
                  onChange={event => setWorkplace(event.target.value as JobCreateInput["remote"])}
                  className={inputClass(null)}
                >
                  {WORKPLACES.map(value => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </Field>
              <Field id="salary" label="Pay" hint="For example $18/hr or $55,000 a year.">
                <input
                  id="salary"
                  value={salary}
                  maxLength={40}
                  onChange={event => setSalary(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
            </>
          )}

          {domain === "services" && (
            <>
              <Field id="businessName" label="Business name">
                <input
                  id="businessName"
                  value={businessName}
                  onChange={event => setBusinessName(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
              <Field id="serviceCategory" label="Service category">
                <select
                  id="serviceCategory"
                  value={serviceCategory}
                  onChange={event => setServiceCategory(event.target.value)}
                  className={inputClass(null)}
                >
                  {SERVICE_CATEGORIES.map(value => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="availability" label="Availability">
                <input
                  id="availability"
                  value={availability}
                  onChange={event => setAvailability(event.target.value)}
                  className={inputClass(null)}
                />
              </Field>
            </>
          )}

          <Field
            id="neighborhood"
            label="Neighborhood"
            hint={domain === "housing" ? "Required for housing." : "Shown on your post. Never your address."}
          >
            <NeighborhoodSelect
              id="neighborhood"
              value={neighborhood}
              onChange={setNeighborhood}
              className={inputClass(null)}
            />
          </Field>

          <Field id="title" label="Title" error={error && title.trim().length < 3 ? error : null}>
            <input
              id="title"
              value={title}
              onChange={event => setTitle(event.target.value)}
              aria-invalid={title.trim().length > 0 && title.trim().length < 3}
              className={inputClass(null)}
            />
          </Field>
          <Field id="description" label="Description">
            <textarea
              id="description"
              rows={5}
              value={description}
              onChange={event => setDescription(event.target.value)}
              aria-invalid={description.trim().length > 0 && description.trim().length < 10}
              className={inputClass(null)}
            />
          </Field>
          {domain !== "jobs" && (
            <Field
              id="price"
              label={
                domain === "services" ? "Starting price" : domain === "housing" && homeFor === "rent" ? "Monthly rent" : "Price"
              }
            >
              <input
                id="price"
                inputMode="decimal"
                value={price}
                onChange={event => setPrice(event.target.value)}
                className={inputClass(null)}
              />
            </Field>
          )}

          <fieldset className="space-y-5 rounded-2xl border border-[#E8E6DF] p-4">
            <legend className="px-1 text-sm font-semibold text-[#1B2A4A]">More details (optional)</legend>
            <PostFields
              idPrefix="extra"
              fields={domain === "housing" ? HOUSING_EXTRAS : domain === "jobs" ? JOB_EXTRAS : SERVICE_EXTRAS}
              values={extras}
              onChange={(name, value) => setExtras(current => ({ ...current, [name]: value }))}
            />
          </fieldset>

          {domain !== "jobs" && (
            <PhotoPicker
              label={domain === "housing" ? "Photos of the home (optional)" : "A photo of your work (optional)"}
              hint="JPEG, PNG or WebP, up to 5 MB each. They upload once the post is saved."
              max={domain === "housing" ? 8 : 1}
              files={photos}
              onChange={setPhotos}
            />
          )}

          {error && title.trim().length >= 3 && <Alert tone="error">{error}</Alert>}

          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="submit" className={primaryButton()} disabled={submitting}>
              {submitting ? "Posting…" : `Post ${domain}`}
            </button>
            <button type="button" className={secondaryButton()} onClick={() => onNavigate("home")}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}