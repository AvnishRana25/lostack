'use client'

import { useState } from 'react'
import { AGENT_TIMEOUT_SECONDS } from '@/lib/scenarios'
import { SECRET_HEADER } from '@/lib/secret'
import type { SetupTool } from '@/lib/setup'
import { Copy } from './Copy'
import styles from './Setup.module.css'

const PLATFORMS = ['Retell', 'Vapi', 'Other'] as const
type Platform = (typeof PLATFORMS)[number]

export function Setup({ tools, curl, callKey }: { tools: SetupTool[]; curl: string; callKey: string | null }) {
  const [platform, setPlatform] = useState<Platform>('Retell')
  return (
    <div className={styles.setup}>
      <fieldset className={styles.tabs}>
        <legend className="sr">Your platform</legend>
        {PLATFORMS.map((name) => (
          <label key={name}>
            <input type="radio" name="platform" checked={platform === name} onChange={() => setPlatform(name)} />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>
      <Steps platform={platform} curl={curl} />
      {callKey && platform !== 'Vapi' && <Field label={`Header for every action: ${SECRET_HEADER}`} value={callKey} />}
      {tools.map((tool) => (
        <details key={tool.name} className={styles.tool} open={tool.name === 'book'}>
          <summary>
            <span>
              <code>{tool.name}</code>
              <span>{tool.description}</span>
            </span>
          </summary>
          <div className={styles.fields}>
            {platform === 'Vapi' ? (
              <Field label="Tool definition" value={tool.vapi} />
            ) : (
              <>
                <Field label="URL (POST)" value={tool.url} />
                <Field label={platform === 'Retell' ? 'Parameters' : 'JSON body'} value={tool.schema} />
                {platform === 'Retell' && <Field label="Description" value={tool.description} />}
              </>
            )}
          </div>
        </details>
      ))}
    </div>
  )
}

function Steps({ platform, curl }: { platform: Platform; curl: string }) {
  if (platform === 'Retell') {
    return (
      <p>
        Add each action below as a <strong>Custom Function</strong> and set its timeout to <strong>{AGENT_TIMEOUT_SECONDS} seconds</strong>. Leave{' '}
        <strong>Payload: args only</strong> off, so each request carries Retell’s call IDs. LostAck reads those and drops the rest. A chat test works, so you
        don’t need to make a call. <em>Tried in 43 live Retell chats. Not yet tried on a voice call.</em>
      </p>
    )
  }
  if (platform === 'Vapi') {
    return (
      <p>
        Create a tool from each definition below and add it to your assistant. The timeout is already set to {AGENT_TIMEOUT_SECONDS} seconds. Vapi’s own{' '}
        <strong>Test</strong> button sends a plain request from your browser, so use a chat or a call to check the real thing.{' '}
        <em>Built from Vapi’s docs. Not yet run against a live Vapi assistant.</em>
      </p>
    )
  }
  return (
    <>
      <p>Send a POST with a JSON body to each URL, and stop waiting after {AGENT_TIMEOUT_SECONDS} seconds. To check the link works, book from a terminal:</p>
      <Field label="Example" value={curl} />
    </>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.field}>
      <div>
        <span>{label}</span>
        <Copy text={value} label="Copy" />
      </div>
      <pre tabIndex={0} aria-label={label}>
        {value}
      </pre>
    </div>
  )
}
