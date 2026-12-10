export type EditorialPhotoItem = {
  src: string;
  alt: string;
};

/**
 * Responsive editorial photo pair reusing verified public storefront or active
 * catalogue images. Fails closed (renders nothing) when no valid image URL is
 * available so articles never render broken or placeholder media.
 */
export function EditorialPhotoPair({
  photos,
  caption,
  priority = false,
}: {
  photos: EditorialPhotoItem[];
  caption: string;
  priority?: boolean;
}) {
  const validPhotos = photos.filter((photo) => Boolean(photo.src)).slice(0, 2);
  if (validPhotos.length === 0) return null;

  return (
    <figure className="editorial-figure">
      <div className={validPhotos.length === 2 ? "editorial-photo-pair" : "editorial-photo-single"}>
        {validPhotos.map((photo, index) => (
          <div className="editorial-photo-frame" key={`${photo.src}-${index}`}>
            <img
              src={photo.src}
              alt={photo.alt}
              loading={priority && index === 0 ? "eager" : "lazy"}
              decoding="async"
            />
          </div>
        ))}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
