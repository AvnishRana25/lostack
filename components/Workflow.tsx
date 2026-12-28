'use client'

import { useState } from 'react'
import { GUIDE, source } from '@/lib/links'
import { Choice } from './Choice'
import { Copy } from './Copy'
import styles from './Workflow.module.css'

type Backend = 'request_key' | 'no_protection'

/** The command, with a test file from this repository, and what it really printed for one agent on two backends. */
export function Workflow({ file, command, outputs }: { file: string; command: string; outputs: Record<Backend, string> }) {
  const [backend, setBackend] = useState<Backend>('request_key')
  const shown = file.replace(/^backend: .*$/m, `backend: ${backend}`)
  return (
    <section className="dark deep section" aria-labelledby="workflow-title">
      <div className={`wrap ${styles.workflow}`}>
        <div className={styles.words}>
          <h2 id="workflow-title">Make it part of every change</h2>
          <p className="lead">
            One file says what to test and which rules hold. One command runs it against your agent, from nothing, every time. Old results never stand in for
            new ones.
          </p>
          <dl className={styles.codes}>
            <div>
              <dt>
                <code>0</code>
              </dt>
              <dd>Every case kept the rules</dd>
            </div>
            <div>
              <dt>
                <code>1</code>
              </dt>
              <dd>A case broke one, or got worse than your baseline beyond chance</dd>
            </div>
            <div>
              <dt>
                <code>2</code>
              </dt>
              <dd>It can’t be said. Too few results is never a pass</dd>
            </div>
          </dl>
          <p className={styles.links}>
            <a href={`${GUIDE}#test-it-in-ci`}>Read the guide</a>
            <a href={`${source('examples')}`}>See the examples</a>
          </p>
        </div>
        <div className={styles.code}>
          <Choice
            legend="The same agent, on a backend with"
            name="workflow"
            value={backend}
            onChange={setBackend}
            options={[
              ['request_key', 'Request IDs: exit 0'],
              ['no_protection', 'No protection: exit 1'],
            ]}
          />
          <figure>
            <figcaption>
              <code>examples/reliability.yaml</code>
              <Copy text={shown} label="Copy" />
            </figcaption>
            <pre tabIndex={0} aria-label="examples/reliability.yaml">
              {shown}
            </pre>
          </figure>
          <figure>
            <figcaption>
              <code>{command}</code>
              <Copy text={command} label="Copy" />
            </figcaption>
            <pre tabIndex={0} aria-label="What it printed" className={styles.output}>
              {outputs[backend]}
            </pre>
          </figure>
        </div>
      </div>
    </section>
  )
}
