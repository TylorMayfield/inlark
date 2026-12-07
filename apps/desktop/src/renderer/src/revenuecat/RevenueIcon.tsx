export function RevenueIcon({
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
      <path d="M4 19h16M5 15l5-5 4 2 5-7M15 5h4v4" />
    </svg>
  )
}
