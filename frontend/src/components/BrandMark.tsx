interface BrandMarkProps {
  size?: number;
  className?: string;
}

/** Emblem geometris CatatResik: buku nota bersih + centang resik (#0F766E). */
export function BrandMark({ size = 36, className = "" }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect width="40" height="40" rx="10" fill="#0F766E" />
      <rect x="9" y="7" width="22" height="26" rx="3" fill="#FFFFFF" />
      <rect x="13" y="12" width="11" height="2.2" rx="1.1" fill="#0F766E" />
      <rect x="13" y="16.5" width="14" height="1.8" rx="0.9" fill="#CBD5E1" />
      <rect x="13" y="20.5" width="9" height="1.8" rx="0.9" fill="#CBD5E1" />
      <circle cx="26.5" cy="26.5" r="6" fill="#0F766E" />
      <circle cx="26.5" cy="26.5" r="4.8" fill="#F0FDFA" />
      <path
        d="M24 26.5L25.8 28.3L29.2 24.7"
        stroke="#0F766E"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
