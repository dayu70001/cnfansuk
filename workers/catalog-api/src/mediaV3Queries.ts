// Logical folders use existing relationships; none of these queries changes storage paths.
export const standaloneMedia = `NOT EXISTS
  (SELECT 1 FROM media_fit_case_assets l WHERE l.asset_id=a.id) AND NOT EXISTS
  (SELECT 1 FROM media_upload_sessions s JOIN media_fit_cases c ON c.id=s.batch_id
   WHERE s.asset_id=a.id AND s.target='original')`;

// Include order-only history too, without multiplying the assets shown in the folder.
export const standaloneProductMatches = `(EXISTS (SELECT 1 FROM media_asset_products ap WHERE ap.asset_id=a.id AND ap.product_code=?)
  OR EXISTS (SELECT 1 FROM media_folders f WHERE f.id=a.folder_id AND f.product_code=?)
  OR EXISTS (SELECT 1 FROM media_asset_orders o WHERE o.asset_id=a.id AND o.product_code=?))`;

export const unfiledProductMedia = `NOT EXISTS (SELECT 1 FROM media_asset_products ap WHERE ap.asset_id=a.id AND ap.product_code<>'')
  AND NOT EXISTS (SELECT 1 FROM media_folders f WHERE f.id=a.folder_id AND f.product_code<>'')
  AND NOT EXISTS (SELECT 1 FROM media_asset_orders o WHERE o.asset_id=a.id AND o.product_code<>'')`;

export const mediaV3CasePhotoIds = `SELECT l.asset_id FROM media_fit_case_assets l WHERE l.case_id=c.id
  UNION SELECT s.asset_id FROM media_upload_sessions s WHERE c.media_edit_token='' AND s.batch_id=c.id AND s.target='original'`;

export function mediaV3CaseCategory(category: string) {
  const photos = `EXISTS (SELECT 1 FROM media_assets a WHERE a.id IN (${mediaV3CasePhotoIds})
    AND a.category_id=? AND a.deleted_at IS NULL AND a.upload_status='ready')`;
  if (category === "cat-product") {
    return `(${photos.replace("a.category_id=?", "a.category_id IN ('cat-product','cat-sizing')")}
      OR EXISTS (SELECT 1 FROM media_fit_measurements m WHERE m.case_id=c.id AND m.value_cm IS NOT NULL))`;
  }
  return category === "cat-sizing"
    ? `(${photos} OR EXISTS (SELECT 1 FROM media_fit_measurements m WHERE m.case_id=c.id AND m.value_cm IS NOT NULL))`
    : photos;
}
