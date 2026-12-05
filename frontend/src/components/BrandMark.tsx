interface BrandMarkProps {
  /** Tinggi logo utuh dalam piksel (lebar otomatis proporsional 687:761 tanpa memotong teks). */
  size?: number;
  alt?: string;
  className?: string;
}

const LOGO_SRC = "/icons/catatresik-logo.svg";
const LOGO_ASPECT_RATIO = 687 / 761;

/** Logo resmi CatatResik utuh (maskot + teks CatatResik) dari `/icons/catatresik-logo.svg`. */
export function BrandMark({ size = 50, alt = "CatatResik", className = "" }: BrandMarkProps) {
  const width = Math.round(size * LOGO_ASPECT_RATIO);
  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={LOGO_SRC}
      alt={alt}
      width={width}
      height={size}
      decoding="sync"
      fetchPriority="high"
      className={`block shrink-0 object-contain select-none ${className}`}
      style={{ width, height: size }}
    />
  );
}
