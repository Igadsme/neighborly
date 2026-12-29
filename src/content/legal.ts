/**
 * Draft terms of service and privacy policy (milestone 18).
 *
 * DRAFTS FOR A LAWYER TO REVIEW. Nothing here has been reviewed, and nothing
 * here is in effect. The /terms and /privacy pages show this text under a
 * banner that says so, sign-up asks nobody to agree to it, and no page links
 * to it, until the reviewed text replaces it and LEGAL_TERMS_VERSION is set
 * on the server. Square brackets mark facts only the operator can supply.
 *
 * Every statement about what the app does was checked against the code when
 * written; see docs/legal/REVIEW_NOTES.md for where each one comes from and
 * the questions left for counsel.
 */

export interface LegalSection {
  heading: string
  paragraphs?: string[]
  bullets?: string[]
}

export interface LegalDocument {
  title: string
  /** Shown as "Draft of …" until a reviewed version replaces it. */
  draftDate: string
  sections: LegalSection[]
}

export const TERMS: LegalDocument = {
  title: "Terms of Service",
  draftDate: "December 27, 2026",
  sections: [
    {
      heading: "Who we are",
      paragraphs: [
        "Neighborly is run by [operator legal name], [business address] (\"we\"). These terms are an agreement between you and us about using Neighborly's website and app.",
      ],
    },
    {
      heading: "Who can use Neighborly",
      bullets: [
        "You must be at least [18] years old.",
        "You need an account to post, message or make offers. Give a real name and an email address you can read, and keep your password to yourself.",
        "One person per account. You are responsible for what happens under your account.",
        "While Neighborly is in a private beta, you need an invite code to sign up. We can end the beta or change who is invited at any time.",
      ],
    },
    {
      heading: "What Neighborly is, and is not",
      paragraphs: [
        "Neighborly helps neighbors find each other to buy, sell, give away, lend, borrow, rent, hire and help out. We show posts and pass messages. We are not a party to any deal you make with another member.",
        "Neighborly does not take, hold or send payments. When you pay someone, you pay them directly, outside the app, and any dispute about that payment is between you and them. We never ask you to pay through a link in a message.",
        "We do not check members' identities, the condition or ownership of items, the accuracy of housing, job or service posts, or anyone's licenses or insurance. Badges and reviews reflect what members and moderators recorded, not a guarantee.",
      ],
    },
    {
      heading: "What you may post",
      paragraphs: ["You are responsible for what you post. Do not post or send anything that:"],
      bullets: [
        "is illegal to sell, give, rent or offer where you live, or that you do not have the right to offer;",
        "is false or misleading, including fake listings, prices or reviews;",
        "harasses, threatens or discriminates against anyone, including in housing and job posts;",
        "shares someone else's private information, such as their address, without their permission;",
        "is spam, a scam, or an attempt to get someone to pay or sign in somewhere else;",
        "contains malware, or tries to get around Neighborly's security, limits or moderation.",
      ],
    },
    {
      heading: "Your content",
      paragraphs: [
        "You keep ownership of what you post. You let us store, show, copy and adapt it (for example, resizing photos) only as needed to run Neighborly and show it to the people you chose. This permission ends when you delete the content or your account, except for copies we keep as described in the Privacy Policy.",
      ],
    },
    {
      heading: "Reports, moderation and suspension",
      paragraphs: [
        "You can report a post, a message or a member, and block anyone. Our moderators can hide or remove content, place posts on hold, and suspend or close accounts that break these terms. When we act on your account we will tell you why where we can, and you can appeal from your account.",
      ],
    },
    {
      heading: "Safety",
      paragraphs: [
        "Meet in public places when you can, check items before you pay, and never share passwords or one-time codes. Neighborly shows locations only to about half a mile, and never your address, but you choose what to tell another member. In an emergency, call your local emergency number, not us.",
      ],
    },
    {
      heading: "Ending your account",
      paragraphs: [
        "You can delete your account at any time from Account settings. We can close accounts that break these terms or that we are required to close. Some parts of these terms keep applying after an account ends, such as the limits on liability.",
      ],
    },
    {
      heading: "Disclaimers and limits on liability",
      paragraphs: [
        "[Counsel to draft. Neighborly is provided as it is; we do not promise it will always be available or error-free; our liability is limited to the extent the law allows. The wording and any cap belong to counsel.]",
      ],
    },
    {
      heading: "Disputes and governing law",
      paragraphs: ["[Counsel to draft: governing law, venue, and whether any dispute process applies.]"],
    },
    {
      heading: "Changes to these terms",
      paragraphs: [
        "If we change these terms in a way that matters, we will tell you by email or in the app before the change takes effect, and ask you to agree again where the law requires it.",
      ],
    },
    {
      heading: "Contact",
      paragraphs: ["Questions about these terms: [contact email]."],
    },
  ],
}

export const PRIVACY: LegalDocument = {
  title: "Privacy Policy",
  draftDate: "December 27, 2026",
  sections: [
    {
      heading: "Who is responsible for your information",
      paragraphs: [
        "[Operator legal name], [business address], runs Neighborly and decides how the information described here is used. Contact: [privacy contact email].",
      ],
    },
    {
      heading: "What we collect",
      bullets: [
        "Account: your email address, your name, and a scrambled form of your password (we never store the password itself).",
        "Profile: what you choose to add, such as a display name, photo, short bio, neighborhood and interests.",
        "What you post and send: listings, requests, offers, messages, reviews, event and group activity, borrow requests, applications and quotes, and the photos you attach.",
        "Locations: when a post has a location, we round it to a grid about two-thirds of a mile (one kilometer) across before saving it. We never ask for or store your street address.",
        "Safety records: reports you make or that are made about you, blocks, and moderator decisions.",
        "Settings: your notification choices and saved searches.",
        "Technical records: when you sign in, the device type and network address of each session, and server logs of requests, kept to run and secure the service.",
      ],
    },
    {
      heading: "What we do not collect",
      bullets: [
        "We do not take payments, so we never see your card or bank details.",
        "We do not collect government ID, selfies or other biometric data.",
        "We remove location and camera data from photos when you upload them.",
        "We do not use advertising or analytics cookies, and we do not sell or rent your information.",
      ],
    },
    {
      heading: "How we use it",
      bullets: [
        "To run your account and show your posts and profile to other members.",
        "To pass messages between you and the members you contact.",
        "To send you emails you need, such as confirming your address and resetting your password, and notification emails you can turn off.",
        "To keep members safe: reviewing reports, enforcing the terms, and preventing abuse such as spam and repeated sign-in attempts.",
        "To fix problems and keep the service secure.",
      ],
    },
    {
      heading: "Who can see what",
      bullets: [
        "Other members see your name as you set it, your profile, your public posts and reviews, and your neighborhood. They never see your email address.",
        "Only the people in a conversation see its messages, except that moderators may read messages that have been reported.",
        "Moderators see reports and the records needed to decide them.",
      ],
    },
    {
      heading: "Service providers",
      paragraphs: [
        "We use other companies to run Neighborly, and they handle information only on our instructions: [hosting provider] (servers and database), [email provider] (sending email), and [photo storage provider] (storing photos). [Counsel and operator to confirm the final list.]",
      ],
    },
    {
      heading: "Cookies and browser storage",
      paragraphs: [
        "We use two cookies, both needed to sign you in: one keeps you signed in for up to 7 days, and one protects that sign-in from other websites. Your browser also stores your member id so the app can tell a reload apart from a new visit. We use no other cookies.",
      ],
    },
    {
      heading: "How long we keep it",
      paragraphs: [
        "We keep your information while your account is open. When you delete your account, we sign you out everywhere, delete your personal settings, saved items, blocks and pending emails, take your live posts down, and replace your name, email address, profile and locations with anonymous values. We keep records of past exchanges, reviews and moderator decisions, without your name, because other members and our safety work rely on them. [Counsel to confirm retention for logs and backups.]",
      ],
    },
    {
      heading: "Your choices and rights",
      bullets: [
        "See and change your profile and notification choices at any time in the app.",
        "Turn notification emails off from the link in any of them.",
        "Delete your account from Account settings.",
        "Ask for a copy of your information, or ask a question, at [privacy contact email]. [Counsel to add any rights that apply where Neighborly operates.]",
      ],
    },
    {
      heading: "Children",
      paragraphs: ["Neighborly is not for anyone under [18], and we do not knowingly collect their information."],
    },
    {
      heading: "Security",
      paragraphs: [
        "We protect your information with encrypted connections, scrambled passwords, limits on repeated attempts, and access only for staff who need it. No system is perfectly secure, and we will tell you if a breach affects your information as the law requires.",
      ],
    },
    {
      heading: "Changes to this policy",
      paragraphs: ["If we change this policy in a way that matters, we will tell you by email or in the app first."],
    },
  ],
}
