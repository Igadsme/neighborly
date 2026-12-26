/*
  Coarser saved locations.

  Since milestone 16 the API rounds every post's coordinates to two decimals,
  about half a mile, before saving them. Rows an API client saved before that
  could still hold an exact address, so they are rounded the same way here.

  - Only latitude and longitude change. The geography column follows through the
    triggers from 0015.
  - Rows that are already coarse are not touched, so running it again does nothing.
  - The extra decimals are gone for good. That is the point: they could point to
    a home, and nothing in the product reads them.
*/

UPDATE "Listing" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);

UPDATE "NeedRequest" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);

UPDATE "HousingListing" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);

UPDATE "JobListing" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);

UPDATE "ServiceListing" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);

UPDATE "Profile" SET latitude = ROUND(latitude, 2), longitude = ROUND(longitude, 2)
WHERE latitude <> ROUND(latitude, 2) OR longitude <> ROUND(longitude, 2);
