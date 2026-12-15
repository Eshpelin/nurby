"use client";

import { useEffect, useState, type ImgHTMLAttributes } from "react";

/**
 * An <img> that degrades to a neutral tile when the file is gone.
 *
 * Evidence thumbnails are deleted by retention and can be missing for other
 * reasons; a raw <img> then shows a broken-image icon with its alt text
 * spilling out of a fixed-size box. This keeps the layout and says plainly
 * that the image is unavailable. Same props as <img>, so it drops in.
 */
export function SafeImage({ alt, className, onError, src, ...rest }: ImgHTMLAttributes<HTMLImageElement>) {
  const [failed, setFailed] = useState(false);
  // A new src (e.g. paging to another alert) deserves a fresh attempt.
  useEffect(() => setFailed(false), [src]);

  if (failed || !src) {
    return (
      <span
        role="img"
        aria-label={alt ? `${alt} (unavailable)` : "Image unavailable"}
        title="Image unavailable"
        className={`inline-flex items-center justify-center bg-muted/40 text-muted-foreground border border-border/60 ${className ?? ""}`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="9" cy="9" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
          <path d="M3 3l18 18" />
        </svg>
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      {...rest}
      src={src}
      alt={alt}
      className={className}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
    />
  );
}
