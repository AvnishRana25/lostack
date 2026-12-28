import styles from './Part.module.css'

/** A part of a long page: what it's about on the left, and the substance on the right. */
export function Part({
  id,
  title,
  note,
  children,
  wide = false,
}: {
  id?: string
  title: React.ReactNode
  note?: React.ReactNode
  children: React.ReactNode
  wide?: boolean
}) {
  return (
    <section id={id} className={`${styles.part} ${wide ? styles.whole : ''}`}>
      <div className={styles.title}>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
      </div>
      <div className={styles.content}>{children}</div>
    </section>
  )
}
