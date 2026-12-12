'use client';

export interface LogoProps {
  variant?: 'full' | 'compact' | 'mark' | 'loading';
  theme?: 'light' | 'dark';
  className?: string;
}

export function Logo({ variant = 'full', theme = 'light', className = '' }: LogoProps) {
  const isDark = theme === 'dark';
  const strokeMain = isDark ? '#F8FAFC' : '#0F172A';
  const strokeFold = isDark ? '#94A3B8' : '#64748B';
  const strokeLines = isDark ? '#CBD5E1' : '#94A3B8';
  const badgeBg = isDark ? '#1E293B' : '#0F172A';
  const badgeStroke = isDark ? '#334155' : '#0F172A';
  const accentColor = '#3B82F6';

  const markSize =
    variant === 'compact' ? 'w-7 h-7' : variant === 'loading' ? 'w-11 h-11 animate-pulse' : 'w-8 h-8';

  const iconSvg = (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={`${markSize} shrink-0`}
    >
      <rect
        x="1"
        y="1"
        width="34"
        height="34"
        rx="9"
        fill={variant === 'mark' || variant === 'loading' ? badgeBg : isDark ? '#1E293B' : '#0F172A'}
        stroke={badgeStroke}
        strokeWidth="1.25"
      />
      <path
        d="M11 8.5C11 7.94772 11.4477 7.5 12 7.5H20L25.5 13V27.5C25.5 28.0523 25.0523 28.5 24.5 28.5H12C11.4477 28.5 11 28.0523 11 27.5V8.5Z"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M19.75 7.5V13.25H25.5"
        stroke={strokeFold}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 17.25H21.5M14.5 20.75H19"
        stroke={strokeLines}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M22.25 21.25L23.05 23.15L24.95 23.95L23.05 24.75L22.25 26.65L21.45 24.75L19.55 23.95L21.45 23.15L22.25 21.25Z"
        fill={accentColor}
      />
    </svg>
  );

  if (variant === 'mark' || variant === 'loading') {
    return (
      <span className={`inline-flex items-center justify-center ${className}`}>
        {iconSvg}
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      {iconSvg}
      <span
        className={`font-display font-bold tracking-tight whitespace-nowrap ${
          variant === 'compact' ? 'text-base' : 'text-lg'
        }`}
        style={{ color: strokeMain }}
      >
        FolioBrief
      </span>
    </span>
  );
}
