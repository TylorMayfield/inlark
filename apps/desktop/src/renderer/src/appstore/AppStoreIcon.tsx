export function AppStoreIcon({
  size = 18,
  ...props
}: React.SVGProps<SVGSVGElement> & { size?: string | number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M12 16V8.5M8.8 11.5 12 8.3l3.2 3.2" />
    </svg>
  )
}
