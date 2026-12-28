/** A reply that comes apart before it arrives. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 26 26" width={size} height={size} aria-hidden="true">
      <path fill="currentColor" d="M1 9h5v8H1zM8 10h4v6H8z" />
      <path
        fill="var(--mark)"
        d="M14 9h3v3h-3zM14 14h3v3h-3zM19 7h2.4v2.4H19zM19.4 13h2v2h-2zM18.8 18.4h2.2v2.2h-2.2zM23.6 10.6h1.6v1.6h-1.6zM23.2 16.8h1.4v1.4h-1.4zM23.4 4.6h1.2v1.2h-1.2z"
      />
    </svg>
  )
}
