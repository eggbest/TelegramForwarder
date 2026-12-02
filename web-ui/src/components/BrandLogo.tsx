import React from 'react'

interface BrandLogoProps {
  size?: number
  variant?: 'porcelain' | 'parchment' | 'obsidian' | 'admin'
  className?: string
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 28,
  variant = 'porcelain',
  className = '',
}) => {
  const palette =
    variant === 'parchment'
      ? {
          bgStart: '#2B221A',
          bgEnd: '#1B1510',
          border: 'rgba(247, 241, 230, 0.16)',
          wingTop: '#F7F1E6',
          wingAccentStart: '#E5A86E',
          wingAccentEnd: '#B96F37',
          arc: '#E5A86E',
        }
      : variant === 'obsidian'
        ? {
            bgStart: '#23262E',
            bgEnd: '#15171C',
            border: 'rgba(255, 255, 255, 0.16)',
            wingTop: '#F5F4EF',
            wingAccentStart: '#E7C88B',
            wingAccentEnd: '#C69C53',
            arc: '#E7C88B',
          }
        : variant === 'admin'
          ? {
              bgStart: '#0EA5E9',
              bgEnd: '#0369A1',
              border: 'rgba(255, 255, 255, 0.22)',
              wingTop: '#FFFFFF',
              wingAccentStart: '#BAE6FD',
              wingAccentEnd: '#7DD3FC',
              arc: '#E0F2FE',
            }
          : {
              bgStart: '#1E1E1B',
              bgEnd: '#0E0E0D',
              border: 'rgba(246, 245, 240, 0.14)',
              wingTop: '#F6F5F0',
              wingAccentStart: '#E7C88B',
              wingAccentEnd: '#C69C53',
              arc: '#E7C88B',
            }

  const gradId = `logo-bg-${variant}-${size}`
  const foldId = `logo-fold-${variant}-${size}`

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.bgStart} />
          <stop offset="100%" stopColor={palette.bgEnd} />
        </linearGradient>
        <linearGradient id={foldId} x1="20" y1="30" x2="50" y2="50" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={palette.wingAccentStart} />
          <stop offset="100%" stopColor={palette.wingAccentEnd} />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${gradId})`} />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="15.25"
        stroke={palette.border}
        strokeWidth="1.5"
      />
      {/* Upper ivory paper-dispatch fold */}
      <path d="M16 27.5L47.5 16.5L36.5 34.5L16 27.5Z" fill={palette.wingTop} />
      {/* Lower accent prism fold */}
      <path d="M26.5 31.2L36.5 34.5L32.8 48.2L26.5 31.2Z" fill={`url(#${foldId})`} />
      {/* Signal dispatch wave & colophon dot */}
      <path
        d="M40.5 41.5C43.2 40.3 45.4 38.1 46.6 35.4"
        stroke={palette.arc}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="46.5" cy="45.5" r="2.2" fill={palette.arc} />
    </svg>
  )
}
