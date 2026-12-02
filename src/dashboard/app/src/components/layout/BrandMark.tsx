interface BrandMarkProps {
  className?: string
}

export const BrandMark = ({ className }: BrandMarkProps) => (
  <svg
    viewBox="0 0 350 350"
    fill="currentColor"
    aria-hidden="true"
    className={className}
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M68.47 36.16A175 175 0 0 1 281.53 36.16L262.66 60.76A144 144 0 0 0 87.34 60.76Z" />
    <path d="M319.22 75.88A175 175 0 1 1 30.78 75.88L56.33 93.44A144 144 0 1 0 293.67 93.44Z" />
    <path d="M66.75 170A50 50 0 0 1 166.25 170H150.64A34.5 34.5 0 0 0 82.36 170Z" />
    <path d="M66.75 180A50 50 0 0 0 166.25 180H150.64A34.5 34.5 0 0 1 82.36 180Z" />
    <path d="M183.75 170A50 50 0 0 1 283.25 170H267.64A34.5 34.5 0 0 0 199.36 170Z" />
    <path d="M183.75 180A50 50 0 0 0 283.25 180H267.64A34.5 34.5 0 0 1 199.36 180Z" />
  </svg>
)
