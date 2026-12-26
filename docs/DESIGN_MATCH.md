# Matching the Figma design

The app now follows the "Neighborly Marketplace Prototype" screen by screen, on desktop and phones. The design is a picture with sample data, so everything it shows either works against the API or is left out.

## Added to match the design

- Following neighbors, saved homes and services, price alerts, and notices for price drops and new listings from people you follow.
- Distance, saves, seller rating and confirmed email on listings, and filters for the last two. The filter panel works on phones.
- Photo viewer, share, report with a reason, and "Atlanta, GA" area menu.
- Upcoming meetups and agreed prices on the dashboard.

## Backend features that had no screen

- Edit or remove your own home, job, service, post, event, lost item and giveaway, and more of a listing's details.
- Change a sent offer, and change a borrow request before it is decided.
- Choose the return time, record the item's condition at any point, and read your passport history.
- Staff can require that they confirm a mission's attendance.

## Defects found on the way

Each has a regression test.

- Saving a request as a draft, editing a request, editing a mission and editing an item to lend were always refused, because the form sent a field the API does not accept.
- Days picked in Atlanta were stored as midnight in London, so borrowing dates and deadlines showed one day early. Days are now noon local time, and a deadline runs to the end of its day.
- Confirming a return always recorded the condition as "good" without asking. "Schedule the return" always picked the same time tomorrow.
- Cancelling an exchange that began with a request left the request closed.
- Uploaded photos did not load when the API is on another address.
- The top bar overlapped itself on common laptop widths.

## Left out, because the app does not do it

| In the design | Why |
| --- | --- |
| AI listing summary, price advice and review | No AI is built |
| Buyer protection, scam detection, automated safety check, 24/7 support | Nobody provides these |
| ID-verified and background-check badges, "Trust score 98%", "Top seller" | Only email is confirmed. Real ratings are shown instead |
| "47,000+ Atlantans", "3,200+ listings", testimonials | Invented. Real counts are shown |
| Named safe meetup spots | Nobody has checked these places |
| Google and Apple sign-in | Needs accounts with both companies |
| Commute-time filter | Needs a maps service |
| Response time, view counts, promoted listings, video, named collections | Nothing records these |
| Photos in messages, "active now" | Not built |
| Pets and Tickets categories | Not in the category list |

Homes and services have no photo upload yet: the API only stores photos for items.
