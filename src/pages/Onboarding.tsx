import { useEffect, useState } from "react"
import { Button, ProgressBar, Toggle, Icon } from "../components/ui"
import { emailProblem, passwordProblem } from "../components/account-ui"
import { api, ApiError, type SignupConfig } from "../api/client"
import { ALL_NOTIFICATIONS_ON, NOTIFICATION_CHOICES } from "../lib/notification-choices"
import { HOME_CITY, HOME_STATE, NEIGHBORHOODS } from "../lib/neighborhoods"

interface OnboardingProps {
  onComplete: (page?: string) => void
}

/** Ids are matched by the home page, which puts these shortcuts first. */
const interests = [
  { id: "buy-sell", emoji: "🛒", label: "Buy & Sell" },
  { id: "housing", emoji: "🏠", label: "Housing" },
  { id: "jobs", emoji: "💼", label: "Jobs" },
  { id: "services", emoji: "🔧", label: "Local Services" },
  { id: "free", emoji: "🎁", label: "Free Items" },
  { id: "events", emoji: "🎭", label: "Events" },
  { id: "community", emoji: "🌳", label: "Community" },
  { id: "vehicles", emoji: "🚗", label: "Vehicles" },
]

const nextSteps = [
  { page: "request-create", emoji: "🙋", label: "Ask for something", tile: "bg-[#F0FBF3]", text: "text-[#2D6A4F]" },
  { page: "create", emoji: "📦", label: "Post a listing", tile: "bg-[#FFF5F2]", text: "text-[#9C3A1B]" },
  { page: "explore", emoji: "🔍", label: "Browse listings", tile: "bg-[#F0F7FF]", text: "text-[#1B4C72]" },
]

/** Anything the server did not clearly say means open sign-up with nothing to accept. */
function readSignupConfig(config: Partial<SignupConfig> | null | undefined): SignupConfig {
  return {
    signupMode: config?.signupMode === "invite" ? "invite" : "open",
    termsVersion: typeof config?.termsVersion === "string" && config.termsVersion ? config.termsVersion : null,
  }
}

export default function Onboarding({ onComplete }: OnboardingProps) {
  const [step, setStep] = useState(0)
  const [emailOpen, setEmailOpen] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [fullName, setFullName] = useState("")
  const [neighborhood, setNeighborhood] = useState("")
  const [selectedInterests, setSelectedInterests] = useState<string[]>([])
  const [notifications, setNotifications] = useState(ALL_NOTIFICATIONS_ON)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [inviteCode, setInviteCode] = useState("")
  const [acceptTerms, setAcceptTerms] = useState(false)
  // Sign-up stays open, with nothing to agree to, until the server says
  // otherwise: a beta can require an invite code, and once the terms and
  // privacy policy are final the server names the version to accept.
  const [signup, setSignup] = useState<SignupConfig>({ signupMode: "open", termsVersion: null })

  useEffect(() => {
    let live = true
    api.auth
      .signupConfig()
      .then((config) => {
        if (live) setSignup(readSignupConfig(config))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const steps = ["Account", "Neighborhood", "Interests", "Notifications", "Done!"]

  const toggleInterest = (id: string) => {
    setSelectedInterests((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    )
  }

  const next = async () => {
    setError("")
    if (step === 0) {
      if (!emailOpen) {
        setEmailOpen(true)
        return
      }
      const [firstName, ...lastNameParts] = fullName.trim().split(/\s+/)
      const problem =
        emailProblem(email) ??
        passwordProblem(password) ??
        (!firstName || lastNameParts.length === 0 ? "Enter your first and last name." : null) ??
        (signup.signupMode === "invite" && !inviteCode.trim() ? "Enter the invite code you were given." : null) ??
        (signup.termsVersion && !acceptTerms ? "Please agree to the terms and privacy policy to continue." : null)
      if (problem) {
        setError(problem)
        return
      }
      setSaving(true)
      try {
        await api.auth.register({
          email: email.trim(),
          password,
          firstName,
          lastName: lastNameParts.join(" "),
          ...(signup.signupMode === "invite" ? { inviteCode: inviteCode.trim() } : {}),
          ...(signup.termsVersion ? { acceptTerms, termsVersion: signup.termsVersion } : {}),
        })
        setStep(1)
      } catch (cause) {
        // The rules may have changed since this page loaded, for example a
        // beta that started requiring codes. Show what the server now wants.
        if (cause instanceof ApiError && (cause.status === 403 || cause.status === 400)) {
          void api.auth
            .signupConfig()
            .then((config) => setSignup(readSignupConfig(config)))
            .catch(() => undefined)
        }
        setError(
          cause instanceof ApiError
            ? cause.message
            : "Unable to create your account. Please try again.",
        )
      } finally {
        setSaving(false)
      }
      return
    }
    if (step === 3) {
      setSaving(true)
      try {
        await api.auth.completeOnboarding({
          neighborhood: neighborhood || undefined,
          city: HOME_CITY,
          state: HOME_STATE,
          interests: selectedInterests,
          capabilities: ["buy", "sell"],
        })
        await api.notifications.updatePreferences(notifications)
        setStep(4)
      } catch (cause) {
        setError(
          cause instanceof ApiError
            ? cause.message
            : "Unable to save your preferences. Please try again.",
        )
      } finally {
        setSaving(false)
      }
      return
    }
    if (step < 4) setStep(step + 1)
    else onComplete()
  }

  const skip = () => {
    if (step === 1) setNeighborhood("")
    if (step === 2) setSelectedInterests([])
    setError("")
    setStep(step + 1)
  }

  return (
    <div className="min-h-screen bg-[#FAFAF7] flex">
      {/* Left panel — illustration */}
      <div className="hidden lg:flex lg:w-2/5 relative">
        <img
          src="https://images.unsplash.com/photo-1560518883-ce09059eeffa?w=800&h=1000&fit=crop&auto=format"
          alt="Neighborhood"
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#1B2A4A]/80 via-[#1B2A4A]/30 to-transparent" />
        <div className="absolute bottom-12 left-10 right-10 text-white">
          <div className="flex items-center gap-2 mb-6">
            <div className="w-8 h-8 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                <path
                  d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
                  fill="white"
                />
              </svg>
            </div>
            <span className="font-display font-semibold text-lg">
              Neighborly
            </span>
          </div>
          <h2 className="font-display text-3xl font-semibold mb-3">
            Your neighborhood,
            <br />
            your community.
          </h2>
          <p className="text-white/70 leading-relaxed">
            Buy, sell, borrow and ask for help with neighbors around
            Atlanta.
          </p>
        </div>
      </div>

      {/* Right panel — form */}
      <div className="flex-1 flex flex-col">
        {/* Top bar */}
        <div className="px-8 pt-8 pb-4">
          <div className="flex items-center justify-between mb-6">
            <div className="flex items-center gap-2 lg:hidden">
              <div className="w-7 h-7 rounded-lg bg-[#2D6A4F] flex items-center justify-center">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
                    fill="white"
                  />
                </svg>
              </div>
              <span className="font-display font-semibold text-[#1B2A4A]">
                Neighborly
              </span>
            </div>
            {(step === 1 || step === 2) && (
              <button
                type="button"
                onClick={skip}
                className="text-sm text-[#5C6E8A] hover:text-[#1B2A4A] ml-auto"
              >
                Skip for now
              </button>
            )}
          </div>
          <ProgressBar steps={5} current={step} />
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
        </div>

        {/* Step content */}
        <div className="flex-1 flex items-center justify-center px-8">
          <div className="w-full max-w-md animate-fade-in">
            {/* Step 0: Account creation */}
            {step === 0 && (
              <div>
                <h1 className="font-display text-3xl font-semibold text-[#1B2A4A] mb-2">
                  Create your account
                </h1>
                <p className="text-[#5C6E8A] mb-8">
                  Free to join.
                </p>

                {!emailOpen ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => setEmailOpen(true)}
                      className="w-full flex items-center gap-4 p-4 bg-white border border-[#E8E6DF] rounded-xl hover:border-[#2D6A4F] transition-all text-left"
                    >
                      <Icon
                        name="message"
                        size={20}
                        className="text-[#5C6E8A]"
                      />
                      <span className="font-semibold text-[#1B2A4A]">
                        Continue with email
                      </span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="signup-email" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                        Email address
                      </label>
                      <input
                        id="signup-email"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full h-12 px-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
                      />
                    </div>
                    <div>
                      <label htmlFor="signup-password" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                        Password
                      </label>
                      <input
                        id="signup-password"
                        type="password"
                        autoComplete="new-password"
                        placeholder="Create a strong password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        aria-describedby="signup-password-hint"
                        className="w-full h-12 px-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
                      />
                      <p id="signup-password-hint" className="text-xs text-[#5C6E8A] mt-1.5">
                        At least 12 characters, with upper and lower case letters and a number.
                      </p>
                    </div>
                    <div>
                      <label htmlFor="signup-name" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                        Full name
                      </label>
                      <input
                        id="signup-name"
                        type="text"
                        autoComplete="name"
                        placeholder="Your name"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full h-12 px-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
                      />
                    </div>
                    {signup.signupMode === "invite" && (
                      <div>
                        <label htmlFor="signup-invite" className="block text-xs font-semibold text-[#5C6E8A] uppercase tracking-wide mb-1.5">
                          Invite code
                        </label>
                        <input
                          id="signup-invite"
                          type="text"
                          autoComplete="off"
                          autoCapitalize="characters"
                          spellCheck={false}
                          placeholder="NB-XXXX-XXXX-XXXX"
                          value={inviteCode}
                          onChange={(e) => setInviteCode(e.target.value)}
                          aria-describedby="signup-invite-hint"
                          className="w-full h-12 px-4 bg-white border border-[#E8E6DF] rounded-xl text-sm text-[#1B2A4A] focus:outline-none focus:border-[#2D6A4F] transition-all"
                        />
                        <p id="signup-invite-hint" className="text-xs text-[#5C6E8A] mt-1.5">
                          Neighborly is in a private beta. The code is in the
                          message that invited you.
                        </p>
                      </div>
                    )}
                    <p className="text-xs text-[#5C6E8A]">
                      Your email address is only for signing in and account
                      messages. Neighbors never see it.
                    </p>
                    {signup.termsVersion && (
                      <div className="flex items-start gap-3">
                        <input
                          id="signup-terms"
                          type="checkbox"
                          checked={acceptTerms}
                          onChange={(e) => setAcceptTerms(e.target.checked)}
                          className="mt-0.5 h-5 w-5 accent-[#2D6A4F]"
                        />
                        <label htmlFor="signup-terms" className="text-sm text-[#1B2A4A]">
                          I agree to the{" "}
                          <a href="/terms" target="_blank" rel="noopener" className="font-semibold text-[#2D6A4F] underline">
                            Terms of Service
                          </a>{" "}
                          and{" "}
                          <a href="/privacy" target="_blank" rel="noopener" className="font-semibold text-[#2D6A4F] underline">
                            Privacy Policy
                          </a>
                          .
                        </label>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {error && (
              <div
                className="mt-5 rounded-xl border border-[#E8694A]/30 bg-[#FFF5F2] px-4 py-3 text-sm text-[#A63D27]"
                role="alert"
              >
                {error}
              </div>
            )}

            {/* Step 1: Location */}
            {step === 1 && (
              <div>
                <h1 className="font-display text-3xl font-semibold text-[#1B2A4A] mb-2">
                  Where do you live?
                </h1>
                <p className="text-[#5C6E8A] mb-8">
                  Pick your neighborhood. It shows on your profile and fills in
                  your posts, and you can change it later. Neighbors see the
                  name only, never an address.
                </p>

                <div role="group" aria-label="Neighborhood" className="grid grid-cols-2 gap-2">
                  {NEIGHBORHOODS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={neighborhood === n}
                      onClick={() => setNeighborhood(neighborhood === n ? "" : n)}
                      className={`p-3 rounded-xl border text-sm font-medium text-left transition-all ${
                        neighborhood === n
                          ? "border-[#2D6A4F] bg-[#F0FBF3] text-[#2D6A4F]"
                          : "border-[#E8E6DF] bg-white text-[#1B2A4A] hover:border-[#C5CCDA]"
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#5C6E8A] mt-4">
                  Not listed? Skip this step. Neighborly covers Atlanta for now.
                </p>
              </div>
            )}

            {/* Step 2: Interests */}
            {step === 2 && (
              <div>
                <h1 className="font-display text-3xl font-semibold text-[#1B2A4A] mb-2">
                  What brings you here?
                </h1>
                <p className="text-[#5C6E8A] mb-8">
                  Select all that apply. We&apos;ll put these shortcuts first on
                  your home page.
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {interests.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={selectedInterests.includes(item.id)}
                      onClick={() => toggleInterest(item.id)}
                      className={`flex items-center gap-3 p-4 rounded-xl border-2 transition-all text-left ${
                        selectedInterests.includes(item.id)
                          ? "border-[#2D6A4F] bg-[#F0FBF3]"
                          : "border-[#E8E6DF] bg-white hover:border-[#C5CCDA]"
                      }`}
                    >
                      <span className="text-2xl">{item.emoji}</span>
                      <span
                        className={`text-sm font-semibold ${
                          selectedInterests.includes(item.id)
                            ? "text-[#2D6A4F]"
                            : "text-[#1B2A4A]"
                        }`}
                      >
                        {item.label}
                      </span>
                      {selectedInterests.includes(item.id) && (
                        <span className="ml-auto text-[#2D6A4F]">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Step 3: Notifications */}
            {step === 3 && (
              <div>
                <h1 className="font-display text-3xl font-semibold text-[#1B2A4A] mb-2">
                  Stay in the loop
                </h1>
                <p className="text-[#5C6E8A] mb-8">
                  Choose what we notify you about in the app. You can change
                  these anytime in your notification preferences.
                </p>
                <div className="space-y-4">
                  {NOTIFICATION_CHOICES.map(({ key, label, hint }) => (
                    <div
                      key={key}
                      className="flex items-center justify-between p-4 bg-white rounded-xl border border-[#E8E6DF]"
                    >
                      <div>
                        <label htmlFor={`notify-${key}`} className="font-medium text-sm text-[#1B2A4A] cursor-pointer">
                          {label}
                        </label>
                        <p className="text-xs text-[#5C6E8A] mt-0.5">{hint}</p>
                      </div>
                      <Toggle
                        id={`notify-${key}`}
                        checked={notifications[key]}
                        onChange={(v) =>
                          setNotifications((prev) => ({ ...prev, [key]: v }))
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Step 4: Done */}
            {step === 4 && (
              <div className="text-center">
                <div className="w-20 h-20 rounded-full bg-[#D8F3DC] flex items-center justify-center mx-auto mb-6 text-4xl">
                  🎉
                </div>
                <h1 className="font-display text-4xl font-semibold text-[#1B2A4A] mb-3">
                  You&apos;re all set{fullName.trim() ? `, ${fullName.trim().split(/\s+/)[0]}` : ""}!
                </h1>
                <p className="text-[#5C6E8A] mb-8 leading-relaxed">
                  Welcome to Neighborly
                  {neighborhood ? `, ${neighborhood}` : ""}. Here are some good
                  places to start.
                </p>
                <div className="grid grid-cols-3 gap-3 mb-8">
                  {nextSteps.map((item) => (
                    <button
                      key={item.page}
                      type="button"
                      onClick={() => onComplete(item.page)}
                      className={`${item.tile} rounded-xl p-4 text-center hover:shadow-sm transition-shadow`}
                    >
                      <span className="text-2xl block" aria-hidden="true">{item.emoji}</span>
                      <span className={`text-xs font-semibold mt-1 block ${item.text}`}>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Navigation */}
            <div className="flex items-center justify-between mt-8">
              {/* The account already exists after step 0, so there is no going
                  back to it, and nothing to go back to once setup is saved. */}
              {step === 2 || step === 3 ? (
                <button
                  onClick={() => setStep(step - 1)}
                  className="text-sm font-medium text-[#5C6E8A] hover:text-[#1B2A4A] transition-colors flex items-center gap-1"
                >
                  <Icon name="chevronRight" size={14} className="rotate-180" />{" "}
                  Back
                </button>
              ) : (
                <div />
              )}
              <Button
                variant="primary"
                size="lg"
                onClick={next}
                disabled={saving}
                className="px-8"
              >
                {saving
                  ? "Saving..."
                  : step === 4
                    ? "Go to my feed →"
                    : step === 3
                      ? "Finish setup →"
                      : "Continue →"}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
