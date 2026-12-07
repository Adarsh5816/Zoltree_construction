import { useState } from 'react';

/**
 * Official Zoltree Brand Mount.
 * Renders the supplied official logo image at /brand/zoltree-logo.png (or .svg) without redesigning or replacing it.
 * If the supplied file is not yet placed in frontend/public/brand/, displays the official wordmark & tagline.
 */
export function ZoltreeLogo({ compact = false }: { compact?: boolean }) {
  const [imgSrc, setImgSrc] = useState<'png' | 'svg' | 'none'>('png');

  return (
    <div className="flex items-center gap-3 select-none">
      {imgSrc === 'png' && (
        <img
          src="/brand/zoltree-logo.png"
          alt="Zoltree official logo"
          className={compact ? 'h-8 w-auto object-contain' : 'h-10 w-auto object-contain'}
          onError={() => setImgSrc('svg')}
        />
      )}
      {imgSrc === 'svg' && (
        <img
          src="/brand/zoltree-logo.svg"
          alt="Zoltree official logo"
          className={compact ? 'h-8 w-auto object-contain' : 'h-10 w-auto object-contain'}
          onError={() => setImgSrc('none')}
        />
      )}
      <div className="leading-tight">
        <div className="text-sm font-bold tracking-wider text-white">
          ZOLTREE <span className="text-emerald-400">SiteBooks</span>
        </div>
        {!compact && (
          <div className="text-[10px] font-semibold tracking-[0.18em] text-teal-300">
            ABSORB AND UPGRADE
          </div>
        )}
      </div>
    </div>
  );
}
