-- A made-up neighborhood of 5,000 members for the load test, several times the
-- size of a private beta. Run by load-test.mjs, which only accepts a database
-- whose name ends in "_load". Every id is derived from a number, so running it
-- twice gives the same rows.

CREATE FUNCTION pg_temp.id(name text) RETURNS uuid IMMUTABLE LANGUAGE sql
AS $$ SELECT overlay(overlay(md5(name) placing '4' from 13) placing '8' from 17)::uuid $$;

INSERT INTO "User" (id, email, "passwordHash", "emailVerifiedAt", "createdAt", "updatedAt")
SELECT pg_temp.id('user' || i), 'load-' || i || '@example.test', '__PASSWORD_HASH__', now(), now() - (i % 400) * interval '1 day', now()
FROM generate_series(1, 5000) i;

INSERT INTO "Profile" (id, "userId", "firstName", "lastName", neighborhood, city, "updatedAt")
SELECT pg_temp.id('profile' || i), pg_temp.id('user' || i), 'Load', 'Tester ' || i,
  (ARRAY['Inman Park','Decatur','Midtown','Buckhead','Grant Park','East Atlanta','Westside','Candler Park'])[1 + i % 8], 'Atlanta', now()
FROM generate_series(1, 5000) i;

CREATE TEMP TABLE cat AS SELECT id, (row_number() OVER (ORDER BY slug) - 1)::int n FROM "Category";

CREATE TEMP TABLE place (n int, name text, lat numeric, lng numeric);

INSERT INTO place VALUES (0,'Inman Park',33.76,-84.35),(1,'Decatur',33.77,-84.30),(2,'Midtown',33.78,-84.38),(3,'Buckhead',33.84,-84.38),(4,'Grant Park',33.74,-84.37),(5,'East Atlanta',33.74,-84.34),(6,'Westside',33.79,-84.41),(7,'Candler Park',33.76,-84.34);

INSERT INTO "Listing" (id, "sellerId", "categoryId", title, description, "priceCents", condition, status, neighborhood, city, latitude, longitude, borrowable, "maxBorrowDays", "createdAt", "updatedAt")
SELECT pg_temp.id('listing' || i), pg_temp.id('user' || (1 + i * 7 % 5000)), cat.id,
  (ARRAY['Oak','Vintage','Blue','Folding','Large','Nearly new','Handmade','Steel'])[1 + i % 8] || ' ' || (ARRAY['chair','bike','lamp','drill','table','guitar','stroller','bookshelf','tent','monitor'])[1 + i % 10] || ' ' || i,
  'In good shape and ready to pick up. Comes from a smoke-free home. Item number ' || i || '.',
  CASE WHEN i % 11 = 0 THEN 0 ELSE 500 + i * 37 % 50000 END, (ARRAY['new','like new','good','fair'])[1 + i % 4],
  (CASE WHEN i % 10 < 8 THEN 'PUBLISHED' WHEN i % 10 = 8 THEN 'SOLD' ELSE 'DRAFT' END)::"ListingStatus",
  place.name, 'Atlanta', place.lat, place.lng, i % 6 = 0, 7, now() - i * interval '7 minutes', now()
FROM generate_series(1, 30000) i JOIN cat ON cat.n = i % (SELECT count(*) FROM cat) JOIN place ON place.n = i % 8;

INSERT INTO "ListingImage" (id, "listingId", "objectKey", "sortOrder")
SELECT pg_temp.id('image' || i || '-' || k), pg_temp.id('listing' || i), 'listings/load/' || i || '-' || k || '.webp', k
FROM generate_series(1, 30000) i, generate_series(0, 2) k;

INSERT INTO "Favorite" ("userId", "listingId")
SELECT DISTINCT pg_temp.id('user' || (1 + i * 13 % 5000)), pg_temp.id('listing' || (1 + i * 17 % 30000)) FROM generate_series(1, 40000) i;

-- Tester 1 is the busiest person in town.
INSERT INTO "Favorite" ("userId", "listingId")
SELECT pg_temp.id('user1'), pg_temp.id('listing' || i) FROM generate_series(1, 400) i ON CONFLICT DO NOTHING;

INSERT INTO "SavedSearch" (id, "userId", query, filters, "updatedAt")
SELECT pg_temp.id('search' || i), pg_temp.id('user' || (1 + i % 5000)), (ARRAY['chair','bike','lamp','drill'])[1 + i % 4], '{}', now() FROM generate_series(1, 5000) i;

INSERT INTO "NeedRequest" (id, "requesterId", "categoryId", title, description, "budgetCents", mode, status, neighborhood, city, latitude, longitude, "createdAt", "updatedAt")
SELECT pg_temp.id('need' || i), pg_temp.id('user' || (1 + i * 11 % 5000)), cat.id, 'Looking for a ' || (ARRAY['ladder','bike','drill','sofa','tutor','stroller'])[1 + i % 6] || ' ' || i,
  'Needed this month, happy to collect it. Request number ' || i || '.', 1000 + i * 31 % 40000, (ARRAY['BUY','BORROW','RENT','HIRE','FREE'])[1 + i % 5]::"ExchangeMode",
  (CASE WHEN i % 10 < 7 THEN 'PUBLISHED' WHEN i % 10 < 9 THEN 'FULFILLED' ELSE 'DRAFT' END)::"RequestStatus", place.name, 'Atlanta', place.lat, place.lng, now() - i * interval '11 minutes', now()
FROM generate_series(1, 12000) i JOIN cat ON cat.n = i % (SELECT count(*) FROM cat) JOIN place ON place.n = i % 8;

INSERT INTO "RequestOffer" (id, "requestId", "offererId", "amountCents", message, status, "createdAt", "updatedAt")
SELECT pg_temp.id('offer' || i), pg_temp.id('need' || (1 + i % 12000)), pg_temp.id('user' || (1 + i * 19 % 5000)), 900 + i % 30000, 'I have one that would suit you.',
  (CASE WHEN i % 12 < 3 THEN 'ACCEPTED' ELSE 'PENDING' END)::"OfferStatus", now() - i * interval '3 minutes', now()
FROM generate_series(1, 36000) i;

INSERT INTO "Conversation" (id, "createdAt", "updatedAt")
SELECT pg_temp.id('chat' || i), now() - i * interval '10 minutes', now() - i * interval '5 minutes' FROM generate_series(1, 15000) i;

-- The first 400 conversations belong to tester 1.
INSERT INTO "ConversationParticipant" ("conversationId", "userId", "unreadCount")
SELECT pg_temp.id('chat' || i), CASE WHEN i <= 400 THEN pg_temp.id('user1') ELSE pg_temp.id('user' || (1 + i % 2500)) END, i % 3 FROM generate_series(1, 15000) i;

INSERT INTO "ConversationParticipant" ("conversationId", "userId", "unreadCount")
SELECT pg_temp.id('chat' || i), pg_temp.id('user' || (2501 + i % 2500)), 0 FROM generate_series(1, 15000) i;

INSERT INTO "Message" (id, "conversationId", "senderId", body, "createdAt")
SELECT pg_temp.id('message' || i || '-' || k), pg_temp.id('chat' || i), pg_temp.id('user' || (2501 + i % 2500)), 'Message ' || k || ', does Tuesday work for you?', now() - i * interval '5 minutes' - k * interval '1 minute'
FROM generate_series(1, 15000) i, generate_series(1, 10) k;

INSERT INTO "Message" (id, "conversationId", "senderId", body, "createdAt")
SELECT pg_temp.id('long' || k), pg_temp.id('chat1'), pg_temp.id('user2502'), 'One of many messages in a long chat, number ' || k, now() - k * interval '2 minutes' FROM generate_series(1, 5000) k;

INSERT INTO "Transaction" (id, "conversationId", "offerId", status, "createdAt", "updatedAt")
SELECT pg_temp.id('deal' || i), pg_temp.id('chat' || i), pg_temp.id('offer' || (12 * i)), (CASE WHEN i % 4 = 0 THEN 'ACCEPTED' ELSE 'COMPLETED' END)::"TransactionStatus", now() - i * interval '20 minutes', now() FROM generate_series(1, 3000) i;

INSERT INTO "TransactionParticipant" ("transactionId", "userId", role)
SELECT "transactionId", "userId", role FROM (
  SELECT pg_temp.id('deal' || i) "transactionId", CASE WHEN i <= 300 THEN pg_temp.id('user1') ELSE pg_temp.id('user' || (1 + i % 2500)) END "userId", 'buyer' role FROM generate_series(1, 3000) i
  UNION ALL SELECT pg_temp.id('deal' || i), pg_temp.id('user' || (2501 + i % 2500)), 'seller' FROM generate_series(1, 3000) i
) people;

INSERT INTO "Review" (id, "transactionId", "authorId", "subjectId", rating, body, status, "publishedAt", "createdAt", "updatedAt")
SELECT pg_temp.id('review' || i), pg_temp.id('deal' || i), pg_temp.id('user' || (2501 + i % 2500)), CASE WHEN i <= 300 THEN pg_temp.id('user1') ELSE pg_temp.id('user' || (1 + i % 2500)) END, 3 + i % 3, 'Friendly and on time.', 'PUBLISHED', now(), now() - i * interval '1 hour', now()
FROM generate_series(1, 3000) i WHERE i % 4 <> 0;

INSERT INTO "Notification" (id, "userId", type, title, body, link, "dedupeKey", "readAt", "createdAt")
SELECT pg_temp.id('note' || i), CASE WHEN i <= 3000 THEN pg_temp.id('user1') ELSE pg_temp.id('user' || (1 + i % 5000)) END, 'offer.received', 'You have a new offer', 'Someone made an offer.', '/dashboard', 'load-' || i, CASE WHEN i % 3 = 0 THEN NULL ELSE now() END, now() - i * interval '1 minute'
FROM generate_series(1, 100000) i;

INSERT INTO "CommunityPost" (id, "authorId", type, title, body, neighborhood, city, "createdAt", "updatedAt")
SELECT pg_temp.id('post' || i), pg_temp.id('user' || (1 + i * 3 % 5000)), (ARRAY['discussion','announcement','question'])[1 + i % 3], 'Neighborhood topic ' || i, 'What does everybody think about topic ' || i || '?', place.name, 'Atlanta', now() - i * interval '9 minutes', now()
FROM generate_series(1, 10000) i JOIN place ON place.n = i % 8;

INSERT INTO "CommunityComment" (id, "postId", "authorId", body, "createdAt")
SELECT pg_temp.id('comment' || i), CASE WHEN i <= 1000 THEN pg_temp.id('post1') ELSE pg_temp.id('post' || (1 + i % 10000)) END, pg_temp.id('user' || (1 + i % 5000)), 'I agree with this one.', now() - i * interval '1 minute' FROM generate_series(1, 50000) i;

INSERT INTO "CommunityReaction" ("postId", "userId", emoji)
SELECT DISTINCT ON (1, 2) pg_temp.id('post' || (1 + i % 10000)), pg_temp.id('user' || (1 + i * 7 % 5000)), '❤️' FROM generate_series(1, 60000) i;

INSERT INTO "CommunityEvent" (id, "organizerId", title, neighborhood, city, "dateLabel", "timeLabel", "startsAt", "createdAt", "updatedAt")
SELECT pg_temp.id('event' || i), pg_temp.id('user' || (1 + i % 5000)), 'Block party ' || i, place.name, 'Atlanta', 'Sat', '4 PM', now() + (i % 60) * interval '1 day', now() - i * interval '1 hour', now() FROM generate_series(1, 2000) i JOIN place ON place.n = i % 8;

INSERT INTO "CommunityEventRsvp" ("eventId", "userId")
SELECT DISTINCT pg_temp.id('event' || (1 + i % 2000)), pg_temp.id('user' || (1 + i * 3 % 5000)) FROM generate_series(1, 20000) i;

INSERT INTO "LostFoundItem" (id, "authorId", kind, item, neighborhood, city, "createdAt", "updatedAt")
SELECT pg_temp.id('lost' || i), pg_temp.id('user' || (1 + i % 5000)), (ARRAY['lost','found'])[1 + i % 2], 'Keys ' || i, 'Midtown', 'Atlanta', now() - i * interval '1 hour', now() FROM generate_series(1, 2000) i;

INSERT INTO "Giveaway" (id, "authorId", item, neighborhood, city, "createdAt", "updatedAt")
SELECT pg_temp.id('gift' || i), pg_temp.id('user' || (1 + i % 5000)), 'Moving boxes ' || i, 'Midtown', 'Atlanta', now() - i * interval '1 hour', now() FROM generate_series(1, 2000) i;

INSERT INTO "NeighborhoodMission" (id, "organizerId", title, description, category, status, neighborhood, city, "startAt", "endAt", capacity, "confirmedCount", "publishedAt", "updatedAt")
SELECT pg_temp.id('mission' || i), pg_temp.id('user' || (1 + i % 5000)), 'Park cleanup ' || i, 'Bring gloves and water. We meet at the north gate.', 'CLEANUP', (CASE WHEN i % 3 = 0 THEN 'COMPLETED' ELSE 'PUBLISHED' END)::"MissionStatus", place.name, 'Atlanta',
  now() + (CASE WHEN i % 3 = 0 THEN -1 ELSE 1 END) * (1 + i % 40) * interval '1 day', now() + (CASE WHEN i % 3 = 0 THEN -1 ELSE 1 END) * (1 + i % 40) * interval '1 day' + interval '2 hours', 20, 8, now(), now()
FROM generate_series(1, 2000) i JOIN place ON place.n = i % 8;

INSERT INTO "MissionParticipant" (id, "missionId", "userId", status, "checkedInAt", "attendanceMarkedAt", "attendanceMarkedById", "verifiedAt", "updatedAt")
SELECT pg_temp.id('joined' || i || '-' || k), pg_temp.id('mission' || i), pg_temp.id('user' || (1 + (i * 8 + k) % 5000)), (CASE WHEN i % 3 = 0 THEN 'VERIFIED' ELSE 'CONFIRMED' END)::"MissionParticipantStatus",
  done.at, done.at, CASE WHEN done.at IS NOT NULL THEN pg_temp.id('user' || (1 + i % 5000)) END, done.at, now()
FROM generate_series(1, 2000) i, generate_series(1, 8) k, LATERAL (SELECT CASE WHEN i % 3 = 0 THEN now() END AS at) done;

INSERT INTO "HousingListing" (id, "ownerId", title, description, "propertyType", "listingType", "priceCents", beds, baths, neighborhood, city, latitude, longitude, "createdAt", "updatedAt")
SELECT pg_temp.id('home' || i), pg_temp.id('user' || (1 + i % 5000)), 'Bright flat ' || i, 'Close to the park and the train.', 'Apartment', (ARRAY['rent','sale'])[1 + i % 2], 100000 + i * 100, i % 4, 1 + i % 2, place.name, 'Atlanta', place.lat, place.lng, now() - i * interval '1 hour', now() FROM generate_series(1, 4000) i JOIN place ON place.n = i % 8;

INSERT INTO "JobListing" (id, "ownerId", title, company, description, "employmentType", level, salary, location, remote, "createdAt", "updatedAt")
SELECT pg_temp.id('job' || i), pg_temp.id('user' || (1 + i % 5000)), 'Dog walker ' || i, 'Paws Co', 'Walk two friendly dogs.', 'Part-time', 'Entry', '$20/hr', 'Midtown', 'On-site', now() - i * interval '1 hour', now() FROM generate_series(1, 4000) i;

INSERT INTO "ServiceListing" (id, "ownerId", title, "businessName", description, category, "startingPriceCents", location, availability, "createdAt", "updatedAt")
SELECT pg_temp.id('service' || i), pg_temp.id('user' || (1 + i % 5000)), 'Window cleaning ' || i, 'Bright Panes', 'Inside and outside.', 'Cleaning', 5000 + i, 'Midtown', 'Weekdays', now() - i * interval '1 hour', now() FROM generate_series(1, 4000) i;

INSERT INTO "BorrowRequest" (id, "listingId", "lenderId", "borrowerId", status, "startAt", "endAt", "originalEndAt", "createdAt", "updatedAt")
SELECT pg_temp.id('borrow' || i), l.id, l."sellerId", CASE WHEN i <= 200 THEN pg_temp.id('user1') ELSE pg_temp.id('user' || (1 + i * 3 % 5000)) END, 'COMPLETED', now() - i * interval '1 day', now() - i * interval '1 day' + interval '3 hours', now() - i * interval '1 day' + interval '3 hours', now() - i * interval '1 day', now()
FROM generate_series(1, 5000) i JOIN "Listing" l ON l.id = pg_temp.id('listing' || (6 * i)) WHERE l."sellerId" <> pg_temp.id('user1') AND l."sellerId" <> pg_temp.id('user' || (1 + i * 3 % 5000));

INSERT INTO "Report" (id, "reporterId", "targetType", "targetId", reason, details, "createdAt", "updatedAt")
SELECT pg_temp.id('report' || i), pg_temp.id('user' || (1 + i % 5000)), 'LISTING', pg_temp.id('listing' || i), 'SPAM', 'Looks like spam.', now() - i * interval '10 minutes', now() FROM generate_series(1, 2000) i;

INSERT INTO "StaffRoleAssignment" (id, "userId", role) VALUES (pg_temp.id('staff'), pg_temp.id('user2'), 'MODERATOR');
