import { useEffect, useState } from "react"
import { Button, ProgressBar, Badge } from "../components/ui"
import ImageManager from "../components/listing/ImageManager"
import NeighborhoodSelect, { useNeighborhoodChoice } from "../components/NeighborhoodSelect"
import { HOME_CITY } from "../lib/neighborhoods"
import { CONDITIONS, conditionLabel } from "../lib/view"
import { api, readError } from "../api/client"
import { mediaUrl } from '../api/base-url'
import type { ListingInput, StoredImage } from "../api/types"

type Page = "home" | "listing" | "create-marketplace" | "community"

interface CreateListingProps {
  onNavigate: (p: Page, id?: string) => void
}

const listingTypes = [
  {
    id: "item",
    emoji: "📦",
    label: "Item for Sale",
    desc: "Sell a physical item locally",
  },
  {
    id: "housing",
    emoji: "🏠",
    label: "Housing",
    desc: "Rent, sublet, or sell a property",
  },
  {
    id: "job",
    emoji: "💼",
    label: "Job or Gig",
    desc: "Post a local job or freelance gig",
  },
  {
    id: "service",
    emoji: "🔧",
    label: "Service",
    desc: "Offer a local service to neighbors",
  },
  {
    id: "free",
    emoji: "🎁",
    label: "Free Item",
    desc: "Give something away for free",
  },
  {
    id: "event",
    emoji: "🎭",
    label: "Event",
    desc: "Share a local event or happening",
  },
  {
    id: "vehicle",
    emoji: "🚗",
    label: "Vehicle",
    desc: "Cars, motorcycles, boats, and parts",
  },
  {
    id: "lost-found",
    emoji: "🔍",
    label: "Lost & Found",
    desc: "Help reunite lost items or pets",
  },
]

/**
 * Homes, jobs, services and community posts are not listings. They are stored
 * separately and shown on their own screens, so choosing one opens its form.
 */
const elsewhere: Record<string, { page: Page; id?: string }> = {
  housing: { page: "create-marketplace", id: "housing" },
  job: { page: "create-marketplace", id: "jobs" },
  service: { page: "create-marketplace", id: "services" },
  event: { page: "community", id: "tab=events&new=event" },
  "lost-found": { page: "community", id: "tab=lost_found&new=lost_found" },
}

const steps = ["Type", "Details", "Photos", "Preview", "Publish"]
const LAST_STEP = steps.length - 1

interface CategoryOption {
  id: string
  name: string
}

export default function CreateListing({ onNavigate }: CreateListingProps) {
  const [step, setStep] = useState(0)
  const [listingType, setListingType] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [price, setPrice] = useState("")
  const [free, setFree] = useState(false)
  const [condition, setCondition] = useState<string>("good")
  const [neighborhood, setNeighborhood] = useNeighborhoodChoice()
  const [pickup, setPickup] = useState(true)
  const [delivery, setDelivery] = useState(false)
  const [shipping, setShipping] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [publishedId, setPublishedId] = useState<string | null>(null)
  const [categories, setCategories] = useState<CategoryOption[]>([])
  const [categoryId, setCategoryId] = useState("")
  const [draftId, setDraftId] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<StoredImage[]>([])
  const [publishError, setPublishError] = useState("")
  const [categoryLoading, setCategoryLoading] = useState(true)

  useEffect(() => {
    api.categories
      .list()
      .then((items) => {
        // Categories with their own form are left out here.
        const options = items.filter((item) => !["Housing", "Jobs", "Services"].includes(item.name))
        if (options.length === 0) {
          setPublishError("No categories are available yet.")
          return
        }
        setCategories(options)
        setCategoryId((current) => current || options[0].id)
      })
      .catch(() =>
        setPublishError(
          "Categories are unavailable. Please retry before publishing.",
        ),
      )
      .finally(() => setCategoryLoading(false))
  }, [])

  const chooseType = (id: string) => {
    setListingType(id)
    setFree(id === "free")
    const vehicles = categories.find((item) => item.name === "Vehicles")
    if (id === "vehicle" && vehicles) setCategoryId(vehicles.id)
  }

  const goNext = () => {
    const other = step === 0 && listingType ? elsewhere[listingType] : undefined
    if (other) {
      onNavigate(other.page, other.id)
      return
    }
    // Checked here so nobody reaches "Publish" with something missing.
    if (step === 1 && !listingBody()) return
    setPublishError("")
    setStep(step + 1)
  }

  const listingBody = (): ListingInput | null => {
    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    if (!categoryId) {
      setPublishError(
        categoryLoading
          ? "Categories are still loading. Please retry."
          : "Choose a valid category before publishing.",
      )
      return null
    }
    if (trimmedTitle.length < 3 || trimmedTitle.length > 140) {
      setPublishError("Add a title of 3 to 140 characters.")
      return null
    }
    if (trimmedDescription.length < 10) {
      setPublishError("Add a description of at least 10 characters.")
      return null
    }
    let priceCents: number | undefined
    if (free) {
      priceCents = 0
    } else if (price.trim() !== "") {
      const amount = Number(price)
      if (!Number.isFinite(amount) || amount < 0) {
        setPublishError("Enter a price using numbers only.")
        return null
      }
      priceCents = Math.round(amount * 100)
    }
    return {
      categoryId,
      title: trimmedTitle,
      description: trimmedDescription,
      condition,
      ...(neighborhood ? { neighborhood, city: HOME_CITY } : {}),
      pickupAvailable: pickup,
      deliveryAvailable: delivery,
      shippingAvailable: shipping,
      ...(priceCents !== undefined ? { priceCents } : {}),
    }
  }

  const handlePublish = async () => {
    if (publishing || savingDraft) return
    const body = listingBody()
    if (!body) return
    setPublishing(true)
    setPublishError("")
    try {
      if (draftId) {
        await api.listings.update(draftId, body)
        await api.listings.publish(draftId)
        setPublishedId(draftId)
      } else {
        const created = await api.listings.create(body)
        setPublishedId(created.id)
      }
    } catch (cause) {
      setPublishError(
        readError(cause, "Unable to publish this listing. Please try again."),
      )
    } finally {
      setPublishing(false)
    }
  }

  const handleSaveDraft = async () => {
    if (publishing || savingDraft) return
    const body = listingBody()
    if (!body) return
    setSavingDraft(true)
    setPublishError("")
    try {
      if (draftId) await api.listings.update(draftId, body)
      else await api.listings.saveDraft(body)
      onNavigate("home")
    } catch (cause) {
      setPublishError(
        readError(cause, "Unable to save this draft. Please try again."),
      )
    } finally {
      setSavingDraft(false)
    }
  }

  async function createPhotoDraft() {
    const body = listingBody()
    if (!body) {
      throw new Error("Photos wait until a draft exists. Add a title, description, and category first.")
    }
    if (draftId) return api.listings.update(draftId, body)
    return api.listings.saveDraft(body)
  }

  const amount = Number(price)
  const previewPrice =
    free || (price.trim() !== "" && amount === 0)
      ? "Free"
      : price.trim() === ""
        ? "Ask for price"
        : `$${amount.toLocaleString()}`

  return (
    <div className="min-h-screen bg-[#FAFAF7] pb-24 md:pb-0">
      <div className="max-w-3xl mx-auto px-4 md:px-6 py-8">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h1 className="font-display text-2xl font-semibold text-[#1B2A4A]">
              Post a listing
            </h1>
            {step > 0 && (
              <button
                onClick={() => {
                  void handleSaveDraft()
                }}
                disabled={publishing || savingDraft || categoryLoading}
                className="text-sm text-[#5C6E8A] hover:text-[#1B2A4A] transition-colors disabled:opacity-60"
              >
                {savingDraft ? "Saving..." : "Save draft"}
              </button>
            )}
          </div>
          <ProgressBar steps={steps.length} current={step} />
          <div className="flex justify-between mt-2">
            {steps.map((s, i) => (
              <span
                key={s}
                className={`text-xs font-medium transition-colors ${
                  i === step
                    ? "text-[#2D6A4F]"
                    : i < step
                      ? "text-[#74C69D]"
                      : "text-[#5C6E8A]"
                }`}
              >
                {s}
              </span>
            ))}
          </div>
          {publishError && step !== LAST_STEP && (
            <div
              className="mt-4 rounded-xl border border-[#E8694A]/30 bg-[#FFF5F2] px-4 py-3 text-sm text-[#A63D27]"
              role="alert"
            >
              {publishError}
            </div>
          )}
        </div>

        {/* Step 0: Listing type */}
        {step === 0 && (
          <div className="animate-fade-in">
            <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">
              What are you listing?
            </h2>
            <p className="text-[#5C6E8A] mb-6">
              Choose the type that best fits what you&apos;re offering.
            </p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {listingTypes.map((type) => (
                <button
                  key={type.id}
                  type="button"
                  aria-pressed={listingType === type.id}
                  onClick={() => chooseType(type.id)}
                  className={`p-4 rounded-2xl border-2 text-left transition-all ${
                    listingType === type.id
                      ? "border-[#2D6A4F] bg-[#F0FBF3]"
                      : "border-[#E8E6DF] bg-white hover:border-[#2D6A4F]/30"
                  }`}
                >
                  <span className="text-3xl mb-3 block">{type.emoji}</span>
                  <p
                    className={`font-semibold text-sm ${
                      listingType === type.id
                        ? "text-[#2D6A4F]"
                        : "text-[#1B2A4A]"
                    }`}
                  >
                    {type.label}
                  </p>
                  <p className="text-xs text-[#5C6E8A] mt-0.5 leading-tight">
                    {type.desc}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Step 2: Photos */}
        {step === 2 && (
          <div className="animate-fade-in">
            <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">
              Add photos
            </h2>
            <p className="text-[#5C6E8A] mb-6">
              Photos are optional. The first JPEG, PNG or WebP saves a draft and uploads to it.
            </p>
            <ImageManager
              listingId={draftId}
              createDraft={createPhotoDraft}
              initialImages={uploaded}
              onListingCreated={(row) => setDraftId(row.id)}
              onImages={setUploaded}
            />
          </div>
        )}

        {/* Step 1: Details */}
        {step === 1 && (
          <div className="animate-fade-in space-y-5">
            <div>
              <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">
                Listing details
              </h2>
              <p className="text-[#5C6E8A] mb-6">
                Be specific and honest about the condition and any defects.
              </p>
            </div>

            {/* Title */}
            <div>
              <label htmlFor="listing-title" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                Title
              </label>
              <input
                id="listing-title"
                type="text"
                maxLength={140}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value)
                  setPublishError("")
                }}
                placeholder="e.g. West Elm Mid-Century Sofa, Excellent Condition"
                className="w-full h-12 px-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
              />
              <p className="text-xs text-[#5C6E8A] mt-1 text-right">
                {title.length}/140 characters
              </p>
            </div>

            {/* Description */}
            <div>
              <label htmlFor="listing-description" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                Description
              </label>
              <textarea
                id="listing-description"
                value={description}
                onChange={(e) => {
                  setDescription(e.target.value)
                  setPublishError("")
                }}
                rows={4}
                placeholder="Describe the item — condition, dimensions, brand, reason for selling, and any defects."
                className="w-full p-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] resize-none focus:outline-none focus:border-[#2D6A4F] transition-all"
              />
            </div>

            {/* Category + Condition */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="listing-category" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                  Category
                </label>
                <select
                  id="listing-category"
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="w-full h-11 px-3 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="listing-condition" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                  Condition
                </label>
                <select
                  id="listing-condition"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  className="w-full h-11 px-3 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
                >
                  {CONDITIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Neighborhood */}
            <div>
              <label htmlFor="listing-neighborhood" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                Neighborhood
              </label>
              <NeighborhoodSelect
                id="listing-neighborhood"
                value={neighborhood}
                onChange={setNeighborhood}
                className="w-full h-11 px-3 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F]"
              />
              <p className="text-xs text-[#5C6E8A] mt-1.5">
                Buyers see this name, never your address.
              </p>
            </div>

            {/* Price */}
            <div>
              <label htmlFor="listing-price" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                Price
              </label>
              <div className="flex gap-3">
                <div className="relative flex-1">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5C6E8A]">
                    $
                  </span>
                  <input
                    id="listing-price"
                    type="number"
                    min={0}
                    disabled={free}
                    value={free ? "0" : price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="Leave blank to be asked"
                    className="w-full h-11 pl-8 pr-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
                  />
                </div>
                <label className="flex items-center gap-2 px-4 h-11 bg-white border border-[#E8E6DF] rounded-xl cursor-pointer hover:border-[#2D6A4F]/30 transition-colors">
                  <input
                    type="checkbox"
                    checked={free}
                    onChange={(e) => setFree(e.target.checked)}
                    className="accent-[#2D6A4F]"
                  />
                  <span className="text-sm text-[#1B2A4A]">Free item</span>
                </label>
              </div>
            </div>

            {/* Pickup/Delivery */}
            <div>
              <label className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-3">
                Exchange options
              </label>
              <div className="grid grid-cols-3 gap-3">
                {[
                  {
                    key: "pickup",
                    label: "Pickup",
                    icon: "📍",
                    state: pickup,
                    set: setPickup,
                  },
                  {
                    key: "delivery",
                    label: "Delivery",
                    icon: "🚚",
                    state: delivery,
                    set: setDelivery,
                  },
                ].map(({ key, label, icon, state, set }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={state}
                    onClick={() => set(!state)}
                    className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                      state
                        ? "border-[#2D6A4F] bg-[#F0FBF3]"
                        : "border-[#E8E6DF] bg-white"
                    }`}
                  >
                    <span className="text-2xl">{icon}</span>
                    <span
                      className={`text-xs font-semibold ${
                        state ? "text-[#2D6A4F]" : "text-[#5C6E8A]"
                      }`}
                    >
                      {label}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={shipping}
                  onClick={() => setShipping((current) => !current)}
                  className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                    shipping ? "border-[#2D6A4F] bg-[#F0FBF3]" : "border-[#E8E6DF] bg-white"
                  }`}
                >
                  <span className="text-2xl">📬</span>
                  <span className={`text-xs font-semibold ${shipping ? "text-[#2D6A4F]" : "text-[#5C6E8A]"}`}>
                    Shipping
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Preview */}
        {step === 3 && (
          <div className="animate-fade-in">
            <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">
              Preview your listing
            </h2>
            <p className="text-[#5C6E8A] mb-6">
              Check the details. You can go back and change anything.
            </p>

            <div className="bg-white rounded-3xl border border-[#E8E6DF] shadow-md overflow-hidden">
              {/* Image */}
              <div className="h-64 bg-[#F5F4EF] overflow-hidden">
                {uploaded[0]?.url ? (
                  <img src={mediaUrl(uploaded[0].url)} alt={title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-sm text-[#5C6E8A]">
                    No photo yet
                  </div>
                )}
              </div>
              <div className="p-5">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <h3 className="font-display text-xl font-semibold text-[#1B2A4A] leading-tight">
                    {title}
                  </h3>
                  <span className="text-2xl font-bold text-[#1B2A4A] flex-shrink-0">
                    {previewPrice}
                  </span>
                </div>
                <div className="flex items-center gap-2 mb-3">
                  <Badge variant="navy">{conditionLabel(condition)}</Badge>
                  {pickup && <Badge variant="green">Pickup</Badge>}
                  {delivery && <Badge variant="blue">Delivery</Badge>}
                  {shipping && <Badge variant="blue">Shipping</Badge>}
                </div>
                <p className="text-sm text-[#5C6E8A] mb-4 line-clamp-3">
                  {description}
                </p>
                <div className="flex items-center gap-2 pt-4 border-t border-[#F5F4EF]">
                  <div className="w-8 h-8 rounded-full bg-[#D8F3DC] flex items-center justify-center text-sm font-bold text-[#2D6A4F]">
                    Y
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-[#1B2A4A]">You</p>
                    {neighborhood && <p className="text-xs text-[#5C6E8A]">{neighborhood}</p>}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Step 4: Publish */}
        {step === LAST_STEP && (
          <div className="animate-fade-in">
            <h2 className="font-display text-xl font-semibold text-[#1B2A4A] mb-2">
              Ready to go live?
            </h2>
            <p className="text-[#5C6E8A] mb-8">
              Choose when to publish your listing.
            </p>
            {publishError && (
              <div
                className="mb-4 rounded-xl border border-[#E8694A]/30 bg-[#FFF5F2] px-4 py-3 text-sm text-[#A63D27]"
                role="alert"
              >
                {publishError}
              </div>
            )}

            {publishedId ? (
              <div className="text-center py-12">
                <div className="w-20 h-20 rounded-full bg-[#D8F3DC] flex items-center justify-center text-4xl mx-auto mb-5">
                  🎉
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#1B2A4A] mb-2">
                  Listing published!
                </h3>
                <p className="text-[#5C6E8A] mb-2">
                  Your listing is live. Anyone browsing Neighborly can see it.
                </p>
                <p className="text-sm text-[#5C6E8A] mb-8">
                  Neighbors can write to you about it in Messages.
                </p>
                <div className="flex justify-center gap-3">
                  <Button
                    variant="primary"
                    onClick={() => onNavigate("listing", publishedId)}
                  >
                    View listing →
                  </Button>
                  <Button variant="outline" onClick={() => onNavigate("home")}>
                    Go to feed
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid gap-3">
                  {[
                    {
                      label: "Publish now",
                      desc: "Neighbors can see it and message you right away",
                      icon: "⚡",
                      action: handlePublish,
                      primary: true,
                    },
                    {
                      label: "Save as draft",
                      desc: "Save your work and publish when you're ready",
                      icon: "📝",
                      action: () => {
                        void handleSaveDraft()
                      },
                      primary: false,
                    },
                  ].map(({ label, desc, icon, action, primary }) => (
                    <button
                      key={label}
                      onClick={action}
                      disabled={publishing || savingDraft || categoryLoading}
                      className={`w-full flex items-center gap-4 p-5 rounded-2xl border-2 text-left transition-all ${
                        primary
                          ? "border-[#2D6A4F] bg-[#F0FBF3] hover:bg-[#D8F3DC]"
                          : "border-[#E8E6DF] bg-white hover:border-[#2D6A4F]/30"
                      }`}
                    >
                      <span className="text-3xl">
                        {publishing && primary
                          ? "⏳"
                          : savingDraft && !primary
                            ? "⏳"
                            : icon}
                      </span>
                      <div>
                        <p
                          className={`font-semibold ${
                            primary ? "text-[#2D6A4F]" : "text-[#1B2A4A]"
                          }`}
                        >
                          {publishing && primary
                            ? "Publishing..."
                            : savingDraft && !primary
                              ? "Saving..."
                              : label}
                        </p>
                        <p className="text-xs text-[#5C6E8A] mt-0.5">{desc}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        {!publishedId && (
          <div className="flex items-center justify-between mt-10">
            {step > 0 ? (
              <Button
                variant="ghost"
                size="md"
                onClick={() => setStep(step - 1)}
              >
                ← Back
              </Button>
            ) : (
              <button
                onClick={() => onNavigate("home")}
                className="text-sm text-[#5C6E8A] hover:text-[#1B2A4A]"
              >
                Cancel
              </button>
            )}
            {step < LAST_STEP && (
              <Button
                variant="primary"
                size="md"
                onClick={goNext}
                disabled={step === 0 && !listingType}
              >
                {step === LAST_STEP - 1 ? "Continue to publish →" : "Continue →"}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
