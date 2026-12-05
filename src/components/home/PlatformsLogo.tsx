import { useId } from "react";
import "./platformsLogo.css";

/**
 * Logo d'iBox Platforms : la boîte d'iBox, ouverte, d'où sortent une cartouche, un disque et une
 * petite console portable. Animé (chacun flotte à son rythme, le disque tourne, ils bondissent au
 * survol de la touche `.group`) ; immobile si les animations sont réduites (`platformsLogo.css`).
 */
export function PlatformsLogo({ className = "" }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const corps = `pl-corps-${id}`;
  const creux = `pl-creux-${id}`;
  const dessus = `pl-dessus-${id}`;
  return (
    <svg viewBox="0 0 512 512" className={`ibox-platforms-logo ${className}`} aria-hidden focusable="false">
      <defs>
        <clipPath id={corps}>
          <path d="M84 188 L428 188 L422 326 Q419 354 396 367 L284 431 Q256 445 228 431 L116 367 Q93 354 90 326 Z" />
        </clipPath>
        <clipPath id={creux}>
          <path d="M282.8 121.4 L373.2 166.6 Q400 180 373.2 193.4 L282.8 238.6 Q256 252 229.2 238.6 L138.8 193.4 Q112 180 138.8 166.6 L229.2 121.4 Q256 108 282.8 121.4 Z" />
        </clipPath>
        {/* au-dessus du bord avant de l'ouverture : ce qui sort de la boîte y disparaît */}
        <clipPath id={dessus}>
          <path d="M-60 -200 H572 V178 L373 193 L256 246 L138 193 L-60 178 Z" />
        </clipPath>
      </defs>

      {/* corps, deux faces */}
      <g clipPath={`url(#${corps})`}>
        <path fill="#FF7A6B" d="M40 170 H256 V460 H40 Z" />
        <path fill="#E5524E" d="M256 170 H472 V460 H256 Z" />
      </g>
      <path d="M256 284 V434" stroke="#4A2E37" strokeWidth="12" strokeLinecap="round" opacity=".9" />
      <path d="M84 188 L428 188 L422 326 Q419 354 396 367 L284 431 Q256 445 228 431 L116 367 Q93 354 90 326 Z" fill="none" stroke="#4A2E37" strokeWidth="15" strokeLinejoin="round" />
      {/* rebord et creux */}
      <path d="M300.7 102.4 L411.3 157.6 Q456 180 411.3 202.4 L300.7 257.6 Q256 280 211.3 257.6 L100.7 202.4 Q56 180 100.7 157.6 L211.3 102.4 Q256 80 300.7 102.4 Z" fill="#FF9484" stroke="#4A2E37" strokeWidth="15" strokeLinejoin="round" />
      <g clipPath={`url(#${creux})`}>
        <path fill="#CC4A47" d="M100 100 H256 V270 H100 Z" />
        <path fill="#AE3B3E" d="M256 100 H412 V270 H256 Z" />
        <path d="M104 262 Q256 160 408 262 Q256 364 104 262 Z" fill="#EE625A" />
      </g>
      <path d="M282.8 121.4 L373.2 166.6 Q400 180 373.2 193.4 L282.8 238.6 Q256 252 229.2 238.6 L138.8 193.4 Q112 180 138.8 166.6 L229.2 121.4 Q256 108 282.8 121.4 Z" fill="none" stroke="#4A2E37" strokeWidth="11" strokeLinejoin="round" />

      {/* ce qui sort de la boîte */}
      <g clipPath={`url(#${dessus})`}>
        <g className="ibox-pl-item ibox-pl-disc">
          <g className="ibox-pl-spin">
            <circle cx="352" cy="128" r="58" fill="#8CCBF5" stroke="#4A2E37" strokeWidth="12" />
            <path d="M318 104 A42 42 0 0 1 352 86" fill="none" stroke="#FFFFFF" strokeWidth="9" strokeLinecap="round" opacity=".7" />
            <circle cx="352" cy="128" r="16" fill="#FFF4F1" stroke="#4A2E37" strokeWidth="8" />
          </g>
        </g>
        <g className="ibox-pl-item ibox-pl-cart">
          <g transform="rotate(-14 172 130)">
            <rect x="118" y="62" width="108" height="140" rx="15" fill="#C7B3F5" stroke="#4A2E37" strokeWidth="12" />
            <rect x="136" y="84" width="72" height="50" rx="7" fill="#FFF4F1" stroke="#4A2E37" strokeWidth="8" />
            <path d="M138 166 H206" stroke="#4A2E37" strokeWidth="9" strokeLinecap="round" />
          </g>
        </g>
        <g className="ibox-pl-item ibox-pl-console">
          <rect x="200" y="44" width="112" height="172" rx="20" fill="#8FE3C8" stroke="#4A2E37" strokeWidth="12" />
          <rect x="217" y="62" width="78" height="58" rx="7" fill="#4A2E37" />
          <path d="M228 74 L250 74" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" opacity=".55" />
          <path d="M234 146 V178 M218 162 H250" stroke="#4A2E37" strokeWidth="11" strokeLinecap="round" />
          <circle cx="282" cy="152" r="10" fill="#FF7A6B" stroke="#4A2E37" strokeWidth="6" />
          <circle cx="296" cy="174" r="10" fill="#FFD36E" stroke="#4A2E37" strokeWidth="6" />
        </g>
      </g>

      {/* reflets de jouet */}
      <path d="M112 166 Q150 145 196 123" stroke="#FFFFFF" strokeWidth="10" strokeLinecap="round" opacity=".55" fill="none" />
      <path d="M104 236 Q106 290 118 330" stroke="#FFFFFF" strokeWidth="10" strokeLinecap="round" opacity=".35" fill="none" />
    </svg>
  );
}
