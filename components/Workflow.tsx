import { GUIDE, REPO } from '@/lib/links'
import { Copy } from './Copy'
import styles from './Workflow.module.css'

/** The command, with a test file from this repository and what it really printed. */
export function Workflow({ file, command, output }: { file: string; command: string; output: string }) {
  return (
    <section className="dark deep section" aria-labelledby="workflow-title">
      <div className={`wrap ${styles.workflow}`}>
        <div className={styles.words}>
          <h2 id="workflow-title">Make it part of every change</h2>
          <p className="lead">One file says what to test and which rules hold. One command runs it against your agent, from nothing, every time. Old results never stand in for new ones.</p>
          <dl className={styles.codes}>
            <div><dt><code>0</code></dt><dd>Every case kept the rules</dd></div>
            <div><dt><code>1</code></dt><dd>A case broke one, or got worse than your baseline beyond chance</dd></div>
            <div><dt><code>2</code></dt><dd>It can’t be said. Too few results is never a pass</dd></div>
          </dl>
          <p className={styles.links}><a href={`${GUIDE}#test-it-in-ci`}>Read the guide</a><a href={`${REPO}/tree/feat/v1/examples`}>See the examples</a></p>
        </div>
        <div className={styles.code}>
          <figure>
            <figcaption><code>examples/reliability.yaml</code><Copy text={file} label="Copy" /></figcaption>
            <pre tabIndex={0} aria-label="examples/reliability.yaml">{file}</pre>
          </figure>
          <figure>
            <figcaption><code>{command}</code><Copy text={command} label="Copy" /></figcaption>
            <pre tabIndex={0} aria-label="What it printed">{output}</pre>
          </figure>
        </div>
      </div>
    </section>
  )
}
