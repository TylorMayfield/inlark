import {
  microsoftSendLimit,
  type Account,
  type AccountLimits,
  type ConnectionConfig,
  type FolderMappings,
  type ServerSettings,
} from '@inlark/core'
import { X509Certificate } from 'node:crypto'

export type Connection = {
  id: string
  name: string
  config: ConnectionConfig
  secret?: string
  localSecret?: string
  /** Only present when the outgoing server has its own password. */
  outgoingSecret?: string
  outgoingLocalSecret?: string
  /**
   * Present when the account signs in with Microsoft. Its long-lived token is kept apart from
   * `secret`, so a build without Microsoft sign-in never presents it to a server as a password.
   */
  microsoft?: {
    secret?: string
    localSecret?: string
    /** An Outlook.com, Hotmail, Live or MSN account, as opposed to a work or school one. */
    personal: boolean
    /** Microsoft refuses SMTP for this mailbox, so its mail goes out through Graph. */
    graph?: boolean
  }
  folders?: FolderMappings
  accounts: Account[]
}
/** The version 1 record, from before IMAP support. Every such connection was JMAP. */
type LegacyConnection = {
  id: string
  serverUrl: string
  username: string
  name: string
  secret?: string
  localSecret?: string
  accounts: Account[]
}
export function migrateConnections(data: unknown, version: number): Connection[] {
  if (version !== 1 || !Array.isArray(data)) throw new Error('Unsupported connections data.')
  return (data as LegacyConnection[]).map((legacy) => {
    if (
      typeof legacy?.id !== 'string' ||
      typeof legacy.serverUrl !== 'string' ||
      typeof legacy.username !== 'string' ||
      !Array.isArray(legacy.accounts)
    )
      throw new Error('Malformed connection record.')
    const { serverUrl, username, ...rest } = legacy
    return {
      ...rest,
      config: { protocol: 'jmap', serverUrl, username },
      accounts: legacy.accounts.map((a) => ({ ...a, protocol: 'jmap' as const })),
    }
  })
}
export const CONNECTIONS_VERSION = 2

export const remembered = (c: Connection) =>
  !!(c.secret || c.localSecret || c.microsoft?.secret || c.microsoft?.localSecret)
/** Adds or removes the size limit that applies while a mailbox sends through Graph. */
export function withSendLimit(limits: AccountLimits | undefined, limited: boolean) {
  const { send: _send, ...rest } = limits || {}
  const next: AccountLimits = limited ? { ...rest, send: microsoftSendLimit } : rest
  return Object.keys(next).length ? next : undefined
}
/** Fingerprints shown to the user are computed here from the certificate itself, never taken on trust. */
export function verifiedCertificates(config: ConnectionConfig): ConnectionConfig {
  if (config.protocol !== 'imap') return config
  const verified = (server: ServerSettings): ServerSettings => {
    if (!server.certificate) return server
    try {
      const sha256 = new X509Certificate(server.certificate.pem).fingerprint256
      return { ...server, certificate: { sha256, pem: server.certificate.pem } }
    } catch {
      throw new Error(
        `The trusted certificate for ${server.host} can't be read. Remove it and check the connection again.`,
      )
    }
  }
  return { ...config, incoming: verified(config.incoming), outgoing: verified(config.outgoing) }
}
