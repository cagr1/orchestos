interface BrandMarkProps {
  className?: string
}

export const BrandMark = ({ className }: BrandMarkProps) => (
  <svg
    viewBox="0 0 100 100"
    fill="currentColor"
    aria-hidden="true"
    className={className}
    xmlns="http://www.w3.org/2000/svg"
  >
    <g transform="translate(4 2) scale(.92) rotate(30 50 50)">
      <path
        fillRule="evenodd"
        d="M34 50a32 47 0 1 0 64 0a32 47 0 1 0 -64 0M54 50a12 27 0 1 0 24 0a12 27 0 1 0 -24 0Z"
      />
      <path d="M42 5C4 18 4 82 42 95C19 70 19 30 42 5Z M23 10C-7 25 -7 75 23 90C2 67 2 33 23 10Z" />
    </g>
  </svg>
)
